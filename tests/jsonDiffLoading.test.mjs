import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';

const bundled = await build({
    stdin: { contents: `
        export { useDiffEditors } from './src/components/composables/useDiffEditors';
        export { createDiffDrafts } from './src/components/utils/diff/diffDrafts';
        export { createDiffEditorState } from './src/components/utils/diff/diffEditorState';
        export { hooks } from 'vue';
        export { io } from './src/components/utils/storage/idb';
    `, resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, write: false, format: 'cjs', platform: 'node',
    plugins: [{ name: 'diff-fixtures', setup(build) {
        build.onResolve({ filter: /^vue$/ }, () => ({ path: 'vue', namespace: 'fixture' }));
        build.onResolve({ filter: /(?:^|\/)idb$/ }, () => ({ path: 'idb', namespace: 'fixture' }));
        build.onResolve({ filter: /diffEditorRuntime$/ }, () => ({ path: 'runtime', namespace: 'fixture' }));
        build.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents: path === 'vue' ? `
            export const hooks = [];
            export const ref = value => ({ value });
            export const onBeforeUnmount = callback => hooks.push(callback);
        ` : path === 'idb' ? `
            export const io = { read: async () => undefined, writes: [], deletes: [], count: 0 };
            export const idbGet = (...args) => io.read(...args);
            export const idbPut = async (store, record) => { io.writes.push(record); };
            export const idbDelete = async (store, key) => { io.deletes.push({ store, key }); };
            export const idbCount = async () => io.count;
            export const IDB_STORE_DIFF_DRAFTS = 'drafts', MAX_DIFF_SIDE_SIZE = 30 * 1024 * 1024, MAX_DIFF_TAB_COUNT = 20;
            export const hasReachedPersistedTabLimit = async () => (await io.count) >= MAX_DIFF_TAB_COUNT;
        ` : 'export const createDiffEditorRuntime = () => { throw Error("Unexpected default runtime load"); };' }));
    } }],
});
function fixture() {
    const module = { exports: {} };
    runInNewContext(bundled.outputFiles[0].text, { module, exports: module.exports, window: {}, TextEncoder, console });
    return module.exports;
}
const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
};
const fakeRuntimeModule = (calls) => ({ createDiffEditorRuntime(opts, state, drafts) {
    calls.factories++;
    calls.locale = opts.localeState;
    let left = null, right = null;
    const noOp = () => {};
    return {
        ...state,
        createDiffEditor() { if (!left) { calls.creates++; left = {}; right = {}; } },
        destroyDiffEditor() { calls.destroys++; left = right = null; },
        getDiffLeftEditor: () => left, getDiffRightEditor: () => right,
        getDiffSideEditor: side => side === 'left' ? left : right,
        isDiffEditorReady: () => Boolean(left && right),
        restoreDiffDraftIntoEditors: async () => {},
        cancelComparison: noOp, scheduleDiffEditorLayout: noOp, scheduleDiffRecompute: noOp,
        recomputeDiff: noOp, updateDiffSyncButtons: noOp, goToNextDiff: noOp, goToPrevDiff: noOp,
        revealDiffChange: noOp, handleDiffSync: noOp, updateDiffEditorOptions: noOp, layoutDiffEditors: noOp,
    };
} });
const options = (extra = {}) => ({ tabId: { value: 'tab' }, onError: error => { throw Error(error); }, ...extra });
const counters = () => ({ loads: 0, factories: 0, creates: 0, destroys: 0 });

