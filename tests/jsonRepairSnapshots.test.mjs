import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';

import { deleteRepairSnapshot, loadRepairSnapshot, MAX_REPAIR_SNAPSHOTS, pruneExpiredRepairSnapshots, saveRepairSnapshot } from '../src/components/utils/repair/repairSnapshots.ts';

function useSnapshotEnvironment(t, cryptoApi) {
    const records = new Map();
    const calls = { opened: 0, closed: 0 };
    const request = (result) => {
        const req = { result };
        queueMicrotask(() => req.onsuccess?.());
        return req;
    };
    const db = {
        transaction() {
            const tx = {
                objectStore: () => ({
                    index: () => ({ openKeyCursor: () => request(null) }),
                    put(record) {
                        records.set(record.id, record);
                        queueMicrotask(() => tx.oncomplete?.());
                    },
                    get: (id) => request(records.get(id)),
                }),
            };
            return tx;
        },
        close() { calls.closed++; },
    };
    const globals = {
        crypto: cryptoApi,
        indexedDB: { open() { calls.opened++; return request(db); } },
        IDBKeyRange: { upperBound: (value) => value },
    };
    for (const [key, value] of Object.entries(globals)) {
        const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
        t.after(() => {
            if (descriptor) Object.defineProperty(globalThis, key, descriptor);
            else delete globalThis[key];
        });
        Object.defineProperty(globalThis, key, { configurable: true, value });
    }
    return { records, calls };
}

const original = '{"payload":"{\\"ok\\":true}" "stats":{"count":1}}';
const repaired = '{"payload":"{\\"ok\\":true}","stats":{"count":1}}';
const formatted = '{\n  "payload": "{\\"ok\\":true}",\n  "stats": { "count": 1 }\n}';

test('repair comparisons retain native UUIDs and round-trip original, repaired and formatted text', async t => {
    const id = '00112233-4455-4677-8899-aabbccddeeff';
    const env = useSnapshotEnvironment(t, {
        randomUUID() { return id; },
        getRandomValues() { assert.fail('native UUID environments should keep their existing path'); },
    });
    assert.equal(await saveRepairSnapshot(original, repaired, formatted), id);
    assert.deepEqual(await loadRepairSnapshot(id, 'repair'), { original, result: repaired });
    assert.deepEqual(await loadRepairSnapshot(id, 'formatted'), { original, result: formatted });
    assert.equal(env.records.size, 1);
    assert.equal(env.calls.opened, env.calls.closed);
});

test('HTTP LAN environments without randomUUID can save and reopen independent repair comparisons', async t => {
    let randomCalls = 0;
    const env = useSnapshotEnvironment(t, {
        getRandomValues(bytes) { randomCalls++; return webcrypto.getRandomValues(bytes); },
    });
    const first = await saveRepairSnapshot(original, repaired, formatted);
    const second = await saveRepairSnapshot('other input', 'other repair', 'other format');
    assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.notEqual(first, second);
    assert.equal(randomCalls, 2);
    assert.equal(env.records.size, 2);
    assert.deepEqual(await loadRepairSnapshot(first, 'repair'), { original, result: repaired });
    assert.deepEqual(await loadRepairSnapshot(second, 'formatted'), { original: 'other input', result: 'other format' });
    assert.equal(env.calls.opened, env.calls.closed);
});

test('an ID generation failure does not leave an opened comparison database', async t => {
    const env = useSnapshotEnvironment(t, {
        getRandomValues() { throw new Error('random source unavailable'); },
    });
    await assert.rejects(saveRepairSnapshot(original, repaired, formatted), /random source unavailable/);
    assert.equal(env.calls.opened, 0);
    assert.equal(env.records.size, 0);
});

function useCursorSnapshotEnvironment(t, dbNames = ['json-tool-repair-comparisons']) {
    const records = new Map();
    const deletedKeys = [];
    const calls = { opened: 0, closed: 0 };
    const req = (result) => {
        const r = { result };
        queueMicrotask(() => r.onsuccess?.());
        return r;
    };
    const db = {
        transaction() {
            const tx = {
                objectStore: () => ({
                    index: () => ({
                        openKeyCursor() {
                            const entries = Array.from(records.values())
                                .sort((a, b) => a.createdAt - b.createdAt)
                                .map(v => ({ key: v.createdAt, primaryKey: v.id }));
                            let pos = 0;
                            const cursorReq = { result: null };
                            const emitNext = () => {
                                if (pos < entries.length) {
                                    const current = entries[pos++];
                                    cursorReq.result = {
                                        key: current.key,
                                        primaryKey: current.primaryKey,
                                        continue: () => queueMicrotask(emitNext),
                                    };
                                } else {
                                    cursorReq.result = null;
                                    queueMicrotask(() => tx.oncomplete?.());
                                }
                                cursorReq.onsuccess?.();
                            };
                            queueMicrotask(emitNext);
                            return cursorReq;
                        },
                    }),
                    delete(id) {
                        deletedKeys.push(id);
                        records.delete(id);
                        queueMicrotask(() => tx.oncomplete?.());
                    },
                    put(record) {
                        records.set(record.id, record);
                        queueMicrotask(() => tx.oncomplete?.());
                    },
                    get: (id) => req(records.get(id)),
                }),
            };
            return tx;
        },
        close() { calls.closed++; },
    };
    const prevIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    t.after(() => {
        if (prevIdb) Object.defineProperty(globalThis, 'indexedDB', prevIdb);
        else delete globalThis.indexedDB;
    });
    Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        value: {
            databases: async () => dbNames.map(name => ({ name, version: 1 })),
            open: () => { calls.opened++; return req(db); },
        },
    });
    return { records, deletedKeys, calls };
}

test('saveRepairSnapshot caps stored records at MAX_REPAIR_SNAPSHOTS and delete/prune clean transient data', async t => {
    const env = useCursorSnapshotEnvironment(t);
    const createdIds = [];
    for (let i = 0; i < 7; i++) {
        createdIds.push(await saveRepairSnapshot(`{"i":${i}`, `{"i":${i}}`, `{\n  "i": ${i}\n}`));
    }
    assert.equal(env.records.size, MAX_REPAIR_SNAPSHOTS);
    assert.deepEqual(env.deletedKeys.slice(0, 2), createdIds.slice(0, 2));

    await deleteRepairSnapshot(createdIds[6]);
    assert.equal(env.records.has(createdIds[6]), false);
    assert.equal(env.records.size, 4);

    // Inject an expired (> 10 min) entry and verify prune removes only expired records.
    const expiredId = 'expired-repair-id';
    env.records.set(expiredId, {
        id: expiredId,
        createdAt: Date.now() - 11 * 60 * 1000,
        original: new Blob(['{']),
        repaired: new Blob(['{}']),
        formatted: new Blob(['{}']),
    });
    await pruneExpiredRepairSnapshots();
    assert.equal(env.records.has(expiredId), false);
    assert.equal(env.records.size, 4);
    assert.equal(env.calls.opened, env.calls.closed);
});

test('deleteRepairSnapshot and pruneExpiredRepairSnapshots skip opening non-existent database', async t => {
    const env = useCursorSnapshotEnvironment(t, []);
    await deleteRepairSnapshot('missing-id');
    await pruneExpiredRepairSnapshots();
    assert.equal(env.calls.opened, 0);
});
