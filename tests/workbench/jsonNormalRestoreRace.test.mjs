import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';

// Bundle and execute the real workbench lifecycle, diff mode, long-line guard, and find-widget composables directly.
const bundle = await build({
    stdin: {
        contents: `
            export { useDiffMode } from './src/components/workbench/diff/useDiffMode';
            export { useEditorFindWidget } from './src/components/workbench/editor/useEditorFindWidget';
            export { useEditorLongLineGuard } from './src/components/workbench/editor/useEditorLongLineGuard';
            export { useNormalEditorsLifecycle } from './src/components/workbench/editor/useNormalEditorsLifecycle';
        `,
        resolveDir: process.cwd(),
        loader: 'ts',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    define: { 'import.meta.url': '"file:///"' },
    plugins: [{
        name: 'restore-race-stubs',
        setup(pluginBuild) {
            pluginBuild.onResolve({ filter: /^vue$/ }, () => ({ path: 'vue', namespace: 'stub' }));
            pluginBuild.onResolve({ filter: /^monaco-editor(?:\/|$)/ }, () => ({ path: 'monaco', namespace: 'stub' }));
            pluginBuild.onResolve({ filter: /\/useDiffEditors$/ }, () => ({ path: 'useDiffEditors', namespace: 'stub' }));
            pluginBuild.onResolve({ filter: /\/editorEdits$/ }, () => ({ path: 'editorEdits', namespace: 'stub' }));
            pluginBuild.onResolve({ filter: /(?:overlayTarget|loadJsonToolMessageBox|jsonToolMessage(?:\.client)?)$/ }, args => ({
                path: args.path,
                namespace: 'stub',
            }));
            pluginBuild.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => {
                if (path === 'vue') {
                    return {
                        contents: `
                            export const ref = value => ({ value });
                            export const computed = getter => ({ get value() { return getter(); } });
                            export const watch = () => () => {};
                            export const onMounted = () => {};
                            export const onBeforeUnmount = fn => env.hooks.push(fn);
                            export const nextTick = fn => env.nextTick(fn);
                        `,
                    };
                }
                if (path === 'useDiffEditors') {
                    return {
                        contents: `
                            export const useDiffEditors = () => new Proxy(
                                { diffDraftLeftText: { value: '' }, diffDraftRightText: { value: '' }, diffCount: { value: 0 }, activeDiffIndex: { value: 0 } },
                                { get: (target, key) => target[key] ?? (() => {}) },
                            );
                        `,
                    };
                }
                if (path === 'editorEdits' || path === 'monaco') {
                    return {
                        contents: `
                            export const replaceEditorValuePreservingUndo = (ed, val) => ed?.setValue?.(val);
                        `,
                    };
                }
                return {
                    contents: `
                        export const getJsonToolOverlayTarget = () => undefined;
                        export const loadJsonToolMessageBox = async () => ({});
                        export const showMessageWarning = () => {};
                        export const showMessageError = () => {};
                        export const showMessageSuccess = () => {};
                    `,
                };
            });
        },
    }],
});

const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
};
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

function instantiateModules(env) {
    const mod = { exports: {} };
    runInNewContext(bundle.outputFiles[0].text, {
        module: mod,
        exports: mod.exports,
        env,
        Element: env.Element ?? class Element {},
        performance,
        setTimeout,
        clearTimeout,
        Promise,
    });
    return mod.exports;
}