test('normal-mode state, context-menu drafts and settings do not load Diff rendering', async () => {
    const api = fixture(), calls = counters();
    const facade = api.useDiffEditors(options(), async () => { calls.loads++; return fakeRuntimeModule(calls); });
    const count = facade.diffCount, left = facade.diffDraftLeftText;
    facade.diffDraftLeftText.value = 'sent from normal editor';
    await facade.saveDiffDraft('normal send');
    facade.scheduleDiffEditorLayout(); facade.scheduleDiffRecompute(); facade.updateDiffEditorOptions({ fontSize: 14 });
    assert.equal(calls.loads, 0);
    assert.equal(api.io.writes[0].leftText, 'sent from normal editor');
    assert.equal(facade.getDiffLeftEditor(), null);
    await facade.createDiffEditor();
    assert.equal(calls.loads, 1);
    assert.equal(facade.diffCount, count); assert.equal(facade.diffDraftLeftText, left);
    facade.destroyDiffEditor();
    assert.equal(facade.getDiffLeftEditor(), null);
    await facade.createDiffEditor();
    assert.equal(calls.loads, 1); assert.equal(calls.creates, 2);
    api.hooks.forEach(hook => hook());
    assert.equal(facade.getDiffRightEditor(), null);
});

test('late runtime loads cannot create editors after exit or unmount; re-entry reuses download', async () => {
    for (const unmount of [false, true]) {
        const api = fixture(), waiting = deferred(), calls = counters();
        const facade = api.useDiffEditors(options(), () => { calls.loads++; return waiting.promise; });
        const first = facade.createDiffEditor();
        if (unmount) api.hooks.forEach(hook => hook()); else facade.destroyDiffEditor();
        waiting.resolve(fakeRuntimeModule(calls));
        await first;
        assert.equal(calls.creates, 0);
        await facade.createDiffEditor();
        assert.equal(calls.creates, unmount ? 0 : 1);
        assert.equal(calls.loads, 1);
    }
});

test('failed imports retry and failures from exited generations are ignored', async () => {
    const api = fixture(), calls = counters(), first = deferred();
    const facade = api.useDiffEditors(options(), () => ++calls.loads === 1 ? first.promise : Promise.resolve(fakeRuntimeModule(calls)));
    const obsolete = facade.createDiffEditor();
    facade.destroyDiffEditor();
    first.reject(Error('old network failure'));
    await obsolete;
    await facade.createDiffEditor();
    assert.equal(calls.loads, 2); assert.equal(calls.creates, 1);
    const fresh = api.useDiffEditors(options(), async () => { throw Error('current failure'); });
    await assert.rejects(fresh.createDiffEditor(), /current failure/);
});

test('locale handoff retains texts and view-state references across lazy initialization', async () => {
    const api = fixture(), calls = counters();
    const localeState = { left: { text: '中文', viewState: { top: 10 } }, right: { text: 'English', viewState: { top: 20 } }, activeDiffIndex: 3 };
    const facade = api.useDiffEditors(options({ localeState }), async () => fakeRuntimeModule(calls));
    assert.equal(facade.diffDraftLeftText.value, '中文'); assert.equal(facade.diffDraftRightText.value, 'English');
    await facade.createDiffEditor();
    assert.equal(calls.locale, localeState);
});

function model(text) {
    return { text, version: 1, disposed: false,
        getVersionId() { return this.version; }, isDisposed() { return this.disposed; },
        setValue(value) { this.text = value; this.version++; },
    };
}
function editor(text) {
    const m = model(text);
    return { model: m, getModel() { return this.model; }, getValue() { return this.model.text; } };
}

test('draft restore never overwrites edits, replaced editors, exited generations, new drafts or disposed views', async () => {
    for (const change of ['edit', 'replace', 'exit', 'draft', 'dispose', 'tab', 'model', 'model-disposed']) {
        const api = fixture(), waiting = deferred(); api.io.read = () => waiting.promise;
        const state = api.createDiffEditorState(); let editors = [editor('left'), editor('right')];
        const opts = options({ getEditors: () => editors });
        const drafts = api.createDiffDrafts(state, opts);
        const request = drafts.restoreDiffDraftIntoEditors();
        if (change === 'edit') editors[0].model.setValue('typed');
        if (change === 'replace') editors = [editor('replacement'), editor('replacement')];
        if (change === 'exit') drafts.invalidate();
        if (change === 'draft') state.diffDraftLeftText.value = 'new draft';
        if (change === 'dispose') drafts.dispose();
        if (change === 'tab') opts.tabId.value = 'other';
        if (change === 'model') editors[0].model = model('replacement');
        if (change === 'model-disposed') editors[0].model.disposed = true;
        waiting.resolve({ leftText: 'stale', rightText: 'stale' });
        await request;
        assert.notEqual(editors[0].model.text, 'stale', change);
        assert.notEqual(state.diffDraftLeftText.value, 'stale', change);
    }
});

