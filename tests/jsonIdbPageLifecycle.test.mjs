import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { transform } from 'esbuild';

const { code } = await transform(await readFile('src/components/utils/storage/idb.ts', 'utf8'), { loader: 'ts', format: 'cjs' });
const turn = () => new Promise(resolve => setImmediate(resolve));
const operationCases = [
    ['open', api => api.openJsonToolDb()],
    ['get', api => api.idbGet('archivesByTab', 'tab')],
    ['count', api => api.idbCount('archivesByTab')],
    ['getAll', api => api.idbGetAll('archivesByTab')],
    ['getAllKeys', api => api.idbGetAllKeys('archivesByTab')],
    ['put', api => api.idbPut('archivesByTab', { tabId: 'tab', archives: ['new'] })],
    ['delete', api => api.idbDelete('archivesByTab', 'tab')],
];

function fixture() {
    const requests = [], transactions = [];
    const records = new Map([['tab', { tabId: 'tab', archives: ['preserved'] }]]);
    const createDb = () => ({
        closed: 0,
        createdStores: [],
        objectStoreNames: { contains: name => ['archivesByTab', 'archiveContents', 'diffDraftByTab', 'tabHeartbeats'].includes(name) },
        close() { this.closed++; },
        createObjectStore(name) { this.createdStores.push(name); },
        transaction(name, mode) {
            assert.equal(this.closed, 0, 'no operation may use a closed connection');
            const changes = [];
            const tx = { name, mode, request: {}, commit() { changes.forEach(apply => apply()); this.oncomplete?.(); } };
            tx.objectStore = () => ({
                get(key) { tx.request.result = records.get(key); return tx.request; },
                count() { tx.request.result = records.size; return tx.request; },
                getAll() { tx.request.result = [...records.values()]; return tx.request; },
                getAllKeys() { tx.request.result = [...records.keys()]; return tx.request; },
                put(value) { changes.push(() => records.set(value.tabId, value)); return tx.request; },
                delete(key) { changes.push(() => records.delete(key)); return tx.request; },
            });
            transactions.push(tx);
            return tx;
        },
    });
    const indexedDB = {
        open(name, version) {
            assert.equal(name, 'json-tool-db');
            assert.equal(version, 3, 'page lifecycle must not upgrade the schema');
            const request = { result: createDb() };
            requests.push(request);
            return request;
        },
        deleteDatabase() { assert.fail('page lifecycle must never delete user data'); },
    };
    const module = { exports: {} };
    runInNewContext(code, { module, exports: module.exports, window: {}, indexedDB });
    return { api: module.exports, requests, transactions, records };
}

async function connect(f) {
    const opening = f.api.openJsonToolDb();
    const request = f.requests.at(-1);
    request.onsuccess();
    assert.equal(await opening, request.result);
    return request.result;
}

test('suspended IDB rejects every operation without opening, and resume stays lazy', async () => {
    const f = fixture();
    f.api.suspendJsonToolDb();
    f.api.suspendJsonToolDb();
    for (const [name, operation] of operationCases) {
        await assert.rejects(operation(f.api), { name: 'AbortError' }, name);
    }
    assert.equal(f.requests.length, 0);
    assert.equal(f.transactions.length, 0);
    assert.deepEqual(f.records.get('tab').archives, ['preserved']);
    f.api.resumeJsonToolDb();
    f.api.resumeJsonToolDb();
    assert.equal(f.requests.length, 0);
    await connect(f);
    const read = f.api.idbGet('archivesByTab', 'tab');
    await turn();
    f.transactions[0].request.onsuccess();
    assert.deepEqual((await read).archives, ['preserved']);
});

test('suspend closes once; resume opens a fresh singleton and ignores the old close event', async () => {
    const f = fixture();
    const old = await connect(f);
    f.api.suspendJsonToolDb();
    f.api.suspendJsonToolDb();
    assert.equal(old.closed, 1);
    f.api.resumeJsonToolDb();
    assert.equal(f.requests.length, 1);
    const fresh = await connect(f);
    assert.notEqual(fresh, old);
    old.onclose();
    assert.equal(await f.api.openJsonToolDb(), fresh);
    assert.equal(f.requests.length, 2);
    assert.deepEqual(f.records.get('tab').archives, ['preserved']);
});

