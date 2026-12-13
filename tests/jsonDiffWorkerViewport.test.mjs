import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';

import { computeLineDiff } from '../src/components/utils/diff/diffEngine.ts';
import { computeLargeDiffSyncedScrollTop, mapDiffLineNumber } from '../src/components/utils/diff/diffScroll.ts';
import { collectVisibleInlinePairs, collectVisibleLineDecorations, collectVisibleSyncButtonIndices, countUnequalDiffViewZones, createInlineDiffCache, DIFF_VIEWPORT_MAX_INLINE_LINES, expandVisibleLineWindow, findFirstIntersectingChangeIndex, LARGE_DIFF_VIEW_ZONE_LIMIT } from '../src/components/utils/diff/diffViewport.ts';

import { importInlineTsModule } from './helpers/importTsModule.mjs';

const { createDiffWorkerController, DIFF_WORKER_TRANSFERABLE_MIN_CHARS } = await importInlineTsModule(
    `export { createDiffWorkerController, DIFF_WORKER_TRANSFERABLE_MIN_CHARS } from './src/components/utils/diff/diffWorkerClient';`,
    { define: { 'import.meta.url': '"https://localhost/src/components/utils/diff/diffWorkerClient.ts"' } },
);

test('diffViewport binary search handles empty lists, boundaries, and pure insertions/deletions', () => {
    assert.equal(findFirstIntersectingChangeIndex([], 'left', 1), 0);

    const changes = [
        { originalStartLineNumber: 5, originalEndLineNumber: 8, modifiedStartLineNumber: 5, modifiedEndLineNumber: 8 },
        // Pure insertion on left at line 15 -> end = 14
        { originalStartLineNumber: 15, originalEndLineNumber: 14, modifiedStartLineNumber: 15, modifiedEndLineNumber: 18 },
        { originalStartLineNumber: 30, originalEndLineNumber: 32, modifiedStartLineNumber: 34, modifiedEndLineNumber: 36 },
    ];
    assert.equal(findFirstIntersectingChangeIndex(changes, 'left', 1), 0);
    assert.equal(findFirstIntersectingChangeIndex(changes, 'left', 8), 0);
    assert.equal(findFirstIntersectingChangeIndex(changes, 'left', 9), 1);
    assert.equal(findFirstIntersectingChangeIndex(changes, 'left', 15), 1);
    assert.equal(findFirstIntersectingChangeIndex(changes, 'left', 16), 2);
    assert.equal(findFirstIntersectingChangeIndex(changes, 'left', 50), 3);

    assert.equal(findFirstIntersectingChangeIndex(changes, 'right', 17), 1);
    assert.equal(findFirstIntersectingChangeIndex(changes, 'right', 19), 2);
});

test('collectVisibleLineDecorations clamps giant change blocks and skips empty sides', () => {
    const changes = [
        { originalStartLineNumber: 1, originalEndLineNumber: 100_000, modifiedStartLineNumber: 1, modifiedEndLineNumber: 0 },
        { originalStartLineNumber: 100_005, originalEndLineNumber: 100_010, modifiedStartLineNumber: 20, modifiedEndLineNumber: 25 },
    ];
    assert.deepEqual(
        collectVisibleLineDecorations(changes, 'left', 500, 560),
        [{ startLine: 500, endLine: 560 }],
    );
    assert.deepEqual(
        collectVisibleLineDecorations(changes, 'right', 1, 100),
        [{ startLine: 20, endLine: 25 }],
    );
});

test('collectVisibleInlinePairs deduplicates overlapping windows and respects maxLines', () => {
    const changes = [
        { originalStartLineNumber: 10, originalEndLineNumber: 500, modifiedStartLineNumber: 10, modifiedEndLineNumber: 500 },
    ];
    const leftWin = expandVisibleLineWindow([{ startLineNumber: 20, endLineNumber: 30 }], 1000, 0);
    const rightWin = expandVisibleLineWindow([{ startLineNumber: 25, endLineNumber: 35 }], 1000, 0);
    const pairs = collectVisibleInlinePairs(changes, leftWin, rightWin, 10);
    assert.equal(pairs.length, 10);
    const keys = new Set(pairs.map(p => `${p.leftLine}:${p.rightLine}`));
    assert.equal(keys.size, 10);

    const capped = collectVisibleInlinePairs(changes, { startLine: 10, endLine: 500 }, { startLine: 10, endLine: 500 });
    assert.equal(capped.length, DIFF_VIEWPORT_MAX_INLINE_LINES);
});

test('collectVisibleSyncButtonIndices binary-searches right viewport including one preceding entry', () => {
    const changes = Array.from({ length: 4000 }, (_, i) => {
        const line = i * 5 + 1;
        return { originalStartLineNumber: line, originalEndLineNumber: line, modifiedStartLineNumber: line, modifiedEndLineNumber: line };
    });
    const visibleIndices = collectVisibleSyncButtonIndices(changes, 10_000, 10_050);
    assert.ok(visibleIndices.length <= 20);
    assert.ok(visibleIndices.includes(2000));
});

test('createInlineDiffCache bounds entries and supports clear()', () => {
    const cache = createInlineDiffCache(2);
    cache.set('a', { leftSegments: [], rightSegments: [], tooLarge: false });
    cache.set('b', null);
    cache.set('c', { leftSegments: [{ startCol: 1, endCol: 2 }], rightSegments: [], tooLarge: false });
    assert.equal(cache.has('a'), false);
    assert.equal(cache.has('b'), true);
    assert.equal(cache.has('c'), true);
    cache.clear();
    assert.equal(cache.has('b'), false);
    assert.equal(cache.has('c'), false);
});

