// IndexedDB 原语与常量
// 对外暴露 openJsonToolDb / idbGet / idbPut / idbCount / idbDelete / idbGetAll / idbGetAllKeys，
// 以及数据库/对象仓库名、Tab 心跳记录类型等常量。
// 模块级 idbOpenPromise 单例保证整个应用只打开一次数据库连接。

export const IDB_DB_NAME = 'json-tool-db';
export const IDB_DB_VERSION = 3;
export const IDB_STORE_ARCHIVES = 'archivesByTab';
export const IDB_STORE_ARCHIVE_CONTENTS = 'archiveContents';
export const IDB_STORE_DIFF_DRAFTS = 'diffDraftByTab';
export const IDB_STORE_TAB_HEARTBEATS = 'tabHeartbeats';

export interface ArchiveContentTabKeyRange {
    lower: string;
    upper: string;
    lowerOpen: boolean;
    upperOpen: boolean;
}

export const makeArchiveContentKey = (tabId: string, archiveId: string): string => `${encodeURIComponent(tabId)}:${encodeURIComponent(archiveId)}`;

export const parseArchiveContentTabId = (key: IDBValidKey): string | null => {
    if (typeof key !== 'string') return null;
    const sepIndex = key.indexOf(':');
    if (sepIndex <= 0) return null;
    try {
        return decodeURIComponent(key.slice(0, sepIndex)) || null;
    } catch {
        return null;
    }
};

export const makeArchiveContentTabRange = (tabId: string): IDBKeyRange | ArchiveContentTabKeyRange => {
    const prefix = `${encodeURIComponent(tabId)}:`;
    const upper = `${prefix}\uffff`;
    if (typeof IDBKeyRange !== 'undefined' && typeof IDBKeyRange.bound === 'function') {
        return IDBKeyRange.bound(prefix, upper);
    }
    return { lower: prefix, upper, lowerOpen: false, upperOpen: false };
};

// 大小/数量限制（被归档与 diff 草稿模块复用）
export const MAX_SINGLE_ARCHIVE_SIZE = 200 * 1024 * 1024; // 200MB（硬限制）
export const MAX_DIFF_SIDE_SIZE = 200 * 1024 * 1024; // 200MB（硬限制，单侧上限）
export const MAX_DIFF_TAB_COUNT = 30; // Diff 草稿最多保留 30 个标签页（tabId）

export interface TabHeartbeatRecord {
    tabId: string;
    updatedAt: number;
}

let idbOpenPromise: Promise<IDBDatabase> | null = null;
let activeConnection: IDBDatabase | null = null;
let suspended = false;
let connectionGeneration = 0;
let cancelPendingOpen: (() => void) | null = null;

const suspendedError = (): Error => {
    const error = new Error('IndexedDB is paused while the page is inactive');
    error.name = 'AbortError';
    return error;
};

export const INDEXED_DB_UNAVAILABLE_ERROR_NAME = 'IndexedDbUnavailableError';

export const isIndexedDbAvailable = (): boolean => {
    if (typeof window === 'undefined') return false;
    try {
        return typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function';
    } catch {
        return false;
    }
};

/** 检查当前源下是否已创建 json-tool-db；若浏览器不支持 databases() 枚举则返回 true。 */
export const hasJsonToolDb = async (): Promise<boolean> => {
    if (!isIndexedDbAvailable()) return false;
    if (typeof indexedDB.databases !== 'function') return true;
    try {
        const databases = await indexedDB.databases();
        return databases.some((db) => db.name === IDB_DB_NAME);
    } catch {
        return true;
    }
};

export const isIndexedDbUnavailableError = (error: unknown): boolean =>
    error instanceof Error && error.name === INDEXED_DB_UNAVAILABLE_ERROR_NAME;

const unavailableError = (): Error => {
    const error = new Error('IndexedDB is unavailable in this browser environment');
    error.name = INDEXED_DB_UNAVAILABLE_ERROR_NAME;
    return error;
};

