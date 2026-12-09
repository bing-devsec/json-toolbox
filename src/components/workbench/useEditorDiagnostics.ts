import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import type { Ref } from 'vue';

import { monacoApi } from '../utils/monaco/monacoRuntime';

export interface UseEditorDiagnosticsOptions {
    getInputEditor: () => monaco.editor.IStandaloneCodeEditor | null;
    enableDiagnostics: Ref<boolean>;
    inputEditorErrors: Ref<monaco.editor.IMarker[]>;
    currentErrorIndex: Ref<number>;
}

export function useEditorDiagnostics(options: UseEditorDiagnosticsOptions) {
    const { getInputEditor, enableDiagnostics, inputEditorErrors, currentErrorIndex } = options;
    let inputMarkersListener: monaco.IDisposable | null = null;

    const refreshInputEditorErrors = () => {
        const model = getInputEditor()?.getModel();
        if (!model || !enableDiagnostics.value || model.getLanguageId() !== 'json') {
            inputEditorErrors.value = [];
            currentErrorIndex.value = -1;
            return;
        }

        const markers = monacoApi.editor.getModelMarkers({ resource: model.uri });
        const errors = markers
            .filter((m) => m.severity === monacoApi.MarkerSeverity.Error)
            .sort((a, b) => a.startLineNumber - b.startLineNumber || a.startColumn - b.startColumn);

        inputEditorErrors.value = errors;
        if (errors.length === 0) {
            currentErrorIndex.value = -1;
            return;
        }
        if (currentErrorIndex.value < 0 || currentErrorIndex.value >= errors.length) {
            currentErrorIndex.value = 0;
        }
    };

    const refreshInputMarkersListener = () => {
        inputMarkersListener?.dispose();
        inputMarkersListener = null;

        const inputModel = getInputEditor()?.getModel();
        if (!inputModel) {
            refreshInputEditorErrors();
            return;
        }

        inputMarkersListener = monacoApi.editor.onDidChangeMarkers((uris) => {
            const hit = uris.some((u) => u.toString() === inputModel.uri.toString());
            if (!hit) return;
            refreshInputEditorErrors();
        });
        refreshInputEditorErrors();
    };

    const jumpToError = (error: monaco.editor.IMarker) => {
        const inputEditor = getInputEditor();
        if (!inputEditor) return;
        const range = new monacoApi.Range(error.startLineNumber, error.startColumn, error.endLineNumber, error.endColumn);
        inputEditor.focus();
        inputEditor.setSelection(range);
        inputEditor.revealRangeInCenter(range);
    };

    const goToPrevError = () => {
        const errors = inputEditorErrors.value;
        if (!errors.length || !getInputEditor()) return;
        currentErrorIndex.value = currentErrorIndex.value <= 0 ? errors.length - 1 : currentErrorIndex.value - 1;
        jumpToError(errors[currentErrorIndex.value]);
    };

    const goToNextError = () => {
        const errors = inputEditorErrors.value;
        if (!errors.length || !getInputEditor()) return;
        currentErrorIndex.value = currentErrorIndex.value >= errors.length - 1 ? 0 : currentErrorIndex.value + 1;
        jumpToError(errors[currentErrorIndex.value]);
    };

    const disposeDiagnostics = () => {
        inputMarkersListener?.dispose();
        inputMarkersListener = null;
    };

    return {
        refreshInputEditorErrors,
        refreshInputMarkersListener,
        goToPrevError,
        goToNextError,
        jumpToError,
        disposeDiagnostics,
    };
}
