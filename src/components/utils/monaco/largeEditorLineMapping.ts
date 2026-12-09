import { Range } from 'monaco-editor/esm/vs/editor/common/core/range.js';
import { ViewLinesInsertedEvent } from 'monaco-editor/esm/vs/editor/common/viewEvents.js';
import { createModelLineProjection } from 'monaco-editor/esm/vs/editor/common/viewModel/modelLineProjection.js';
import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

import { ChunkedLineSums } from './chunkedLineSums';
import { setupLargeEditorFoldTokenRefresh } from './largeEditorFoldTokens';
import { optimizeLargeEditorFolding } from './largeEditorFolding';
import { optimizeLargeEditorInputContext } from './largeEditorInputContext';
import { optimizeLargeEditorTokenCaches, type LargeEditorGrammarLike } from './largeEditorTokenCaches';
import { optimizeLargeEditorVisibleRendering, type VisibleRenderingLinesLike } from './largeEditorVisibleRendering';
import { getVisibleLineRuns } from './visibleLineRuns';

const MAX_LOCAL_INSERT = 8192;

interface LineProjectionItem {
    isVisible(): boolean;
    getViewLineCount(): number;
}

interface ProjectedLinesAdapterLike extends VisibleRenderingLinesLike {
    modelLineProjections: LineProjectionItem[];
    _validModelVersionId: number;
    hiddenAreasDecorationIds?: unknown[];
    onModelLinesInserted?: (versionId: number, from: number, to: number, breaks: unknown[]) => unknown;
}

interface VisibleViewModelLike {
    _lines?: ProjectedLinesAdapterLike;
    coordinatesConverter?: {
        convertViewRangeToModelRange?: (range: Range) => Range;
    };
    model?: {
        getLineMaxColumn(lineNumber: number): number;
    };
    _toModelVisibleRanges?: (range: Range) => Range[];
}

// These adapters preserve Monaco 0.52's operations but avoid whole-array copies for small edits.
// The insertion algorithm follows Microsoft Monaco's MIT-licensed viewModelLines implementation.
const optimizeProjectedInsert = (lines: ProjectedLinesAdapterLike) => {
    const original = lines.onModelLinesInserted;
    if (typeof original !== 'function' || !Array.isArray(lines.modelLineProjections) || typeof lines._validModelVersionId !== 'number') return;
    lines.onModelLinesInserted = function (this: ProjectedLinesAdapterLike, versionId: number, from: number, to: number, breaks: unknown[]) {
        if (!(this.projectedModelLineLineCounts instanceof ChunkedLineSums) || breaks.length > MAX_LOCAL_INSERT) return original.call(this, versionId, from, to, breaks);
        if (!versionId || versionId <= this._validModelVersionId) return null;
        const hidden = from > 2 && !this.modelLineProjections[from - 2].isVisible();
        const outputFrom = from === 1 ? 1 : this.projectedModelLineLineCounts.getPrefixSum(from - 1) + 1;
        const inserted = breaks.map((data) => createModelLineProjection(data, !hidden));
        const counts = inserted.map((line) => line.getViewLineCount());
        this.modelLineProjections.splice(from - 1, 0, ...inserted);
        this.projectedModelLineLineCounts.insertValues(from - 1, counts);
        return new ViewLinesInsertedEvent(outputFrom, outputFrom + counts.reduce((sum, value) => sum + value, 0) - 1);
    };
};

const optimizeVisibleRanges = (view: VisibleViewModelLike) => {
    const original = view._toModelVisibleRanges;
    if (typeof original !== 'function' || !view.coordinatesConverter?.convertViewRangeToModelRange) return;
    view._toModelVisibleRanges = function (this: VisibleViewModelLike, range: Range) {
        const counts = this._lines?.projectedModelLineLineCounts;
        const hidden = this._lines?.hiddenAreasDecorationIds;
        if (!(counts instanceof ChunkedLineSums) || !Array.isArray(hidden) || range.endLineNumber - range.startLineNumber > MAX_LOCAL_INSERT) return original.call(this, range);
        const converted = this.coordinatesConverter!.convertViewRangeToModelRange!(range);
        if (!hidden.length) return [converted];
        const runs = getVisibleLineRuns(range.startLineNumber, range.endLineNumber, (line) => counts.getIndexOf(line - 1).index + 1);
        return runs.map((run, i) => new Range(run.start, i === 0 ? converted.startColumn : 1, run.end,
            i === runs.length - 1 ? converted.endColumn : this.model!.getLineMaxColumn(run.end))).filter((run, i) => i < runs.length - 1 || !run.isEmpty());
    };
};