test('diffWorkerClient uses Transferable ArrayBuffers for large payloads, terminates on completion/cancel, and reuses warm worker for small normal diffs', async () => {
    const spawned = [];
    class FakeWorker {
        constructor() {
            this.terminated = false;
            this.posts = [];
            spawned.push(this);
        }
        postMessage(msg, transfer) {
            this.posts.push({ msg, transfer });
            queueMicrotask(() => {
                if (!this.terminated) {
                    this.onmessage?.({ data: { type: 'changes', requestId: msg.requestId, changes: [], navigationChanges: [] } });
                }
            });
        }
        terminate() {
            this.terminated = true;
        }
    }

    const controller = createDiffWorkerController(() => new FakeWorker());
    await controller.compare('{"a":1}', '{"a":2}', { exact: false, keepText: false });
    assert.equal(spawned.length, 1);
    assert.equal(spawned[0].terminated, false, 'small normal diff keeps warm worker');
    await controller.compare('{"a":1}', '{"a":3}', { exact: false, keepText: false });
    assert.equal(spawned.length, 1, 'second small normal diff reuses warm worker');
    assert.equal(typeof spawned[0].posts[0].msg.leftText, 'string');
    assert.equal(spawned[0].posts[0].transfer, undefined);

    const largeText = 'x'.repeat(DIFF_WORKER_TRANSFERABLE_MIN_CHARS);
    await controller.compare(largeText, largeText, { exact: false, keepText: false });
    assert.equal(spawned.length, 1);
    const largePost = spawned[0].posts.at(-1);
    assert.ok(largePost.msg.leftBuffer instanceof ArrayBuffer);
    assert.ok(largePost.msg.rightBuffer instanceof ArrayBuffer);
    assert.equal(largePost.transfer.length, 2);
    assert.equal(spawned[0].terminated, true, 'large normal diff terminates worker immediately after returning changes');
    assert.equal(spawned[0].onmessage, null);
    assert.equal(spawned[0].onerror, null);
    assert.equal(spawned[0].onmessageerror, null);

    // Lone UTF-16 surrogates skip TextEncoder Transferable so unpaired code units are never replaced with U+FFFD.
    const loneLeft = 'a'.repeat(DIFF_WORKER_TRANSFERABLE_MIN_CHARS) + '\uD800';
    const loneRight = 'b'.repeat(DIFF_WORKER_TRANSFERABLE_MIN_CHARS);
    await controller.compare(loneLeft, loneRight, { exact: true, keepText: false });
    const lonePost = spawned.at(-1).posts.at(-1);
    assert.equal(lonePost.msg.leftText, loneLeft);
    assert.equal(lonePost.msg.leftBuffer, undefined);
    assert.ok(lonePost.msg.rightBuffer instanceof ArrayBuffer);
    assert.equal(lonePost.transfer.length, 1);

    // In-flight cancellation terminates the active worker and rejects with AbortError.
    class HangingWorker extends FakeWorker {
        postMessage(msg, transfer) { this.posts.push({ msg, transfer }); }
    }
    const hanging = [];
    const cancelController = createDiffWorkerController(() => { const w = new HangingWorker(); hanging.push(w); return w; });
    const pending = cancelController.compare('a', 'b', { exact: false });
    cancelController.cancel();
    assert.equal(hanging[0].terminated, true);
    await assert.rejects(pending, /Cancelled/);

    // Error handling terminates worker and rejects.
    class ErrorWorker extends FakeWorker {
        postMessage() { queueMicrotask(() => this.onmessage?.({ data: { type: 'error', message: 'boom' } })); }
    }
    const errWorkers = [];
    const errController = createDiffWorkerController(() => { const w = new ErrorWorker(); errWorkers.push(w); return w; });
    await assert.rejects(errController.compare('a', 'b', { exact: false }), /boom/);
    assert.equal(errWorkers[0].terminated, true);
});

const workerBundle = await build({
    entryPoints: ['src/components/workers/jsonRepairDiff.worker.ts'],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
});

function createWorkerHarness() {
    const messages = [];
    const selfObj = { postMessage: (message) => messages.push(message) };
    runInNewContext(workerBundle.outputFiles[0].text, { self: selfObj, TextDecoder, Uint8Array });
    return (payload) => {
        selfObj.onmessage({ data: payload });
        return JSON.parse(JSON.stringify(messages.at(-1)));
    };
}

test('unified worker computes normal Diff via leftText and ArrayBuffer, clears state when keepText=false, and binary-searches repair inline', () => {
    const send = createWorkerHarness();
    const leftText = '{\n  "a": 1,\n  "b":   2\n}';
    const rightText = '{\n  "a": 9,\n  "b": 2\n}';
    const expected = computeLineDiff(leftText.split('\n'), rightText.split('\n'), { exact: false });

    const textRes = send({ type: 'compare', requestId: 7, exact: false, keepText: false, leftText, rightText });
    assert.equal(textRes.requestId, 7);
    assert.deepEqual(textRes.changes, expected);
    assert.deepEqual(textRes.navigationChanges, expected);
    assert.deepEqual(send({ type: 'inline', start: 1, end: 10, requestId: 8 }).inline, [], 'worker releases retained lines when keepText=false');

    const encoder = new TextEncoder();
    const bufRes = send({
        type: 'compare',
        requestId: 9,
        exact: false,
        keepText: false,
        leftBuffer: encoder.encode(leftText).buffer,
        rightBuffer: encoder.encode(rightText).buffer,
    });
    assert.deepEqual(bufRes.changes, expected);

    // Repair exact mode preserves binary-searched inline highlights across thousands of separate change blocks.
    const leftRepair = Array.from({ length: 3000 }, (_, i) => (i % 2 === 0 ? `{"id":${i},"v":"old-${i}"}` : `{"same":${i}}`));
    const rightRepair = leftRepair.map((line, i) => (i % 2 === 0 ? line.replace('old-', 'new-') : line));
    const compareRepair = send({ type: 'compare', requestId: 10, exact: true, keepText: true, left: leftRepair, right: rightRepair });
    assert.equal(compareRepair.changes.length, 1500);
    const inlineMid = send({ type: 'inline', start: 1201, end: 1206, requestId: 11 });
    assert.equal(inlineMid.inline.length, 3);
    assert.deepEqual(inlineMid.inline.map((r) => r.rightLine), [1201, 1203, 1205]);

    // Unequal-line replacement hunks still pair overlapping lines for inline diff.
    const unequalRes = send({
        type: 'compare',
        requestId: 12,
        exact: true,
        keepText: true,
        left: ['alpha', 'bravo'],
        right: ['delta', 'echo', 'foxtrot'],
    });
    assert.equal(unequalRes.changes.length, 1);
    const unequalInline = send({ type: 'inline', start: 1, end: 3, requestId: 13 });
    assert.equal(unequalInline.inline.length, 2);
});

const runtimeBundled = await build({
    stdin: { contents: `export { createDiffEditorRuntime } from './src/components/composables/diffEditorRuntime';`, resolveDir: process.cwd(), loader: 'ts' },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    define: { 'import.meta.url': '"https://localhost/src/components/utils/diff/diffWorkerClient.ts"' },
    plugins: [{
        name: 'viewport-runtime-fixtures',
        setup(build) {
            build.onResolve({ filter: /(?:monacoRuntime|monacoThemes|monacoTextareaAttrs|diffMonaco|diffEngine)$/ }, (args) => ({ path: args.path, namespace: 'fixture' }));
            build.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
                contents: path.endsWith('monacoRuntime')
                    ? 'export const monacoApi = fixture.monaco; export const optimizeLargeEditorLineMapping = () => {};'
                    : path.endsWith('monacoThemes')
                        ? "export const getJsonToolThemeForLanguage = () => 'theme';"
                        : path.endsWith('monacoTextareaAttrs')
                            ? 'export const ensureMonacoTextareaAttrs = () => ({ disconnect() {} });'
                            : path.endsWith('diffEngine')
                                ? 'export const computeLineDiff = () => fixture.changes; export const computeInlineDiff = () => ({ leftSegments: [{ startCol: 1, endCol: 2 }], rightSegments: [{ startCol: 1, endCol: 2 }], tooLarge: false });'
                                : `
                                    export const buildDiffViewZoneSpecs = () => ({ leftSpecs: [], rightSpecs: [] });
                                    export const replaceDiffViewZones = (editor, cur, specs) => { fixture.viewZoneCalls.push(specs.length); return []; };
                                    export const getDiffChangeTop = () => { fixture.getDiffChangeTopCalls++; return fixture.customDiffChangeTop ?? 50; };
                                    export const layoutOneDiffEditor = editor => editor?.layout();
                                `,
            }));
        },
    }],
});

