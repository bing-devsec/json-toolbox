import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';

import { formatWholeStorageSize } from '../src/components/utils/byteUtils.ts';

const { outputFiles } = await build({
    entryPoints: ['src/components/composables/useJsonArchives.ts'],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    plugins: [{
        name: 'boundaries',
        setup(b) {
            b.onResolve({ filter: /^(vue|@\/utils\/jsonToolMessage)$|\/utils\/storage\/idb$/ }, args => ({ path: args.path, namespace: 'mock' }));
            b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
                contents: [
                    'export const computed = fn => ({ get value() { return fn(); } });',
                    'export const ref = v => ({ value: v });',
                    'export const watch = (s, c, o) => { watches.push([s, c, o]); };',
                    'export const onBeforeUnmount = f => unmounts.push(f);',
                    'export const nextTick = f => Promise.resolve().then(f);',
                    "export const IDB_STORE_ARCHIVES = 'archivesByTab';",
                    "export const IDB_STORE_ARCHIVE_CONTENTS = 'archiveContents';",
                    'export const MAX_PERSISTED_TAB_COUNT = 20;',
                    "export const PERSISTED_TAB_LIMIT_ERROR_NAME = 'PersistedTabLimitError';",
                    'export const createPersistedTabLimitError = (max = 20) => Object.assign(Error(`Persisted tab limit reached (${max})`), { name: PERSISTED_TAB_LIMIT_ERROR_NAME });',
                    'export const hasReachedPersistedTabLimit = (...a) => checkTabLimit(...a);',
                    'export const makeArchiveContentKey = (tabId, id) => encodeURIComponent(tabId) + ":" + encodeURIComponent(id);',
                    'export const idbGet = (...a) => get(...a);',
                    'export const idbPut = (...a) => put(...a);',
                    'export const idbDelete = (...a) => del(...a);',
                    'export const idbRunReadwriteTransaction = (...a) => runTx(...a);',
                    'export const showMessageError = e => errors.push(e);',
                ].join('\n'),
                loader: 'js',
            }));
        },
    }],
});

const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const tick = () => new Promise(resolve => setImmediate(resolve));

function createFakeEventTarget() {
    const listeners = new Map();
    return {
        listeners,
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type).add(fn);
        },
        removeEventListener(type, fn) {
            listeners.get(type)?.delete(fn);
        },
        dispatch(type, event = {}) {
            for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
        },
    };
}

function createFakeSessionStorage() {
    const data = new Map();
    return {
        data,
        getItem(k) { return data.has(k) ? data.get(k) : null; },
        setItem(k, v) { data.set(k, String(v)); },
        removeItem(k) { data.delete(k); },
    };
}

function setup(opts = {}) {
    const reads = [], writes = [], deletes = [], txs = [], errors = [], unmounts = [], watches = [], persistenceEvents = [];
    const sessionStorage = opts.sessionStorage ?? createFakeSessionStorage();
    const windowTarget = Object.assign(createFakeEventTarget(), { sessionStorage });
    let tabLimitReached = opts.tabLimitReached ?? false;
    const docTarget = createFakeEventTarget();
    const document = {
        body: { style: {} },
        createElement: () => ({ getContext: () => null }),
        addEventListener: (...a) => docTarget.addEventListener(...a),
        removeEventListener: (...a) => docTarget.removeEventListener(...a),
        dispatch: (...a) => docTarget.dispatch(...a),
        listeners: docTarget.listeners,
    };
    const module = { exports: {} };
    runInNewContext(outputFiles[0].text, {
        module,
        exports: module.exports,
        window: windowTarget,
        document,
        errors,
        unmounts,
        watches,
        checkTabLimit: async () => tabLimitReached,
        get: (store, key) => { const d = deferred(); reads.push({ ...d, store, key }); return d.promise; },
        put: (store, value) => { const d = deferred(); writes.push({ ...d, store, value }); return d.promise; },
        del: (store, key) => { const d = deferred(); deletes.push({ ...d, store, key }); return d.promise; },
        runTx: (stores, op) => {
            const ops = { puts: [], deletes: [] };
            const tx = {
                objectStore(name) {
                    return {
                        put(val) { ops.puts.push({ store: name, val }); },
                        delete(key) { ops.deletes.push({ store: name, key }); },
                    };
                },
            };
            op(tx);
            const d = deferred();
            txs.push({ ...d, stores, ops });
            return d.promise;
        },
    });
    const tabId = { value: 'one' };
    const api = module.exports.useJsonArchives({
        tabId,
        settingsTxt: { value: { msgArchiveLoadFail: String, msgArchiveSaveFail: String, msgArchiveTabLimit: m => `tab-limit:${m}`, msgArchiveStorageError: 'storage-error', archiveUsedSize: String } },
        updateEditorLayouts() {},
        onPersistenceChange: hasData => persistenceEvents.push(hasData),
    });
    return { api, tabId, reads, writes, deletes, txs, errors, unmounts, watches, persistenceEvents, windowTarget, document, sessionStorage, setTabLimitReached: v => { tabLimitReached = v; } };
}

