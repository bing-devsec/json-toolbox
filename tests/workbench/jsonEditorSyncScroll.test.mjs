import assert from 'node:assert/strict';
import test from 'node:test';

import { computeLineAnchoredScrollTop, computeSyncedScrollLeft, computeSyncedScrollTop, useEditorSyncScroll } from '../../src/components/workbench/editor/useEditorSyncScroll.ts';

function createMockEditor({ scrollTop = 0, scrollLeft = 0, scrollHeight = 2000, scrollWidth = 1200, viewportHeight = 800, contentWidth = 600, valueLength = 100, lineCount, getVisibleRanges, getTopForLineNumber } = {}) {
    const listeners = new Set();
    const calls = { top: [], left: [] };
    const model = {
        disposed: false,
        length: valueLength,
        lineCount,
        isDisposed() { return this.disposed; },
        getValueLength() { return this.length; },
        ...(lineCount !== undefined ? { getLineCount() { return this.lineCount; } } : {}),
    };
    const editor = {
        scrollTop,
        scrollLeft,
        scrollHeight,
        scrollWidth,
        viewportHeight,
        contentWidth,
        model,
        calls,
        getModel() { return this.model; },
        getScrollTop() { return this.scrollTop; },
        getScrollLeft() { return this.scrollLeft; },
        getScrollHeight() { return this.scrollHeight; },
        getScrollWidth() { return this.scrollWidth; },
        getLayoutInfo() { return { height: this.viewportHeight, contentWidth: this.contentWidth }; },
        ...(getVisibleRanges ? { getVisibleRanges() { return getVisibleRanges(this); } } : {}),
        ...(getTopForLineNumber ? { getTopForLineNumber(line) { return getTopForLineNumber(line, this); } } : {}),
        setScrollTop(nextTop) {
            this.calls.top.push(nextTop);
            const changed = this.scrollTop !== nextTop;
            this.scrollTop = nextTop;
            this.emitScroll({ scrollTopChanged: changed, scrollLeftChanged: false });
        },
        setScrollLeft(nextLeft) {
            this.calls.left.push(nextLeft);
            const changed = this.scrollLeft !== nextLeft;
            this.scrollLeft = nextLeft;
            this.emitScroll({ scrollTopChanged: false, scrollLeftChanged: changed });
        },
        onDidScrollChange(cb) {
            listeners.add(cb);
            return { dispose() { listeners.delete(cb); } };
        },
        emitScroll({ scrollTopChanged = false, scrollLeftChanged = false, scrollHeightChanged = false, scrollWidthChanged = false } = {}) {
            const event = {
                scrollTop: this.scrollTop,
                scrollLeft: this.scrollLeft,
                scrollWidth: this.scrollWidth,
                scrollHeight: this.scrollHeight,
                scrollTopChanged,
                scrollLeftChanged,
                scrollHeightChanged,
                scrollWidthChanged,
            };
            for (const cb of [...listeners]) cb(event);
        },
        listenerCount() { return listeners.size; },
    };
    return editor;
}

function createHarness(inputOpts = {}, outputOpts = {}) {
    const inputEditor = createMockEditor(inputOpts);
    const outputEditor = createMockEditor(outputOpts);
    const runtime = { inputEditor, outputEditor };
    const syncScrollEnabled = { value: true };
    const syncScrollDisposables = [];
    const api = useEditorSyncScroll({
        runtime,
        syncScrollEnabled,
        syncScrollDisposables,
        disposeAll(items) { items.forEach((d) => d.dispose()); items.length = 0; },
        pushDisposables(target, item) { target.push(item); },
    });
    api.setupSyncScroll();
    return { ...api, runtime, inputEditor, outputEditor, syncScrollEnabled, syncScrollDisposables };
}