test('valid restores apply both sides and stale snapshot reads preserve a new normal-mode send', async () => {
    const api = fixture(), state = api.createDiffEditorState(), editors = [editor(''), editor('')];
    const drafts = api.createDiffDrafts(state, options({ getEditors: () => editors }));
    api.io.read = async () => ({ leftText: 'saved left', rightText: 'saved right' });
    await drafts.restoreDiffDraftIntoEditors();
    assert.equal(editors[0].model.text, 'saved left'); assert.equal(editors[1].model.text, 'saved right');
    const waiting = deferred(); api.io.read = () => waiting.promise;
    const request = drafts.loadDiffDraftSnapshot();
    state.diffDraftLeftText.value = 'new send';
    waiting.resolve({ leftText: 'old saved', rightText: 'old saved' }); await request;
    assert.equal(state.diffDraftLeftText.value, 'new send');
});

test('production-style split graph keeps rendering and its engine outside the eager facade', async () => {
    const result = await build({
        entryPoints: ['src/components/composables/useDiffEditors.ts'],
        bundle: true, splitting: true, format: 'esm', platform: 'browser', packages: 'external',
        outdir: '/tmp/json-diff-graph-fixture', write: false, metafile: true,
    });
    const outputs = result.metafile.outputs;
    const entry = Object.keys(outputs).find(key => outputs[key].entryPoint?.endsWith('/useDiffEditors.ts'));
    assert.ok(entry);
    const visited = new Set();
    const visit = key => {
        if (visited.has(key)) return;
        visited.add(key);
        for (const item of outputs[key]?.imports ?? []) if (!item.external && item.kind !== 'dynamic-import') visit(item.path);
    };
    visit(entry);
    const eagerInputs = [...visited].flatMap(key => Object.keys(outputs[key]?.inputs ?? {}));
    assert.ok(eagerInputs.some(key => key.endsWith('/diffDrafts.ts')));
    assert.ok(!eagerInputs.some(key => /diffEditorRuntime|diffEngine|diffMonaco/.test(key)), eagerInputs.join('\n'));
    assert.ok(Object.values(outputs).some(output => output.entryPoint?.endsWith('/diffEditorRuntime.ts')));
});

test('bfcache recovery preserves a loaded Diff snapshot and can re-persist a reclaimed bucket', async () => {
    const api=fixture();const state=api.createDiffEditorState();let reads=0;
    api.io.read=async()=>{reads++;return {leftText:'left draft',rightText:'right draft'};};
    const drafts=api.createDiffDrafts(state, options({getEditors:()=>[null,null]}));
    await drafts.loadDiffDraftSnapshot();await drafts.loadDiffDraftSnapshot(true);assert.equal(reads,1);
    api.io.read=async()=>undefined;await drafts.saveDiffDraft('restore', { force: true });
    assert.equal(api.io.writes[0].leftText,'left draft');assert.equal(api.io.writes[0].rightText,'right draft');
});
test('suspension never saves an unread empty Diff draft and allows the initial load to retry', async () => {
    const api=fixture();const state=api.createDiffEditorState();const errors=[];
    const drafts=api.createDiffDrafts(state, options({getEditors:()=>[null,null],onError:error=>errors.push(error)}));
    await drafts.saveDiffDraft('leaving before load');assert.equal(api.io.writes.length,0);
    api.io.read=async()=>{throw Object.assign(Error('suspended'),{name:'AbortError'});};
    await drafts.loadDiffDraftSnapshot();assert.deepEqual(errors,[]);
    api.io.read=async()=>({leftText:'kept',rightText:''});await drafts.loadDiffDraftSnapshot(true);
    await drafts.saveDiffDraft('restore', { force: true });assert.equal(api.io.writes[0].leftText,'kept');
});