test('diffEditorRuntime lazily renders viewport decorations & sync buttons and skips viewZones only when unequal ViewZones exceed limit', async () => {
    const equalChanges = Array.from({ length: LARGE_DIFF_VIEW_ZONE_LIMIT + 2000 }, (_, i) => {
        const line = i * 2 + 1;
        return { originalStartLineNumber: line, originalEndLineNumber: line, modifiedStartLineNumber: line, modifiedEndLineNumber: line };
    });
    assert.equal(countUnequalDiffViewZones(equalChanges), 0);

    const noop = () => {};
    const disposable = () => ({ dispose: noop });
    const frames = new Map();
    let frameId = 0;
    const expectedDiffCount = LARGE_DIFF_VIEW_ZONE_LIMIT + 1000;
    const changes = Array.from({ length: expectedDiffCount }, (_, i) => {
        const line = i * 4 + 1;
        return { originalStartLineNumber: line, originalEndLineNumber: line, modifiedStartLineNumber: line, modifiedEndLineNumber: line + 1 };
    });
    assert.equal(countUnequalDiffViewZones(changes), expectedDiffCount);
    const text = Array.from({ length: 45_005 }, (_, i) => `{"k":${i}}`).join('\n');
    const fixture = {
        changes,
        editors: [],
        viewZoneCalls: [],
        getDiffChangeTopCalls: 0,
        visibleStart: 1,
        visibleEnd: 40,
    };

    const makeModel = () => ({
        text,
        lines: text.split('\n'),
        version: 1,
        disposed: false,
        getValue: () => text,
        getValueLength: () => text.length,
        getLinesContent() { return this.lines; },
        getLineContent(line) { return this.lines[line - 1] ?? ''; },
        getLineCount() { return this.lines.length; },
        getVersionId() { return this.version; },
        isDisposed() { return this.disposed; },
        dispose() { this.disposed = true; },
        updateOptions: noop,
        onDidChangeContent: disposable,
    });

    const makeEditor = (_, options) => {
        const editor = {
            model: options.model,
            scrollTop: 0,
            lastDecos: [],
            getModel: () => options.model,
            getValue: () => text,
            dispose: noop,
            layout: noop,
            deltaDecorations(_, next) { this.lastDecos = next; return next.map((__, i) => `id-${i}`); },
            getScrollTop: () => editor.scrollTop,
            getScrollLeft: () => 0,
            setScrollPosition: noop,
            setScrollTop(top) { editor.scrollTop = top; },
            setScrollLeft: noop,
            getLayoutInfo: () => ({ height: 600, contentWidth: 500, horizontalScrollbarHeight: 0, decorationsLeft: 0, decorationsWidth: 4 }),
            getOption: () => 16,
            getTopForLineNumber: (line) => (line - 1) * 16,
            getBottomForLineNumber: (line) => line * 16,
            getVisibleRanges: () => [{ startLineNumber: fixture.visibleStart, endLineNumber: fixture.visibleEnd }],
            updateOptions: noop,
            addOverlayWidget: noop,
            layoutOverlayWidget: noop,
            onDidScrollChange(cb) { editor.scrollCb = cb; return disposable(); },
            onDidLayoutChange: disposable,
        };
        fixture.editors.push(editor);
        return editor;
    };

    fixture.monaco = {
        editor: { createModel: makeModel, create: makeEditor, EditorOption: { lineHeight: 1 } },
        Range: class { constructor(sl, sc, el, ec) { this.startLineNumber = sl; this.startColumn = sc; this.endLineNumber = el; this.endColumn = ec; } },
    };

    class MockWorker {
        postMessage(msg) {
            Promise.resolve().then(() => this.onmessage?.({ data: { type: 'changes', requestId: msg.requestId, changes: fixture.changes, navigationChanges: fixture.changes } }));
        }
        terminate() {}
    }

    const module = { exports: {} };
    runInNewContext(runtimeBundled.outputFiles[0].text, {
        module,
        exports: module.exports,
        fixture,
        Worker: MockWorker,
        URL,
        console,
        TextEncoder,
        TextDecoder,
        setTimeout,
        clearTimeout,
        window: { matchMedia: () => ({ matches: true }) },
        document: { documentElement: { lang: 'en' }, createElement: () => ({ className: '', dataset: {}, style: {}, setAttribute: noop, appendChild: noop, animate: () => ({ cancel: noop }) }) },
        requestAnimationFrame: (cb) => { frames.set(++frameId, cb); return frameId; },
        cancelAnimationFrame: (id) => frames.delete(id),
    });

    const ref = (value) => ({ value });
    const state = { comparisonBusy: ref(false), diffCount: ref(0), activeDiffIndex: ref(-1), diffSyncButtons: ref([]), diffDraftLeftText: ref(''), diffDraftRightText: ref('') };
    const opts = {
        leftContainerRef: ref({}),
        rightContainerRef: ref({}),
        leftStatusRef: ref(''),
        rightStatusRef: ref(''),
        tabId: ref('tab'),
        onError: (msg) => { throw new Error(msg); },
        showMinimap: ref(false),
        fontSize: ref(12),
        wordWrap: ref(true),
        themeMode: ref('light'),
        exactComparison: ref(false),
        trackEditorFocus: noop,
        setupDoubleClickSelectString: noop,
        registerClipboardActions: noop,
        registerEncodingActions: noop,
        filterBuiltinContextMenuActions: noop,
        setupSelectionListener: () => [],
        updateLineNumberWidth: noop,
        detectIndentSize: () => 2,
    };

    const runtime = module.exports.createDiffEditorRuntime(opts, state, {
        captureDiffDraftFromEditors: noop,
        saveDiffDraft: async () => {},
        loadDiffDraftSnapshot: async () => {},
        restoreDiffDraftIntoEditors: async () => {},
        invalidate: noop,
        dispose: noop,
    });

    runtime.createDiffEditor();
    runtime.recomputeDiff();
    for (let i = 0; i < 12; i++) await Promise.resolve();

    assert.equal(state.diffCount.value, expectedDiffCount);
    assert.ok(fixture.viewZoneCalls.every((count) => count === 0), 'unequal-ViewZone normal Diff over limit creates zero ViewZone spacers');
    assert.equal(fixture.getDiffChangeTopCalls, 0, 'large unaligned mode skips full cross-editor getDiffChangeTop scans');
    assert.ok(fixture.editors[0].lastDecos.length < 150, `expected viewport-bounded decos, got ${fixture.editors[0].lastDecos.length}`);
    assert.ok(state.diffSyncButtons.value.length < 30, `expected viewport-bounded sync buttons, got ${state.diffSyncButtons.value.length}`);

    // Scrolling updates viewport decorations lazily around the new range.
    fixture.visibleStart = 12_000;
    fixture.visibleEnd = 12_040;
    fixture.editors[1].scrollTop = 11_999 * 16;
    fixture.editors[1].scrollCb({ scrollTop: fixture.editors[1].scrollTop, scrollLeft: 0 });
    while (frames.size > 0) {
        const [id, cb] = frames.entries().next().value;
        frames.delete(id);
        cb();
    }
    assert.ok(fixture.editors[1].lastDecos.some((d) => d.range.startLineNumber >= 11_960 && d.range.endLineNumber <= 12_080));
    runtime.destroyDiffEditor();
});

