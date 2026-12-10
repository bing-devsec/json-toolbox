import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import type { Ref } from 'vue';

import type { UseDiffModeReturn } from '../composables/useDiffMode';

import type { WorkbenchRuntimeState } from './context';

export interface UseEditorFindWidgetDeps {
    runtime: WorkbenchRuntimeState;
    diffMode: UseDiffModeReturn;
    inputEditorContainer: Ref<HTMLElement | null>;
    outputEditorContainer: Ref<HTMLElement | null>;
    scheduleTrackedEditorTimer: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>;
}

/**
 * 编辑器焦点追踪与 Cmd/Ctrl+F 全局查找框唤醒。
 */
export function useEditorFindWidget(deps: UseEditorFindWidgetDeps) {
    const {
        runtime,
        diffMode,
        inputEditorContainer,
        outputEditorContainer,
        scheduleTrackedEditorTimer,
    } = deps;

    let lastFocusedEditor: monaco.editor.IStandaloneCodeEditor | null = null;

    const trackEditorFocus = (editor: monaco.editor.IStandaloneCodeEditor) => {
        return editor.onDidFocusEditorWidget(() => {
            lastFocusedEditor = editor;
        });
    };

    const clearLastFocusedEditor = (editor?: monaco.editor.ICodeEditor | null) => {
        if (!editor || lastFocusedEditor === editor) lastFocusedEditor = null;
    };

    const openFindWidgetWithFocus = (editor: monaco.editor.IStandaloneCodeEditor) => {
        editor.focus();
        scheduleTrackedEditorTimer(() => {
            if (!editor.getModel() || editor.getModel()?.isDisposed()) return;
            interface FindControllerStartOptions {
                forceRevealReplace: boolean;
                seedSearchStringFromSelection: string;
                shouldFocus: number;
            }
            interface FindControllerLike extends monaco.editor.IEditorContribution {
                start: (options: FindControllerStartOptions) => void;
            }
            const findController = editor.getContribution('editor.contrib.findController') as FindControllerLike | null;
            if (findController) {
                findController.start({
                    forceRevealReplace: false,
                    seedSearchStringFromSelection: 'always',
                    shouldFocus: 1,
                });
            } else {
                editor.getAction('actions.find')?.run();
            }
            scheduleTrackedEditorTimer(() => {
                if (!editor.getModel() || editor.getModel()?.isDisposed()) return;
                const containers = [editor.getDomNode(), editor.getContainerDomNode()];
                for (const container of containers) {
                    if (!container) continue;
                    const findInput =
                        container.querySelector<HTMLTextAreaElement>('.find-widget .monaco-inputbox textarea') ||
                        container.querySelector<HTMLInputElement>('.find-widget .monaco-inputbox input');
                    if (findInput) {
                        findInput.focus();
                        return;
                    }
                }
            }, 50);
        }, 0);
    };

    const handleGlobalFind = (event: KeyboardEvent) => {
        if (!((event.metaKey || event.ctrlKey) && event.key === 'f')) return;

        const target = event.target as HTMLElement | null;
        if (!target) return;

        const isInsideJsonTool = target.closest('.json-tool-container');
        if (!isInsideJsonTool) return;

        event.preventDefault();
        event.stopPropagation();

        const inputPanel = inputEditorContainer.value?.closest('.editor-panel');
        const outputPanel = outputEditorContainer.value?.closest('.editor-panel');
        const diffLeftHost = diffMode.diffLeftEditorContainer.value?.closest('.diff-cell-left');
        const diffRightHost = diffMode.diffRightEditorContainer.value?.closest('.diff-cell-right');

        let targetEditor: monaco.editor.IStandaloneCodeEditor | null = null;

        if (diffMode.isDiffMode.value) {
            const dLeft = diffMode.getDiffLeftEditor();
            const dRight = diffMode.getDiffRightEditor();
            if (diffLeftHost && diffLeftHost.contains(target)) {
                targetEditor = dLeft;
            } else if (diffRightHost && diffRightHost.contains(target)) {
                targetEditor = dRight;
            } else if (lastFocusedEditor && (lastFocusedEditor === dLeft || lastFocusedEditor === dRight)) {
                targetEditor = lastFocusedEditor;
            } else {
                targetEditor = dLeft || dRight;
            }
        } else if (inputPanel && inputPanel.contains(target)) {
            targetEditor = runtime.inputEditor;
        } else if (outputPanel && outputPanel.contains(target)) {
            targetEditor = runtime.outputEditor;
        } else if (lastFocusedEditor) {
            targetEditor = lastFocusedEditor;
        } else {
            targetEditor = runtime.inputEditor;
        }

        if (targetEditor) {
            openFindWidgetWithFocus(targetEditor);
        }
    };

    return {
        trackEditorFocus,
        clearLastFocusedEditor,
        openFindWidgetWithFocus,
        handleGlobalFind,
    };
}