test('computeSyncedScrollTop maps max scrollable range accurately for equal, unequal and non-scrollable heights', () => {
    assert.equal(computeSyncedScrollTop(0, 1600, 800, 10000, 800), 0);
    assert.equal(computeSyncedScrollTop(400, 1600, 800, 10000, 800), 4600);
    assert.equal(computeSyncedScrollTop(800, 1600, 800, 10000, 800), 9200);
    assert.equal(computeSyncedScrollTop(950, 1600, 800, 10000, 800), 9200);
    assert.equal(computeSyncedScrollTop(-20, 1600, 800, 10000, 800), 0);
    assert.equal(computeSyncedScrollTop(321, 3000, 800, 3000, 800), 321);
    assert.equal(computeSyncedScrollTop(100, 600, 800, 5000, 800), null);
    assert.equal(computeSyncedScrollTop(100, 5000, 800, 600, 800), null);
    assert.equal(computeSyncedScrollLeft(300, 1000, 600), 300);
    assert.equal(computeSyncedScrollLeft(700, 1000, 600), 400);
    assert.equal(computeSyncedScrollLeft(100, 500, 600), null);
});

test('scroll events isolate vertical, horizontal, and layout-only changes across panes', () => {
    const h = createHarness(
        { scrollHeight: 1600, viewportHeight: 800, scrollWidth: 2000, contentWidth: 600, scrollTop: 0, scrollLeft: 0 },
        { scrollHeight: 10000, viewportHeight: 800, scrollWidth: 900, contentWidth: 600, scrollTop: 4600, scrollLeft: 250 },
    );

    // Horizontal scroll on left must NOT reset right's scrollTop.
    h.inputEditor.scrollLeft = 400;
    h.inputEditor.emitScroll({ scrollLeftChanged: true, scrollTopChanged: false });
    assert.equal(h.outputEditor.scrollLeft, 300);
    assert.equal(h.outputEditor.scrollTop, 4600);
    assert.deepEqual(h.outputEditor.calls.top, []);

    // Vertical scroll on left to exact bottom must NOT reset right's scrollLeft.
    h.inputEditor.scrollLeft = 0;
    h.inputEditor.scrollTop = 800;
    h.inputEditor.emitScroll({ scrollTopChanged: true, scrollLeftChanged: false });
    assert.equal(h.outputEditor.scrollTop, 9200);
    assert.equal(h.outputEditor.scrollLeft, 300);
    assert.deepEqual(h.outputEditor.calls.left, [300]);

    // Pure layout height/width change must not scroll either side.
    h.outputEditor.calls.top.length = 0;
    h.outputEditor.calls.left.length = 0;
    h.inputEditor.scrollHeight = 1800;
    h.inputEditor.emitScroll({ scrollHeightChanged: true, scrollWidthChanged: true });
    assert.deepEqual(h.outputEditor.calls.top, []);
    assert.deepEqual(h.outputEditor.calls.left, []);
});

test('synchronous guard prevents ping-pong recursion and preserves every trailing scroll frame', () => {
    const h = createHarness(
        { scrollHeight: 1600, viewportHeight: 800 },
        { scrollHeight: 10000, viewportHeight: 800 },
    );

    for (const top of [100, 250, 500, 790, 800]) {
        h.inputEditor.scrollTop = top;
        h.inputEditor.emitScroll({ scrollTopChanged: true });
    }
    assert.deepEqual(h.inputEditor.calls.top, []);
    assert.equal(h.outputEditor.scrollTop, 9200);
    assert.deepEqual(h.outputEditor.calls.top, [1150, 2875, 5750, 9085, 9200]);

    // Reverse direction (output -> input) must also sync synchronously without bouncing back.
    h.outputEditor.calls.top.length = 0;
    h.outputEditor.scrollTop = 4600;
    h.outputEditor.emitScroll({ scrollTopChanged: true });
    assert.equal(h.inputEditor.scrollTop, 400);
    assert.deepEqual(h.outputEditor.calls.top, []);
});