const diffMonacoBundled = await build({
    stdin: { contents: `export { replaceDiffViewZones } from './src/components/utils/diff/diffMonaco';`, resolveDir: process.cwd(), loader: 'ts' },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    plugins: [{
        name: 'diff-monaco-fixtures',
        setup(b) {
            b.onResolve({ filter: /monacoRuntime$/ }, () => ({ path: 'monacoRuntime', namespace: 'fixture' }));
            b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const monacoApi = {};' }));
        },
    }],
});

test('replaceDiffViewZones forces editor.render(true) after adding or clearing zones and skips safely if absent', () => {
    const noop = () => {};
    const disposable = () => ({ dispose: noop });
    const makeDomNode = () => ({ className: '', style: { setProperty: noop }, setAttribute: noop, appendChild: noop, remove: noop });
    const mod = { exports: {} };
    runInNewContext(diffMonacoBundled.outputFiles[0].text, {
        module: mod,
        exports: mod.exports,
        document: { createElement: makeDomNode },
    });

    const renderCalls = [];
    let zoneIdSeq = 0;
    const removedZones = [];
    const layoutListeners = [];
    const disposeListeners = [];
    const domStyleCalls = [];
    let currentLayout = { height: 600, width: 600, contentLeft: 32, verticalScrollbarWidth: 10 };
    const editorDom = {
        style: {
            setProperty: (name, value) => domStyleCalls.push(['set', name, value]),
            removeProperty: (name) => domStyleCalls.push(['remove', name]),
        },
    };
    const editorWithRender = {
        getModel: () => ({ getLineCount: () => 50 }),
        getDomNode: () => editorDom,
        getLayoutInfo: () => currentLayout,
        getScrollTop: () => 0,
        addOverlayWidget: noop,
        layoutOverlayWidget: noop,
        onDidLayoutChange: (cb) => {
            layoutListeners.push(cb);
            return { dispose: noop };
        },
        onDidScrollChange: disposable,
        onDidDispose: (cb) => {
            disposeListeners.push(cb);
            return { dispose: noop };
        },
        changeViewZones(cb) {
            cb({
                addZone: () => `z-${++zoneIdSeq}`,
                removeZone: (id) => removedZones.push(id),
            });
        },
        render(force) { renderCalls.push(force); },
    };

    const zoneIds = mod.exports.replaceDiffViewZones(editorWithRender, [], [{ afterLineNumber: 0, heightInPx: 600000, side: 'right' }]);
    assert.deepEqual([...zoneIds], ['z-1']);
    assert.deepEqual(renderCalls, [true]);
    assert.deepEqual(domStyleCalls.map((entry) => [...entry]), [
        ['set', '--json-tool-diff-gutter-width', '32px'],
    ]);

    currentLayout = { height: 600, width: 600, contentLeft: 68, verticalScrollbarWidth: 10 };
    layoutListeners.forEach((cb) => cb());
    assert.deepEqual(domStyleCalls.map((entry) => [...entry]), [
        ['set', '--json-tool-diff-gutter-width', '32px'],
        ['set', '--json-tool-diff-gutter-width', '68px'],
    ]);

    const clearedIds = mod.exports.replaceDiffViewZones(editorWithRender, zoneIds, []);
    assert.deepEqual([...clearedIds], []);
    assert.deepEqual(removedZones, ['z-1']);
    assert.deepEqual(renderCalls, [true, true]);

    disposeListeners.forEach((cb) => cb());
    assert.deepEqual(domStyleCalls.map((entry) => [...entry]), [
        ['set', '--json-tool-diff-gutter-width', '32px'],
        ['set', '--json-tool-diff-gutter-width', '68px'],
        ['remove', '--json-tool-diff-gutter-width'],
    ]);

    // Does not throw when an editor stub omits render() and getDomNode().
    const editorWithoutRender = {
        ...editorWithRender,
        render: undefined,
        getDomNode: undefined,
        onDidLayoutChange: disposable,
        onDidDispose: disposable,
    };
    assert.deepEqual([...mod.exports.replaceDiffViewZones(editorWithoutRender, [], [{ afterLineNumber: 1, heightInPx: 100, side: 'left' }])], ['z-2']);
});

test('collectVisibleSyncButtonIndices falls back to left visible range when right side sits inside a ViewZone', () => {
    const millionChange = [{
        originalStartLineNumber: 1,
        originalEndLineNumber: 1_000_000,
        modifiedStartLineNumber: 1,
        modifiedEndLineNumber: 0,
    }];
    assert.deepEqual(collectVisibleSyncButtonIndices(millionChange, 1, 0, 499_980, 500_020), [0]);
    assert.deepEqual(collectVisibleSyncButtonIndices(millionChange, 1, 1, 499_980, 500_020), [0]);
});

