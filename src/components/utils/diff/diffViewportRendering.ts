import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

import { monacoApi } from '../monaco/monacoRuntime';

import type { DiffLineChange, InlineDiffResult } from './diffEngine';
import { collectVisibleInlinePairs, collectVisibleLineDecorations, createInlineDiffCache, DIFF_VIEWPORT_MAX_INLINE_LINES, expandVisibleLineWindow } from './diffViewport';

const getModelLineText = (model: monaco.editor.ITextModel, lineNumber: number): string => {
    const lineCount = model.getLineCount();
    if (lineNumber < 1 || lineNumber > lineCount) return '';
    const modelWithLine = model as monaco.editor.ITextModel & { getLineContent?: (line: number) => string };
    if (typeof modelWithLine.getLineContent === 'function') return modelWithLine.getLineContent(lineNumber);
    return model.getLinesContent()[lineNumber - 1] ?? '';
};

export interface VisibleDiffDecorationState {
    leftEditor: monaco.editor.IStandaloneCodeEditor;
    rightEditor: monaco.editor.IStandaloneCodeEditor;
    changes: DiffLineChange[];
    diffRevision: number;
    isExact: boolean;
    lastViewportDecorationKey: string;
    leftDecorations: string[];
    rightDecorations: string[];
    inlineDiffCache: ReturnType<typeof createInlineDiffCache>;
    loadedComputeInlineDiff: ((left: string, right: string) => InlineDiffResult | null) | null;
    onRequestLoadDiffEngine: (revision: number) => void;
    pendingRevealIndex?: number | null;
    navigationChanges?: DiffLineChange[];
    force?: boolean;
}

export interface VisibleDiffDecorationResult {
    lastViewportDecorationKey: string;
    leftDecorations: string[];
    rightDecorations: string[];
    revealedPendingIndex: boolean;
}

const isLineInDiffChange = (line: number, start: number, end: number): boolean => end >= start && line >= start && line <= end;