test('sync respects empty/disposed targets, toggle switch, runWithoutSyncScroll suspension, and disposal', () => {
    const h = createHarness({ scrollHeight: 2000, viewportHeight: 800 }, { scrollHeight: 2000, viewportHeight: 800, valueLength: 0 });
    h.inputEditor.scrollTop = 500;
    h.inputEditor.emitScroll({ scrollTopChanged: true });
    assert.equal(h.outputEditor.scrollTop, 0);

    h.outputEditor.model.length = 50;
    h.syncScrollEnabled.value = false;
    h.inputEditor.emitScroll({ scrollTopChanged: true });
    assert.equal(h.outputEditor.scrollTop, 0);

    h.syncScrollEnabled.value = true;
    h.runWithoutSyncScroll(() => {
        h.inputEditor.scrollTop = 300;
        h.inputEditor.emitScroll({ scrollTopChanged: true });
        h.outputEditor.scrollTop = 900;
        h.outputEditor.emitScroll({ scrollTopChanged: true });
    });
    assert.equal(h.inputEditor.scrollTop, 300);
    assert.equal(h.outputEditor.scrollTop, 900);

    // Even if a callback throws, runWithoutSyncScroll must restore normal syncing.
    assert.throws(() => h.runWithoutSyncScroll(() => { throw new Error('restore failure'); }), /restore failure/);
    h.inputEditor.scrollTop = 600;
    h.inputEditor.emitScroll({ scrollTopChanged: true });
    assert.equal(h.outputEditor.scrollTop, 600);

    assert.equal(h.inputEditor.listenerCount(), 1);
    assert.equal(h.outputEditor.listenerCount(), 1);
    h.syncScrollDisposables.forEach((d) => d.dispose());
    assert.equal(h.inputEditor.listenerCount(), 0);
    assert.equal(h.outputEditor.listenerCount(), 0);
});