test('diffEditorRuntime goToNextDiff/goToPrevDiff center a million-line empty-right block on its sync arrow', async () => {
    const noop = () => {};
    const disposable = () => ({ dispose: noop });
    const singleHugeChange = [{
        originalStartLineNumber: 1,
        originalEndLineNumber: 1_000_000,
        modifiedStartLineNumber: 1,
        modifiedEndLineNumber: 0,
    }];
    const fixture = {
        changes: singleHugeChange,
        editors: [],
        viewZoneCalls: [],
        getDiffChangeTopCalls: 0,
        customDiffChangeTop: 10_000_000,
    };
    const makeModel = (lineCount) => ({
        version: 1,
        disposed: false,
        getValue: () => '',
        getValueLength: () => lineCount * 10,
        getLinesContent: () => [],
        getLineContent: () => '',
        getLineCount: () => lineCount,
        getVersionId() { return this.version; },
        isDisposed() { return this.disposed; },
        dispose() { this.disposed = true; },
        updateOptions: noop,
        onDidChangeContent: disposable,
    });
    let side = 0;
    const makeEditor = () => {
        const isLeft = side++ === 0;
        const model = makeModel(isLeft ? 1_000_000 : 1);
        const editor = {
            scrollTop: 0,
            dispose: noop,
            getModel: () => model,
            getLayoutInfo: () => ({ height: 800, horizontalScrollbarHeight: 0, decorationsLeft: 20, decorationsWidth: 10, width: 600, contentLeft: 20, verticalScrollbarWidth: 10 }),
            getScrollTop() { return this.scrollTop; },
            setScrollTop(v) { this.scrollTop = v; },
            getScrollLeft: () => 0,
            setScrollLeft: noop,
            setScrollPosition: noop,
            getOption: () => 20,
            deltaDecorations: () => [],
            layout: noop,
            getTopForLineNumber: (line) => (line - 1) * 20,
            getBottomForLineNumber: (line) => line * 20,
            getVisibleRanges: () => {
                if (!isLeft && editor.scrollTop > 100) return [];
                const startLine = Math.floor(editor.scrollTop / 20) + 1;
                return [{ startLineNumber: startLine, endLineNumber: startLine + 40 }];
            },
            updateOptions: noop,
            addOverlayWidget: noop,
            layoutOverlayWidget: noop,
            onDidScrollChange: disposable,
            onDidLayoutChange: disposable,
        };
        fixture.editors.push(editor);
        return editor;
    };
    fixture.monaco = {
        editor: { createModel: () => makeModel(1), create: makeEditor, EditorOption: { lineHeight: 1 } },
        Range: class { constructor(sl, sc, el, ec) { this.startLineNumber = sl; this.startColumn = sc; this.endLineNumber = el; this.endColumn = ec; } },
    };
    class MockWorker {
        postMessage(msg) {
            Promise.resolve().then(() => this.onmessage?.({ data: { type: 'changes', requestId: msg.requestId, changes: fixture.changes, navigationChanges: fixture.changes } }));
        }
        terminate() {}
    }
    const module = { exports: {} };
    runInNewContext(runtimeBundled.outputFiles[0].text, {
        module,
        exports: module.exports,
        fixture,
        Worker: MockWorker,
        URL,
        console,
        TextEncoder,
        TextDecoder,
        setTimeout,
        clearTimeout,
        window: { matchMedia: () => ({ matches: true }) },
        document: { documentElement: { lang: 'en' }, createElement: () => ({ className: '', dataset: {}, style: {}, setAttribute: noop, appendChild: noop, animate: () => ({ cancel: noop }) }) },
        requestAnimationFrame: () => 1,
        cancelAnimationFrame: noop,
    });

    const ref = (value) => ({ value });
    const state = { comparisonBusy: ref(false), diffCount: ref(0), activeDiffIndex: ref(-1), diffSyncButtons: ref([]), diffDraftLeftText: ref(''), diffDraftRightText: ref('') };
    const runtime = module.exports.createDiffEditorRuntime({
        leftContainerRef: ref({}),
        rightContainerRef: ref({}),
        leftStatusRef: ref(''),
        rightStatusRef: ref(''),
        tabId: ref('tab'),
        onError: (msg) => { throw new Error(msg); },
        showMinimap: ref(false),
        fontSize: ref(12),
        wordWrap: ref(true),
        themeMode: ref('light'),
        exactComparison: ref(false),
        trackEditorFocus: noop,
        setupDoubleClickSelectString: noop,
        registerClipboardActions: noop,
        registerEncodingActions: noop,
        filterBuiltinContextMenuActions: noop,
        setupSelectionListener: () => [],
        updateLineNumberWidth: noop,
        detectIndentSize: () => 2,
    }, state, {
        captureDiffDraftFromEditors: noop,
        saveDiffDraft: async () => {},
        loadDiffDraftSnapshot: async () => {},
        restoreDiffDraftIntoEditors: async () => {},
        invalidate: noop,
        dispose: noop,
    });

    runtime.createDiffEditor();
    runtime.recomputeDiff();
    for (let i = 0; i < 12; i++) await Promise.resolve();

    assert.equal(state.diffCount.value, 1);
    assert.equal(state.diffSyncButtons.value.length, 0);

    runtime.goToNextDiff();
    assert.equal(fixture.editors[0].scrollTop, 9_999_600);
    assert.equal(fixture.editors[1].scrollTop, 9_999_600);
    assert.deepEqual(JSON.parse(JSON.stringify(state.diffSyncButtons.value)), [{ top: 400, changeIndex: 0 }]);

    fixture.editors[0].scrollTop = 0;
    fixture.editors[1].scrollTop = 0;
    runtime.goToPrevDiff();
    assert.equal(fixture.editors[0].scrollTop, 9_999_600);
    assert.equal(fixture.editors[1].scrollTop, 9_999_600);
    assert.deepEqual(JSON.parse(JSON.stringify(state.diffSyncButtons.value)), [{ top: 400, changeIndex: 0 }]);
    runtime.destroyDiffEditor();
});

test('applyVisibleDiffDecorations and applyDiffChangeSync ignore out-of-range stale lineNumbers safely', async () => {
    const helperBundled = await build({
        stdin: {
            contents: `
                export { applyVisibleDiffDecorations } from './src/components/utils/diff/diffViewportRendering';
                export { applyDiffChangeSync } from './src/components/utils/diff/diffSyncActions';
            `,
            resolveDir: process.cwd(),
            loader: 'ts',
        },
        bundle: true,
        write: false,
        format: 'cjs',
        platform: 'node',
        plugins: [{
            name: 'helper-monaco-stub',
            setup(b) {
                b.onResolve({ filter: /monacoRuntime$/ }, (args) => ({ path: args.path, namespace: 'stub' }));
                b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
                    contents: `
                        export const monacoApi = {
                            Range: class { constructor(sl, sc, el, ec) { this.startLineNumber = sl; this.startColumn = sc; this.endLineNumber = el; this.endColumn = ec; } },
                        };
                    `,
                }));
            },
        }],
    });
    const mod = { exports: {} };
    runInNewContext(helperBundled.outputFiles[0].text, { module: mod, exports: mod.exports });
    const { applyVisibleDiffDecorations, applyDiffChangeSync } = mod.exports;

    const makeStrictModel = (lines, version = 1) => ({
        lines,
        version,
        getVersionId() { return this.version; },
        getLineCount() { return this.lines.length; },
        getLineContent(line) {
            if (line < 1 || line > this.lines.length) throw new Error('Illegal value for lineNumber');
            return this.lines[line - 1];
        },
        getLineMaxColumn(line) {
            if (line < 1 || line > this.lines.length) throw new Error('Illegal value for lineNumber');
            return this.lines[line - 1].length + 1;
        },
        getValueInRange() { return 'range'; },
        pushStackElement() {},
    });

    const leftModel = makeStrictModel(Array.from({ length: 50 }, (_, i) => `"a": ${i}`), 1);
    const shrunkRightModel = makeStrictModel(['{}'], 2);
    const leftDecos = [];
    const rightDecos = [];
    const leftEdits = [];
    const rightEdits = [];
    const makeEditor = (model, edits, visibleEnd) => ({
        getModel: () => model,
        getVisibleRanges: () => [{ startLineNumber: 1, endLineNumber: visibleEnd }],
        deltaDecorations: (_prev, next) => next.map((_, i) => `d-${i}`),
        executeEdits: (_src, list) => edits.push(...list),
    });

    const staleChange = [{ originalStartLineNumber: 1, originalEndLineNumber: 50, modifiedStartLineNumber: 1, modifiedEndLineNumber: 50 }];
    const result = applyVisibleDiffDecorations({
        leftEditor: makeEditor(leftModel, leftEdits, 50),
        rightEditor: makeEditor(shrunkRightModel, rightEdits, 1),
        changes: staleChange,
        diffRevision: 1,
        isExact: false,
        lastViewportDecorationKey: '',
        leftDecorations: leftDecos,
        rightDecorations: rightDecos,
        inlineLeftDecorations: [],
        inlineRightDecorations: [],
        inlineDiffCache: createInlineDiffCache(),
        loadedComputeInlineDiff: () => ({ leftSegments: [{ startCol: 1, endCol: 3 }], rightSegments: [{ startCol: 1, endCol: 3 }], tooLarge: false }),
        onRequestLoadDiffEngine: () => {},
        force: true,
    });
    assert.ok(result !== null);

    applyDiffChangeSync(
        makeEditor(leftModel, leftEdits, 50),
        makeEditor(shrunkRightModel, rightEdits, 1),
        staleChange[0],
        'right',
    );
    applyDiffChangeSync(
        makeEditor(leftModel, leftEdits, 50),
        makeEditor(shrunkRightModel, rightEdits, 1),
        staleChange[0],
        'left',
    );
    assert.equal(rightEdits.length, 0);
    assert.equal(leftEdits.length, 0);
});

