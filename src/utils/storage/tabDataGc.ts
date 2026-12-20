import { IDB_STORE_ARCHIVE_CONTENTS, IDB_STORE_ARCHIVES, IDB_STORE_DIFF_DRAFTS, IDB_STORE_TAB_HEARTBEATS, makeArchiveContentTabRange, openJsonToolDb, type TabHeartbeatRecord } from './idb';
import { isTabDataRetained } from './tabRetention';

/**
 * 存活探针仅作提示：被冻结的页面可能在探测期间恢复活跃。
 * 在同一事务中重新校验候选标签页并删除其四个存储桶，确保恢复后的页面新心跳不会与过期 GC 删除交错执行。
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