test('bfcache capture never replaces loaded drafts with untouched empty models awaiting restore', async () => {
    for (const aborted of [false, true]) {
        const api = fixture(), state = api.createDiffEditorState();
        let editors = [null, null];
        const drafts = api.createDiffDrafts(state, options({ getEditors: () => editors }));
        api.io.read = async () => ({ leftText: 'saved left', rightText: 'saved right' });
        await drafts.loadDiffDraftSnapshot();
        editors = [editor(''), editor('')];
        const waiting = deferred(); api.io.read = () => waiting.promise;
        const restoring = drafts.restoreDiffDraftIntoEditors();
        drafts.captureDiffDraftFromEditors();
        assert.equal(state.diffDraftLeftText.value, 'saved left');
        assert.equal(state.diffDraftRightText.value, 'saved right');
        if (aborted) waiting.reject(Object.assign(Error('suspended'), { name: 'AbortError' }));
        else waiting.resolve({ leftText: 'saved left', rightText: 'saved right' });
        await restoring;
        api.io.read = async () => undefined; // The frozen page's bucket may have been reclaimed.
        await drafts.loadDiffDraftSnapshot(true);
        assert.equal(editors[0].model.text, 'saved left');
        assert.equal(editors[1].model.text, 'saved right');
        await drafts.saveDiffDraft('restored', { force: true });
        assert.equal(api.io.writes[0].leftText, 'saved left');
        assert.equal(api.io.writes[0].rightText, 'saved right');
    }
});

test('recovery preserves real edits and deliberate clears while restoring only the untouched side', async () => {
    const api = fixture(), state = api.createDiffEditorState();
    let editors = [null, null];
    const drafts = api.createDiffDrafts(state, options({ getEditors: () => editors }));
    api.io.read = async () => ({ leftText: 'saved left', rightText: 'saved right' });
    await drafts.loadDiffDraftSnapshot();
    editors = [editor(''), editor('')];
    editors[0].model.setValue('typed'); editors[0].model.setValue('');
    drafts.captureDiffDraftFromEditors();
    await drafts.loadDiffDraftSnapshot(true);
    assert.equal(editors[0].model.text, '');
    assert.equal(editors[1].model.text, 'saved right');
    await drafts.saveDiffDraft('deliberately cleared');
    assert.equal(api.io.writes[0].leftText, '');
    assert.equal(api.io.writes[0].rightText, 'saved right');
});

test('empty locale snapshots are authoritative before editors exist', async () => {
    const api = fixture();
    const localeState = { left: { text: '', viewState: null }, right: { text: '', viewState: null }, activeDiffIndex: -1 };
    const state = api.createDiffEditorState(localeState);
    const drafts = api.createDiffDrafts(state, options({ localeState, getEditors: () => [null, null] }));
    let reads = 0;
    api.io.read = async () => { reads++; return { leftText: 'old disk content', rightText: 'old disk content' }; };
    await drafts.loadDiffDraftSnapshot(true);
    assert.equal(reads, 0);
    await drafts.saveDiffDraft('locale handoff');
    assert.equal(api.io.writes.length, 0);
    assert.deepEqual(Array.from(api.io.deletes, x => ({ ...x })), [{ store: 'drafts', key: 'tab' }]);
});