function fixture(localeTransitionState) {
    const hooks = [], loads = [], ticks = [], calls = { creates: 0, views: 0 };
    const ref = value => ({ value });
    const editor = text => ({
        text,
        getValue() { return this.text; },
        getModel: () => ({ isDisposed: () => false, dispose() {} }),
        dispose() {},
        saveViewState: () => ({ position: 3 }),
        restoreViewState() { calls.views++; },
    });
    const env = {
        hooks,
        nextTick(fn) {
            if (fn) {
                ticks.push(fn);
                return Promise.resolve();
            }
            const d = deferred();
            ticks.push(d);
            return d.promise;
        },
    };
    const { useNormalEditorsLifecycle, useDiffMode } = instantiateModules(env);

    const runtime = {
        inputEditor: editor('IMPORTANT INPUT'),
        outputEditor: editor('IMPORTANT OUTPUT'),
        normalEditorsDisposed: false,
        applyingFormatResult: false,
    };
    const isTabPageClosing = ref(false);
    const diffModeProxy = { isDiffMode: ref(false), clearInputSendToDiffContextKeys() {} };

    const lifecycle = useNormalEditorsLifecycle({
        runtime,
        diffMode: diffModeProxy,
        isTabPageClosing,
        outputType: ref('yaml'),
        editorsInitialized: ref(true),
        inputEditorErrors: ref([]),
        currentErrorIndex: ref(-1),
        inputEditorStatus: ref(''),
        outputEditorStatus: ref(''),
        outputHasContent: ref(false),
        inputHasContent: ref(false),
        inputEditorContainer: ref({}),
        outputEditorContainer: ref({}),
        inputEditorDisposables: [],
        outputEditorDisposables: [],
        syncScrollDisposables: [],
        initialNormalState: localeTransitionState?.normal,
        repair: { cancel() {} },
        disconnectNormalObservers() {},
        cancelPendingLevelAnalysis() {},
        disposeDiagnostics() {},
        clearTrackedEditorTimers() {},
        clearOutputFoldingInfo() {},
        clearLastFocusedEditor() {},
        resetLongLineGuardSide() {},
        disposeAll(list) { list.length = 0; },
        disposeTextModel() {},
        createInputEditor() { calls.creates++; runtime.inputEditor = editor(''); },
        createOutputEditor() { calls.creates++; runtime.outputEditor = editor(''); },
        configureInputEditor() {},
        configureOutputEditor() {},
        setInputEditorValue(value) { runtime.inputEditor.text = value; return true; },
        setOutputEditorValue(value) {
            runtime.outputEditor.text = value;
            const d = deferred();
            loads.push(d);
            void d.promise.catch(() => {});
            return true;
        },
        initializeEditorLayout() {},
        setupResizeObservers() {},
        refreshInputEditorErrors() {},
        updateLineNumberWidth() {},
        layoutEditorToContainer() {},
        refreshEditorStatus() {},
    });

    const diffMode = useDiffMode({
        isFullscreen: ref(false),
        isTabPageClosing,
        cacheNormalEditorsState: lifecycle.cacheNormalEditorsState,
        destroyNormalEditors: lifecycle.destroyNormalEditors,
        restoreNormalEditors: lifecycle.restoreNormalEditors,
    });
    diffModeProxy.isDiffMode = diffMode.isDiffMode;
    diffModeProxy.clearInputSendToDiffContextKeys = diffMode.clearInputSendToDiffContextKeys;

    return {
        diffMode,
        cacheNormalEditorsState: lifecycle.cacheNormalEditorsState,
        restoreNormalEditors: lifecycle.restoreNormalEditors,
        snapshots: () => {
            const s = lifecycle.getNormalLocaleState();
            return [s.input.text, s.output.text];
        },
        editors: () => [runtime.inputEditor, runtime.outputEditor],
        context: runtime,
        isTabPageClosing,
        calls,
        loads,
        ticks,
        hooks,
        async languages(start = 0, fail = false) {
            loads.slice(start).forEach(d => (fail ? d.reject(Error('offline')) : d.resolve()));
            await flush();
        },
        async tick() {
            while (ticks.length) {
                const item = ticks.shift();
                if (typeof item === 'function') item();
                else item?.resolve();
            }
            await flush();
        },
    };
}

test('rapid enter/exit before Vue mounts preserves both normal snapshots', async () => {
    const f = fixture();
    f.diffMode.enterDiffMode();
    const first = f.diffMode.exitDiffMode();
    f.diffMode.enterDiffMode();
    assert.deepEqual(Array.from(f.snapshots()), ['IMPORTANT INPUT', 'IMPORTANT OUTPUT']);
    await f.languages();
    await f.tick();
    await first;
    const second = f.diffMode.exitDiffMode();
    await f.languages(2);
    await f.tick();
    await second;
    assert.deepEqual(Array.from(f.editors(), e => e.getValue()), ['IMPORTANT INPUT', 'IMPORTANT OUTPUT']);
});

test('only newest restoration may create editors across several toggles', async () => {
    const f = fixture();
    f.diffMode.enterDiffMode();
    const old = f.diffMode.exitDiffMode();
    f.diffMode.enterDiffMode();
    const current = f.diffMode.exitDiffMode();
    await f.languages(2);
    await f.tick();
    await current;
    f.context.inputEditor.text = 'NEW EDIT';
    await f.languages(0);
    await f.tick();
    await old;
    assert.equal(f.calls.creates, 2);
    assert.equal(f.context.inputEditor.text, 'NEW EDIT');
});

test('re-entering during nextTick prevents stale normal editor creation', async () => {
    const f = fixture();
    f.diffMode.enterDiffMode();
    const restore = f.diffMode.exitDiffMode();
    await f.languages();
    f.diffMode.enterDiffMode();
    await f.tick();
    await restore;
    assert.equal(f.calls.creates, 0);
});