const item = id => ({ id, name: id, size: 2 });

test('archive loads ignore old tabs, superseded reads and disposed completions', async () => {
    for (const mode of ['tab', 'newer', 'dispose']) {
        const c = setup();
        const first = c.api.loadArchives();
        if (mode === 'tab') {
            c.tabId.value = 'two';
            c.watches[0]?.[1]?.();
        }
        if (mode === 'newer') {
            const second = c.api.loadArchives();
            c.reads[1].resolve({ archives: [item('new')] });
            await second;
        }
        if (mode === 'dispose') c.unmounts.forEach(f => f());
        c.reads[0].resolve({ archives: [item('old')] });
        await first;
        assert.notEqual(c.api.archives.value[0]?.id, 'old', mode);
    }
});

test('failed archive move never removes a concurrent insertion or resurrects removed object', async () => {
    for (const removed of [false, true]) {
        const c = setup(), a = item('a'), b = item('b'), d = item('d'), n = item('new');
        c.api.archives.value = [a, b, d];
        c.api.draggingArchiveId.value = 'a';
        c.api.dropIndicatorIndex.value = 3;
        const pending = c.api.onArchiveListDrop({ preventDefault() {}, clientY: 0 });
        c.api.archives.value.unshift(n);
        if (removed) c.api.archives.value.splice(c.api.archives.value.indexOf(a), 1);
        await tick();
        c.writes[0].reject(Error('storage'));
        await pending;
        assert(c.api.archives.value.includes(n));
        assert.equal(c.api.archives.value.includes(a), !removed);
    }
});

test('archive move preserves successful order, restores original order on failure, and skips no-op same-slot drops', async () => {
    for (const success of [false, true]) {
        const c = setup(), a = item('a'), b = item('b'), d = item('d');
        c.api.archives.value = [a, b, d];
        c.api.draggingArchiveId.value = 'a';
        c.api.dropIndicatorIndex.value = 3;
        const pending = c.api.onArchiveListDrop({ preventDefault() {}, clientY: 0 });
        await tick();
        assert.equal(c.api.draggingArchiveId.value, null, 'drop resets drag state synchronously');
        if (success) c.writes[0].resolve();
        else c.writes[0].reject(Error('storage'));
        await pending;
        assert.deepEqual(c.api.archives.value.map(x => x.id), success ? ['b', 'd', 'a'] : ['a', 'b', 'd']);
    }

    // Dropping right above or below itself is a no-op and must issue 0 IDB writes.
    const cNoop = setup();
    cNoop.api.archives.value = [item('a'), item('b'), item('d')];
    for (const indicator of [0, 1]) {
        cNoop.api.draggingArchiveId.value = 'a';
        cNoop.api.dropIndicatorIndex.value = indicator;
        await cNoop.api.onArchiveListDrop({ preventDefault() {}, clientY: 0 });
    }
    assert.equal(cNoop.writes.length, 0);
});

test('older failed move cannot undo a later move or mutate another tab', async () => {
    for (const mode of ['move', 'tab']) {
        const c = setup();
        c.api.archives.value = [item('a'), item('b'), item('d')];
        c.api.draggingArchiveId.value = 'a';
        c.api.dropIndicatorIndex.value = 3;
        const first = c.api.onArchiveListDrop({ preventDefault() {}, clientY: 0 });
        await tick();
        let second;
        if (mode === 'move') {
            c.api.draggingArchiveId.value = 'b';
            c.api.dropIndicatorIndex.value = 3;
            second = c.api.onArchiveListDrop({ preventDefault() {}, clientY: 0 });
        } else {
            c.tabId.value = 'two';
            c.watches[0]?.[1]?.();
        }
        const expected = [...c.api.archives.value];
        c.writes[0].reject(Error('storage'));
        await first;
        assert.deepEqual(c.api.archives.value, expected);
        if (second) {
            await tick();
            c.writes[1]?.resolve();
            await second;
        }
    }
});

