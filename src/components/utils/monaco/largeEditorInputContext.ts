import { PagedScreenReaderStrategy } from 'monaco-editor/esm/vs/editor/browser/controller/textAreaState.js';
import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

const MIN_LARGE_MODEL_LINES = 300000;
const adapted = new WeakSet<object>();

interface SelectionLike {
    startLineNumber: number;
    endLineNumber: number;
    startColumn: number;
    endColumn: number;
    getStartPosition: () => unknown;
    getEndPosition: () => unknown;
}

interface TextAreaHandlerLike {
    _accessibilitySupport?: number;
    _accessibilityPageSize?: number;
    _modelSelections?: unknown[];
    _selections?: unknown[];
    _context?: { viewModel?: unknown };
    _textAreaInput?: {
        _browser?: { isAndroid?: boolean };
        _host?: {
            getScreenReaderContent?: () => unknown;
        };
    };
}

interface EditorModelDataInternals {
    _modelData?: {
        view?: { _textAreaHandler?: TextAreaHandlerLike };
        viewModel?: {
            model?: unknown;
            _lines?: { hiddenAreasDecorationIds?: unknown[] };
        };
    };
}

const isSelection = (selection: unknown): selection is SelectionLike => {
    if (!selection || typeof selection !== 'object') return false;
    const candidate = selection as Partial<SelectionLike>;
    return typeof candidate.getStartPosition === 'function'
        && typeof candidate.getEndPosition === 'function' && Number.isInteger(candidate.startLineNumber)
        && Number.isInteger(candidate.endLineNumber) && Number.isInteger(candidate.startColumn) && Number.isInteger(candidate.endColumn);
};

/** Keep the native input context bounded when a view page spans a large collapsed range.
 * Unknown accessibility still uses Monaco's screen-reader strategy, with real model offsets.
 * The resulting selection is restored to view coordinates for Monaco's native input host.
 */
export const optimizeLargeEditorInputContext = (editor: monaco.editor.IStandaloneCodeEditor) => {
    const editorInternals = editor as unknown as EditorModelDataInternals;
    const handler = editorInternals._modelData?.view?._textAreaHandler;
    const input = handler?._textAreaInput;
    const host = input?._host;
    const original = host?.getScreenReaderContent;
    if (!handler || !host || adapted.has(handler) || typeof original !== 'function' || typeof input?._browser?.isAndroid !== 'boolean') return;
    adapted.add(handler);
    host.getScreenReaderContent = function () {
        const model = editor.getModel();
        const viewModel = editorInternals._modelData?.viewModel;
        const hidden = viewModel?._lines?.hiddenAreasDecorationIds;
        const modelSelection = handler._modelSelections?.[0];
        const viewSelection = handler._selections?.[0];
        const pageSize = handler._accessibilityPageSize;
        if (handler._accessibilitySupport !== 0 || input?._browser?.isAndroid || !model || model.isDisposed()
            || model.getLineCount() < MIN_LARGE_MODEL_LINES || !Array.isArray(hidden) || hidden.length === 0
            || !viewModel || handler._context?.viewModel !== viewModel || viewModel.model !== model
            || !isSelection(modelSelection) || !isSelection(viewSelection) || typeof pageSize !== 'number' || !Number.isInteger(pageSize) || pageSize < 1
            || typeof model.getLineMaxColumn !== 'function' || typeof model.getValueInRange !== 'function'
            || typeof model.getValueLengthInRange !== 'function' || typeof model.modifyPosition !== 'function') {
            return original.call(this);
        }
        // This strategy returns a fresh state. Preserve its text, offsets and local newline count.
        // Only the anchor must use view coordinates: native deduceModelPosition converts it back.
        const state = PagedScreenReaderStrategy.fromEditorSelection(model, modelSelection, pageSize, true);
        state.selection = viewSelection;
        return state;
    };
};