test('text restores without waiting for optional highlighting; failed highlighting permits retry', async () => {
    const f = fixture();
    f.diffMode.enterDiffMode();
    let restore = f.diffMode.exitDiffMode();
    await f.tick();
    await restore;
    assert.equal(f.loads.length, 1);
    assert.equal(f.context.outputEditor.text, 'IMPORTANT OUTPUT');
    assert.deepEqual(Array.from(f.snapshots()), ['', '']);
    await f.languages(0, true);
    f.diffMode.enterDiffMode();
    restore = f.diffMode.exitDiffMode();
    await f.tick();
    await restore;
    await f.languages(1);
    assert.equal(f.context.inputEditor.text, 'IMPORTANT INPUT');
});

test('locale capture while restoring retains snapshots; unload during nextTick never recreates editors', async () => {
    const f = fixture();
    f.diffMode.enterDiffMode();
    const restore = f.diffMode.exitDiffMode();
    f.cacheNormalEditorsState();
    assert.deepEqual(Array.from(f.snapshots()), ['IMPORTANT INPUT', 'IMPORTANT OUTPUT']);
    await f.languages();
    f.isTabPageClosing.value = true;
    f.hooks.forEach(fn => fn());
    await f.tick();
    await restore;
    assert.equal(f.calls.creates, 0);
});

test('unmount alone invalidates pending language loads and deferred view restoration', async () => {
    const f = fixture();
    f.diffMode.enterDiffMode();
    const restore = f.diffMode.exitDiffMode();
    f.hooks.forEach(fn => fn());
    await f.languages();
    await f.tick();
    await restore;
    assert.equal(f.calls.creates, 0);
    const g = fixture();
    g.diffMode.enterDiffMode();
    const ready = g.diffMode.exitDiffMode();
    await g.languages();
    await g.tick();
    await ready;
    g.diffMode.enterDiffMode();
    await g.tick();
    assert.equal(g.calls.views, 0);
});

test('real empty editor values replace snapshots, but missing locale editors retain transferred text', async () => {
    const f = fixture();
    f.context.inputEditor.text = '';
    f.context.outputEditor.text = '';
    f.diffMode.enterDiffMode();
    assert.deepEqual(Array.from(f.snapshots()), ['', '']);
    const g = fixture({ normal: { input: { text: 'LOCALE INPUT' }, output: { text: 'LOCALE OUTPUT' } } });
    g.context.inputEditor = g.context.outputEditor = null;
    g.cacheNormalEditorsState();
    const restore = g.restoreNormalEditors();
    await g.languages();
    await g.tick();
    await restore;
    assert.deepEqual(Array.from(g.editors(), e => e.text), ['LOCALE INPUT', 'LOCALE OUTPUT']);
    assert.deepEqual(Array.from(g.snapshots()), ['', '']);
});