test('diffEditorRuntime rejects stale render/sync/navigation actions when models mutate before Worker finishes', async () => {
    const noop = () => {};
    const disposable = () => ({ dispose: noop });
    let pendingWorker = null;
    const fixture = {
        changes: [{ originalStartLineNumber: 1, originalEndLineNumber: 10, modifiedStartLineNumber: 1, modifiedEndLineNumber: 10 }],
        editors: [],
        viewZoneCalls: [],
        getDiffChangeTopCalls: 0,
        customDiffChangeTop: 100,
    };

    const makeStrictModel = (lines) => {
        let changeCb = null;
        return {
            lines,
            version: 1,
            disposed: false,
            getValue() { return this.lines.join('\n'); },
            getValueLength() { return this.lines.join('\n').length; },
            getLinesContent() { return this.lines; },
            getLineContent(line) {
                if (line < 1 || line > this.lines.length) throw new Error('Illegal value for lineNumber');
                return this.lines[line - 1];
            },
            getLineMaxColumn(line) {
                if (line < 1 || line > this.lines.length) throw new Error('Illegal value for lineNumber');
                return this.lines[line - 1].length + 1;
            },
            getValueInRange: () => '',
            pushStackElement: noop,
            getLineCount() { return this.lines.length; },
            getVersionId() { return this.version; },
            isDisposed() { return this.disposed; },
            dispose() { this.disposed = true; },
            updateOptions: noop,
            onDidChangeContent(cb) { changeCb = cb; return disposable(); },
            triggerShrink(nextLines) {
                this.lines = nextLines;
                this.version += 1;
                changeCb?.({});
            },
        };
    };

    const models = [
        makeStrictModel(Array.from({ length: 10 }, (_, i) => `"left": ${i}`)),
        makeStrictModel(Array.from({ length: 10 }, (_, i) => `"right": ${i}`)),
    ];
    let nextModel = 0;
    const makeEditor = (_container, options) => {
        const model = options.model;
        const editor = {
            scrollTop: 0,
            dispose: noop,
            getModel: () => model,
            getLayoutInfo: () => ({ height: 600, horizontalScrollbarHeight: 0, decorationsLeft: 20, decorationsWidth: 10, width: 600, contentLeft: 20, verticalScrollbarWidth: 10 }),
            getScrollTop() { return this.scrollTop; },
            setScrollTop(v) { this.scrollTop = v; },
            getScrollLeft: () => 0,
            setScrollLeft: noop,
            setScrollPosition: noop,
            executeEdits: () => { throw new Error('should not execute stale sync'); },
            getOption: () => 20,
            deltaDecorations: () => [],
            layout: noop,
            getTopForLineNumber: (line) => (line - 1) * 20,
            getBottomForLineNumber: (line) => line * 20,
            getVisibleRanges: () => [{ startLineNumber: 1, endLineNumber: model.getLineCount() }],
            updateOptions: noop,
            addOverlayWidget: noop,
            layoutOverlayWidget: noop,
            onDidScrollChange(cb) { editor.scrollCb = cb; return disposable(); },
            onDidLayoutChange: disposable,
        };
        fixture.editors.push(editor);
        return editor;
    };

    fixture.monaco = {
        editor: { createModel: () => models[nextModel++], create: makeEditor, EditorOption: { lineHeight: 1 } },
        Range: class { constructor(sl, sc, el, ec) { this.startLineNumber = sl; this.startColumn = sc; this.endLineNumber = el; this.endColumn = ec; } },
    };

    class DeferredWorker {
        postMessage(msg) {
            pendingWorker = () => this.onmessage?.({ data: { type: 'changes', requestId: msg.requestId, changes: fixture.changes, navigationChanges: fixture.changes } });
        }
        terminate() {}
    }

    const module = { exports: {} };
    runInNewContext(runtimeBundled.outputFiles[0].text, {
        module,
        exports: module.exports,
        fixture,
        Worker: DeferredWorker,
        URL,
        console,
        TextEncoder,
        TextDecoder,
        setTimeout,
        clearTimeout,
        window: { matchMedia: () => ({ matches: true }) },
        document: { documentElement: { lang: 'en' }, createElement: () => ({ className: '', dataset: {}, style: {}, setAttribute: noop, appendChild: noop, animate: () => ({ cancel: noop }) }) },
        requestAnimationFrame: (cb) => { cb(); return 1; },
        cancelAnimationFrame: noop,
    });

    const ref = (value) => ({ value });
    const state = { comparisonBusy: ref(false), diffCount: ref(0), activeDiffIndex: ref(-1), diffSyncButtons: ref([]), diffDraftLeftText: ref(''), diffDraftRightText: ref('') };
    const runtime = module.exports.createDiffEditorRuntime({
        leftContainerRef: ref({}),
        rightContainerRef: ref({}),
        leftStatusRef: ref(''),
        rightStatusRef: ref(''),
        tabId: ref('tab'),
        onError: (msg) => { throw new Error(msg); },
        showMinimap: ref(false),
        fontSize: ref(12),
        wordWrap: ref(true),
        themeMode: ref('light'),
        exactComparison: ref(false),
        trackEditorFocus: noop,
        setupDoubleClickSelectString: noop,
        registerClipboardActions: noop,
        registerEncodingActions: noop,
        filterBuiltinContextMenuActions: noop,
        setupSelectionListener: () => [],
        updateLineNumberWidth: noop,
        detectIndentSize: () => 2,
    }, state, {
        captureDiffDraftFromEditors: noop,
        saveDiffDraft: async () => {},
        loadDiffDraftSnapshot: async () => {},
        restoreDiffDraftIntoEditors: async () => {},
        invalidate: noop,
        dispose: noop,
    });

    runtime.createDiffEditor();
    runtime.recomputeDiff();
    pendingWorker();
    for (let i = 0; i < 12; i++) await Promise.resolve();
    assert.equal(state.diffSyncButtons.value.length, 1);

    // Shrink the right model without awaiting recompute: all stale actions must safely bail out.
    models[1].triggerShrink(['{}']);
    assert.equal(state.diffSyncButtons.value.length, 0);
    fixture.editors[0].scrollCb({ scrollTop: 0, scrollLeft: 0 });
    runtime.updateDiffSyncButtons();
    runtime.handleDiffSync(0, 'right');
    runtime.goToNextDiff();
    assert.equal(state.diffSyncButtons.value.length, 0);

    // Commit fresh diff results matching the shrunk model -> sync buttons resume cleanly.
    fixture.changes = [{ originalStartLineNumber: 1, originalEndLineNumber: 10, modifiedStartLineNumber: 1, modifiedEndLineNumber: 1 }];
    runtime.recomputeDiff();
    pendingWorker();
    for (let i = 0; i < 12; i++) await Promise.resolve();
    assert.equal(state.diffSyncButtons.value.length, 1);
    runtime.destroyDiffEditor();
});

