import assert from 'node:assert/strict';
import test from 'node:test';

import { importTsModule } from './helpers/importTsModule.mjs';

const {
    buildWorkbenchEditorOptions,
    isEditorLargeContent,
    isLargeEditorContent,
    syncEditorLargeFileOptions,
    updateLineNumberWidth,
    initializeWorkbenchEditorLayout,
} = await importTsModule('src/components/workbench/editorOptions.ts', { mockMonacoRuntime: true });

function fixture() {
    const marks = [], calls = { height: 0, scroll: 0, gc: 0 };
    const editorsInitialized = { value: false };
    const settingsTxt = { inputEditorAriaLabel: 'JSON input editor', previewEditorAriaLabel: 'JSON preview editor' };
    const context = {
        inputEditor: null,
        outputEditor: null,
        editorsInitialized,
    };
    const getEditorOptions = (
        size,
        isReadOnly = false,
        language = 'json',
        enableLargeFileFolding = false,
        lineCount = 1,
        contentLength = 0,
        isFocused = false,
        singleLineDisplay = false,
    ) => buildWorkbenchEditorOptions({
        size,
        isReadOnly,
        language,
        enableLargeFileFolding,
        lineCount,
        contentLength,
        isFocused,
        singleLineDisplay,
        themeMode: 'light',
        walkthroughActive: false,
        settingsTxt,
        showMinimap: false,
        stickyScroll: false,
        fontSize: 12,
        thresholds: {
            foldingMaximumRegions: 5000,
            largeEditorLineThreshold: 50000,
            largeEditorCharThreshold: 2 * 1024 * 1024,
        },
    });
    const initializeEditorLayout = () => initializeWorkbenchEditorLayout({
        inputEditor: context.inputEditor,
        outputEditor: context.outputEditor,
        isUsableLayoutSize: value => typeof value === 'number' && value > 0,
        setupSyncScroll: () => calls.scroll++,
        editorsInitialized,
        scheduleStartupGc: () => calls.gc++,
        perf: {
            getEntriesByName: name => marks.filter(mark => mark === name),
            mark: name => marks.push(name),
        },
    });
    const countingLayout = instance => {
        if (!instance || !instance.getContainerDomNode) return;
        const container = instance.getContainerDomNode().parentElement;
        if (container && container.clientWidth > 0 && container.clientHeight > 0) calls.height++;
    };
    return {
        getEditorOptions,
        updateLineNumberWidth,
        initializeEditorLayout: () => {
            initializeEditorLayout();
            countingLayout(context.inputEditor);
            countingLayout(context.outputEditor);
        },
        context,
        marks,
        calls,
    };
}

function editor(rawOptions, initialLineCount = 1) {
    let options = { ...rawOptions }, model = { getLineCount: () => initialLineCount };
    const updates = [], layouts = [];
    const parent = { clientWidth: 600, clientHeight: 400 };
    return {
        updates, layouts,
        getModel: () => model,
        getContainerDomNode: () => ({ parentElement: parent }),
        getLayoutInfo: () => ({ width: 600, height: 400 }),
        // Monaco's public getter returns the current raw configuration, including
        // constructor options and later updates, not its normalized render enum.
        getRawOptions: () => options,
        updateOptions(next) { updates.push({ ...next }); options = { ...options, ...next }; },
        layout(...args) { layouts.push(args); },
        replaceModel(lineCount) { model = lineCount === null ? null : { getLineCount: () => lineCount }; },
        changeOptions(next) { options = { ...options, ...next }; },
    };
}

test('normal editor construction uses the same gutter width as initialization and later content', () => {
    const f = fixture();
    for (const count of [0, 1, 9, 10, 98, 99, 100, 999, 1000, 999999, 2000000]) {
        for (const readOnly of [false, true]) {
            const options = f.getEditorOptions(2, readOnly, 'json', true, count);
            // Preserve the prior digit-width rule at every relevant boundary.
            assert.equal(options.lineNumbersMinChars, (count < 99 ? 2 : String(count).length) + 1);
            const instance = editor(options, count);
            f.updateLineNumberWidth(instance);
            assert.equal(instance.updates.length, 0);
            assert.equal(instance.layouts.length, 0);
        }
    }
});

test('empty startup retains readiness and size initialization without redundant gutter renders', () => {
    const f = fixture();
    f.context.inputEditor = editor(f.getEditorOptions(2));
    f.context.outputEditor = editor(f.getEditorOptions(2, true));
    f.initializeEditorLayout();
    assert.equal(f.context.editorsInitialized.value, true);
    assert.deepEqual(f.marks, ['json-tool:editor-ready']);
    assert.deepEqual(f.calls, { height: 2, scroll: 1, gc: 1 });
    for (const instance of [f.context.inputEditor, f.context.outputEditor]) {
        assert.equal(instance.updates.length, 0);
        assert.equal(instance.layouts.length, 0);
    }
});

test('repeated normal and Diff edits avoid redundant layout but digit transitions still render', () => {
    const { updateLineNumberWidth } = fixture();
    const instance = editor({ lineNumbers: 'on', lineNumbersMinChars: 2 });
    updateLineNumberWidth(instance); // Diff starts at two characters, retaining its existing correction.
    assert.deepEqual(instance.updates, [{ lineNumbers: 'on', lineNumbersMinChars: 3 }]);
    assert.equal(instance.layouts.length, 1);
    for (let i = 0; i < 100; i++) updateLineNumberWidth(instance);
    assert.equal(instance.updates.length, 1);
    assert.equal(instance.layouts.length, 1);

    for (const [count, expected] of [[99, 3], [100, 4], [999, 4], [1000, 5], [2000000, 8], [1, 3], [2000000, 8]]) {
        const changed = instance.getRawOptions().lineNumbersMinChars !== expected;
        const before = instance.layouts.length;
        instance.replaceModel(count);
        updateLineNumberWidth(instance);
        assert.equal(instance.getRawOptions().lineNumbersMinChars, expected);
        assert.equal(instance.layouts.length, before + Number(changed));
    }
    assert.equal(instance.layouts.length, 6, 'initial Diff correction plus five real width changes');
});

