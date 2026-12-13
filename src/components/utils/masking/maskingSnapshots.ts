// Separate database: masking comparisons never overwrite normal Diff drafts, repair comparisons, or archives.
const DB_NAME = 'json-tool-masking-comparisons';
const STORE = 'snapshots';
const TTL = 24 * 60 * 60 * 1000;
export const MAX_MASKING_SNAPSHOTS = 5;
interface Snapshot { id: string; createdAt: number; original: Blob; masked: Blob }

function createSnapshotId(): string {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    // HTTP LAN origins lack randomUUID, but still expose cryptographic random bytes.
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6]! & 0x0f) | 0x40;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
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
            req.onblocked = () => reject(new Error('Masking comparison storage is blocked'));
        } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)));
        }
    });
}

export async function saveMaskingSnapshot(original: string, masked: string): Promise<string> {
    const id = createSnapshotId();
    const db = await openDb();
    try {
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE, 'readwrite');
            const store = tx.objectStore(STORE);
            const now = Date.now();
            const cutoff = now - TTL;
            const activeKeys: IDBValidKey[] = [];
            // Read only keys when expiring or trimming old snapshots; never clone their bodies for GC.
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
                const excess = activeKeys.length - (MAX_MASKING_SNAPSHOTS - 1);
                for (let i = 0; i < excess; i++) {
                    store.delete(activeKeys[i]!);
                }
                store.put({ id, createdAt: now, original: new Blob([original]), masked: new Blob([masked]) } satisfies Snapshot);
            };
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error ?? new Error('Masking comparison storage failed'));
        });
        return id;
    } finally { db.close(); }
}

export async function loadMaskingSnapshot(id: string): Promise<{ original: string; result: string }> {
    const db = await openDb();
    try {
        const record = await new Promise<Snapshot | undefined>((resolve, reject) => {
            const req = db.transaction(STORE).objectStore(STORE).get(id);
            req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
        });
        if (!record || Date.now() - record.createdAt > TTL) throw new Error('Masking comparison has expired or was removed');
        const [original, result] = await Promise.all([record.original.text(), record.masked.text()]);
        return { original, result };
    } finally { db.close(); }
}