test('stale draft saves cannot write after exit, disposal, identity changes, edits or model replacement', async () => {
    for (const phase of ['lookup', 'count']) for (const change of ['exit', 'dispose', 'tab', 'draft', 'edit', 'replace', 'model', 'model-disposed']) {
        const api = fixture(), waiting = deferred(), state = api.createDiffEditorState();
        let editors = [editor('left'), editor('right')];
        const opts = options({ getEditors: () => editors });
        const drafts = api.createDiffDrafts(state, opts);
        if (phase === 'lookup') api.io.read = () => waiting.promise;
        else { api.io.read = async () => undefined; api.io.count = waiting.promise; }
        const saving = drafts.saveDiffDraft('pending');
        await new Promise(resolve => setImmediate(resolve));
        if (change === 'exit') drafts.invalidate();
        if (change === 'dispose') drafts.dispose();
        if (change === 'tab') opts.tabId.value = 'new tab';
        if (change === 'draft') state.diffDraftLeftText.value = 'new draft';
        if (change === 'edit') editors[0].model.setValue('edited');
        if (change === 'replace') editors = [editor('replacement'), editor('replacement')];
        if (change === 'model') editors[0].model = model('replacement');
        if (change === 'model-disposed') editors[0].model.disposed = true;
        waiting.resolve(phase === 'lookup' ? { leftText: 'old' } : 0);
        await saving;
        assert.equal(api.io.writes.length, 0, `${phase}: ${change}`);
    }
});

test('a newer save wins over a delayed older lookup', async () => {
    const api = fixture(), waiting = deferred(), state = api.createDiffEditorState();
    const editors = [editor('old left'), editor('right')];
    const drafts = api.createDiffDrafts(state, options({ getEditors: () => editors }));
    api.io.read = () => waiting.promise;
    const stale = drafts.saveDiffDraft('old');
    editors[0].model.setValue('new left');
    api.io.read = async () => ({ leftText: 'existing' });
    await drafts.saveDiffDraft('new');
    waiting.resolve({ leftText: 'existing' }); await stale;
    assert.equal(api.io.writes.length, 1);
    assert.equal(api.io.writes[0].leftText, 'new left');
});

test('an exit snapshot can save after its editors were captured and destroyed', async () => {
    const api = fixture(), state = api.createDiffEditorState();
    let editors = [editor('left before exit'), editor('right before exit')];
    const drafts = api.createDiffDrafts(state, options({ getEditors: () => editors }));
    drafts.captureDiffDraftFromEditors();
    drafts.invalidate(); editors = [null, null];
    await drafts.saveDiffDraft('exit after capture');
    assert.equal(api.io.writes[0].leftText, 'left before exit');
    assert.equal(api.io.writes[0].rightText, 'right before exit');
});

test('hiding during initial Diff restore preserves the unedited side on disk and on resume', async () => {
    for (const changedSide of [0, 1]) {
        for (const newText of ['new text', '']) {
            const api = fixture(), state = api.createDiffEditorState();
            const editors = [editor(''), editor('')];
            const drafts = api.createDiffDrafts(state, options({ getEditors: () => editors }));
            let stored = { leftText: 'stored left', rightText: 'stored right' };
            const expected = [stored.leftText, stored.rightText];
            expected[changedSide] = newText;
            const pending = deferred();
            api.io.read = () => pending.promise;
            const restoring = drafts.restoreDiffDraftIntoEditors();
            editors[changedSide].model.setValue('typed');
            editors[changedSide].model.setValue(newText);
            drafts.captureDiffDraftFromEditors();
            api.io.read = async () => stored;
            await drafts.saveDiffDraft('page hidden');
            assert.equal(api.io.writes.length, 1);
            stored = api.io.writes[0];
            assert.deepEqual([stored.leftText, stored.rightText], expected);
            pending.resolve({ leftText: 'older left', rightText: 'older right' });
            await restoring;
            await drafts.loadDiffDraftSnapshot(true);
            assert.deepEqual(editors.map(item => item.getValue()), expected);
        }
    }
});

test('unavailable IndexedDB degrades Diff draft load and save silently without error alerts', async () => {
    const api = fixture(), state = api.createDiffEditorState(), errors = [];
    const unavailable = Object.assign(Error('IndexedDB unavailable'), { name: 'IndexedDbUnavailableError' });
    api.io.read = async () => { throw unavailable; };
    const drafts = api.createDiffDrafts(state, options({ onError: msg => errors.push(msg), getEditors: () => [editor('left'), editor('right')] }));
    await drafts.loadDiffDraftSnapshot();
    const saved = await drafts.saveDiffDraft('edit');
    assert.equal(saved, true);
    assert.deepEqual(errors, []);
});

