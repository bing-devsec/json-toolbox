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

// 这些适配器保留 Monaco 0.52 的原有操作语义，但避免了小规模编辑时的整数组拷贝。
// 插入算法参考 Microsoft Monaco（MIT 协议）的 viewModelLines 实现。
const optimizeProjectedInsert = (lines: ProjectedLinesAdapterLike) => {
    const original = lines.onModelLinesInserted;
    if (typeof original !== 'function' || !Array.isArray(lines.modelLineProjections) || typeof lines._validModelVersionId !== 'number') return;
    lines.onModelLinesInserted = function (this: ProjectedLinesAdapterLike, versionId: number, from: number, to: number, breaks: unknown[]) {
        if (!(this.projectedModelLineLineCounts instanceof ChunkedLineSums) || breaks.length > MAX_LOCAL_INSERT) return original.call(this, versionId, from, to, breaks);
        if (!versionId || versionId <= this._validModelVersionId) return null;
        const hidden = from > 2 && !this.modelLineProjections[from - 2].isVisible();
        const outputFrom = from === 1 ? 1 : (this.projectedModelLineLineCounts.getPrefixSum(from - 1) ?? 0) + 1;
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
        const runs = getVisibleLineRuns(range.startLineNumber, range.endLineNumber, (line) => (counts.getIndexOf(line - 1).index ?? -1) + 1);
        return runs.map((run, i) => new Range(run.start, i === 0 ? converted.startColumn : 1, run.end,
            i === runs.length - 1 ? converted.endColumn : this.model!.getLineMaxColumn(run.end))).filter((run, i) => i < runs.length - 1 || !run.isEmpty());
    };
};

/** 针对 Monaco 0.52 行映射、token 缓存与折叠标记的局部适配器。
 * 通过私有 API 守卫，确保不支持的内部结构回退到 Monaco 默认实现。
 */
export const optimizeLargeEditorLineMapping = (editor: monaco.editor.IStandaloneCodeEditor) => {
    setupLargeEditorFoldTokenRefresh(editor);
    let disposed = false;
    let scheduled = false;
    const adapted = new WeakSet<object>();
    // 已兑现的折叠 Promise 会持有其 FoldingModel，即使编辑器随后替换并销毁了该 model。
    // 使用 WeakSet 去重，避免空白或小型替换模型通过编辑器的事件监听器一直引用旧的大型折叠拓扑。
    const observedFoldingPromises = new WeakSet<object>();
    const install = () => {
        scheduled = false;
        if (disposed) return;
        const model = editor.getModel();
        if (!model || model.isDisposed() || model.getLineCount() < 300000) return;
        optimizeLargeEditorInputContext(editor);
        // 将所有对 Monaco 内部字段的访问集中在这套受保护且限定于当前编辑器的适配器中。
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
            }, () => {
                // 已取消或已销毁的原生折叠任务无需适配。
            });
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