test('million-line unfolded left vs folded right anchors by model line without jitter or ratio explosion', () => {
    const LINE_COUNT = 1_000_000;
    const LINE_HEIGHT = 20;
    const FOLD_START = 10;
    const FOLD_END_SCROLLED = 999_900;
    const FIRST_AFTER = 999_901; // 10 visible before + 100 visible after = 110 visible lines = 2200px (max 1400px)

    const topUnfolded = (line) => (line - 1) * LINE_HEIGHT;
    const visibleLinesUnfolded = (ed) => [{ startLineNumber: Math.min(LINE_COUNT, Math.floor(ed.scrollTop / LINE_HEIGHT) + 1) }];

    const topFolded = (line) => {
        if (line <= FOLD_START) return (line - 1) * LINE_HEIGHT;
        if (line <= FOLD_END_SCROLLED) return (FOLD_START - 1) * LINE_HEIGHT; // Monaco projects hidden lines to fold header line 10 (180px)
        return (FOLD_START + (line - FIRST_AFTER)) * LINE_HEIGHT; // line 999,901 => 200px
    };
    const visibleLinesFolded = (ed) => {
        const visualIdx = Math.floor(ed.scrollTop / LINE_HEIGHT);
        const line = visualIdx < FOLD_START ? visualIdx + 1 : FIRST_AFTER + (visualIdx - FOLD_START);
        return [{ startLineNumber: Math.min(LINE_COUNT, line) }];
    };

    const h = createHarness(
        { lineCount: LINE_COUNT, scrollHeight: LINE_COUNT * LINE_HEIGHT, viewportHeight: 800, getVisibleRanges: visibleLinesUnfolded, getTopForLineNumber: topUnfolded },
        { lineCount: LINE_COUNT, scrollHeight: 110 * LINE_HEIGHT, viewportHeight: 800, getVisibleRanges: visibleLinesFolded, getTopForLineNumber: topFolded },
    );

    // 1. Before fold: 1:1 tracking with sub-line pixel precision.
    h.inputEditor.scrollTop = 85; // line 5 + 5px
    h.inputEditor.emitScroll({ scrollTopChanged: true });
    assert.equal(h.outputEditor.scrollTop, 85);

    // 2. Inside fold (lines 10 -> 11 -> 500,000 -> 999,900): pins cleanly at fold header line 10 (180px), zero redundant writes.
    h.inputEditor.scrollTop = topUnfolded(10); // 180
    h.inputEditor.emitScroll({ scrollTopChanged: true });
    assert.equal(h.outputEditor.scrollTop, 180);
    const writesAtHeader = h.outputEditor.calls.top.length;

    for (const hiddenLine of [11, 500_000, FOLD_END_SCROLLED]) {
        h.inputEditor.scrollTop = topUnfolded(hiddenLine) + 7;
        h.inputEditor.emitScroll({ scrollTopChanged: true });
        assert.equal(h.outputEditor.scrollTop, 180, `hidden line ${hiddenLine} must stay pinned at fold header 180px`);
    }
    assert.equal(h.outputEditor.calls.top.length, writesAtHeader, 'scrolling inside folded body must perform zero DOM/scrollTop updates');

    // 3. Past fold: resumes 1:1 alignment immediately on line 999,901 and reaches exact bottom.
    h.inputEditor.scrollTop = topUnfolded(FIRST_AFTER) + 6;
    h.inputEditor.emitScroll({ scrollTopChanged: true });
    assert.equal(h.outputEditor.scrollTop, 206);

    h.inputEditor.scrollTop = LINE_COUNT * LINE_HEIGHT - 800;
    h.inputEditor.emitScroll({ scrollTopChanged: true });
    assert.equal(h.outputEditor.scrollTop, 110 * LINE_HEIGHT - 800);

    // 4. Reverse direction (folded right -> unfolded left): no ratio explosion when crossing fold boundary.
    h.inputEditor.calls.top.length = 0;
    h.outputEditor.scrollTop = 200; // visual line after fold = model line 999,901
    h.outputEditor.emitScroll({ scrollTopChanged: true });
    assert.equal(h.inputEditor.scrollTop, topUnfolded(FIRST_AFTER));
    assert.ok(computeLineAnchoredScrollTop(h.outputEditor, h.inputEditor, { scrollTop: 200, scrollHeight: 110 * LINE_HEIGHT }) === topUnfolded(FIRST_AFTER));
});

test('folded target shorter than viewport skips scrolling and different line counts use proportional fallback', () => {
    const LINE_COUNT = 1_000_000;
    const hShort = createHarness(
        { lineCount: LINE_COUNT, scrollHeight: LINE_COUNT * 20, viewportHeight: 800, getVisibleRanges: () => [{ startLineNumber: 500_000 }], getTopForLineNumber: (l) => (l - 1) * 20 },
        { lineCount: LINE_COUNT, scrollHeight: 400, viewportHeight: 800, getVisibleRanges: () => [{ startLineNumber: 1 }], getTopForLineNumber: () => 0 },
    );
    hShort.inputEditor.scrollTop = 10_000_000;
    hShort.inputEditor.emitScroll({ scrollTopChanged: true });
    assert.deepEqual(hShort.outputEditor.calls.top, []);

    const hDiff = createHarness(
        { lineCount: 100, scrollHeight: 1600, viewportHeight: 800, getVisibleRanges: () => [{ startLineNumber: 50 }], getTopForLineNumber: (l) => (l - 1) * 16 },
        { lineCount: 10_000, scrollHeight: 10000, viewportHeight: 800, getVisibleRanges: () => [{ startLineNumber: 1 }], getTopForLineNumber: (l) => (l - 1) * 16 },
    );
    hDiff.inputEditor.scrollTop = 400; // 50% of maxTop
    hDiff.inputEditor.emitScroll({ scrollTopChanged: true });
    assert.equal(hDiff.outputEditor.scrollTop, 4600);
});
