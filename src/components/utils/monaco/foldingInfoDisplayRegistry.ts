export interface JsonFoldingInfoController {
    enableUpdateAndRefresh: () => void;
    clearInfoElements: () => void;
    dispose: () => void;
}

// Keep folding display controllers out-of-band instead of attaching private `.__*` properties onto Monaco editor instances.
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
