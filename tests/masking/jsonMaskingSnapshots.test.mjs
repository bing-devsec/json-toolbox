import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { transform } from 'esbuild';

import { createLatestOperationGuard } from '../../src/utils/asyncOperationGuard.ts';
import { deleteMaskingSnapshot, loadMaskingSnapshot, pruneExpiredMaskingSnapshots, saveMaskingSnapshot } from '../../src/utils/masking/maskingSnapshots.ts';
import { captureEditorSnapshot } from '../../src/utils/monaco/editorSnapshot.ts';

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

const original = '{\n  "phone": "13800138000",\n  "name": "Alice"\n}';
const masked = '{\n  "phone": "138****8000",\n  "name": "Alice"\n}';

test('masking comparisons retain native UUIDs and round-trip original and masked text', async t => {
    const id = '00112233-4455-4677-8899-aabbccddeeff';
    const env = useSnapshotEnvironment(t, {
        randomUUID() { return id; },
        getRandomValues() { assert.fail('native UUID environments should keep their existing path'); },
    });
    assert.equal(await saveMaskingSnapshot(original, masked), id);
    assert.deepEqual(await loadMaskingSnapshot(id), { original, result: masked });
    assert.equal(env.records.size, 1);
    assert.equal(env.calls.opened, env.calls.closed);
});

test('HTTP LAN environments without randomUUID can save and reopen independent masking comparisons', async t => {
    let randomCalls = 0;
    const env = useSnapshotEnvironment(t, {
        getRandomValues(bytes) { randomCalls++; return webcrypto.getRandomValues(bytes); },
    });
    const first = await saveMaskingSnapshot(original, masked);
    const second = await saveMaskingSnapshot('{"a":"1"}', '{"a":"***"}');
    assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.notEqual(first, second);
    assert.equal(randomCalls, 2);
    assert.equal(env.records.size, 2);
    assert.deepEqual(await loadMaskingSnapshot(first), { original, result: masked });
    assert.deepEqual(await loadMaskingSnapshot(second), { original: '{"a":"1"}', result: '{"a":"***"}' });
    assert.equal(env.calls.opened, env.calls.closed);
});

test('a masking ID generation failure does not leave an opened comparison database', async t => {
    const env = useSnapshotEnvironment(t, {
        getRandomValues() { throw new Error('random source unavailable'); },
    });
    await assert.rejects(saveMaskingSnapshot(original, masked), /random source unavailable/);
    assert.equal(env.calls.opened, 0);
    assert.equal(env.records.size, 0);
});

const workbenchSource = readFileSync('src/components/workbench/useWorkbenchMaskingAndExport.ts', 'utf8');
const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
};
const tick = () => new Promise(resolve => setImmediate(resolve));

async function createMaskingApplyHandler(context) {
    const start = workbenchSource.indexOf('const maskingApplyGuard =');
    const endMatch = workbenchSource.slice(start).match(/\n\s*\/\/ 获取输入编辑器内容/);
    const end = start + endMatch.index;
    const slice = workbenchSource
        .slice(start, end)
        .replace("import('../../utils/masking/maskingSnapshots')", 'loadMaskingSnapshots()');
    const { code } = await transform(`${slice}\nglobalThis.handler = handleDataMaskingApply;`, { loader: 'ts' });
    const sandbox = { Error, Promise, createLatestOperationGuard, ...context };
    sandbox.runtime = sandbox;
    runInNewContext(code, sandbox);
    return sandbox.handler;
}