test('bfcache recovery saves the loaded archive snapshot without reading reclaimed storage', async () => {
    const c = setup();
    const load = c.api.loadArchives();
    c.reads[0].resolve({ archives: [item('kept')], version: 2 });
    await load;
    await c.api.loadArchives(true);
    assert.equal(c.reads.length, 1);
    const save = c.api.saveArchives(true);
    await tick();
    assert.equal(c.api.archives.value[0].id, 'kept');
    c.writes[0].resolve();
    assert.equal(await save, true);
});

test('an interrupted initial archive read cannot clear memory or persist an unread empty snapshot', async () => {
    const c = setup();
    const load = c.api.loadArchives();
    c.reads[0].reject(Object.assign(Error('suspended'), { name: 'AbortError' }));
    await load;
    assert.deepEqual(c.errors, []);
    assert.equal(await c.api.saveArchives(true), false);
    assert.equal(c.writes.length, 0);
    const retry = c.api.loadArchives(true);
    c.reads[1].resolve({ archives: [item('restored')], version: 2 });
    await retry;
    const save = c.api.saveArchives(true);
    await tick();
    c.writes[0].resolve();
    assert.equal(await save, true);
    assert.equal(c.api.archives.value[0].id, 'restored');
});

test('unavailable IndexedDB keeps one in-memory default tab cleanly and keeps background saves silent', async () => {
    const c = setup();
    const unavailable = Object.assign(Error('IndexedDB unavailable'), { name: 'IndexedDbUnavailableError' });
    assert.equal(c.api.archives.value.length, 1);
    assert.equal(c.api.hasPersistedArchives.value, false);

    const load = c.api.loadArchives();
    c.reads[0].reject(unavailable);
    await load;
    assert.equal(c.api.archives.value.length, 1);
    assert.equal(c.api.hasPersistedArchives.value, false);
    assert.equal(c.errors.length, 0);
    assert.equal(await c.api.saveArchives(true), true);
    assert.equal(c.writes.length, 0);

    c.api.archives.value.push(item('a1'));
    const bgSave = c.api.saveArchives(true);
    await tick();
    c.writes[0].reject(unavailable);
    assert.equal(await bgSave, false);
    assert.equal(c.errors.length, 0);
});

test('loadArchives reads metadata without triggering migration write transactions', async () => {
    const c = setup();
    const load = c.api.loadArchives();
    c.reads[0].resolve({
        tabId: 'one',
        version: 2,
        archives: [{ id: 'a1', name: '1', size: 11, content: '{"k":"val"}' }],
    });
    await load;
    assert.equal(c.txs.length, 0);
    assert.equal(c.writes.length, 0);
    assert.deepEqual(c.api.archives.value.map(x => ({ ...x })), [{ id: 'a1', name: '1', size: 11 }]);
    assert.equal('content' in c.api.archives.value[0], false);
});

test('serial write queue executes FIFO, prevents stale rollback from clobbering newer updates, and serves pending reads', async () => {
    const c = setup();
    const a1 = { id: 'a1', name: '2', size: 5 };
    const createP = c.api.createArchive(a1, '{"v":1}');
    // Appends below default tab '1' and serves pending content before commit.
    assert.equal(c.api.archives.value[1].id, 'a1');
    assert.equal(c.api.activeArchiveId.value, 'a1');
    assert.equal(await c.api.readArchiveContent('a1'), '{"v":1}');

    // Queue a rename + second content update while createArchive is still in flight.
    const renameFailP = c.api.renameArchive('a1', 'old-try');
    const renameWinP = c.api.renameArchive('a1', 'final-name');
    const refresh1P = c.api.updateArchiveContent('a1', '{"v":2}', 7);
    const refresh2P = c.api.updateArchiveContent('a1', '{"v":33}', 8);
    assert.equal(await c.api.readArchiveContent('a1'), '{"v":33}');

    // Nothing after createArchive starts until createArchive settles.
    assert.equal(c.txs.length, 1);
    assert.equal(c.writes.length, 0);
    c.txs[0].resolve();
    assert.equal(await createP, true);

    await tick();
    assert.equal(c.writes.length, 1);
    c.writes[0].reject(Error('rename 1 failed'));
    assert.equal(await renameFailP, false);
    // Versioned guard must NOT restore old '2' over 'final-name'.
    assert.equal(c.api.archives.value[1].name, 'final-name');

    await tick();
    c.writes[1].resolve();
    assert.equal(await renameWinP, true);

    await tick();
    assert.equal(c.txs.length, 2);
    c.txs[1].reject(Error('refresh 1 failed'));
    assert.equal(await refresh1P, false);
    // Versioned guard must NOT restore size 5 over size 8 from refresh2.
    assert.equal(c.api.archives.value[1].size, 8);
    assert.equal(await c.api.readArchiveContent('a1'), '{"v":33}');

    await tick();
    c.txs[2].resolve();
    assert.equal(await refresh2P, true);

    // Insert below target slot via insertIndex works properly.
    const dup = { id: 'a1-dup', name: 'final-name_copy', size: 0 };
    const dupP = c.api.createArchive(dup, '', 1);
    assert.equal(c.api.archives.value[1].id, 'a1-dup');
    await tick();
    c.txs[3].resolve();
    assert.equal(await dupP, true);

    // After settle, readArchiveContent falls back to IDB archiveContents store (and '' for empty tabs).
    const readP = c.api.readArchiveContent('a1');
    assert.equal(c.reads.at(-1).store, 'archiveContents');
    assert.equal(c.reads.at(-1).key, 'one:a1');
    c.reads.at(-1).resolve({ key: 'one:a1', content: '{"v":33}' });
    assert.equal(await readP, '{"v":33}');

    const emptyReadP = c.api.readArchiveContent('a1-dup');
    c.reads.at(-1).resolve(undefined);
    assert.equal(await emptyReadP, '');
});

