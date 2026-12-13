import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

/** Monaco 0.52 会在滚动或内容变更时更新词法高亮视口，
 * 但在相同 scrollTop 下触发折叠可能暴露远处的行而不会触发上述事件。
 * 此处仅通知其原生视口处理器，绝不强制将词法高亮一直计算到远处的行。
 */
export const setupLargeEditorFoldTokenRefresh = (editor: monaco.editor.IStandaloneCodeEditor) => {
    if (typeof editor.onDidChangeHiddenAreas !== 'function') return;
    let disposed = false;
    let frame: number | null = null;
    const listener = editor.onDidChangeHiddenAreas(() => {
        if (disposed || frame !== null) return;
        const model = editor.getModel();
        frame = requestAnimationFrame(() => {
            frame = null;
            if (disposed || !model || editor.getModel() !== model || model.isDisposed()
                || model.getLanguageId() !== 'json' || model.getLineCount() < 300000) return;
            // 对 Monaco 内部字段的访问须保持受保护，且作用域限定在当前编辑器。
            const modelData = (editor as unknown as {
                _modelData?: {
                    viewModel?: {
                        model?: unknown;
                        visibleLinesStabilized?: () => void;
                    };
                };
            })._modelData;
            const view = modelData?.viewModel;
            if (view?.model === model && typeof view.visibleLinesStabilized === 'function') {
                view.visibleLinesStabilized();
            }
        });
    });
    editor.onDidDispose(() => {
        disposed = true;
        listener.dispose();
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
    });
};
