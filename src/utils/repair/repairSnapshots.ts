// 独立数据库：修复对比记录仅作一次性跨标签页中转，不与 Diff 草稿或历史归档混用。
const DB_NAME = 'json-tool-repair-comparisons';
const STORE = 'snapshots';
const TTL = 10 * 60 * 1000;
export const MAX_REPAIR_SNAPSHOTS = 5;
interface Snapshot { id: string; createdAt: number; original: Blob; repaired: Blob; formatted: Blob }

function createSnapshotId(): string {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    // HTTP 局域网源缺少 randomUUID，但仍提供加密级随机字节。
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6]! & 0x0f) | 0x40;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function hasSnapshotDatabase(): Promise<boolean> {
    if (typeof indexedDB === 'undefined' || typeof indexedDB.open !== 'function') return false;
    if (typeof indexedDB.databases === 'function') {
        try {
            const databases = await indexedDB.databases();
            return databases.some(info => info.name === DB_NAME);
        } catch {
            return true;
        }
    }
    return true;
}

function openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        try {
            if (typeof indexedDB === 'undefined' || typeof indexedDB.open !== 'function') {
                const err = new Error('IndexedDB is unavailable in this browser environment');
                err.name = 'IndexedDbUnavailableError';
                reject(err);
                return;
            }
            const req = indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
            req.onblocked = () => reject(new Error('Repair comparison storage is blocked'));
        } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)));
        }
    });
}

function pruneSnapshotsInStore(store: IDBObjectStore, cutoff: number, maxKeep: number, onCollected?: () => void): void {
    const activeKeys: IDBValidKey[] = [];
    // 清理或裁剪旧快照时仅读取键名，绝不为 GC 克隆快照正文。
    const cursorReq = store.index('createdAt').openKeyCursor();
    cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
            if (typeof cursor.key === 'number' && cursor.key <= cutoff) {
                store.delete(cursor.primaryKey);
            } else {
                activeKeys.push(cursor.primaryKey);
            }
            cursor.continue();
            return;
        }
        const excess = activeKeys.length - maxKeep;
        for (let i = 0; i < excess; i++) {
            store.delete(activeKeys[i]!);
        }
        onCollected?.();
    };
}

export async function saveRepairSnapshot(original: string, repaired: string, formatted: string): Promise<string> {
    const id = createSnapshotId();
    const db = await openDb();
    try {
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE, 'readwrite');
            const store = tx.objectStore(STORE);
            const now = Date.now();
            pruneSnapshotsInStore(store, now - TTL, MAX_REPAIR_SNAPSHOTS - 1, () => {
                store.put({ id, createdAt: now, original: new Blob([original]), repaired: new Blob([repaired]), formatted: new Blob([formatted]) } satisfies Snapshot);
            });
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error ?? new Error('Repair comparison storage failed'));
        });
        return id;
    } finally { db.close(); }
}

export async function loadRepairSnapshot(id: string, view: 'repair' | 'formatted'): Promise<{ original: string; result: string }> {
    const db = await openDb();
    try {
        const record = await new Promise<Snapshot | undefined>((resolve, reject) => {
            const req = db.transaction(STORE).objectStore(STORE).get(id);
            req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
        });
        if (!record || Date.now() - record.createdAt > TTL) throw new Error('Repair comparison has expired or was removed');
        const [original, result] = await Promise.all([record.original.text(), record[view === 'repair' ? 'repaired' : 'formatted'].text()]);
        return { original, result };
    } finally { db.close(); }
}

export async function deleteRepairSnapshot(id: string): Promise<void> {
    if (!id || !(await hasSnapshotDatabase())) return;
    let db: IDBDatabase | null = null;
    try {
        db = await openDb();
        await new Promise<void>((resolve, reject) => {
            const tx = db!.transaction(STORE, 'readwrite');
            tx.objectStore(STORE).delete(id);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error ?? new Error('Repair comparison delete failed'));
        });
    } catch {
        // 清理失败属于非关键路径，不阻塞主流程。
    } finally {
        db?.close();
    }
}

export async function pruneExpiredRepairSnapshots(): Promise<void> {
    if (!(await hasSnapshotDatabase())) return;
    let db: IDBDatabase | null = null;
    try {
        db = await openDb();
        await new Promise<void>((resolve, reject) => {
            const tx = db!.transaction(STORE, 'readwrite');
            pruneSnapshotsInStore(tx.objectStore(STORE), Date.now() - TTL, MAX_REPAIR_SNAPSHOTS);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error ?? new Error('Repair comparison prune failed'));
        });
    } catch {
        // 清理失败属于非关键路径，不阻塞主流程。
    } finally {
        db?.close();
    }
}
