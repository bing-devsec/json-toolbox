import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

type Editor = monaco.editor.IStandaloneCodeEditor;
type Model = monaco.editor.ITextModel;

export interface EditorDemoSessionOptions {
    getInputEditor: () => Editor | null | undefined;
    getOutputEditor: () => Editor | null | undefined;
    createModel: (value: string, language: string) => Model;
}

interface EditorSnapshot {
    editor: Editor;
    model: Model;
    originalContent: string;
    originalLanguage: string;
    temporaryModel: Model;
    viewState: monaco.editor.ICodeEditorViewState | null;
    readOnly: boolean;
    options: monaco.editor.IEditorOptions;
}

/**
 * 在演示模式占用编辑器窗格期间分离用户原本的真实模型。
 * 通过还原模型实例本身来保留撤销历史、语言与模型选项；
 * 必须在工作台销毁编辑器或进入 Diff 模式前调用 restore。
 */
export function createEditorDemoSession(options: EditorDemoSessionOptions) {
    let snapshots: EditorSnapshot[] = [];

    const restore = () => {
        const saved = snapshots;
        snapshots = [];
        for (const snapshot of saved) {
            const { editor, model, temporaryModel, viewState, readOnly } = snapshot;
            const currentModel = editor.getModel();
            try {
                // 在报告违反模型归属契约之前先恢复内容；
                // 绝不让编辑器窗格停留在已销毁的演示模型上。
                const restoredModel = model.isDisposed()
                    ? options.createModel(snapshot.originalContent, snapshot.originalLanguage)
                    : model;
                editor.setModel(restoredModel);
                editor.updateOptions({ ...snapshot.options, readOnly });
                editor.restoreViewState(viewState);
            } finally {
                // 演示操作可能会替换临时模型，因此该替换模型也一并销毁，
                // 但绝不销毁其他窗格保留的用户模型。
                if (currentModel && !saved.some(item => item.model === currentModel) && !currentModel.isDisposed()) {
                    currentModel.dispose();
                }
                if (temporaryModel !== currentModel && !saved.some(item => item.model === temporaryModel) && !temporaryModel.isDisposed()) {
                    temporaryModel.dispose();
                }
            }
        }
    };

    const begin = ({ readOnly = true, language }: { readOnly?: boolean; language?: string } = {}) => {
        if (snapshots.length) return true;
        const editors = [options.getInputEditor(), options.getOutputEditor()];
        if (editors.some(editor => !editor?.getModel())) return false;
        try {
            // 在修改任一编辑器之前先捕获两侧的原始模型。
            for (const editor of editors as Editor[]) {
                const model = editor.getModel()!;
                const originalContent = model.getValue(), originalLanguage = model.getLanguageId();
                snapshots.push({
                    editor, model, originalContent, originalLanguage,
                    temporaryModel: options.createModel(originalContent, language ?? originalLanguage),
                    viewState: editor.saveViewState(),
                    readOnly: editor.getRawOptions().readOnly ?? false,
                    options: { ...editor.getRawOptions() },
                });
            }
            for (const snapshot of snapshots) {
                snapshot.editor.setModel(snapshot.temporaryModel);
                if (snapshot.model.isDisposed()) {
                    throw new Error('Demo requires caller-owned editor models. Initialize the editor with an explicit model.');
                }
                snapshot.editor.updateOptions({ readOnly });
            }
            return true;
        } catch (error) {
            restore();
            throw error;
        }
    };

    return { begin, restore, get active() { return snapshots.length > 0; } };
}