const assertActiveGeneration = (generation: number) => {
    if (suspended || generation !== connectionGeneration) throw suspendedError();
};

/** 释放当前页面的数据库连接，但不中止已排队等待提交的事务。 */
export const suspendJsonToolDb = (): void => {
    if (suspended) return;
    suspended = true;
    connectionGeneration++;
    const cancelOpen = cancelPendingOpen;
    cancelPendingOpen = null;
    const db = activeConnection;
    activeConnection = null;
    idbOpenPromise = null;
    cancelOpen?.();
    db?.close();
};

/** 惰性恢复：仅从 bfcache 返回时不得主动重新打开数据库。 */
export const resumeJsonToolDb = (): void => { suspended = false; };

const REQUIRED_STORES = [IDB_STORE_ARCHIVES, IDB_STORE_ARCHIVE_CONTENTS, IDB_STORE_DIFF_DRAFTS, IDB_STORE_TAB_HEARTBEATS] as const;

const hasAllRequiredStores = (db: IDBDatabase): boolean => REQUIRED_STORES.every((name) => db.objectStoreNames.contains(name));

const doOpenJsonToolDb = (): Promise<IDBDatabase> =>
    new Promise<IDBDatabase>((resolve, reject) => {
        const generation = connectionGeneration;
        let abandoned = false;
        const clearPendingOpen = () => {
            if (cancelPendingOpen === cancelOpen) cancelPendingOpen = null;
        };
        const fail = (error: Error | DOMException) => {
            abandoned = true;
            clearPendingOpen();
            reject(error);
        };
        const cancelOpen = () => fail(suspendedError());
        cancelPendingOpen = cancelOpen;
        let req: IDBOpenDBRequest;
        try {
            req = indexedDB.open(IDB_DB_NAME, IDB_DB_VERSION);
        } catch (err) {
            fail(err instanceof Error ? err : new Error(String(err)));
            return;
        }
        req.onupgradeneeded = () => {
            // open 请求无法直接取消，若已过期也应中止后续触发的升级事务。
            if (abandoned || suspended || generation !== connectionGeneration) {
                req.transaction?.abort();
                return;
            }
            const db = req.result;
            if (!db.objectStoreNames.contains(IDB_STORE_ARCHIVES)) {
                db.createObjectStore(IDB_STORE_ARCHIVES, { keyPath: 'tabId' });
            }
            if (!db.objectStoreNames.contains(IDB_STORE_ARCHIVE_CONTENTS)) {
                db.createObjectStore(IDB_STORE_ARCHIVE_CONTENTS, { keyPath: 'key' });
            }
            if (!db.objectStoreNames.contains(IDB_STORE_DIFF_DRAFTS)) {
                db.createObjectStore(IDB_STORE_DIFF_DRAFTS, { keyPath: 'tabId' });
            }
            if (!db.objectStoreNames.contains(IDB_STORE_TAB_HEARTBEATS)) {
                db.createObjectStore(IDB_STORE_TAB_HEARTBEATS, { keyPath: 'tabId' });
            }
        };
        req.onsuccess = () => {
            const db = req.result;
            clearPendingOpen();
            // 被阻塞或挂起的打开请求可能在页面恢复后延迟成功；
            // 绝不允许旧请求替换当前页面的有效连接。
            if (abandoned || suspended || generation !== connectionGeneration) {
                try { db.close?.(); } catch { /* 忽略关闭异常 */ }
                fail(suspendedError());
                return;
            }
            if (!hasAllRequiredStores(db)) {
                try { db.close?.(); } catch { /* 忽略关闭异常 */ }
                fail(new Error('IndexedDB stores are missing. Existing data was preserved; close other tabs and retry. If the problem persists, recovery is required.'));
                return;
            }
            activeConnection = db;
            const invalidateConnection = () => {
                if (activeConnection !== db) return;
                activeConnection = null;
                idbOpenPromise = null;
            };
            // 配合其他标签页的版本升级，同时避免误清较新的连接引用。
            db.onversionchange = () => { db.close(); invalidateConnection(); };
            db.onclose = invalidateConnection;
            resolve(db);
        };
        req.onerror = () => fail(req.error ?? new Error('Failed to open IndexedDB'));
        req.onblocked = () => fail(new Error('Opening IndexedDB was blocked'));
    });

