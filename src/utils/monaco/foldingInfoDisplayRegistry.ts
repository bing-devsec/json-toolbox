export interface JsonFoldingInfoController {
    enableUpdateAndRefresh: () => void;
    clearInfoElements: () => void;
    dispose: () => void;
}

// 将折叠信息显示控制器保存在外部映射中，避免在 Monaco 编辑器实例上挂载私有 `.__*` 属性。
const foldingInfoControllers = new WeakMap<object, JsonFoldingInfoController>();

export const registerFoldingInfoController = (editor: object, controller: JsonFoldingInfoController): void => {
    const existing = foldingInfoControllers.get(editor);
    if (existing && existing !== controller) {
        foldingInfoControllers.delete(editor);
        existing.dispose();
    }
    foldingInfoControllers.set(editor, controller);
};

export const unregisterFoldingInfoController = (editor: object): void => {
    foldingInfoControllers.delete(editor);
};

export const refreshFoldingInfoDisplay = (editor: object | null | undefined): void => {
    if (!editor) return;
    foldingInfoControllers.get(editor)?.enableUpdateAndRefresh();
};

export const clearFoldingInfoDisplay = (editor: object | null | undefined): void => {
    if (!editor) return;
    foldingInfoControllers.get(editor)?.clearInfoElements();
};