test('deleteArchive rollback restores at neighbor position and handles press/resize edge boundaries cleanly', async () => {
    const c = setup();
    const a = item('a'), b = item('b'), d = item('d');
    c.api.archives.value = [a, b, d];

    const delP = c.api.deleteArchive('b');
    await tick();
    c.txs[0].reject(Error('disk'));
    assert.equal(await delP, false);
    assert.deepEqual(c.api.archives.value.map(x => x.id), ['a', 'b', 'd']);

    // Press without drag cleans up drag-ready state on mouseup.
    c.api.onArchivePressStart('b', { button: 0 });
    assert.equal(c.api.dragEnabledArchiveId.value, 'b');
    c.windowTarget.dispatch('mouseup');
    assert.equal(c.api.dragEnabledArchiveId.value, null);

    // Resize clamps maxWidth >= minWidth even with short names, ignores empty touches, and stops on touchcancel/blur.
    c.api.startArchiveResize({ touches: [] });
    assert.equal(c.api.isArchiveResizing.value, false);

    c.api.startArchiveResize({ clientX: 100, preventDefault() {}, stopPropagation() {} });
    assert.equal(c.api.isArchiveResizing.value, true);
    c.document.dispatch('touchcancel');
    assert.equal(c.api.isArchiveResizing.value, false);

    c.api.startArchiveResize({ clientX: 100, preventDefault() {}, stopPropagation() {} });
    assert.equal(c.api.isArchiveResizing.value, true);
    c.windowTarget.dispatch('blur');
    assert.equal(c.api.isArchiveResizing.value, false);
});

test('last remaining archive tab cannot be deleted and untouched default tab writes zero IDB records', async () => {
    const c = setup();
    assert.equal(c.api.archives.value.length, 1);
    const lastId = c.api.archives.value[0].id;
    assert.equal(await c.api.deleteArchive(lastId), false);
    assert.equal(c.api.archives.value.length, 1);
    assert.equal(c.txs.length, 0);
    assert.equal(c.writes.length, 0);
    assert.deepEqual(c.persistenceEvents, []);

    const createP = c.api.createArchive(item('a2'), '{"a":1}');
    await tick();
    assert.equal(c.txs.length, 1);
    c.txs[0].resolve();
    assert.equal(await createP, true);
    assert.deepEqual(c.persistenceEvents, [true]);

    const delSecondP = c.api.deleteArchive('a2');
    await tick();
    assert.equal(c.txs.length, 2);
    c.txs[1].resolve();
    assert.equal(await delSecondP, true);
    assert.equal(c.api.archives.value.length, 1);
    assert.equal(await c.api.deleteArchive(lastId), false);
    assert.equal(c.txs.length, 2);
});

test('deleting one of multiple archives updates the bucket and keeps persistence active', async () => {
    const c = setup();
    c.api.archives.value = [item('a1'), item('a2')];
    const delP = c.api.deleteArchive('a1');
    await tick();
    assert.deepEqual(c.txs[0].ops.deletes.map(x => ({ ...x })), [{ store: 'archiveContents', key: 'one:a1' }]);
    assert.equal(c.txs[0].ops.puts.length, 1);
    assert.equal(c.txs[0].ops.puts[0].store, 'archivesByTab');
    assert.deepEqual(Array.from(c.txs[0].ops.puts[0].val.archives, x => x.id), ['a2']);
    c.txs[0].resolve();
    assert.equal(await delP, true);
    assert.deepEqual(c.persistenceEvents, [true]);
});