test('captureDiffDraftFromEditors is a no-op during exactComparison and saveDiffDraft returns false on limit errors', async () => {
    const api = fixture(), state = api.createDiffEditorState(), errors = [];
    const exactComparison = { value: true };
    let reads = 0;
    const leftEd = { ...editor('sensitive'), getValue() { reads++; return 'sensitive'; } };
    const rightEd = { ...editor('masked'), getValue() { reads++; return 'masked'; } };
    const exactDrafts = api.createDiffDrafts(state, options({
        exactComparison,
        onError: (msg) => errors.push(msg),
        getEditors: () => [leftEd, rightEd],
    }));
    assert.equal(exactDrafts.captureDiffDraftFromEditors(), false);
    assert.equal(reads, 0, 'exactComparison must never copy comparison content into Diff drafts');
    assert.equal(state.diffDraftLeftText.value, '');
    assert.equal(state.diffDraftRightText.value, '');

    // Exceeding MAX_DIFF_TAB_COUNT returns false from saveDiffDraft.
    const normalState = api.createDiffEditorState();
    api.io.read = async () => undefined;
    api.io.count = 20;
    const limitEditors = [editor('left'), editor('right')];
    const limitDrafts = api.createDiffDrafts(normalState, options({
        onError: (msg) => errors.push(msg),
        getEditors: () => limitEditors,
    }));
    assert.equal(await limitDrafts.saveDiffDraft('tab limit'), false);
    assert.equal(errors.length, 1);

    // Exceeding 20 tabs limit fails cleanly; Diff drafts stay independent of archive 1GB pool.
    api.io.count = 0;
    assert.equal(await limitDrafts.saveDiffDraft('ok'), true);
});

test('unchanged non-empty Diff drafts skip redundant saves while force re-persists', async () => {
    const api = fixture(), state = api.createDiffEditorState();
    const editors = [editor('alpha'), editor('beta')];
    let readCount = 0;
    api.io.read = async () => { readCount++; return undefined; };
    const drafts = api.createDiffDrafts(state, options({ getEditors: () => editors }));
    assert.equal(await drafts.saveDiffDraft('initial'), true);
    assert.equal(api.io.writes.length, 1);
    const readsAfterInitial = readCount;

    assert.equal(await drafts.saveDiffDraft('页面隐藏'), true);
    assert.equal(readCount, readsAfterInitial);
    assert.equal(api.io.writes.length, 1);

    assert.equal(await drafts.saveDiffDraft('往返缓存恢复', { force: true }), true);
    assert.equal(api.io.writes.length, 2);
});

test('clearing both sides deletes existing draft record and skips subsequent empty saves', async () => {
    const api = fixture(), state = api.createDiffEditorState();
    const editors = [editor('left'), editor('right')];
    const persistenceEvents = [];
    let readCount = 0;
    api.io.read = async () => { readCount++; return undefined; };
    const drafts = api.createDiffDrafts(state, options({
        getEditors: () => editors,
        onPersistenceChange: hasData => persistenceEvents.push(hasData),
    }));

    assert.equal(await drafts.saveDiffDraft('persist'), true);
    assert.equal(api.io.writes.length, 1);
    assert.deepEqual(persistenceEvents, [true]);

    editors[0].model.setValue('');
    editors[1].model.setValue('');
    const readsBeforeClear = readCount;
    assert.equal(await drafts.saveDiffDraft('clear'), true);
    assert.equal(readCount, readsBeforeClear);
    assert.equal(api.io.writes.length, 1);
    assert.deepEqual(Array.from(api.io.deletes, x => ({ ...x })), [{ store: 'drafts', key: 'tab' }]);
    assert.deepEqual(persistenceEvents, [true, false]);

    assert.equal(await drafts.saveDiffDraft('页面隐藏'), true);
    assert.equal(api.io.deletes.length, 1);
    assert.equal(api.io.writes.length, 1);
});