test('mapDiffLineNumber & computeLargeDiffSyncedScrollTop handle insertions, deletions, replacements, boundaries, and fallback', () => {
    const changes = [
        // Pure insertion at line 1 of left (3 lines inserted on right)
        { originalStartLineNumber: 1, originalEndLineNumber: 0, modifiedStartLineNumber: 1, modifiedEndLineNumber: 3 },
        // Pure deletion on left lines 10..12
        { originalStartLineNumber: 10, originalEndLineNumber: 12, modifiedStartLineNumber: 13, modifiedEndLineNumber: 12 },
        // Unequal replacement: left 20..22 (span 2) -> right 20..26 (span 6)
        { originalStartLineNumber: 20, originalEndLineNumber: 22, modifiedStartLineNumber: 20, modifiedEndLineNumber: 26 },
    ];
    // Before / after pure insertion
    assert.equal(mapDiffLineNumber(changes, 'left', 1, 100), 4);
    assert.equal(mapDiffLineNumber(changes, 'right', 1, 100), 1);
    assert.equal(mapDiffLineNumber(changes, 'right', 4, 100), 1);
    // Deletion region & post-deletion offset
    assert.equal(mapDiffLineNumber(changes, 'left', 11, 100), 13);
    assert.equal(mapDiffLineNumber(changes, 'left', 13, 100), 13);
    assert.equal(mapDiffLineNumber(changes, 'right', 13, 100), 13);
    // Unequal replacement linear interpolation & symmetry after block
    assert.equal(mapDiffLineNumber(changes, 'left', 20, 100), 20);
    assert.equal(mapDiffLineNumber(changes, 'left', 21, 100), 23);
    assert.equal(mapDiffLineNumber(changes, 'left', 22, 100), 26);
    assert.equal(mapDiffLineNumber(changes, 'left', 25, 100), 29);
    assert.equal(mapDiffLineNumber(changes, 'right', 29, 100), 25);
    assert.equal(mapDiffLineNumber([], 'left', 50, 20), 20);

    const makeScrollEditor = (lineCount, topPx) => ({
        getModel: () => ({ getLineCount: () => lineCount }),
        getLayoutInfo: () => ({ height: 200, horizontalScrollbarHeight: 0 }),
        getOption: () => 20,
        getScrollHeight: () => lineCount * 20,
        getVisibleRanges: () => [{ startLineNumber: Math.floor(topPx / 20) + 1 }],
        getTopForLineNumber: (line) => (line - 1) * 20,
    });
    const leftEditor = makeScrollEditor(50, 200);
    const rightEditor = makeScrollEditor(100, 0);
    // Top and bottom snaps
    assert.equal(computeLargeDiffSyncedScrollTop(leftEditor, rightEditor, { scrollTop: 0, scrollHeight: 1000 }, changes, 'left'), 0);
    assert.equal(computeLargeDiffSyncedScrollTop(leftEditor, rightEditor, { scrollTop: 800, scrollHeight: 1000 }, changes, 'left'), 1800);
    // Line 11 (scrollTop = 200) maps to line 13 (top = 240)
    assert.equal(computeLargeDiffSyncedScrollTop(leftEditor, rightEditor, { scrollTop: 200, scrollHeight: 1000 }, changes, 'left'), 240);
    // Line 25 + 6px sub-line offset (scrollTop = 486, line 25 top = 480) maps to line 29 top (560) + 6 = 566
    const leftAt25 = makeScrollEditor(50, 486);
    assert.equal(computeLargeDiffSyncedScrollTop(leftAt25, rightEditor, { scrollTop: 486, scrollHeight: 1000 }, changes, 'left'), 566);
    // Missing getTopForLineNumber falls back cleanly to proportional mapping
    assert.equal(computeLargeDiffSyncedScrollTop(
        { getLayoutInfo: () => ({ height: 200 }), getScrollHeight: () => 1000 },
        { getLayoutInfo: () => ({ height: 200 }), getScrollHeight: () => 2000 },
        { scrollTop: 400, scrollHeight: 1000 },
        changes,
        'left',
    ), 900);
});

