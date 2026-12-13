import type { DiffLineChange } from './diffEngine';

interface DiffScrollEditor {
    getScrollTop(): number;
    getScrollLeft(): number;
    setScrollPosition(position: { scrollTop: number; scrollLeft: number }): void;
}

export interface LargeDiffScrollEditor {
    getModel?(): { getLineCount?(): number } | null;
    getLayoutInfo?(): { height?: number; horizontalScrollbarHeight?: number } | null;
    getOption?(option: unknown): number;
    getScrollHeight?(): number;
    getVisibleRanges?(): readonly { startLineNumber: number }[];
    getTopForLineNumber?(lineNumber: number): number;
}

export interface LargeDiffScrollEvent {
    scrollTop: number;
    scrollHeight?: number;
}

const clampLine = (line: number, maxLine: number): number => Math.max(1, Math.min(Math.max(1, maxLine), Math.round(line)));

const estimateEditorScrollHeight = (editor: LargeDiffScrollEditor, explicitScrollHeight?: number): number => {
    if (typeof explicitScrollHeight === 'number' && Number.isFinite(explicitScrollHeight) && explicitScrollHeight > 0) return explicitScrollHeight;
    if (typeof editor.getScrollHeight === 'function') {
        const measured = editor.getScrollHeight();
        if (typeof measured === 'number' && Number.isFinite(measured) && measured > 0) return measured;
    }
    const lines = Math.max(1, editor.getModel?.()?.getLineCount?.() ?? 1);
    const lineHeight = typeof editor.getOption === 'function' ? Number(editor.getOption(1)) : 20;
    const safeLineHeight = Number.isFinite(lineHeight) && lineHeight > 0 ? lineHeight : 20;
    return lines * safeLineHeight;
};

const getEditorViewportHeight = (editor: LargeDiffScrollEditor): number => {
    const layout = editor.getLayoutInfo?.();
    if (!layout || typeof layout.height !== 'number') return 0;
    return Math.max(0, layout.height - (layout.horizontalScrollbarHeight ?? 0));
};

/** Maps a line number on one side of a Diff pair to the corresponding line on the other side. */
export const mapDiffLineNumber = (changes: readonly DiffLineChange[], fromSide: 'left' | 'right', sourceLine: number, targetLineCount: number): number => {
    const safeTargetCount = Math.max(1, targetLineCount);
    if (!changes.length) return clampLine(sourceLine, safeTargetCount);

    const fromStartKey = fromSide === 'left' ? 'originalStartLineNumber' : 'modifiedStartLineNumber';
    const fromEndKey = fromSide === 'left' ? 'originalEndLineNumber' : 'modifiedEndLineNumber';
    const toStartKey = fromSide === 'left' ? 'modifiedStartLineNumber' : 'originalStartLineNumber';
    const toEndKey = fromSide === 'left' ? 'modifiedEndLineNumber' : 'originalEndLineNumber';
    const getFromAfter = (c: DiffLineChange) => (c[fromEndKey] >= c[fromStartKey] ? c[fromEndKey] + 1 : c[fromStartKey]);
    const getToAfter = (c: DiffLineChange) => (c[toEndKey] >= c[toStartKey] ? c[toEndKey] + 1 : c[toStartKey]);

    let lo = 0;
    let hi = changes.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (getFromAfter(changes[mid]) <= sourceLine) lo = mid + 1;
        else hi = mid;
    }

    if (lo < changes.length) {
        const change = changes[lo];
        if (change[fromEndKey] >= change[fromStartKey] && sourceLine >= change[fromStartKey]) {
            if (change[toEndKey] < change[toStartKey]) return clampLine(change[toStartKey], safeTargetCount);
            const fromSpan = Math.max(1, change[fromEndKey] - change[fromStartKey]);
            const toSpan = Math.max(0, change[toEndKey] - change[toStartKey]);
            const mapped = change[toStartKey] + Math.floor(((sourceLine - change[fromStartKey]) * toSpan) / fromSpan);
            return clampLine(mapped, safeTargetCount);
        }
    }

    if (lo === 0) return clampLine(sourceLine, safeTargetCount);
    const prev = changes[lo - 1];
    return clampLine(sourceLine + (getToAfter(prev) - getFromAfter(prev)), safeTargetCount);
};

/** Computes synced scrollTop for large Diff pairs where alignment ViewZones are disabled. */
export const computeLargeDiffSyncedScrollTop = (sourceEditor: LargeDiffScrollEditor, targetEditor: LargeDiffScrollEditor, event: LargeDiffScrollEvent, changes: readonly DiffLineChange[], fromSide: 'left' | 'right'): number | null => {
    const sourceScrollHeight = estimateEditorScrollHeight(sourceEditor, event.scrollHeight);
    const targetScrollHeight = estimateEditorScrollHeight(targetEditor);
    const sourceMaxTop = sourceScrollHeight - getEditorViewportHeight(sourceEditor);
    const targetMaxTop = targetScrollHeight - getEditorViewportHeight(targetEditor);
    if (event.scrollTop <= 0) return 0;
    if (sourceMaxTop <= 0 || targetMaxTop <= 0) return null;
    if (event.scrollTop >= sourceMaxTop) return Math.round(targetMaxTop);

    const topLine = sourceEditor.getVisibleRanges?.()?.[0]?.startLineNumber;
    const targetLineCount = targetEditor.getModel?.()?.getLineCount?.() ?? 0;
    if (topLine && targetLineCount > 0 && typeof sourceEditor.getTopForLineNumber === 'function' && typeof targetEditor.getTopForLineNumber === 'function') {
        const targetLine = mapDiffLineNumber(changes, fromSide, topLine, targetLineCount);
        const rawSubOffset = Math.max(0, event.scrollTop - sourceEditor.getTopForLineNumber(topLine));
        const targetLineTop = targetEditor.getTopForLineNumber(targetLine);
        const targetLineSpan = targetLine < targetLineCount
            ? Math.max(0, targetEditor.getTopForLineNumber(targetLine + 1) - targetLineTop)
            : Math.max(0, targetScrollHeight - targetLineTop);
        return Math.round(Math.min(targetMaxTop, Math.max(0, targetLineTop + Math.min(rawSubOffset, targetLineSpan))));
    }

    const ratio = Math.min(1, Math.max(0, event.scrollTop / sourceMaxTop));
    return Math.round(ratio * targetMaxTop);
};

/** Preserve the viewport while a synchronous layout update temporarily removes alignment gaps. */
export const withPreservedDiffScroll = (editors: readonly DiffScrollEditor[], update: () => void): void => {
    const positions = editors.map((editor) => ({
        editor,
        scrollTop: editor.getScrollTop(),
        scrollLeft: editor.getScrollLeft(),
    }));
    try {
        update();
    } finally {
        for (const { editor, scrollTop, scrollLeft } of positions) {
            // Monaco's default is an immediate update; final bounds still clamp normally.
            editor.setScrollPosition({ scrollTop, scrollLeft });
        }
    }
};
