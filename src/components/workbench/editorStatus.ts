import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

import { formatFileSize } from '../utils/byteUtils';
import type { SettingsTxt } from '../utils/i18n';
import { getRuntimeJsonComplexityThresholds } from '../utils/jsonComplexity';
import { getModelUtf8ByteLength } from '../utils/monaco/modelUtf8ByteLength';
import { countSelectionMatches } from '../utils/monaco/selectionMatchCount';

export const copyTextToClipboard = async (text: string): Promise<void> => {
    try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
            return;
        }
        const textArea = document.createElement('textarea');
        textArea.value = text;
        textArea.readOnly = true;
        textArea.style.position = 'fixed';
        textArea.style.left = '-999999px';
        textArea.style.top = '-999999px';
        textArea.style.opacity = '0';
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        try {
            const success = document.execCommand('copy');
            if (!success) {
                throw new Error('execCommand failed');
            }
        } catch {
            // Ignore clipboard fallback failures.
        } finally {
            document.body.removeChild(textArea);
        }
    } catch {
        // Ignore clipboard errors.
    }
};

export interface EditorStatusCounters {
    getModelUtf8ByteLength: typeof getModelUtf8ByteLength;
    countSelectionMatches: typeof countSelectionMatches;
    formatFileSize: typeof formatFileSize;
}

const DEFAULT_COUNTERS: EditorStatusCounters = {
    getModelUtf8ByteLength,
    countSelectionMatches,
    formatFileSize,
};

export const updateEditorStatus = (editor: monaco.editor.IStandaloneCodeEditor | null, statusRef: { value: string }, settingsTxt: SettingsTxt, counters: EditorStatusCounters = DEFAULT_COUNTERS): void => {
    if (!editor) {
        statusRef.value = '';
        return;
    }

    const model = editor.getModel();
    if (!model) {
        statusRef.value = '';
        return;
    }

    const totalLines = model.getLineCount();
    const selection = editor.getSelection();
    if (!editor.hasWidgetFocus() || !selection) {
        statusRef.value = settingsTxt.statusCursor(1, 1, totalLines);
        return;
    }

    const startLine = selection.startLineNumber;
    const endLine = selection.endLineNumber;
    const startColumn = selection.startColumn;
    const endColumn = selection.endColumn;
    const hasSelection = !selection.isEmpty();
    const isFullSelection =
        hasSelection &&
        startLine === 1 &&
        startColumn === 1 &&
        endLine === totalLines &&
        endColumn === model.getLineMaxColumn(totalLines);

    if (!hasSelection) {
        statusRef.value = settingsTxt.statusCursor(startLine, startColumn, totalLines);
        return;
    }

    const selectedLines = endLine - startLine + 1;
    if (isFullSelection) {
        const selectedChars = model.getValueLengthInRange(selection);
        const fileSize = counters.formatFileSize(counters.getModelUtf8ByteLength(model));
        statusRef.value = settingsTxt.statusSelectedAll(selectedLines, selectedChars, fileSize);
        return;
    }

    const selectedText = model.getValueInRange(selection);
    const selectedChars = selectedText.length;

    if (selectedText.trim()) {
        try {
            const matchCount = counters.countSelectionMatches(model, selectedText);
            if (selectedLines === 1) {
                statusRef.value = matchCount > 1
                    ? settingsTxt.statusSelectedCharsWithMatches(selectedChars, matchCount)
                    : settingsTxt.statusSelectedChars(selectedChars);
            } else {
                statusRef.value = matchCount > 1
                    ? settingsTxt.statusSelectedLinesWithMatches(selectedLines, selectedChars, matchCount)
                    : settingsTxt.statusSelectedLines(selectedLines, selectedChars);
            }
            return;
        } catch {
            // Fall back to basic counts when search fails.
        }
    }

    statusRef.value = selectedLines === 1
        ? settingsTxt.statusSelectedChars(selectedChars)
        : settingsTxt.statusSelectedLines(selectedLines, selectedChars);
};

export interface SetupEditorSelectionListenerOptions {
    editor: monaco.editor.IStandaloneCodeEditor | null;
    statusRef: { value: string };
    onSyncGuideFocus: (editor: monaco.editor.IStandaloneCodeEditor) => void;
    onUpdateStatus: (editor: monaco.editor.IStandaloneCodeEditor, statusRef: { value: string }) => void;
}

export const setupEditorSelectionListener = (options: SetupEditorSelectionListenerOptions): monaco.IDisposable[] => {
    const { editor, statusRef, onSyncGuideFocus, onUpdateStatus } = options;
    if (!editor) return [];

    let disposed = false;
    let selectionPending = false;
    const scheduleLargeSelectionUpdate = () => {
        if (selectionPending) return;
        selectionPending = true;
        queueMicrotask(() => {
            selectionPending = false;
            if (!disposed) onUpdateStatus(editor, statusRef);
        });
    };

    const focusDisposable = editor.onDidFocusEditorWidget(() => {
        onSyncGuideFocus(editor);
        onUpdateStatus(editor, statusRef);
    });
    const blurDisposable = editor.onDidBlurEditorWidget(() => {
        onSyncGuideFocus(editor);
        onUpdateStatus(editor, statusRef);
    });
    const selectionDisposable = editor.onDidChangeCursorSelection(() => {
        const model = editor.getModel();
        if (model && !model.isDisposed() && model.getValueLength() > getRuntimeJsonComplexityThresholds().mediumChars) {
            scheduleLargeSelectionUpdate();
            return;
        }
        onUpdateStatus(editor, statusRef);
    });
    const contentDisposable = editor.onDidChangeModelContent(() => {
        onUpdateStatus(editor, statusRef);
    });
    const modelDisposable = editor.onDidChangeModel(() => {
        onUpdateStatus(editor, statusRef);
    });

    onSyncGuideFocus(editor);
    onUpdateStatus(editor, statusRef);
    return [
        focusDisposable,
        blurDisposable,
        selectionDisposable,
        contentDisposable,
        modelDisposable,
        { dispose: () => { disposed = true; } },
    ];
};