test('disposing normal editors clears lastFocusedEditor, longLineScannedModels and folding cache', () => {
    class FakeElement {
        closest(selector) {
            return selector === '.mtkoverflow' || selector === '.json-tool-container' ? {} : null;
        }
    }
    const env = { hooks: [], Element: FakeElement, nextTick: fn => Promise.resolve().then(fn) };
    const { useNormalEditorsLifecycle, useEditorFindWidget, useEditorLongLineGuard } = instantiateModules(env);

    let foldingCleared = 0;
    let inputLineReads = 0;
    let outputLineReads = 0;
    let findTriggeredOn = null;
    let outputLineLen = 10;

    const inputModel = {
        isDisposed: () => false,
        dispose() {},
        getValueLength: () => 300_000,
        getLineCount: () => 1,
        getLineLength: () => { inputLineReads++; return 300_000; },
    };
    const outputModel = {
        isDisposed: () => false,
        dispose() {},
        getValueLength: () => 300_000,
        getLineCount: () => 10,
        getLineLength: () => { outputLineReads++; return outputLineLen; },
    };

    const makeEditor = (name, model) => {
        let onFocus;
        return {
            name,
            getModel: () => model,
            getDomNode: () => null,
            getContainerDomNode: () => null,
            getTargetAtClientPoint: () => ({ position: { lineNumber: 1 } }),
            dispose() {},
            onDidFocusEditorWidget(cb) { onFocus = cb; return { dispose() {} }; },
            focus() { onFocus?.(); },
            getContribution: () => ({ start: () => { findTriggeredOn = name; } }),
            getAction: () => ({ run: () => { findTriggeredOn = name; } }),
        };
    };

    const inputEditor = makeEditor('input', inputModel);
    const outputEditor = makeEditor('output', outputModel);
    const runtime = { inputEditor, outputEditor, normalEditorsDisposed: false, applyingFormatResult: false };

    const longLineGuard = useEditorLongLineGuard({
        props: { locale: 'zh' },
        runtime,
        settingsTxt: { value: { msgLongLineWrapForced: String } },
        wordWrap: { value: true },
        scheduleTrackedEditorTimer: fn => { fn(); return 1; },
        onSyncWordWrap() {},
    });

    const findWidget = useEditorFindWidget({
        runtime,
        diffMode: {
            isDiffMode: { value: false },
            diffLeftEditorContainer: { value: null },
            diffRightEditorContainer: { value: null },
            getDiffLeftEditor: () => null,
            getDiffRightEditor: () => null,
        },
        inputEditorContainer: { value: null },
        outputEditorContainer: { value: null },
        scheduleTrackedEditorTimer: fn => { fn(); return 1; },
    });

    const lifecycle = useNormalEditorsLifecycle({
        runtime,
        diffMode: { isDiffMode: { value: false }, clearInputSendToDiffContextKeys() {} },
        isTabPageClosing: { value: false },
        outputType: { value: 'json' },
        editorsInitialized: { value: true },
        inputEditorErrors: { value: [] },
        currentErrorIndex: { value: -1 },
        inputEditorStatus: { value: '' },
        outputEditorStatus: { value: '' },
        outputHasContent: { value: true },
        inputEditorContainer: { value: null },
        outputEditorContainer: { value: null },
        inputEditorDisposables: [],
        outputEditorDisposables: [],
        syncScrollDisposables: [],
        repair: { cancel() {} },
        disconnectNormalObservers() {},
        cancelPendingLevelAnalysis() {},
        disposeDiagnostics() {},
        clearTrackedEditorTimers() {},
        clearOutputFoldingInfo() { foldingCleared++; },
        clearLastFocusedEditor: findWidget.clearLastFocusedEditor,
        resetLongLineGuardSide: longLineGuard.resetLongLineGuardSide,
        disposeAll(list) { list.length = 0; },
        disposeTextModel() {},
        createInputEditor() {},
        createOutputEditor() {},
        configureInputEditor() {},
        configureOutputEditor() {},
        setInputEditorValue: () => true,
        setOutputEditorValue: () => true,
        initializeEditorLayout() {},
        setupResizeObservers() {},
        refreshInputEditorErrors() {},
        updateLineNumberWidth() {},
        layoutEditorToContainer() {},
        refreshEditorStatus() {},
    });

    longLineGuard.scheduleUnsafeLongLineDetection('input', inputEditor);
    longLineGuard.scheduleUnsafeLongLineDetection('output', outputEditor);
    assert.equal(inputLineReads, 1);
    assert.equal(outputLineReads, 10);

    const incrementalChange = {
        isFlush: false,
        changes: [{ range: { startLineNumber: 5, endLineNumber: 5, startColumn: 1 }, text: 'x' }],
    };
    longLineGuard.scheduleUnsafeLongLineDetection('output', outputEditor, incrementalChange);
    assert.equal(outputLineReads, 13);

    outputLineLen = 300_000;
    const clickEvent = {
        target: new FakeElement(),
        clientX: 10,
        clientY: 10,
        preventDefault() {},
        stopPropagation() {},
        stopImmediatePropagation() {},
    };
    longLineGuard.handleUnsafeLongLineMouseDown(clickEvent, 'input');
    longLineGuard.handleUnsafeLongLineMouseDown(clickEvent, 'output');
    assert.equal(longLineGuard.inputHasUnsafeLongLine.value, true);
    assert.equal(longLineGuard.outputHasUnsafeLongLine.value, true);
    assert.equal(longLineGuard.inputLongLineWrapRequested.value, true);
    assert.equal(longLineGuard.outputLongLineWrapRequested.value, true);

    findWidget.trackEditorFocus(outputEditor);
    outputEditor.focus();

    lifecycle.disposeOutputEditorWithModel();
    assert.equal(foldingCleared, 1);
    assert.equal(runtime.outputEditor, null);
    assert.equal(longLineGuard.outputHasUnsafeLongLine.value, false);
    assert.equal(longLineGuard.outputLongLineWrapRequested.value, false);

    outputLineLen = 10;
    outputLineReads = 0;
    const nextOutputEditor = makeEditor('output-next', outputModel);
    longLineGuard.scheduleUnsafeLongLineDetection('output', nextOutputEditor, incrementalChange);
    assert.equal(outputLineReads, 10);

    findTriggeredOn = null;
    findWidget.handleGlobalFind({
        metaKey: true,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        key: 'f',
        target: new FakeElement(),
        preventDefault() {},
        stopPropagation() {},
    });
    assert.equal(findTriggeredOn, 'input');

    findWidget.trackEditorFocus(inputEditor);
    inputEditor.focus();
    lifecycle.disposeInputEditorWithModel();
    assert.equal(runtime.inputEditor, null);
    assert.equal(longLineGuard.inputHasUnsafeLongLine.value, false);
    assert.equal(longLineGuard.inputLongLineWrapRequested.value, false);
});