export const applyVisibleDiffDecorations = (state: VisibleDiffDecorationState): VisibleDiffDecorationResult | null => {
    const {
        leftEditor,
        rightEditor,
        changes,
        diffRevision,
        isExact,
        inlineDiffCache,
        loadedComputeInlineDiff,
        onRequestLoadDiffEngine,
        pendingRevealIndex = null,
        navigationChanges = [],
        force = false,
    } = state;
    const leftModel = leftEditor.getModel();
    const rightModel = rightEditor.getModel();
    if (!leftModel || !rightModel) return null;

    let {
        lastViewportDecorationKey,
        leftDecorations,
        rightDecorations,
    } = state;

    if (changes.length === 0) {
        lastViewportDecorationKey = '';
        if (leftDecorations.length) leftDecorations = leftEditor.deltaDecorations(leftDecorations, []);
        if (rightDecorations.length) rightDecorations = rightEditor.deltaDecorations(rightDecorations, []);
        return { lastViewportDecorationKey, leftDecorations, rightDecorations, revealedPendingIndex: false };
    }

    const leftWindow = expandVisibleLineWindow(leftEditor.getVisibleRanges(), leftModel.getLineCount());
    const rightWindow = expandVisibleLineWindow(rightEditor.getVisibleRanges(), rightModel.getLineCount());
    const cacheKey = `${diffRevision}:${leftWindow?.startLine ?? 0}-${leftWindow?.endLine ?? 0}:${rightWindow?.startLine ?? 0}-${rightWindow?.endLine ?? 0}:${Boolean(loadedComputeInlineDiff)}:${isExact}`;
    if (!force && pendingRevealIndex == null && cacheKey === lastViewportDecorationKey) return null;
    lastViewportDecorationKey = cacheKey;

    const leftDecos: monaco.editor.IModelDeltaDecoration[] = [];
    const rightDecos: monaco.editor.IModelDeltaDecoration[] = [];

    if (leftWindow) {
        for (const block of collectVisibleLineDecorations(changes, 'left', leftWindow.startLine, leftWindow.endLine)) {
            leftDecos.push({
                range: new monacoApi.Range(block.startLine, 1, block.endLine, 1),
                options: { isWholeLine: true, className: 'diff-line-delete' },
            });
        }
    }
    if (rightWindow) {
        for (const block of collectVisibleLineDecorations(changes, 'right', rightWindow.startLine, rightWindow.endLine)) {
            rightDecos.push({
                range: new monacoApi.Range(block.startLine, 1, block.endLine, 1),
                options: { isWholeLine: true, className: 'diff-line-insert' },
            });
        }
    }

    let revealedPendingIndex = false;
    const pendingChange = pendingRevealIndex !== null && pendingRevealIndex >= 0 ? navigationChanges[pendingRevealIndex] : undefined;
    let inlineDeferred = false;

    const inlinePairs = collectVisibleInlinePairs(changes, leftWindow, rightWindow, DIFF_VIEWPORT_MAX_INLINE_LINES);
    if (inlinePairs.length > 0) {
        if (!loadedComputeInlineDiff) {
            inlineDeferred = true;
            onRequestLoadDiffEngine(diffRevision);
        } else {
            const leftVer = leftModel.getVersionId();
            const rightVer = rightModel.getVersionId();
            const leftLineCount = leftModel.getLineCount();
            const rightLineCount = rightModel.getLineCount();
            for (const { leftLine, rightLine } of inlinePairs) {
                if (leftLine < 1 || leftLine > leftLineCount || rightLine < 1 || rightLine > rightLineCount) continue;
                const pairKey = `${leftVer}:${rightVer}:${leftLine}:${rightLine}`;
                let inline = inlineDiffCache.get(pairKey);
                if (inline === undefined && !inlineDiffCache.has(pairKey)) {
                    inline = loadedComputeInlineDiff(
                        getModelLineText(leftModel, leftLine),
                        getModelLineText(rightModel, rightLine),
                    );
                    inlineDiffCache.set(pairKey, inline);
                }
                if (!inline) continue;
                if (
                    !revealedPendingIndex &&
                    pendingChange &&
                    (isLineInDiffChange(leftLine, pendingChange.originalStartLineNumber, pendingChange.originalEndLineNumber) ||
                        isLineInDiffChange(rightLine, pendingChange.modifiedStartLineNumber, pendingChange.modifiedEndLineNumber))
                ) {
                    const seg = inline.rightSegments[0] || inline.leftSegments[0];
                    if (seg) {
                        const targetEditor = inline.rightSegments.length ? rightEditor : leftEditor;
                        const targetLine = inline.rightSegments.length ? rightLine : leftLine;
                        targetEditor.revealRangeInCenterIfOutsideViewport?.(new monacoApi.Range(targetLine, seg.startCol, targetLine, seg.endCol));
                        revealedPendingIndex = true;
                    }
                }
                for (const seg of inline.leftSegments) {
                    leftDecos.push({
                        range: new monacoApi.Range(leftLine, seg.startCol, leftLine, seg.endCol),
                        options: { inlineClassName: 'diff-inline-delete' },
                    });
                }
                for (const seg of inline.rightSegments) {
                    rightDecos.push({
                        range: new monacoApi.Range(rightLine, seg.startCol, rightLine, seg.endCol),
                        options: { inlineClassName: 'diff-inline-insert' },
                    });
                }
            }
        }
    }

    if (pendingChange && !revealedPendingIndex && !inlineDeferred) {
        const hasRight = pendingChange.modifiedEndLineNumber >= pendingChange.modifiedStartLineNumber;
        const targetEditor = hasRight ? rightEditor : leftEditor;
        const targetLine = hasRight ? pendingChange.modifiedStartLineNumber : pendingChange.originalStartLineNumber;
        targetEditor.revealRangeInCenterIfOutsideViewport?.(new monacoApi.Range(targetLine, 1, targetLine, 1));
        revealedPendingIndex = true;
    }

    leftDecorations = leftEditor.deltaDecorations(leftDecorations, leftDecos);
    rightDecorations = rightEditor.deltaDecorations(rightDecorations, rightDecos);
    return { lastViewportDecorationKey, leftDecorations, rightDecorations, revealedPendingIndex };
};