test('mixed-script 20-char archive names expand sidebar past min width with padding buffer and clamp when shortened', () => {
    const c = setup();
    const minWidth = c.api.calculateArchiveMinWidth();
    assert.equal(minWidth, 108);
    assert.equal(c.api.isArchiveSidebarCollapsed.value, false);
    c.api.toggleArchiveSidebar();
    assert.equal(c.api.isArchiveSidebarCollapsed.value, true);
    c.api.toggleArchiveSidebar();
    assert.equal(c.api.isArchiveSidebarCollapsed.value, false);

    c.api.archives.value = [{ id: 'a1', name: '中文名称_Test-01+ABC/99', size: 128 }];

    c.api.startArchiveResize({ clientX: 100, preventDefault() {}, stopPropagation() {} });
    c.document.dispatch('mousemove', { clientX: 600 });
    c.document.dispatch('mouseup');
    assert.ok(
        c.api.archiveSidebarWidth.value >= 210 && c.api.archiveSidebarWidth.value <= 224,
        `expected expanded width in [210, 224], got ${c.api.archiveSidebarWidth.value}`,
    );

    c.api.startArchiveResize({ clientX: 200, preventDefault() {}, stopPropagation() {} });
    c.document.dispatch('mousemove', { clientX: 0 });
    c.document.dispatch('mouseup');
    assert.equal(c.api.archiveSidebarWidth.value, minWidth);

    c.api.archives.value = [item('s1')];
    for (const [, cb] of c.watches) cb?.();
    assert.equal(c.api.archiveSidebarWidth.value, minWidth);
});

test('sidebar collapse state persists in sessionStorage across refreshes, resets on tabId reassignment, and never persists width', () => {
    const sharedSession = createFakeSessionStorage();
    const first = setup({ sessionStorage: sharedSession });
    assert.equal(first.api.isArchiveSidebarCollapsed.value, false);

    first.api.archives.value = [{ id: 'a1', name: '中文名称_Test-01+ABC/99', size: 128 }];
    first.api.startArchiveResize({ clientX: 100, preventDefault() {}, stopPropagation() {} });
    first.document.dispatch('mousemove', { clientX: 250 });
    first.document.dispatch('mouseup');
    assert.ok(first.api.archiveSidebarWidth.value > 108);

    first.api.toggleArchiveSidebar();
    assert.equal(first.api.isArchiveSidebarCollapsed.value, true);
    assert.equal(sharedSession.getItem('json-tool:archive-sidebar-collapsed'), '1');

    const reloaded = setup({ sessionStorage: sharedSession });
    assert.equal(reloaded.api.isArchiveSidebarCollapsed.value, true);
    assert.equal(reloaded.api.archiveSidebarWidth.value, 108);

    reloaded.watches[0]?.[1]?.('one', '');
    assert.equal(reloaded.api.isArchiveSidebarCollapsed.value, true);

    reloaded.tabId.value = 'fresh-tab';
    reloaded.watches[0]?.[1]?.('fresh-tab', 'one');
    assert.equal(reloaded.api.isArchiveSidebarCollapsed.value, false);
    assert.equal(sharedSession.getItem('json-tool:archive-sidebar-collapsed'), null);
});

test('creating archive rejects cleanly when unified 20 horizontal tab limit is reached', async () => {
    const c = setup({ tabLimitReached: true });
    const ok = await c.api.createArchive(item('a2'), '{"x":1}');
    assert.equal(ok, false);
    assert.equal(c.api.archives.value.length, 1);
    assert.equal(c.api.hasPersistedArchives.value, false);
    assert.deepEqual(c.errors, ['tab-limit:20']);
    assert.equal(c.txs.length, 0);
});

test('formatWholeStorageSize renders whole integers without decimal places for storage warnings', () => {
    assert.equal(formatWholeStorageSize(0), '0 B');
    assert.equal(formatWholeStorageSize(Math.round(955.41 * 1024 * 1024)), '955 MB');
    assert.equal(formatWholeStorageSize(Math.round(921.6 * 1024 * 1024)), '922 MB');
    assert.equal(formatWholeStorageSize(Math.round(1023.8 * 1024 * 1024)), '1 GB');
    assert.equal(formatWholeStorageSize(1024 * 1024 * 1024), '1 GB');
});