function createApplyContext(overrides = {}) {
    const inputModel = { version: 1, disposed: false, getVersionId() { return this.version; }, isDisposed() { return this.disposed; } };
    const outputModel = { version: 1, disposed: false, getVersionId() { return this.version; }, isDisposed() { return this.disposed; } };
    const inputWrites = [];
    const outputWrites = [];
    const successes = [];
    const errors = [];
    const confirmCalls = [];
    const savedSnapshots = [];
    const openedComparisons = [];
    const deletedComparisons = [];
    const ctx = {
        inputModel,
        outputModel,
        inputWrites,
        outputWrites,
        successes,
        errors,
        confirmCalls,
        savedSnapshots,
        openedComparisons,
        deletedComparisons,
        inputEditor: {
            getModel: () => ctx.inputModel,
            setValue: v => inputWrites.push(v),
        },
        outputEditor: {
            getModel: () => ctx.outputModel,
        },
        captureEditorSnapshot,
        isTabPageClosing: { value: false },
        ensureProcessingFeatureAvailable: () => true,
        setInputEditorValue: text => inputWrites.push(text),
        writeProcessingResultToOutput: (text, kind) => {
            outputWrites.push([text, kind]);
            ctx.outputModel.version++;
            return true;
        },
        showMessageSuccess: msg => successes.push(msg),
        showMessageError: msg => errors.push(msg),
        getJsonToolOverlayTarget: () => ({}),
        getErrorMessage: err => (err instanceof Error ? err.message : String(err)),
        allowPopup: true,
        openMaskingComparisonById: id => {
            openedComparisons.push(id);
            return ctx.allowPopup;
        },
        deleteMaskingComparisonById: id => {
            deletedComparisons.push(id);
        },
        loadMaskingSnapshots: async () => ({
            saveMaskingSnapshot: async (orig, res) => {
                savedSnapshots.push([orig, res]);
                return 'mask-diff-id';
            },
        }),
        loadJsonToolMessageBox: async () => ({
            confirm: (...args) => {
                confirmCalls.push(args);
                return Promise.resolve();
            },
        }),
        settingsTxt: {
            value: new Proxy({}, {
                get: (_target, key) => (
                    key.startsWith('msg') || key === 'maskingSuccessPrompt'
                        ? (...args) => [key, ...args].join(':')
                        : key
                ),
            }),
        },
        ...overrides,
    };
    return ctx;
}

test('masking output goes to preview without altering input and prompts for Diff when maskedCount > 0', async () => {
    const ctx = createApplyContext();
    const run = await createMaskingApplyHandler(ctx);
    await run(masked, { originalJson: original, maskedCount: 2 });

    assert.deepEqual(ctx.inputWrites, []);
    assert.deepEqual(ctx.outputWrites, [[masked, 'json']]);
    assert.deepEqual(ctx.savedSnapshots, [[original, masked]]);
    assert.deepEqual(ctx.successes, []);
    assert.deepEqual(ctx.errors, []);
    assert.equal(ctx.confirmCalls.length, 1);

    const [message, title, options] = ctx.confirmCalls[0];
    assert.equal(message, 'maskingSuccessPrompt:2');
    assert.equal(title, 'maskingSuccessTitle');
    assert.equal(options.confirmButtonText, 'maskingViewDiff');
    assert.equal(options.cancelButtonText, 'maskingSkip');
    assert.equal(options.closeOnClickModal, false);
    assert.equal(options.customClass, 'json-repair-success-dialog');
    assert.equal(options.modalClass, 'json-repair-success-overlay');

    let closedCount = 0;
    options.beforeClose('confirm', null, () => { closedCount++; });
    assert.deepEqual(ctx.openedComparisons, ['mask-diff-id']);
    assert.deepEqual(ctx.deletedComparisons, []);
    assert.equal(closedCount, 1);

    ctx.allowPopup = false;
    options.beforeClose('confirm', null, () => { closedCount++; });
    assert.equal(closedCount, 1, 'blocked popup should keep the Diff prompt and snapshot for retry');
    assert.deepEqual(ctx.deletedComparisons, []);

    options.beforeClose('cancel', null, () => { closedCount++; });
    assert.equal(closedCount, 2);
    assert.deepEqual(ctx.deletedComparisons, ['mask-diff-id']);
});

test('masking with zero masked fields writes preview and shows count toast without Diff prompt', async () => {
    const ctx = createApplyContext();
    const run = await createMaskingApplyHandler(ctx);
    await run(original, { originalJson: original, maskedCount: 0 });

    assert.deepEqual(ctx.inputWrites, []);
    assert.deepEqual(ctx.outputWrites, [[original, 'json']]);
    assert.deepEqual(ctx.savedSnapshots, []);
    assert.equal(ctx.confirmCalls.length, 0);
    assert.deepEqual(ctx.successes, ['msgMaskingSuccess:0']);
});

test('masking Diff prompt is suppressed if editors change, tab closes, or a newer masking runs', async () => {
    for (const invalidation of ['input-edit', 'output-edit', 'close', 'superseded']) {
        const snapshotLoader = deferred();
        const ctx = createApplyContext({
            loadMaskingSnapshots: () => snapshotLoader.promise,
        });
        const run = await createMaskingApplyHandler(ctx);
        const first = run(masked, { originalJson: original, maskedCount: 1 });
        await tick();

        if (invalidation === 'input-edit') ctx.inputModel.version++;
        else if (invalidation === 'output-edit') ctx.outputModel.version++;
        else if (invalidation === 'close') ctx.isTabPageClosing.value = true;
        else {
            const next = run(original, { originalJson: original, maskedCount: 0 });
            await next;
        }

        snapshotLoader.resolve({
            saveMaskingSnapshot: async () => assert.fail('stale masking run must not save a snapshot'),
        });
        await first;
        assert.equal(ctx.confirmCalls.length, 0, invalidation);
        assert.deepEqual(ctx.errors, [], invalidation);
    }
});

