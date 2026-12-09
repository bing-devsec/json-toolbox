export interface JsonFoldingInfoController {
    disableUpdate: (duration?: number) => void;
    enableUpdateAndRefresh: () => void;
    clearInfoElements: () => void;
}

// Keep folding display controllers out-of-band instead of attaching private `.__*` properties onto Monaco editor instances.
const foldingInfoControllers = new WeakMap<object, JsonFoldingInfoController>();

export const registerFoldingInfoController = (editor: object, controller: JsonFoldingInfoController): void => {
    foldingInfoControllers.set(editor, controller);
};

export const unregisterFoldingInfoController = (editor: object): void => {
    foldingInfoControllers.delete(editor);
};

export const disableFoldingInfoDisplay = (editor: object | null | undefined, duration?: number): void => {
    if (!editor) return;
    foldingInfoControllers.get(editor)?.disableUpdate(duration);
};

export const refreshFoldingInfoDisplay = (editor: object | null | undefined): void => {
    if (!editor) return;
    foldingInfoControllers.get(editor)?.enableUpdateAndRefresh();
};

export const clearFoldingInfoDisplay = (editor: object | null | undefined): void => {
    if (!editor) return;
    foldingInfoControllers.get(editor)?.clearInfoElements();
};
