import { IDB_STORE_ARCHIVE_CONTENTS, IDB_STORE_ARCHIVES, IDB_STORE_DIFF_DRAFTS, IDB_STORE_TAB_HEARTBEATS, makeArchiveContentTabRange, openJsonToolDb, type TabHeartbeatRecord } from './idb';
import { isTabDataRetained } from './tabRetention';

/**
 * A liveness probe is only a hint: a frozen page can resume while the probe runs.
 * Recheck the candidate and delete its four buckets in one transaction so a
 * resumed page's new heartbeat cannot be interleaved with stale GC deletes.
 */
export const purgeTabDataIfUnchanged = async (tabId: string, expectedHeartbeat: TabHeartbeatRecord | null, expireMs: number, isCurrent: () => boolean): Promise<boolean> => {
    const db = await openJsonToolDb();
    if (!isCurrent()) return false;

    return new Promise<boolean>((resolve, reject) => {
        const tx = db.transaction([IDB_STORE_TAB_HEARTBEATS, IDB_STORE_ARCHIVES, IDB_STORE_ARCHIVE_CONTENTS, IDB_STORE_DIFF_DRAFTS], 'readwrite');
        let deleted = false;
        tx.oncomplete = () => resolve(deleted);
        tx.onerror = () => reject(tx.error ?? new Error('Tab cleanup transaction failed'));
        tx.onabort = () => reject(tx.error ?? new Error('Tab cleanup transaction aborted'));

        const heartbeats = tx.objectStore(IDB_STORE_TAB_HEARTBEATS);
        const request = heartbeats.get(tabId);
        request.onsuccess = () => {
            if (!isCurrent()) return;
            const current = request.result as TabHeartbeatRecord | undefined;
            const unchanged = current === undefined
                ? expectedHeartbeat === null
                : expectedHeartbeat !== null && current.tabId === expectedHeartbeat.tabId
                    && Object.is(current.updatedAt, expectedHeartbeat.updatedAt);
            const expired = !current || typeof current.updatedAt !== 'number'
                || Date.now() - current.updatedAt > expireMs;
            if (!unchanged || !expired || isTabDataRetained(tabId)) return;

            heartbeats.delete(tabId);
            tx.objectStore(IDB_STORE_ARCHIVES).delete(tabId);
            tx.objectStore(IDB_STORE_ARCHIVE_CONTENTS).delete(makeArchiveContentTabRange(tabId) as IDBKeyRange);
            tx.objectStore(IDB_STORE_DIFF_DRAFTS).delete(tabId);
            deleted = true;
        };
        request.onerror = () => reject(request.error ?? new Error('Tab cleanup heartbeat read failed'));
    });
};
