import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

import { monacoApi } from '../monaco/monacoRuntime';

import type { DiffLineChange, InlineDiffResult } from './diffEngine';
import { collectVisibleInlinePairs, collectVisibleLineDecorations, createInlineDiffCache, DIFF_VIEWPORT_MAX_INLINE_LINES, expandVisibleLineWindow } from './diffViewport';
import type { DiffWorkerInlineRow } from './diffWorkerClient';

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
    inlineLeftDecorations: string[];
    inlineRightDecorations: string[];
    inlineDiffCache: ReturnType<typeof createInlineDiffCache>;
    loadedComputeInlineDiff: ((left: string, right: string) => InlineDiffResult | null) | null;
    onRequestLoadDiffEngine: (revision: number) => void;
    force?: boolean;
}

export interface VisibleDiffDecorationResult {
    lastViewportDecorationKey: string;
    leftDecorations: string[];
    rightDecorations: string[];
    inlineLeftDecorations: string[];
    inlineRightDecorations: string[];
}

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
        force = false,
    } = state;
    const leftModel = leftEditor.getModel();
    const rightModel = rightEditor.getModel();
    if (!leftModel || !rightModel) return null;

    let {
        lastViewportDecorationKey,
        leftDecorations,
        rightDecorations,
        inlineLeftDecorations,
        inlineRightDecorations,
    } = state;

    if (changes.length === 0) {
        lastViewportDecorationKey = '';
        if (leftDecorations.length) leftDecorations = leftEditor.deltaDecorations(leftDecorations, []);
        if (rightDecorations.length) rightDecorations = rightEditor.deltaDecorations(rightDecorations, []);
        if (inlineLeftDecorations.length) inlineLeftDecorations = leftEditor.deltaDecorations(inlineLeftDecorations, []);
        if (inlineRightDecorations.length) inlineRightDecorations = rightEditor.deltaDecorations(inlineRightDecorations, []);
        return { lastViewportDecorationKey, leftDecorations, rightDecorations, inlineLeftDecorations, inlineRightDecorations };
    }

    const leftWindow = expandVisibleLineWindow(leftEditor.getVisibleRanges(), leftModel.getLineCount());
    const rightWindow = expandVisibleLineWindow(rightEditor.getVisibleRanges(), rightModel.getLineCount());
    const cacheKey = `${diffRevision}:${leftWindow?.startLine ?? 0}-${leftWindow?.endLine ?? 0}:${rightWindow?.startLine ?? 0}-${rightWindow?.endLine ?? 0}:${Boolean(loadedComputeInlineDiff)}:${isExact}`;
    if (!force && cacheKey === lastViewportDecorationKey) return null;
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

    if (!isExact) {
        const inlinePairs = collectVisibleInlinePairs(changes, leftWindow, rightWindow, DIFF_VIEWPORT_MAX_INLINE_LINES);
        if (inlinePairs.length > 0) {
            if (!loadedComputeInlineDiff) {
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
    }

    leftDecorations = leftEditor.deltaDecorations(leftDecorations, leftDecos);
    rightDecorations = rightEditor.deltaDecorations(rightDecorations, rightDecos);
    return { lastViewportDecorationKey, leftDecorations, rightDecorations, inlineLeftDecorations, inlineRightDecorations };
};

export interface ApplyWorkerInlineRowsParams {
    leftEditor: monaco.editor.IStandaloneCodeEditor;
    rightEditor: monaco.editor.IStandaloneCodeEditor;
    inline: DiffWorkerInlineRow[];
    inlineLeftDecorations: string[];
    inlineRightDecorations: string[];
    pendingRevealIndex: number | null;
    navigationChanges: DiffLineChange[];
}

export const applyWorkerInlineRows = (params: ApplyWorkerInlineRowsParams): { inlineLeftDecorations: string[]; inlineRightDecorations: string[] } => {
    const {
        leftEditor,
        rightEditor,
        inline,
        pendingRevealIndex,
        navigationChanges,
    } = params;
    const leftDecos: monaco.editor.IModelDeltaDecoration[] = [];
    const rightDecos: monaco.editor.IModelDeltaDecoration[] = [];
    for (const row of inline) {
        for (const seg of row.leftSegments) {
            leftDecos.push({
                range: new monacoApi.Range(row.leftLine, seg.startCol, row.leftLine, seg.endCol),
                options: { inlineClassName: 'diff-inline-delete' },
            });
        }
        for (const seg of row.rightSegments) {
            rightDecos.push({
                range: new monacoApi.Range(row.rightLine, seg.startCol, row.rightLine, seg.endCol),
                options: { inlineClassName: 'diff-inline-insert' },
            });
        }
    }
    const inlineLeftDecorations = leftEditor.deltaDecorations(params.inlineLeftDecorations, leftDecos);
    const inlineRightDecorations = rightEditor.deltaDecorations(params.inlineRightDecorations, rightDecos);

    if (pendingRevealIndex !== null) {
        const navigationChange = navigationChanges[pendingRevealIndex];
        const row = inline.find((item) => item.changeIndex === pendingRevealIndex);
        if (row) {
            const segment = row.rightSegments[0] || row.leftSegments[0];
            const editor = row.rightSegments.length ? rightEditor : leftEditor;
            const line = row.rightSegments.length ? row.rightLine : row.leftLine;
            if (segment) editor.revealRangeInCenterIfOutsideViewport(new monacoApi.Range(line, segment.startCol, line, segment.endCol));
        } else if (navigationChange) {
            const hasRight = navigationChange.modifiedEndLineNumber >= navigationChange.modifiedStartLineNumber;
            const editor = hasRight ? rightEditor : leftEditor;
            const line = hasRight ? navigationChange.modifiedStartLineNumber : navigationChange.originalStartLineNumber;
            editor.revealRangeInCenterIfOutsideViewport(new monacoApi.Range(line, 1, line, 1));
        }
    }

    return { inlineLeftDecorations, inlineRightDecorations };
};
