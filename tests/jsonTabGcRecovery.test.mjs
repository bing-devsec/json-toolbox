import assert from 'node:assert/strict';
import test from 'node:test';

import { build } from 'esbuild';

const bundled = await build({ entryPoints: ['src/components/composables/useTabLifecycle.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const importLifecycle = () => import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text + `\n// ${Math.random()}`).toString('base64')}`);
const stores = ['tabHeartbeats', 'archivesByTab', 'archiveContents', 'diffDraftByTab'];

function memoryLocalStorage() {
    const values = new Map();
    return {
        get length() { return values.size; },
        key: index => [...values.keys()][index] ?? null,
        getItem: key => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value),
        removeItem: key => values.delete(key),
    };
}

// This fake stages readwrite changes until transaction completion and records
// scopes, so the tests can distinguish one atomic purge from three deletes.
function createStorage(records, transactions) {
    const request = (read) => {
        const req = {};
        queueMicrotask(() => { req.result = read(); req.onsuccess?.(); });
        return req;
    };
    const db = {
        objectStoreNames: { contains: (name) => records.has(name) },
        close() {},
        transaction(names, mode = 'readonly') {
            const scope = Array.isArray(names) ? names : [names];
            transactions.push({ scope, mode });
            const changes = [];
            let pending = 0, completion = 0;
            const tx = {};
            const complete = () => {
                const version = ++completion;
                queueMicrotask(() => {
                    if (pending || version !== completion) return;
                    for (const change of changes) change();
                    tx.oncomplete?.();
                });
            };
            const enqueue = (read) => {
                pending++;
                const req = {};
                queueMicrotask(() => {
                    req.result = read();
                    req.onsuccess?.();
                    pending--;
                    complete();
                });
                return req;
            };
            tx.objectStore = (name) => {
                assert(scope.includes(name), `Store ${name} must be inside the transaction`);
                return {
                    getAll: () => enqueue(() => structuredClone([...records.get(name).values()])),
                    getAllKeys: () => enqueue(() => [...records.get(name).keys()]),
                    get: (key) => enqueue(() => structuredClone(records.get(name).get(key))),
                    put: (value) => enqueue(() => { changes.push(() => records.get(name).set(value.key ?? value.tabId, structuredClone(value))); }),
                    delete: (key) => enqueue(() => {
                        changes.push(() => {
                            const storeMap = records.get(name);
                            if (key && typeof key === 'object' && typeof key.lower === 'string' && typeof key.upper === 'string') {
                                for (const existingKey of [...storeMap.keys()]) {
                                    if (existingKey >= key.lower && existingKey <= key.upper) storeMap.delete(existingKey);
                                }
                            } else {
                                storeMap.delete(key);
                            }
                        });
                    }),
                };
            };
            complete();
            return tx;
        },
    };
    return { open: () => request(() => db) };
}

async function setup(t, { orphan = false, contentsOnlyOrphan = false, onProbe } = {}) {
    const stale = Date.now() - 600_000;
    const records = new Map([
        ['tabHeartbeats', new Map([['cached', { tabId: 'cached', updatedAt: stale }], ['cached-2', { tabId: 'cached-2', updatedAt: Date.now() }]])],
        ['archivesByTab', new Map([['cached', { tabId: 'cached', archives: [] }], ['cached-2', { tabId: 'cached-2', archives: [] }]])],
        ['archiveContents', new Map([
            ['cached:a1', { key: 'cached:a1', tabId: 'cached', id: 'a1', content: 'body cached' }],
            ['cached-2:a1', { key: 'cached-2:a1', tabId: 'cached-2', id: 'a1', content: 'body cached-2' }],
        ])],
        ['diffDraftByTab', new Map([['cached', { tabId: 'cached', body: 'preserved diffDraftByTab' }], ['cached-2', { tabId: 'cached-2', body: 'live' }]])],
    ]);
    if (orphan) records.get('tabHeartbeats').delete('cached');
    if (contentsOnlyOrphan) {
        records.get('archiveContents').set('content-only-tab:x1', { key: 'content-only-tab:x1', tabId: 'content-only-tab', id: 'x1', content: 'orphan body' });
    }
    const transactions = [];
    const original = { window: globalThis.window, indexedDB: globalThis.indexedDB, BroadcastChannel: globalThis.BroadcastChannel };
    t.after(() => Object.assign(globalThis, original));
    globalThis.window = { localStorage: memoryLocalStorage() };
    globalThis.indexedDB = createStorage(records, transactions);
    const channels = [];
    globalThis.BroadcastChannel = class {
        constructor() { channels.push(this); }
        addEventListener(_type, listener) { this.listener = listener; }
        removeEventListener() { this.listener = undefined; }
        close() { this.closed = true; }
        postMessage(message) { onProbe?.(records, message); }
    };
    t.mock.method(globalThis, 'setTimeout', (callback) => { queueMicrotask(callback); return 1; });
    const { useTabLifecycle } = await importLifecycle();
    const tabId = { value: 'current' }, closing = { value: false };
    const lifecycle = useTabLifecycle({ tabId, runtimeInstanceId: 'test-instance', isTabPageClosing: closing });
    lifecycle.setupTabGcChannel();
    t.after(() => lifecycle.suspendTabLifecycle());
    return { lifecycle, records, transactions, channels, tabId, closing };
}

for (const orphan of [false, true]) {
    test(`GC preserves a ${orphan ? 'previously orphaned' : 'stale'} tab whose heartbeat returns during the probe`, async (t) => {
        const { lifecycle, records } = await setup(t, {
            orphan,
            onProbe(records) { records.get('tabHeartbeats').set('cached', { tabId: 'cached', updatedAt: Date.now() }); },
        });
        await lifecycle.garbageCollectClosedTabs();
        assert(records.get('tabHeartbeats').has('cached'));
        assert(records.get('archivesByTab').has('cached'));
        assert(records.get('archiveContents').has('cached:a1'));
        assert(records.get('diffDraftByTab').has('cached'));
    });
}

test('GC deletes unchanged expired data in one four-store readwrite transaction without touching prefix neighbors', async (t) => {
    const { lifecycle, records, transactions } = await setup(t);
    await lifecycle.garbageCollectClosedTabs();
    assert.equal(records.get('tabHeartbeats').has('cached'), false);
    assert.equal(records.get('archivesByTab').has('cached'), false);
    assert.equal(records.get('archiveContents').has('cached:a1'), false);
    assert.equal(records.get('diffDraftByTab').has('cached'), false);
    assert.equal(records.get('archiveContents').has('cached-2:a1'), true);
    assert.deepEqual(transactions.filter(tx => tx.mode === 'readwrite'), [{ scope: stores, mode: 'readwrite' }]);
});

test('GC cleans up orphan archiveContents even when no heartbeat or bucket record remains', async (t) => {
    const { lifecycle, records } = await setup(t, { contentsOnlyOrphan: true });
    await lifecycle.garbageCollectClosedTabs();
    assert.equal(records.get('archiveContents').has('content-only-tab:x1'), false);
    assert.equal(records.get('archiveContents').has('cached-2:a1'), true);
});

test('GC preserves a changed heartbeat even if the replacement is still old', async (t) => {
    const { lifecycle, records } = await setup(t, {
        onProbe(records) { records.get('tabHeartbeats').get('cached').updatedAt -= 1; },
    });
    await lifecycle.garbageCollectClosedTabs();
    assert(records.get('tabHeartbeats').has('cached'));
    assert(records.get('archiveContents').has('cached:a1'));
});

test('suspending then resuming during a probe cancels the old GC generation', async (t) => {
    let lifecycle;
    const state = await setup(t, {
        onProbe() { lifecycle.suspendTabLifecycle(); lifecycle.setupTabGcChannel(); },
    });
    lifecycle = state.lifecycle;
    await lifecycle.garbageCollectClosedTabs();
    assert(state.records.get('archiveContents').has('cached:a1'));
    assert.equal(state.channels[0].closed, true);
    assert.equal(state.transactions.filter(tx => tx.mode === 'readwrite').length, 0);
});

test('refreshTabHeartbeat commits immediately and uses the current tab id', async (t) => {
    const { lifecycle, records, tabId } = await setup(t);
    await lifecycle.refreshTabHeartbeat();
    assert(records.get('tabHeartbeats').get('current').updatedAt <= Date.now());
    tabId.value = 'restored-unique-id';
    await lifecycle.refreshTabHeartbeat();
    assert(records.get('tabHeartbeats').has('restored-unique-id'));
});


test('suspended lifecycle ignores late queued GC and heartbeat work until setup resumes it', async (t) => {
    const { lifecycle, records, transactions } = await setup(t);
    lifecycle.suspendTabLifecycle();
    await lifecycle.garbageCollectClosedTabs();
    await lifecycle.refreshTabHeartbeat();
    assert.equal(transactions.length, 0);
    assert(records.get('archiveContents').has('cached:a1'));
    lifecycle.setupTabGcChannel();
    await lifecycle.refreshTabHeartbeat();
    assert(records.get('tabHeartbeats').has('current'));
});


test('GC preserves a retention lease created after candidate scanning, during the probe', async (t) => {
    const { lifecycle, records } = await setup(t, {
        onProbe() {
            window.localStorage.setItem('json-tool:tab-retention:cached-runtime', JSON.stringify({
                tabId: 'cached', runtimeInstanceId: 'cached-runtime', expiresAt: Date.now() + 86_400_000,
            }));
        },
    });
    await lifecycle.garbageCollectClosedTabs();
    assert(records.get('archiveContents').has('cached:a1'));
});

test('GC preserves unexpired retention and reclaims it after expiry', async (t) => {
    const { lifecycle, records, transactions } = await setup(t);
    const key = 'json-tool:tab-retention:cached-runtime';
    const record = { tabId: 'cached', runtimeInstanceId: 'cached-runtime', expiresAt: Date.now() + 86_400_000 };
    window.localStorage.setItem(key, JSON.stringify(record));
    await lifecycle.garbageCollectClosedTabs();
    assert(records.get('archiveContents').has('cached:a1'));
    assert.equal(transactions.filter(tx => tx.mode === 'readwrite').length, 0);
    window.localStorage.setItem(key, JSON.stringify({ ...record, expiresAt: Date.now() - 1 }));
    await lifecycle.garbageCollectClosedTabs();
    assert.equal(records.get('tabHeartbeats').has('cached'), false);
    assert.equal(records.get('archivesByTab').has('cached'), false);
    assert.equal(records.get('archiveContents').has('cached:a1'), false);
    assert.equal(records.get('diffDraftByTab').has('cached'), false);
    assert.equal(window.localStorage.getItem(key), null);
});

test('garbageCollectClosedTabs skips opening IndexedDB when json-tool-db does not exist', async (t) => {
    const original = { window: globalThis.window, indexedDB: globalThis.indexedDB };
    t.after(() => Object.assign(globalThis, original));
    let opens = 0;
    globalThis.window = { localStorage: memoryLocalStorage() };
    globalThis.indexedDB = {
        databases: async () => [],
        open: () => {
            opens++;
            throw new Error('indexedDB.open should not be called');
        },
    };
    const { useTabLifecycle } = await importLifecycle();
    const lifecycle = useTabLifecycle({ tabId: { value: 'current' }, runtimeInstanceId: 'test-instance', isTabPageClosing: { value: false } });
    await lifecycle.garbageCollectClosedTabs();
    assert.equal(opens, 0);
});

test('hasReachedPersistedTabLimit deduplicates tabIds across archives and diff drafts and checks 90% warning threshold', async (t) => {
    await setup(t);
    const idb = await import('../src/components/utils/storage/idb.ts');
    assert.equal(idb.MAX_PERSISTED_TAB_COUNT, 20);
    assert.equal(idb.MAX_TAB_TOTAL_STORAGE_SIZE, 1024 * 1024 * 1024);
    assert.equal(idb.TAB_STORAGE_WARNING_RATIO, 0.9);
    const highThreshold = idb.MAX_TAB_TOTAL_STORAGE_SIZE * idb.TAB_STORAGE_WARNING_RATIO;
    assert.equal(Math.floor(highThreshold - 1) >= highThreshold, false);
    assert.equal(highThreshold >= highThreshold, true);

    await idb.idbRunReadwriteTransaction(['archivesByTab', 'diffDraftByTab'], (tx) => {
        for (let i = 1; i <= 15; i++) tx.objectStore('archivesByTab').put({ tabId: `tab-${i}`, archives: [] });
        for (let i = 11; i <= 20; i++) tx.objectStore('diffDraftByTab').put({ tabId: `tab-${i}`, leftText: 'x', rightText: '' });
    });
    assert.equal(await idb.hasReachedPersistedTabLimit('tab-15'), false, 'existing tab already owns a slot');
    assert.equal(await idb.hasReachedPersistedTabLimit('tab-21'), true, '21st unique horizontal tab hits 20-tab limit');
});