export const openJsonToolDb = (): Promise<IDBDatabase> => {
    if (!isIndexedDbAvailable()) return Promise.reject(unavailableError());
    if (suspended) return Promise.reject(suspendedError());
    if (idbOpenPromise) return idbOpenPromise;
    const opening = doOpenJsonToolDb().catch((err) => {
        // 旧请求延迟结束时，不要清除较新的重试连接。
        if (idbOpenPromise === opening) idbOpenPromise = null;
        throw err;
    });
    idbOpenPromise = opening;
    return opening;
};

export const idbGet = async <T>(storeName: string, key: IDBValidKey): Promise<T | undefined> => {
    const generation = connectionGeneration;
    const db = await openJsonToolDb();
    assertActiveGeneration(generation);
    return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.get(key);
        req.onsuccess = () => resolve(req.result as T | undefined);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB get failed'));
    });
};

// 请求成功仅表示写入已成功入队，不代表事务已提交落盘。
const writeTransaction = async (storeName: string, operation: (store: IDBObjectStore) => IDBRequest): Promise<void> => {
    const generation = connectionGeneration;
    const db = await openJsonToolDb();
    assertActiveGeneration(generation);
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
        const req = operation(tx.objectStore(storeName));
        req.onerror = () => reject(req.error ?? new Error('IndexedDB write failed'));
    });
};

export const idbRunReadwriteTransaction = async (storeNames: readonly string[], operation: (tx: IDBTransaction) => void): Promise<void> => {
    const generation = connectionGeneration;
    const db = await openJsonToolDb();
    assertActiveGeneration(generation);
    await new Promise<void>((resolve, reject) => {
        let settled = false;
        const finishResolve = () => {
            if (settled) return;
            settled = true;
            resolve();
        };
        const finishReject = (err: Error) => {
            if (settled) return;
            settled = true;
            reject(err);
        };
        const tx = db.transaction(storeNames as string[], 'readwrite');
        tx.oncomplete = finishResolve;
        tx.onerror = () => finishReject(tx.error ?? new Error('IndexedDB transaction failed'));
        tx.onabort = () => finishReject(tx.error ?? new Error('IndexedDB transaction aborted'));
        try {
            operation(tx);
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try { tx.abort?.(); } catch { /* 忽略中止异常 */ }
            finishReject(err);
        }
    });
};

export const idbPut = <T>(storeName: string, value: T): Promise<void> =>
    writeTransaction(storeName, (store) => store.put(value));

export const idbCount = async (storeName: string): Promise<number> => {
    const generation = connectionGeneration;
    const db = await openJsonToolDb();
    assertActiveGeneration(generation);
    return await new Promise<number>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.count();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB count failed'));
    });
};

export const idbDelete = (storeName: string, key: IDBValidKey): Promise<void> =>
    writeTransaction(storeName, (store) => store.delete(key));

export const idbGetAll = async <T>(storeName: string): Promise<T[]> => {
    const generation = connectionGeneration;
    const db = await openJsonToolDb();
    assertActiveGeneration(generation);
    return await new Promise<T[]>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.getAll();
        req.onsuccess = () => resolve((req.result ?? []) as T[]);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB getAll failed'));
    });
};

/** GC 只需标签页键，避免把每个存档桶和 Diff 草稿的正文克隆到主线程。 */
export const idbGetAllKeys = async (storeName: string): Promise<IDBValidKey[]> => {
    const generation = connectionGeneration;
    const db = await openJsonToolDb();
    assertActiveGeneration(generation);
    return await new Promise<IDBValidKey[]>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAllKeys();
        req.onsuccess = () => resolve(req.result ?? []);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB getAllKeys failed'));
    });
};