test('masking falls back to success toast when snapshot persistence or message box loading fails', async () => {
    const ctx = createApplyContext({
        loadMaskingSnapshots: async () => ({
            saveMaskingSnapshot: async () => { throw new Error('storage full'); },
        }),
    });
    const run = await createMaskingApplyHandler(ctx);
    await run(masked, { originalJson: original, maskedCount: 3 });

    assert.deepEqual(ctx.outputWrites, [[masked, 'json']]);
    assert.equal(ctx.confirmCalls.length, 0);
    assert.deepEqual(ctx.successes, ['msgMaskingSuccess:3']);
    assert.deepEqual(ctx.errors, []);
});

test('handleDataMaskingApply reuses pre-saved Worker comparisonId without double-writing IndexedDB', async () => {
    let localSaveCalls = 0;
    const ctx = createApplyContext({
        loadMaskingSnapshots: async () => ({
            saveMaskingSnapshot: async () => {
                localSaveCalls++;
                return 'unexpected-local-id';
            },
        }),
    });
    const run = await createMaskingApplyHandler(ctx);
    await run(masked, { originalJson: '', maskedCount: 2, comparisonId: 'worker-saved-id' });

    assert.equal(localSaveCalls, 0);
    assert.equal(ctx.confirmCalls.length, 1);
    const [, , options] = ctx.confirmCalls[0];
    options.beforeClose('confirm', null, () => {});
    assert.deepEqual(ctx.openedComparisons, ['worker-saved-id']);
});

test('saveMaskingSnapshot prunes snapshots beyond MAX_MASKING_SNAPSHOTS (5)', async t => {
    const records = new Map();
    const deletedKeys = [];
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
        close() {},
    };
    const prevIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    t.after(() => {
        if (prevIdb) Object.defineProperty(globalThis, 'indexedDB', prevIdb);
        else delete globalThis.indexedDB;
    });
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: { open: () => req(db) } });

    const createdIds = [];
    for (let i = 0; i < 7; i++) {
        createdIds.push(await saveMaskingSnapshot(`{"i":${i}}`, `{"i":"*"}`));
    }
    assert.equal(records.size, 5);
    assert.deepEqual(deletedKeys, createdIds.slice(0, 2));
});

test('stale pre-saved Worker masking snapshot is deleted when invalidated before prompt', async () => {
    const loader = deferred();
    const ctx = createApplyContext({
        loadJsonToolMessageBox: () => loader.promise,
    });
    const run = await createMaskingApplyHandler(ctx);
    const pending = run(masked, { originalJson: '', maskedCount: 2, comparisonId: 'stale-worker-id' });
    await tick();
    ctx.inputModel.version++;
    loader.resolve({ confirm: () => assert.fail('stale prompt should not open') });
    await pending;
    assert.deepEqual(ctx.deletedComparisons, ['stale-worker-id']);
});

test('deleteMaskingSnapshot and pruneExpiredMaskingSnapshots remove transient records and skip empty DB', async t => {
    const records = new Map();
    let opened = 0;
    let closed = 0;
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
                        records.delete(id);
                        queueMicrotask(() => tx.oncomplete?.());
                    },
                }),
            };
            return tx;
        },
        close() { closed++; },
    };
    const prevIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    t.after(() => {
        if (prevIdb) Object.defineProperty(globalThis, 'indexedDB', prevIdb);
        else delete globalThis.indexedDB;
    });
    let listed = [];
    Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        value: {
            databases: async () => listed,
            open: () => { opened++; return req(db); },
        },
    });

    await deleteMaskingSnapshot('missing');
    await pruneExpiredMaskingSnapshots();
    assert.equal(opened, 0);

    listed = [{ name: 'json-tool-masking-comparisons', version: 1 }];
    records.set('expired', { id: 'expired', createdAt: Date.now() - 11 * 60 * 1000 });
    records.set('fresh-1', { id: 'fresh-1', createdAt: Date.now() });
    records.set('fresh-2', { id: 'fresh-2', createdAt: Date.now() });
    await pruneExpiredMaskingSnapshots();
    assert.equal(records.has('expired'), false);
    assert.equal(records.has('fresh-1'), true);
    await deleteMaskingSnapshot('fresh-1');
    assert.equal(records.has('fresh-1'), false);
    assert.equal(records.has('fresh-2'), true);
    assert.equal(opened, closed);
});
