import { FoldingRegions } from 'monaco-editor/esm/vs/editor/contrib/folding/browser/foldingRanges.js';
import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

/** 在清空文本及折叠标记的同时保留 model 与撤销历史。
 * Monaco 会在编辑期间追踪折叠装饰，但折叠区域会延后重新计算；
 * 在延迟更新执行前，全量删除会将这些标记暂时移到第 1 行。
 */
export const clearEditorContent = (editor: monaco.editor.IStandaloneCodeEditor, source: string) => {
    const model = editor.getModel();
    if (!model || model.isDisposed()) return;
    const range = model.getFullModelRange();
    if (!range.isEmpty() && !editor.executeEdits(source, [{ range, text: '' }])) return;

    if (editor.getModel() !== model || model.isDisposed() || model.getValueLength() !== 0) return;
    // 删除后立即重置，避免清理隐藏区域时重新展开旧的大型文档。
    const foldingContribution = editor.getContribution('editor.contrib.folding') as {
        foldingModel?: {
            textModel?: unknown;
            updatePost?: (regions: FoldingRegions) => void;
        };
    } | null;
    const folding = foldingContribution?.foldingModel;
    if (folding?.textModel === model && typeof folding.updatePost === 'function') {
        folding.updatePost(FoldingRegions.fromFoldRanges([]));
    }
};
