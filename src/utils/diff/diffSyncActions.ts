import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

import { monacoApi } from '../monaco/monacoRuntime';

import type { DiffLineChange } from './diffEngine';

interface SyncDiffBlockParams {
    targetEditor: monaco.editor.IStandaloneCodeEditor;
    sourceModel: monaco.editor.ITextModel;
    targetModel: monaco.editor.ITextModel;
    sourceStart: number;
    sourceEnd: number;
    targetStart: number;
    targetEnd: number;
    editSourceId: string;
}

const syncDiffBlockToTarget = (params: SyncDiffBlockParams): void => {
    const {
        targetEditor,
        sourceModel,
        targetModel,
        sourceStart,
        sourceEnd,
        targetStart,
        targetEnd,
        editSourceId,
    } = params;

    const sourceLineCount = Math.max(1, sourceModel.getLineCount());
    const targetLineCount = Math.max(1, targetModel.getLineCount());
    const hasSource = sourceEnd >= sourceStart;
    if (hasSource && (sourceStart < 1 || sourceEnd > sourceLineCount)) return;
    if (targetEnd >= targetStart && (targetStart < 1 || targetEnd > targetLineCount)) return;

    targetModel.pushStackElement();

    const sourceContent = hasSource
        ? sourceModel.getValueInRange(new monacoApi.Range(sourceStart, 1, sourceEnd, sourceModel.getLineMaxColumn(sourceEnd)))
        : '';

    if (targetEnd < targetStart) {
        if (hasSource) {
            const insertLine = Math.max(1, targetStart);
            const totalLines = targetLineCount;
            const range =
                insertLine > totalLines
                    ? new monacoApi.Range(totalLines, targetModel.getLineMaxColumn(totalLines), totalLines, targetModel.getLineMaxColumn(totalLines))
                    : new monacoApi.Range(insertLine, 1, insertLine, 1);
            const text = insertLine > totalLines ? '\n' + sourceContent : sourceContent + '\n';
            targetEditor.executeEdits(editSourceId, [{ range, text }]);
        }
    } else if (hasSource) {
        targetEditor.executeEdits(editSourceId, [
            {
                range: new monacoApi.Range(targetStart, 1, targetEnd, targetModel.getLineMaxColumn(targetEnd)),
                text: sourceContent,
            },
        ]);
    } else {
        const totalLines = targetLineCount;
        const delEnd = targetEnd + 1;
        const delRange =
            delEnd <= totalLines
                ? new monacoApi.Range(targetStart, 1, delEnd, 1)
                : new monacoApi.Range(
                      Math.max(1, targetStart - 1),
                      targetStart > 1 ? targetModel.getLineMaxColumn(targetStart - 1) : 1,
                      targetEnd,
                      targetModel.getLineMaxColumn(targetEnd),
                  );
        targetEditor.executeEdits(editSourceId, [{ range: delRange, text: '' }]);
    }

    targetModel.pushStackElement();
};

export const applyDiffChangeSync = (leftEditor: monaco.editor.IStandaloneCodeEditor, rightEditor: monaco.editor.IStandaloneCodeEditor, change: DiffLineChange, direction: 'left' | 'right'): void => {
    const origModel = leftEditor.getModel();
    const modModel = rightEditor.getModel();
    if (!origModel || !modModel) return;

    if (direction === 'left') {
        syncDiffBlockToTarget({
            targetEditor: leftEditor,
            sourceModel: modModel,
            targetModel: origModel,
            sourceStart: change.modifiedStartLineNumber,
            sourceEnd: change.modifiedEndLineNumber,
            targetStart: change.originalStartLineNumber,
            targetEnd: change.originalEndLineNumber,
            editSourceId: 'diff-sync-right-to-left',
        });
        return;
    }

    syncDiffBlockToTarget({
        targetEditor: rightEditor,
        sourceModel: origModel,
        targetModel: modModel,
        sourceStart: change.originalStartLineNumber,
        sourceEnd: change.originalEndLineNumber,
        targetStart: change.modifiedStartLineNumber,
        targetEnd: change.modifiedEndLineNumber,
        editSourceId: 'diff-sync-left-to-right',
    });
};

export const getUnalignedSyncButtonTop = (rightEditor: monaco.editor.IStandaloneCodeEditor | null, change: DiffLineChange, scrollTop: number): number => {
    if (!rightEditor) return -999;
    const model = rightEditor.getModel();
    const lineCount = Math.max(1, model?.getLineCount() ?? 1);
    const startLine = Math.max(1, Math.min(change.modifiedStartLineNumber, lineCount));
    if (change.modifiedEndLineNumber < change.modifiedStartLineNumber) {
        return rightEditor.getTopForLineNumber(startLine) - scrollTop;
    }
    const endLine = Math.max(startLine, Math.min(change.modifiedEndLineNumber, lineCount));
    const top = rightEditor.getTopForLineNumber(startLine);
    const lineHeight = rightEditor.getOption(monacoApi.editor.EditorOption.lineHeight);
    const bottom = endLine > startLine
        ? (rightEditor as monaco.editor.IStandaloneCodeEditor & { getBottomForLineNumber?: (n: number) => number }).getBottomForLineNumber?.(endLine)
          ?? (rightEditor.getTopForLineNumber(endLine) + lineHeight)
        : top + lineHeight;
    return (top + bottom) / 2 - scrollTop;
};