/** Scoped adapters for Monaco 0.52's line mapping, token caches and fold markers.
 * Private API guards keep unsupported layouts on Monaco's default implementation.
 */
export const optimizeLargeEditorLineMapping = (editor: monaco.editor.IStandaloneCodeEditor) => {
    setupLargeEditorFoldTokenRefresh(editor);
    let disposed = false;
    let scheduled = false;
    const adapted = new WeakSet<object>();
    // A fulfilled folding promise owns its FoldingModel, even after the editor replaces
    // and disposes that model. Dedupe weakly so an empty/small replacement cannot keep
    // the previous large fold topology alive through this editor's event listeners.
    const observedFoldingPromises = new WeakSet<object>();
    const install = () => {
        scheduled = false;
        if (disposed) return;
        const model = editor.getModel();
        if (!model || model.isDisposed() || model.getLineCount() < 300000) return;
        optimizeLargeEditorInputContext(editor);
        // Keep all access to Monaco internals in this guarded, editor-scoped adapter.
        const view = (editor as unknown as { _modelData?: { viewModel?: VisibleViewModelLike } })._modelData?.viewModel;
        const lines = view?._lines;
        const counts = lines?.projectedModelLineLineCounts;
        if (!lines || !counts) return;
        if (!(counts instanceof ChunkedLineSums)) {
            const native = counts as { _values?: unknown; getPrefixSum?: unknown; getIndexOf?: unknown; insertValues?: unknown };
            if (!Array.isArray(native._values) || typeof native.getPrefixSum !== 'function' || typeof native.getIndexOf !== 'function' || typeof native.insertValues !== 'function') return;
            lines.projectedModelLineLineCounts = new ChunkedLineSums(native._values);
        }
        if (!adapted.has(lines)) { adapted.add(lines); optimizeProjectedInsert(lines); optimizeLargeEditorVisibleRendering(lines); }
        if (!adapted.has(view)) { adapted.add(view); optimizeVisibleRanges(view); }
        optimizeLargeEditorTokenCaches((model as unknown as { tokenization?: { _tokens?: LargeEditorGrammarLike } }).tokenization?._tokens, adapted);
        const foldingController = editor.getContribution('editor.contrib.folding') as {
            getFoldingModel?: () => Promise<Parameters<typeof optimizeLargeEditorFolding>[0]>;
        } | null;
        const foldingPromise = foldingController?.getFoldingModel?.();
        if (foldingPromise && (typeof foldingPromise === 'object' || typeof foldingPromise === 'function')
            && typeof foldingPromise.then === 'function' && !observedFoldingPromises.has(foldingPromise)) {
            observedFoldingPromises.add(foldingPromise);
            void foldingPromise.then((folding) => {
                if (disposed || !folding || adapted.has(folding) || editor.getModel() !== model
                    || editor.getContribution('editor.contrib.folding') !== foldingController) return;
                adapted.add(folding);
                optimizeLargeEditorFolding(folding);
            }, () => { /* A cancelled/disposed native folding task needs no adapter. */ });
        }
    };
    const schedule = () => {
        if (scheduled || disposed) return;
        scheduled = true;
        queueMicrotask(install);
    };
    const listeners = [editor.onDidChangeModel(schedule), editor.onDidChangeModelContent(schedule), editor.onDidChangeConfiguration(schedule), editor.onDidLayoutChange(schedule)];
    editor.onDidDispose(() => { disposed = true; listeners.forEach((listener) => listener.dispose()); });
    schedule();
};