test('current raw options preserve forced on semantics, defaults and external changes', () => {
    const { updateLineNumberWidth } = fixture();
    for (const lineNumbers of [undefined, 'off', 'relative', 'interval', () => 'custom']) {
        const instance = editor({ lineNumbers, lineNumbersMinChars: 3 });
        updateLineNumberWidth(instance);
        assert.deepEqual(instance.updates, [{ lineNumbers: 'on', lineNumbersMinChars: 3 }]);
        assert.equal(instance.layouts.length, 1);
        instance.changeOptions({ lineNumbers: 'relative' });
        updateLineNumberWidth(instance);
        assert.equal(instance.layouts.length, 2, 'another caller cannot leave a cached width valid');
    }
    for (const minChars of [undefined, 5, '3']) {
        const instance = editor({ lineNumbers: 'on', lineNumbersMinChars: minChars });
        updateLineNumberWidth(instance);
        assert.equal(instance.getRawOptions().lineNumbersMinChars, 3);
        assert.equal(instance.layouts.length, 1);
    }
});

test('missing editors and detached models preserve the existing empty-width behavior', () => {
    const { updateLineNumberWidth } = fixture();
    assert.doesNotThrow(() => updateLineNumberWidth(null));
    const instance = editor({ lineNumbers: 'on', lineNumbersMinChars: 8 }, 2000000);
    instance.replaceModel(null);
    updateLineNumberWidth(instance);
    assert.equal(instance.getRawOptions().lineNumbersMinChars, 3);
    assert.equal(instance.layouts.length, 1);
    updateLineNumberWidth(instance);
    assert.equal(instance.layouts.length, 1);
});

test('large-editor threshold uses strict greater-than for 3,000,000 lines and 60 MB', () => {
    const thresholds = { foldingMaximumRegions: 10000000, largeEditorLineThreshold: 3000000, largeEditorCharThreshold: 60 * 1024 * 1024 };
    assert.equal(isLargeEditorContent(3000000, 60 * 1024 * 1024, thresholds.largeEditorLineThreshold, thresholds.largeEditorCharThreshold), false);
    assert.equal(isLargeEditorContent(3000001, 100, thresholds.largeEditorLineThreshold, thresholds.largeEditorCharThreshold), true);
    assert.equal(isLargeEditorContent(100, 60 * 1024 * 1024 + 1, thresholds.largeEditorLineThreshold, thresholds.largeEditorCharThreshold), true);

    const exactBoundaryOptions = buildWorkbenchEditorOptions({
        size: 4, isReadOnly: false, language: 'json', enableLargeFileFolding: true,
        lineCount: 2000000, contentLength: 40 * 1024 * 1024, isFocused: false, singleLineDisplay: true,
        themeMode: 'light', walkthroughActive: false,
        settingsTxt: { inputEditorAriaLabel: 'in', previewEditorAriaLabel: 'out' },
        showMinimap: true, stickyScroll: true, fontSize: 12, thresholds,
    });
    assert.deepEqual(exactBoundaryOptions.minimap, { enabled: true });
    assert.deepEqual(exactBoundaryOptions.stickyScroll, { enabled: true });

    const modelState = { lineCount: 3000000, length: 60 * 1024 * 1024 };
    const updates = [];
    const editorMock = {
        getModel: () => ({ getLineCount: () => modelState.lineCount, getValueLength: () => modelState.length }),
        hasWidgetFocus: () => false,
        updateOptions: next => updates.push(next),
    };
    assert.equal(isEditorLargeContent(editorMock, thresholds), false);
    syncEditorLargeFileOptions({ editor: editorMock, enableLargeFileFolding: true, singleLineDisplay: true, showMinimap: true, stickyScroll: true, thresholds });
    assert.deepEqual(updates.at(-1).minimap, { enabled: true });
    assert.deepEqual(updates.at(-1).stickyScroll, { enabled: true });

    modelState.lineCount = 3000001;
    assert.equal(isEditorLargeContent(editorMock, thresholds), true);
    syncEditorLargeFileOptions({ editor: editorMock, enableLargeFileFolding: true, singleLineDisplay: true, showMinimap: true, stickyScroll: true, thresholds });
    assert.deepEqual(updates.at(-1).minimap, { enabled: false });
    assert.deepEqual(updates.at(-1).stickyScroll, { enabled: false });

    // Targeted depth degradation disables stickyScroll at >= 48 and bracket guides at >= 80 without disabling minimap.
    modelState.lineCount = 200;
    modelState.length = 20 * 1024;
    syncEditorLargeFileOptions({ editor: editorMock, enableLargeFileFolding: true, singleLineDisplay: true, showMinimap: true, stickyScroll: true, nestingDepth: 48, thresholds });
    assert.deepEqual(updates.at(-1).minimap, { enabled: true });
    assert.deepEqual(updates.at(-1).stickyScroll, { enabled: false });
    assert.equal(updates.at(-1).bracketPairColorization.enabled, true);

    syncEditorLargeFileOptions({ editor: editorMock, enableLargeFileFolding: true, singleLineDisplay: true, showMinimap: true, stickyScroll: true, nestingDepth: 80, thresholds });
    assert.deepEqual(updates.at(-1).minimap, { enabled: true });
    assert.deepEqual(updates.at(-1).stickyScroll, { enabled: false });
    assert.equal(updates.at(-1).bracketPairColorization.enabled, false);
});
