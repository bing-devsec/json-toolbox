/** 通过有界租约保护在完成初始数据读取前即发生冻结的标签页。 */
export const TAB_RETENTION_MS = 24 * 60 * 60_000;
const RETENTION_KEY_PREFIX = 'json-tool:tab-retention:';
let retentionWriteFailed = false;

type TabRetentionRecord = {
    tabId: string;
    runtimeInstanceId: string;
    expiresAt: number;
};

const ownerKey = (runtimeInstanceId: string): string => RETENTION_KEY_PREFIX + encodeURIComponent(runtimeInstanceId);

/** 每个运行时实例仅持有一条轻量元数据记录；JSON 编辑器正文绝不会写入 localStorage。 */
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

/** 释放某个运行时实例时，不得移除同一 tabId 下其他运行时的租约。 */
export const releaseRetainedTabData = (runtimeInstanceId: string): void => {
    if (typeof window === 'undefined' || !runtimeInstanceId) return;
    try { window.localStorage.removeItem(ownerKey(runtimeInstanceId)); } catch { retentionWriteFailed = true; }
};

/** 缺少存储权限并不代表可以删除其他标签页的数据。 */
export const isTabDataRetained = (tabId: string): boolean => {
    if (typeof window === 'undefined') return false;
    if (retentionWriteFailed) return true;
    try {
        const storage = window.localStorage;
        const now = Date.now();
        let retained = false;
        // 反向遍历，因为扫描过程中会就地移除已过期的记录。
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
