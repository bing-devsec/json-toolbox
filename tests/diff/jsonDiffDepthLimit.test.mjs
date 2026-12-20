import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';
import * as vue from 'vue';

const guardBundle = await build({
    stdin: {
        contents: `export { useDiffDepthGuard } from './src/components/workbench/diff/useDiffDepthGuard';`,
        resolveDir: process.cwd(),
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    plugins: [{
        name: 'test-diff-worker',
        setup(pluginBuild) {
            pluginBuild.onResolve({ filter: /jsonLevelAnalysis\.worker\?worker$/ }, () => ({ path: 'worker', namespace: 'test-diff-worker' }));
            pluginBuild.onLoad({ filter: /.*/, namespace: 'test-diff-worker' }, () => ({ contents: 'export default TestDiffLevelWorker;', loader: 'js' }));
        },
    }],
});

const diffModeBundle = await build({
    stdin: {
        contents: `export { useDiffMode } from './src/components/workbench/diff/useDiffMode';`,
        resolveDir: process.cwd(),
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['vue', 'element-plus', './useDiffEditors', '../utils/monaco/editorEdits'],
    plugins: [{
        name: 'stub-diff-deps',
        setup(pluginBuild) {
            pluginBuild.onResolve({ filter: /\/utils\/byteUtils$/ }, () => ({ path: 'byteUtils', namespace: 'stub' }));
            pluginBuild.onLoad({ filter: /^byteUtils$/, namespace: 'stub' }, () => ({ contents: 'export const calculateHash = async () => "hash";', loader: 'js' }));
            pluginBuild.onResolve({ filter: /\/utils\/loadJsonToolMessageBox$/ }, () => ({ path: 'loadMessageBox', namespace: 'stub' }));
            pluginBuild.onLoad({ filter: /^loadMessageBox$/, namespace: 'stub' }, () => ({ contents: 'export const loadJsonToolMessageBox = async () => globalThis.__diffMessageBox ?? { confirm: async () => "confirm" };', loader: 'js' }));
            pluginBuild.onResolve({ filter: /\/useDiffEditors$/ }, () => ({ path: 'diffEditors', namespace: 'stub' }));
            pluginBuild.onLoad({ filter: /^diffEditors$/, namespace: 'stub' }, () => ({
                contents: `
                    const { ref } = require('vue');
                    export const useDiffEditors = () => ({
                        comparisonBusy: ref(false),
                        diffCount: ref(0),
                        activeDiffIndex: ref(-1),
                        diffSyncButtons: ref([]),
                        diffDraftLeftText: ref(''),
                        diffDraftRightText: ref(''),
                        getDiffLeftEditor: () => globalThis.__diffLeftEditor ?? null,
                        getDiffRightEditor: () => globalThis.__diffRightEditor ?? null,
                        getDiffSideEditor: (side) => side === 'left' ? (globalThis.__diffLeftEditor ?? null) : (globalThis.__diffRightEditor ?? null),
                        createDiffEditor: async () => {},
                        destroyDiffEditor: () => {},
                        scheduleDiffEditorLayout: () => {},
                        scheduleDiffRecompute: () => {},
                        goToNextDiff: () => {},
                        goToPrevDiff: () => {},
                        revealDiffChange: () => {},
                        handleDiffSync: () => {},
                        captureDiffDraftFromEditors: () => false,
                        saveDiffDraft: async () => true,
                        loadDiffDraftSnapshot: async () => {},
                        restoreDiffDraftIntoEditors: async () => {},
                        updateDiffEditorOptions: () => {},
                        layoutDiffEditors: () => {},
                        isDiffEditorReady: () => true,
                        cancelComparison: () => {},
                    });
                `,
                loader: 'js',
            }));
            pluginBuild.onResolve({ filter: /\/editorEdits$/ }, () => ({ path: 'editorEdits', namespace: 'stub' }));
            pluginBuild.onLoad({ filter: /^editorEdits$/, namespace: 'stub' }, () => ({
                contents: `export const replaceEditorValuePreservingUndo = (editor, value) => { editor.__replaced.push(value); };`,
                loader: 'js',
            }));
        },
    }],
});

const nestedJson = (depth) => '['.repeat(depth) + '1' + ']'.repeat(depth);

function createGuardFixture({ disabled = false } = {}) {
    let clock = 0;
    let handle = 0;
    const timers = new Map();
    const workers = [];
    let warnings = 0;

    const window = {
        setTimeout(fn, delay) {
            const id = ++handle;
            timers.set(id, { fn, due: clock + delay });
            return id;
        },
        clearTimeout(id) {
            timers.delete(id);
        },
    };
    const advance = (ms) => {
        const target = clock + ms;
        for (;;) {
            const next = [...timers.entries()].filter(([, task]) => task.due <= target).sort((a, b) => a[1].due - b[1].due)[0];
            if (!next) break;
            clock = next[1].due;
            timers.delete(next[0]);
            next[1].fn();
        }
        clock = target;
    };

    const makeSide = (initial = '') => {
        const model = {
            version: 1,
            disposed: false,
            text: initial,
            isDisposed() { return this.disposed; },
            getVersionId() { return this.version; },
            getLineCount() { return this.text ? this.text.split('\n').length : 1; },
            getValueLength() { return this.text.length; },
            getValue() { return this.text; },
            getFullModelRange() { return { isEmpty: () => model.text.length === 0 }; },
        };
        const editor = {
            clears: 0,
            getModel: () => model,
            executeEdits(_source, edits) {
                editor.clears++;
                model.text = edits[0]?.text ?? '';
                model.version++;
            },
        };
        return { model, editor };
    };

    const sides = { left: makeSide(), right: makeSide() };

    class TestDiffLevelWorker {
        constructor() {
            this.messages = [];
            this.terminated = false;
            workers.push(this);
        }
        postMessage(message) {
            this.messages.push(structuredClone(message));
        }
        terminate() {
            this.terminated = true;
        }
        reply(level, id = this.messages.at(-1).id, error) {
            this.onmessage?.({ data: { id, level, error } });
        }
    }

    const module = { exports: {} };
    runInNewContext(guardBundle.outputFiles[0].text, {
        module,
        exports: module.exports,
        window,
        TestDiffLevelWorker,
        TextDecoder,
        TextEncoder,
    });

    const guard = module.exports.useDiffDepthGuard({
        getEditor: (side) => sides[side].editor,
        isDisabled: () => disabled,
        showDepthLimitError: () => { warnings++; },
    });

    const setSideText = (side, text) => {
        sides[side].model.text = text;
        sides[side].model.version++;
        guard.schedule(side);
    };

    return { guard, sides, advance, workers, timers, setSideText, getWarnings: () => warnings };
}

test('Diff depth guard allows 99 levels and clears only the violating side at 100 or 5000 levels', () => {
    const f = createGuardFixture();
    f.setSideText('left', nestedJson(99));
    f.setSideText('right', nestedJson(99));
    f.advance(250);
    assert.equal(f.getWarnings(), 0);
    assert.equal(f.sides.left.editor.clears, 0);
    assert.equal(f.sides.right.editor.clears, 0);

    f.setSideText('left', nestedJson(100));
    f.advance(150);
    assert.equal(f.getWarnings(), 1);
    f.advance(100);
    assert.equal(f.sides.left.editor.clears, 1);
    assert.equal(f.sides.left.model.text, '');
    assert.equal(f.sides.right.model.text, nestedJson(99));

    f.setSideText('right', nestedJson(5000));
    f.advance(150);
    assert.equal(f.getWarnings(), 2);
    f.advance(100);
    assert.equal(f.sides.right.editor.clears, 1);
    assert.equal(f.sides.right.model.text, '');
    f.guard.dispose();
});

test('Diff depth guard handles large inputs via worker, terminates it after reply, and stays off in comparison mode', () => {
    const largeDeep = nestedJson(99) + ' '.repeat(512 * 1024);
    const f = createGuardFixture();
    f.setSideText('left', largeDeep);
    f.advance(800);
    assert.equal(f.workers.length, 1);
    assert.equal(f.workers[0].terminated, false);
    f.workers[0].reply(100);
    assert.equal(f.workers[0].terminated, true);
    assert.equal(f.workers[0].onmessage, null);
    assert.equal(f.workers[0].onerror, null);
    assert.equal(f.workers[0].onmessageerror, null);
    assert.equal(f.getWarnings(), 1);
    f.advance(100);
    assert.equal(f.sides.left.model.text, '');

    const disabledFixture = createGuardFixture({ disabled: true });
    disabledFixture.setSideText('left', nestedJson(100));
    disabledFixture.advance(250);
    assert.equal(disabledFixture.getWarnings(), 0);
    assert.equal(disabledFixture.sides.left.model.text, nestedJson(100));
});

test('Diff depth guard ignores stale edits and disposal cancels timers and workers', () => {
    const f = createGuardFixture();
    f.setSideText('left', nestedJson(100));
    f.advance(150);
    assert.equal(f.getWarnings(), 1);
    f.setSideText('left', nestedJson(10));
    f.advance(250);
    assert.equal(f.sides.left.editor.clears, 0);
    assert.equal(f.sides.left.model.text, nestedJson(10));

    const large = nestedJson(100) + ' '.repeat(512 * 1024);
    f.setSideText('right', large);
    f.advance(800);
    assert.equal(f.workers.length, 1);
    const activeWorker = f.workers[0];
    f.guard.dispose();
    assert.equal(activeWorker.terminated, true);
    assert.equal(activeWorker.onmessage, null);
    assert.equal(activeWorker.onerror, null);
    assert.equal(activeWorker.onmessageerror, null);
    assert.equal(f.timers.size, 0);
});

test('useDiffMode format, sort, upload and sendContentToDiff reject >99 levels and allow 99 levels', async () => {
    const errors = [];
    const successes = [];
    const makeEditor = (initial = '') => {
        const model = {
            version: 1,
            isDisposed: () => false,
            getVersionId() { return this.version; },
        };
        return {
            value: initial,
            __replaced: [],
            getModel: () => model,
            getValue() { return this.value; },
        };
    };
    const leftEditor = makeEditor();
    const rightEditor = makeEditor();
    const module = { exports: {} };
    const ctx = {
        module,
        exports: module.exports,
        TextDecoder,
        TextEncoder,
        __diffLeftEditor: leftEditor,
        __diffRightEditor: rightEditor,
        require: (name) => {
            if (name === 'vue') return vue;
            if (name === 'element-plus') return {};
            throw new Error(`Unexpected require: ${name}`);
        },
    };
    runInNewContext(diffModeBundle.outputFiles[0].text, ctx);

    const diffMode = module.exports.useDiffMode({
        settingsTxt: vue.ref({
            msgInputJsonRequired: 'empty',
            msgNoSortableContent: 'no sort',
            msgJsonLevelTooDeep: 'too-deep-99',
            msgFormatSuccess: 'formatted',
            msgFormatFail: (e) => e,
            msgSortSuccess: 'sorted',
            msgSortFail: (e) => e,
            msgFileGetFail: 'file fail',
            msgFileOnlyJson: 'only json',
            msgFileTooLarge: 'too large',
            msgFileReadError: 'read err',
            msgFileUploadSuccess: 'uploaded',
            diffSideLeft: '左',
            diffSideRight: '右',
            confirmOverwriteDiffTitle: '确认覆盖对比内容',
            confirmOverwriteDiffContent: (s) => `confirm:${s}`,
            confirmOverwriteDiffBtn: '确认覆盖',
            confirmOverwriteDiffCancelBtn: '取消',
            msgUnknownError: 'unknown',
            msgSendToDiffSuccess: (s) => `success:${s}`,
            msgInputContentRequired: 'input req',
            msgDiffEngineLoadFail: (e) => e,
        }),
        tabId: vue.ref('tab-1'),
        isFullscreen: vue.ref(false),
        isTabPageClosing: vue.ref(false),
        showMinimap: vue.ref(false),
        fontSize: vue.ref(12),
        wordWrap: vue.ref(true),
        themeMode: vue.ref('light'),
        diffSortArrays: vue.ref(false),
        sortOrder: vue.ref('asc'),
        showMessageSuccess: (msg) => successes.push(msg),
        showMessageWarning: () => {},
        showMessageError: (msg) => errors.push(msg),
        getInputEditor: () => null,
        cacheNormalEditorsState: () => {},
        destroyNormalEditors: () => {},
        restoreNormalEditors: async () => {},
        trackEditorFocus: () => {},
        setupDoubleClickSelectString: () => {},
        registerClipboardActions: () => {},
        registerEncodingActions: () => {},
        filterBuiltinContextMenuActions: () => {},
        setupSelectionListener: () => [],
        updateLineNumberWidth: () => {},
        detectIndentSize: () => 2,
        formatJsonValue: (v) => v,
        sortJsonForDiffValue: (v) => v,
    });
    diffMode.enterDiffMode();

    const tooDeep = nestedJson(100);
    const okDeep = nestedJson(99);

    leftEditor.value = tooDeep;
    diffMode.diffFormatJSON('left');
    await diffMode.diffSortJSON('left');
    assert.equal(leftEditor.__replaced.length, 0);

    await diffMode.sendContentToDiff('right', tooDeep);
    assert.equal(diffMode.diffDraftRightText.value, '');

    const handler = diffMode.diffHandleUpload('left');
    handler({ raw: { name: 'deep.json', size: tooDeep.length, text: async () => tooDeep } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(leftEditor.__replaced.length, 0);
    assert.deepEqual(errors, ['too-deep-99', 'too-deep-99', 'too-deep-99', 'too-deep-99']);

    leftEditor.value = okDeep;
    diffMode.diffFormatJSON('left');
    await diffMode.diffSortJSON('left');
    await diffMode.sendContentToDiff('right', okDeep);
    handler({ raw: { name: 'ok.json', size: okDeep.length, text: async () => okDeep } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(leftEditor.__replaced.length, 3);
    assert.equal(diffMode.diffDraftRightText.value, okDeep);
    assert.equal(successes.length, 4);
});

test('diffHandleUpload allows 60 MB files and rejects files over 100 MB', async () => {
    const errors = [];
    const successes = [];
    const model = { version: 1, isDisposed: () => false, getVersionId() { return this.version; } };
    const leftEditor = { value: '', __replaced: [], getModel: () => model, getValue() { return this.value; } };
    const rightEditor = { value: '', __replaced: [], getModel: () => model, getValue() { return this.value; } };
    const module = { exports: {} };
    runInNewContext(diffModeBundle.outputFiles[0].text, {
        module,
        exports: module.exports,
        TextDecoder,
        TextEncoder,
        __diffLeftEditor: leftEditor,
        __diffRightEditor: rightEditor,
        require: (name) => {
            if (name === 'vue') return vue;
            if (name === 'element-plus') return {};
            throw new Error(`Unexpected require: ${name}`);
        },
    });
    const diffMode = module.exports.useDiffMode({
        settingsTxt: vue.ref({
            msgFileGetFail: 'file fail',
            msgFileOnlyJson: 'only json',
            msgFileTooLarge: 'file-over-100mb',
            msgFileReadError: 'read err',
            msgFileUploadSuccess: 'uploaded',
            msgJsonLevelTooDeep: 'too-deep-99',
            diffSideLeft: '左',
            diffSideRight: '右',
            confirmOverwriteDiffTitle: '确认覆盖对比内容',
            confirmOverwriteDiffContent: (s) => `confirm:${s}`,
            confirmOverwriteDiffBtn: '确认覆盖',
            confirmOverwriteDiffCancelBtn: '取消',
            msgUnknownError: 'unknown',
            msgSendToDiffSuccess: (s) => `success:${s}`,
            msgInputContentRequired: 'input req',
            msgFormatSuccess: 'formatted',
            msgFormatFail: (e) => e,
            msgDiffEngineLoadFail: (e) => e,
        }),
        tabId: vue.ref('tab-1'),
        isFullscreen: vue.ref(false),
        isTabPageClosing: vue.ref(false),
        showMinimap: vue.ref(false),
        fontSize: vue.ref(12),
        wordWrap: vue.ref(true),
        themeMode: vue.ref('light'),
        diffSortArrays: vue.ref(false),
        sortOrder: vue.ref('asc'),
        showMessageSuccess: (msg) => successes.push(msg),
        showMessageWarning: () => {},
        showMessageError: (msg) => errors.push(msg),
        getInputEditor: () => null,
        cacheNormalEditorsState: () => {},
        destroyNormalEditors: () => {},
        restoreNormalEditors: async () => {},
        trackEditorFocus: () => {},
        setupDoubleClickSelectString: () => {},
        registerClipboardActions: () => {},
        registerEncodingActions: () => {},
        filterBuiltinContextMenuActions: () => {},
        setupSelectionListener: () => [],
        updateLineNumberWidth: () => {},
        detectIndentSize: () => 2,
        formatJsonValue: (v) => v,
        sortJsonForDiffValue: (v) => v,
    });
    diffMode.enterDiffMode();

    const handler = diffMode.diffHandleUpload('left');
    handler({ raw: { name: 'medium60.json', size: 60 * 1024 * 1024, text: async () => '{"ok":true}' } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(leftEditor.__replaced, ['{"ok":true}']);
    assert.deepEqual(successes, ['uploaded']);
    assert.deepEqual(errors, []);

    handler({ raw: { name: 'huge101.json', size: 101 * 1024 * 1024, text: async () => '{"ok":true}' } });
    assert.deepEqual(errors, ['file-over-100mb']);
});

test('sendContentToDiff rolls back draft when saveDiffDraft fails, diffHandleUpload drops stale concurrent uploads, and async format guards stale models', async () => {
    const errors = [];
    const successes = [];
    let draftSaveShouldFail = true;
    const makeEditor = () => {
        const model = { version: 1, disposed: false, isDisposed() { return this.disposed; }, getVersionId() { return this.version; } };
        return { value: '{"a":1}', __replaced: [], getModel: () => model, getValue() { return this.value; } };
    };
    const leftEditor = makeEditor();
    const rightEditor = makeEditor();
    let resolveSlowUpload;
    let resolveSlowFormat;

    // Bundle with controllable saveDiffDraft mock
    const customBundle = await build({
        stdin: { contents: `export { useDiffMode } from './src/components/workbench/diff/useDiffMode';`, resolveDir: process.cwd() },
        bundle: true,
        platform: 'node',
        format: 'cjs',
        write: false,
        external: ['vue', './useDiffEditors', '../utils/monaco/editorEdits'],
        plugins: [{
            name: 'custom-diff-stubs',
            setup(pb) {
                pb.onResolve({ filter: /\/utils\/byteUtils$/ }, () => ({ path: 'byteUtils', namespace: 'stub' }));
                pb.onLoad({ filter: /^byteUtils$/, namespace: 'stub' }, () => ({ contents: 'export const calculateHash = async () => "hash";', loader: 'js' }));
                pb.onResolve({ filter: /\/utils\/loadJsonToolMessageBox$/ }, () => ({ path: 'loadMessageBox', namespace: 'stub' }));
                pb.onLoad({ filter: /^loadMessageBox$/, namespace: 'stub' }, () => ({ contents: 'export const loadJsonToolMessageBox = async () => globalThis.__diffMessageBox ?? { confirm: async () => "confirm" };', loader: 'js' }));
                pb.onResolve({ filter: /\/useDiffEditors$/ }, () => ({ path: 'diffEditors', namespace: 'stub' }));
                pb.onLoad({ filter: /^diffEditors$/, namespace: 'stub' }, () => ({
                    contents: `
                        const { ref } = require('vue');
                        export const useDiffEditors = () => ({
                            comparisonBusy: ref(false), diffCount: ref(0), activeDiffIndex: ref(-1),
                            diffSyncButtons: ref([]), diffDraftLeftText: ref(''), diffDraftRightText: ref(''),
                            getDiffLeftEditor: () => globalThis.__leftEd,
                            getDiffRightEditor: () => globalThis.__rightEd,
                            getDiffSideEditor: (side) => side === 'left' ? globalThis.__leftEd : globalThis.__rightEd,
                            createDiffEditor: async () => {}, destroyDiffEditor: () => {},
                            scheduleDiffEditorLayout: () => {}, scheduleDiffRecompute: () => {},
                            goToNextDiff: () => {}, goToPrevDiff: () => {},
                            revealDiffChange: (idx) => globalThis.__revealed?.push(idx),
                            handleDiffSync: () => {},
                            captureDiffDraftFromEditors: () => false,
                            saveDiffDraft: async () => !globalThis.__draftFail(),
                            loadDiffDraftSnapshot: async () => {}, restoreDiffDraftIntoEditors: async () => {},
                            updateDiffEditorOptions: () => {}, layoutDiffEditors: () => {},
                            isDiffEditorReady: () => true, cancelComparison: () => {},
                        });
                    `,
                    loader: 'js',
                }));
                pb.onResolve({ filter: /\/editorEdits$/ }, () => ({ path: 'editorEdits', namespace: 'stub' }));
                pb.onLoad({ filter: /^editorEdits$/, namespace: 'stub' }, () => ({
                    contents: `export const replaceEditorValuePreservingUndo = (editor, value) => { editor.__replaced.push(value); };`,
                    loader: 'js',
                }));
            },
        }],
    });
    const mod = { exports: {} };
    const revealed = [];
    runInNewContext(customBundle.outputFiles[0].text, {
        module: mod,
        exports: mod.exports,
        TextDecoder,
        TextEncoder,
        __leftEd: leftEditor,
        __rightEd: rightEditor,
        __draftFail: () => draftSaveShouldFail,
        __revealed: revealed,
        require: (name) => {
            if (name === 'vue') return vue;
            throw new Error(`Unexpected require: ${name}`);
        },
    });

    const diffMode = mod.exports.useDiffMode({
        settingsTxt: vue.ref({
            diffSideLeft: '左', diffSideRight: '右',
            confirmOverwriteDiffTitle: '确认覆盖', confirmOverwriteDiffContent: (s) => `confirm:${s}`,
            confirmOverwriteDiffBtn: '确认覆盖', confirmOverwriteDiffCancelBtn: '取消',
            msgUnknownError: 'unknown', msgSendToDiffSuccess: (s) => `success:${s}`,
            msgInputContentRequired: 'req', msgInputJsonRequired: 'req', msgNoSortableContent: 'req',
            msgJsonLevelTooDeep: 'deep', msgFormatSuccess: 'formatted', msgFormatFail: (e) => e,
            msgFileGetFail: 'fail', msgFileOnlyJson: 'only-json', msgFileTooLarge: 'too-large',
            msgFileReadError: 'read-err', msgFileUploadSuccess: 'uploaded', msgDiffEngineLoadFail: (e) => e,
        }),
        tabId: vue.ref('tab-1'),
        isFullscreen: vue.ref(false),
        isTabPageClosing: vue.ref(false),
        fontSize: vue.ref(12),
        wordWrap: vue.ref(true),
        themeMode: vue.ref('light'),
        diffSortArrays: vue.ref(false),
        sortOrder: vue.ref('asc'),
        showMessageSuccess: (msg) => successes.push(msg),
        showMessageWarning: () => {},
        showMessageError: (msg) => errors.push(msg),
        getInputEditor: () => null,
        cacheNormalEditorsState: () => {}, destroyNormalEditors: () => {}, restoreNormalEditors: async () => {},
        trackEditorFocus: () => {}, setupDoubleClickSelectString: () => {},
        registerClipboardActions: () => {}, registerEncodingActions: () => {},
        filterBuiltinContextMenuActions: () => {}, setupSelectionListener: () => [],
        updateLineNumberWidth: () => {}, detectIndentSize: () => 2,
        formatJsonValue: () => new Promise((resolve) => { resolveSlowFormat = resolve; }),
        sortJsonForDiffValue: async (v) => v,
    });
    diffMode.enterDiffMode();

    // 1. Failing saveDiffDraft rolls back draft and does not emit success toast.
    await diffMode.sendContentToDiff('left', '{"huge":true}');
    assert.equal(diffMode.diffDraftLeftText.value, '');
    assert.equal(successes.length, 0);
    draftSaveShouldFail = false;

    // 2. Concurrent uploads: slow first upload must be discarded after faster second upload finishes.
    const handler = diffMode.diffHandleUpload('left');
    handler({ name: 'slow.json', size: 20, text: () => new Promise((resolve) => { resolveSlowUpload = resolve; }) });
    handler({ name: 'fast.json', size: 12, text: async () => '{"fast":1}' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    resolveSlowUpload('{"slow":1}');
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(leftEditor.__replaced, ['{"fast":1}']);

    // 3. Async format discards result if model version advances while awaiting worker.
    leftEditor.__replaced.length = 0;
    const formatting = diffMode.diffFormatJSON('left');
    leftEditor.getModel().version++;
    resolveSlowFormat('{"a": 1}');
    await formatting;
    assert.equal(leftEditor.__replaced.length, 0);

    // 4. goToDiff no-ops when diffCount === 0 or NaN, and clamps valid jumps into [0, diffCount - 1].
    diffMode.diffCount.value = 0;
    diffMode.goToDiff(5);
    assert.deepEqual(revealed, []);

    diffMode.diffCount.value = 74258;
    diffMode.goToDiff(Number.NaN);
    assert.deepEqual(revealed, []);
    diffMode.goToDiff(-3);
    diffMode.goToDiff(49999.9);
    diffMode.goToDiff(999999);
    assert.deepEqual(revealed, [0, 49999, 74257]);
});

test('sendContentToDiff keeps context keys active in normal mode and prompts before overwriting occupied diff side', async () => {
    const errors = [];
    const warnings = [];
    const successes = [];
    const confirmCalls = [];
    let draftSaveShouldFail = false;
    let shouldConfirmOverwrite = false;

    const customBundle = await build({
        stdin: { contents: `export { useDiffMode } from './src/components/workbench/diff/useDiffMode';`, resolveDir: process.cwd() },
        bundle: true,
        platform: 'node',
        format: 'cjs',
        write: false,
        external: ['vue', './useDiffEditors', '../utils/monaco/editorEdits'],
        plugins: [{
            name: 'overwrite-diff-stubs',
            setup(pb) {
                pb.onResolve({ filter: /\/utils\/byteUtils$/ }, () => ({ path: 'byteUtils', namespace: 'stub' }));
                pb.onLoad({ filter: /^byteUtils$/, namespace: 'stub' }, () => ({ contents: 'export const calculateHash = async () => "hash";', loader: 'js' }));
                pb.onResolve({ filter: /\/utils\/loadJsonToolMessageBox$/ }, () => ({ path: 'loadMessageBox', namespace: 'stub' }));
                pb.onLoad({ filter: /^loadMessageBox$/, namespace: 'stub' }, () => ({ contents: 'export const loadJsonToolMessageBox = async () => globalThis.__diffMessageBox;', loader: 'js' }));
                pb.onResolve({ filter: /\/useDiffEditors$/ }, () => ({ path: 'diffEditors', namespace: 'stub' }));
                pb.onLoad({ filter: /^diffEditors$/, namespace: 'stub' }, () => ({
                    contents: `
                        const { ref } = require('vue');
                        export const useDiffEditors = () => ({
                            comparisonBusy: ref(false), diffCount: ref(0), activeDiffIndex: ref(-1),
                            diffSyncButtons: ref([]), diffDraftLeftText: ref(''), diffDraftRightText: ref(''),
                            getDiffLeftEditor: () => null, getDiffRightEditor: () => null, getDiffSideEditor: () => null,
                            createDiffEditor: async () => {}, destroyDiffEditor: () => {},
                            scheduleDiffEditorLayout: () => {}, scheduleDiffRecompute: () => {},
                            goToNextDiff: () => {}, goToPrevDiff: () => {}, revealDiffChange: () => {}, handleDiffSync: () => {},
                            captureDiffDraftFromEditors: () => false,
                            saveDiffDraft: async () => !globalThis.__draftFail(),
                            loadDiffDraftSnapshot: async () => {}, restoreDiffDraftIntoEditors: async () => {},
                            updateDiffEditorOptions: () => {}, layoutDiffEditors: () => {},
                            isDiffEditorReady: () => false, cancelComparison: () => {},
                        });
                    `,
                    loader: 'js',
                }));
                pb.onResolve({ filter: /\/editorEdits$/ }, () => ({ path: 'editorEdits', namespace: 'stub' }));
                pb.onLoad({ filter: /^editorEdits$/, namespace: 'stub' }, () => ({ contents: 'export const replaceEditorValuePreservingUndo = () => {};', loader: 'js' }));
            },
        }],
    });
    const mod = { exports: {} };
    runInNewContext(customBundle.outputFiles[0].text, {
        module: mod,
        exports: mod.exports,
        TextDecoder,
        TextEncoder,
        __draftFail: () => draftSaveShouldFail,
        __diffMessageBox: {
            confirm: async (message, title, options) => {
                confirmCalls.push({ message, title, options });
                if (!shouldConfirmOverwrite) throw new Error('cancel');
                return 'confirm';
            },
        },
        require: (name) => {
            if (name === 'vue') return vue;
            throw new Error(`Unexpected require: ${name}`);
        },
    });

    const diffMode = mod.exports.useDiffMode({
        settingsTxt: vue.ref({
            diffSideLeft: '左', diffSideRight: '右',
            confirmOverwriteDiffTitle: '确认覆盖对比内容', confirmOverwriteDiffContent: (s) => `confirm:${s}`,
            confirmOverwriteDiffBtn: '确认覆盖', confirmOverwriteDiffCancelBtn: '取消',
            msgUnknownError: 'unknown', msgSendToDiffSuccess: (s) => `success:${s}`,
            msgInputContentRequired: 'req', msgInputJsonRequired: 'req', msgNoSortableContent: 'req',
            msgJsonLevelTooDeep: 'too-deep-99', msgFormatSuccess: 'formatted', msgFormatFail: (e) => e,
            msgFileGetFail: 'fail', msgFileOnlyJson: 'only-json', msgFileTooLarge: 'too-large',
            msgFileReadError: 'read-err', msgFileUploadSuccess: 'uploaded', msgDiffEngineLoadFail: (e) => e,
        }),
        tabId: vue.ref('tab-1'),
        isFullscreen: vue.ref(false),
        isTabPageClosing: vue.ref(false),
        fontSize: vue.ref(12),
        wordWrap: vue.ref(true),
        themeMode: vue.ref('light'),
        diffSortArrays: vue.ref(false),
        sortOrder: vue.ref('asc'),
        showMessageSuccess: (msg) => successes.push(msg),
        showMessageWarning: (msg) => warnings.push(msg),
        showMessageError: (msg) => errors.push(msg),
        getInputEditor: () => null,
        cacheNormalEditorsState: () => {}, destroyNormalEditors: () => {}, restoreNormalEditors: async () => {},
        trackEditorFocus: () => {}, setupDoubleClickSelectString: () => {},
        registerClipboardActions: () => {}, registerEncodingActions: () => {},
        filterBuiltinContextMenuActions: () => {}, setupSelectionListener: () => [],
        updateLineNumberWidth: () => {}, detectIndentSize: () => 2,
        formatJsonValue: async (v) => v, sortJsonForDiffValue: async (v) => v,
    });

    const keyStates = { left: null, right: null };
    diffMode.setInputSendToDiffContextKeys(
        { set: (val) => { keyStates.left = val; } },
        { set: (val) => { keyStates.right = val; } },
    );
    assert.deepEqual(keyStates, { left: true, right: true });

    // Empty target side sends directly without confirmation.
    await diffMode.sendContentToDiff('left', '{"old":1}');
    await vue.nextTick();
    assert.equal(confirmCalls.length, 0);
    assert.equal(diffMode.diffDraftLeftText.value, '{"old":1}');
    assert.deepEqual(keyStates, { left: true, right: true }, 'context key remains active when target side already has data');
    assert.deepEqual(successes, ['success:左']);

    // Empty / oversized-depth source fails before prompting for overwrite.
    await diffMode.sendContentToDiff('left', '   ', 'empty-msg');
    await diffMode.sendContentToDiff('left', nestedJson(100));
    assert.equal(confirmCalls.length, 0);
    assert.deepEqual(warnings, ['empty-msg']);
    assert.deepEqual(errors, ['too-deep-99']);
    assert.equal(diffMode.diffDraftLeftText.value, '{"old":1}');

    // Cancelling overwrite confirmation keeps original diff draft intact.
    await diffMode.sendContentToDiff('left', '{"new":2}');
    assert.equal(confirmCalls.length, 1);
    assert.equal(confirmCalls[0].message, 'confirm:左');
    assert.equal(confirmCalls[0].title, '确认覆盖对比内容');
    assert.equal(diffMode.diffDraftLeftText.value, '{"old":1}');

    // Confirming overwrite replaces and clears old draft completely.
    shouldConfirmOverwrite = true;
    await diffMode.sendContentToDiff('left', '{"new":2}');
    assert.equal(confirmCalls.length, 2);
    assert.equal(diffMode.diffDraftLeftText.value, '{"new":2}');
    assert.deepEqual(successes, ['success:左', 'success:左']);

    // Save failure after overwrite confirmation rolls back cleanly.
    draftSaveShouldFail = true;
    await diffMode.sendContentToDiff('left', '{"newer":3}');
    assert.equal(diffMode.diffDraftLeftText.value, '{"new":2}');
    assert.equal(successes.length, 2);

    // Diff mode hides normal send-to-diff context keys.
    diffMode.enterDiffMode();
    await vue.nextTick();
    assert.deepEqual(keyStates, { left: false, right: false });
});