test('normal large Diff uses unaligned navigation bounds & syncs scroll by mapped line, and exactComparison renders inline diffs on re-entry without keepText', async () => {
    const noop = () => {};
    const disposable = () => ({ dispose: noop });
    const frames = new Map();
    let frameId = 0;
    const largeChanges = Array.from({ length: LARGE_DIFF_VIEW_ZONE_LIMIT + 5 }, (_, i) => ({
        originalStartLineNumber: 500 + i * 2,
        originalEndLineNumber: 500 + i * 2,
        modifiedStartLineNumber: 2000 + i * 3,
        modifiedEndLineNumber: 2001 + i * 3,
    }));
    const textLeft = Array.from({ length: 35_000 }, (_, i) => `{"left":${i}}`).join('\n');
    const textRight = Array.from({ length: 35_000 }, (_, i) => `{"right":${i}}`).join('\n');
    const workerPosts = [];
    const fixture = {
        changes: largeChanges,
        editors: [],
        viewZoneCalls: [],
        getDiffChangeTopCalls: 0,
    };

    const makeModel = (content) => ({
        lines: content.split('\n'),
        version: 1,
        disposed: false,
        getValue: () => content,
        getValueLength: () => content.length,
        getLinesContent() { return this.lines; },
        getLineContent(line) { return this.lines[line - 1] ?? ''; },
        getLineCount() { return this.lines.length; },
        getVersionId() { return this.version; },
        isDisposed() { return this.disposed; },
        dispose() { this.disposed = true; },
        updateOptions: noop,
        onDidChangeContent: disposable,
    });

    let sideIndex = 0;
    const makeEditor = (_container, options) => {
        const isRight = sideIndex++ % 2 === 1;
        const editor = {
            model: options.model,
            scrollTop: 0,
            scrollLeft: 0,
            lastDecos: [],
            revealed: [],
            getModel: () => editor.model,
            getValue: () => editor.model.getValue(),
            dispose: noop,
            layout: noop,
            deltaDecorations(_, next) { this.lastDecos = next; return next.map((__, i) => `d-${i}`); },
            revealRangeInCenterIfOutsideViewport(r) { this.revealed.push(r); },
            getScrollTop() { return this.scrollTop; },
            setScrollTop(top) { this.scrollTop = top; },
            getScrollLeft() { return this.scrollLeft; },
            setScrollLeft(left) { this.scrollLeft = left; },
            getScrollHeight() { return this.model.getLineCount() * 20; },
            setScrollPosition: noop,
            getLayoutInfo: () => ({ height: 600, horizontalScrollbarHeight: 0, decorationsLeft: 20, decorationsWidth: 10 }),
            getOption: () => 20,
            getTopForLineNumber: (line) => (line - 1) * 20,
            getBottomForLineNumber: (line) => line * 20,
            getVisibleRanges: () => {
                const startLine = Math.floor(editor.scrollTop / 20) + 1;
                return [{ startLineNumber: startLine, endLineNumber: startLine + 30 }];
            },
            updateOptions: noop,
            addOverlayWidget: noop,
            layoutOverlayWidget: noop,
            onDidScrollChange(cb) { editor.scrollCb = cb; return disposable(); },
            onDidLayoutChange: disposable,
        };
        editor._isRight = isRight;
        fixture.editors.push(editor);
        return editor;
    };

    fixture.monaco = {
        editor: { createModel: (text) => makeModel(text), create: makeEditor, EditorOption: { lineHeight: 1 } },
        Range: class { constructor(sl, sc, el, ec) { this.startLineNumber = sl; this.startColumn = sc; this.endLineNumber = el; this.endColumn = ec; } },
    };

    class MockWorker {
        postMessage(msg) {
            workerPosts.push(msg);
            if (msg.type === 'compare') {
                Promise.resolve().then(() => this.onmessage?.({
                    data: { type: 'changes', requestId: msg.requestId, changes: fixture.changes, navigationChanges: fixture.changes },
                }));
            }
        }
        terminate() {}
    }

    const module = { exports: {} };
    runInNewContext(runtimeBundled.outputFiles[0].text, {
        module,
        exports: module.exports,
        fixture,
        Worker: MockWorker,
        URL,
        console,
        TextEncoder,
        TextDecoder,
        setTimeout,
        clearTimeout,
        window: { matchMedia: () => ({ matches: true }) },
        document: { documentElement: { lang: 'en' }, createElement: () => ({ className: '', dataset: {}, style: {}, setAttribute: noop, appendChild: noop, animate: () => ({ cancel: noop }) }) },
        requestAnimationFrame: (cb) => { frames.set(++frameId, cb); return frameId; },
        cancelAnimationFrame: (id) => frames.delete(id),
    });

    const ref = (value) => ({ value });
    const state = { comparisonBusy: ref(false), diffCount: ref(0), activeDiffIndex: ref(-1), diffSyncButtons: ref([]), diffDraftLeftText: ref(textLeft), diffDraftRightText: ref(textRight) };
    const opts = {
        localeState: { left: { text: textLeft, viewState: null }, right: { text: textRight, viewState: null }, activeDiffIndex: -1 },
        leftContainerRef: ref({}),
        rightContainerRef: ref({}),
        leftStatusRef: ref(''),
        rightStatusRef: ref(''),
        tabId: ref('tab'),
        onError: (msg) => { throw new Error(msg); },
        showMinimap: ref(false),
        fontSize: ref(12),
        wordWrap: ref(true),
        themeMode: ref('light'),
        exactComparison: ref(false),
        trackEditorFocus: noop,
        setupDoubleClickSelectString: noop,
        registerClipboardActions: noop,
        registerEncodingActions: noop,
        filterBuiltinContextMenuActions: noop,
        setupSelectionListener: () => [],
        updateLineNumberWidth: noop,
        detectIndentSize: () => 2,
    };

    const runtime = module.exports.createDiffEditorRuntime(opts, state, {
        captureDiffDraftFromEditors: noop,
        saveDiffDraft: async () => true,
        loadDiffDraftSnapshot: async () => {},
        restoreDiffDraftIntoEditors: async () => {},
        invalidate: noop,
        dispose: noop,
    });

    // 1. Normal large Diff (exactComparison = false): left line 500 vs right line 2000 must scroll independently.
    runtime.createDiffEditor();
    runtime.recomputeDiff();
    for (let i = 0; i < 12; i++) await Promise.resolve();
    runtime.goToNextDiff();
    assert.ok(fixture.editors[0].scrollTop < 15_000, `left scrolled independently to line 500, got ${fixture.editors[0].scrollTop}`);
    assert.ok(fixture.editors[1].scrollTop > 30_000, `right scrolled independently to line 2000, got ${fixture.editors[1].scrollTop}`);

    // Scrolling left in large Diff mode must sync right by mapped diff line + scrollLeft.
    fixture.editors[0].scrollTop = 10_000;
    fixture.editors[0].scrollLeft = 24;
    fixture.editors[0].scrollCb({ scrollTop: 10_000, scrollLeft: 24, scrollHeight: 35_000 * 20, scrollTopChanged: true, scrollLeftChanged: true });
    assert.equal(fixture.editors[1].scrollTop, 40_020);
    assert.equal(fixture.editors[1].scrollLeft, 24);

    // Reverse scroll sync: scrolling right maps back to left and preserves horizontal offset.
    fixture.editors[1].scrollTop = 40_020;
    fixture.editors[1].scrollLeft = 48;
    fixture.editors[1].scrollCb({ scrollTop: 40_020, scrollLeft: 48, scrollHeight: 35_000 * 20, scrollTopChanged: true, scrollLeftChanged: true });
    assert.equal(fixture.editors[0].scrollTop, 10_000);
    assert.equal(fixture.editors[0].scrollLeft, 48);

    // 2. Exit and re-enter in exactComparison mode: keepText must be false, inline decorations still render & reveal.
    runtime.destroyDiffEditor();
    opts.exactComparison.value = true;
    fixture.changes = [{ originalStartLineNumber: 1, originalEndLineNumber: 1, modifiedStartLineNumber: 1, modifiedEndLineNumber: 1 }];
    runtime.createDiffEditor();
    fixture.editors[2].getModel().lines = ['{"a":1}'];
    fixture.editors[3].getModel().lines = ['{"a":9}'];
    fixture.editors[2].getModel().getValue = () => '{"a":1}';
    fixture.editors[3].getModel().getValue = () => '{"a":9}';
    runtime.recomputeDiff();
    for (let i = 0; i < 12; i++) await Promise.resolve();
    assert.equal(workerPosts.at(-1).keepText, false);
    assert.ok(fixture.editors[2].lastDecos.some((d) => d.options?.inlineClassName === 'diff-inline-delete'));
    assert.ok(fixture.editors[3].lastDecos.some((d) => d.options?.inlineClassName === 'diff-inline-insert'));

    runtime.goToNextDiff();
    assert.ok(fixture.editors[3].revealed.length >= 1);
    runtime.destroyDiffEditor();
});
