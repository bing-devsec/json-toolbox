export const LARGE_JSON_PATH_LIMIT = 10 * 1024 * 1024;
export const MAX_JSON_PATH_SCAN_LIMIT = 100 * 1024 * 1024;

export const HIDDEN_CONTEXT_MENU_COMMAND_IDS = [
    'editor.action.changeAll',
    'editor.action.clipboardCutAction',
    'editor.action.clipboardCopyAction',
    'editor.action.clipboardPasteAction',
] as const;

interface SnapshotModel {
    getVersionId(): number;
    isDisposed(): boolean;
}
interface SnapshotEditor {
    getModel(): SnapshotModel | null;
}

/** O(1) 时效性检查：避免对大型编辑器文档重复调用 getValue() 产生拷贝。 */
export function captureEditorSnapshot(getEditor: () => SnapshotEditor | null | undefined): () => boolean {
    const editor = getEditor();
    const model = editor?.getModel();
    const version = model?.getVersionId();
    return () => getEditor() === editor && editor?.getModel() === model
        && (!model || (!model.isDisposed() && model.getVersionId() === version));
}
