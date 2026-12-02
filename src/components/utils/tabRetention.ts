/** A bounded lease protects tabs that freeze before their initial data read finishes. */
export const TAB_RETENTION_MS = 24 * 60 * 60_000;
const RETENTION_KEY_PREFIX = 'json-tool:tab-retention:';
let retentionWriteFailed = false;

type TabRetentionRecord = {
    tabId: string;
    runtimeInstanceId: string;
    expiresAt: number;
};

const ownerKey = (runtimeInstanceId: string): string => RETENTION_KEY_PREFIX + encodeURIComponent(runtimeInstanceId);

/** Each runtime owns one small metadata record; JSON editor content never enters localStorage. */
export const retainTabData = (tabId: string, runtimeInstanceId: string): boolean => {
    if (typeof window === 'undefined' || !tabId || !runtimeInstanceId) return false;
    try {
        const record: TabRetentionRecord = { tabId, runtimeInstanceId, expiresAt: Date.now() + TAB_RETENTION_MS };
        window.localStorage.setItem(ownerKey(runtimeInstanceId), JSON.stringify(record));
        retentionWriteFailed = false;
        return true;
    } catch {
        retentionWriteFailed = true;
        return false;
    }
};

/** Releasing one runtime must not remove another runtime's lease for the same tab ID. */
export const releaseRetainedTabData = (runtimeInstanceId: string): void => {
    if (typeof window === 'undefined' || !runtimeInstanceId) return;
    try { window.localStorage.removeItem(ownerKey(runtimeInstanceId)); } catch { retentionWriteFailed = true; }
};

/** Missing storage permission is not evidence that another tab's data may be deleted. */
export const isTabDataRetained = (tabId: string): boolean => {
    if (typeof window === 'undefined') return false;
    if (retentionWriteFailed) return true;
    try {
        const storage = window.localStorage;
        const now = Date.now();
        let retained = false;
        // Iterate backwards because expired records are removed while scanning.
        for (let index = storage.length - 1; index >= 0; index--) {
            const key = storage.key(index);
            if (!key?.startsWith(RETENTION_KEY_PREFIX)) continue;
            const raw = storage.getItem(key);
            if (raw === null) continue;
            let record: Partial<TabRetentionRecord> | null;
            try { record = JSON.parse(raw); } catch { storage.removeItem(key); continue; }
            if (!record || typeof record.tabId !== 'string' || typeof record.runtimeInstanceId !== 'string'
                || ownerKey(record.runtimeInstanceId) !== key || typeof record.expiresAt !== 'number'
                || !Number.isFinite(record.expiresAt) || record.expiresAt <= now) {
                storage.removeItem(key);
                continue;
            }
            if (record.tabId === tabId) retained = true;
        }
        return retained;
    } catch {
        return true;
    }
};