test('pending opens reject immediately and their late success cannot replace the resumed connection', async () => {
    const f = fixture();
    const pending = f.api.openJsonToolDb();
    const rejected = assert.rejects(pending, { name: 'AbortError' });
    const oldRequest = f.requests[0];
    f.api.suspendJsonToolDb();
    f.api.resumeJsonToolDb();
    const next = f.api.openJsonToolDb();
    const newRequest = f.requests[1];
    newRequest.onsuccess();
    await rejected;
    assert.equal(await next, newRequest.result);
    oldRequest.onsuccess();
    assert.equal(oldRequest.result.closed, 1);
    assert.equal(newRequest.result.closed, 0);
    assert.equal(await f.api.openJsonToolDb(), newRequest.result);
    assert.equal(f.requests.length, 2);
});

test('a suspended pending open aborts a late upgrade without creating stores', async () => {
    const f = fixture();
    const opening = f.api.openJsonToolDb();
    const rejected = assert.rejects(opening, { name: 'AbortError' });
    const request = f.requests[0];
    let aborted = 0;
    request.transaction = { abort() { aborted++; } };
    request.result.objectStoreNames.contains = () => false;
    f.api.suspendJsonToolDb();
    request.onupgradeneeded();
    assert.equal(aborted, 1);
    assert.deepEqual(request.result.createdStores, []);
    request.onsuccess();
    await rejected;
    assert.equal(request.result.closed, 1);
    assert.equal(f.requests.length, 1);
});

test('all operations waiting for one pending open reject without starting transactions', async () => {
    const f = fixture();
    const rejected = operationCases.map(([name, operation]) => assert.rejects(operation(f.api), { name: 'AbortError' }, name));
    assert.equal(f.requests.length, 1);
    f.api.suspendJsonToolDb();
    await Promise.all(rejected);
    assert.equal(f.transactions.length, 0);
    f.requests[0].onsuccess();
    assert.equal(f.requests[0].result.closed, 1);
});

test('a quick suspend/resume invalidates operation continuations waiting on a previously open connection', async () => {
    const f = fixture();
    await connect(f);
    const rejected = operationCases.filter(([name]) => name !== 'open').map(([name, operation]) =>
        assert.rejects(operation(f.api), { name: 'AbortError' }, name));
    f.api.suspendJsonToolDb();
    f.api.resumeJsonToolDb();
    await Promise.all(rejected);
    assert.equal(f.transactions.length, 0);
    assert.equal(f.requests.length, 1, 'stale operations must not reopen the database');
    await connect(f);
    assert.equal(f.requests.length, 2);
});

test('suspend lets an already-started write commit and preserves the transaction success contract', async () => {
    const f = fixture();
    const db = await connect(f);
    let saved = false;
    const pending = f.api.idbPut('archivesByTab', { tabId: 'tab', archives: ['saved before leaving'] }).then(() => { saved = true; });
    await turn();
    const tx = f.transactions[0];
    tx.request.onsuccess?.();
    f.api.suspendJsonToolDb();
    assert.equal(db.closed, 1);
    assert.equal(saved, false, 'request success is not transaction commit');
    assert.deepEqual(f.records.get('tab').archives, ['preserved']);
    tx.commit();
    await pending;
    assert.equal(saved, true);
    assert.deepEqual(f.records.get('tab').archives, ['saved before leaving']);
    assert.equal(f.requests.length, 1);
});

test('suspend does not turn an already-started transaction failure into success', async () => {
    const f = fixture();
    await connect(f);
    const pending = f.api.idbPut('archivesByTab', { tabId: 'tab', archives: ['must not commit'] });
    const rejected = assert.rejects(pending, /disk quota/);
    await turn();
    f.api.suspendJsonToolDb();
    const tx = f.transactions[0];
    tx.error = new Error('disk quota');
    tx.onabort();
    await rejected;
    assert.deepEqual(f.records.get('tab').archives, ['preserved']);
});
