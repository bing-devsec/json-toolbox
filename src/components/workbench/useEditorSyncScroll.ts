import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import type { Ref } from 'vue';

import type { WorkbenchRuntimeState } from './context';

export interface UseEditorSyncScrollDeps {
    runtime: WorkbenchRuntimeState;
    syncScrollEnabled: Ref<boolean>;
    syncScrollDisposables: monaco.IDisposable[];
    disposeAll: (disposables: monaco.IDisposable[]) => void;
    pushDisposables: (target: monaco.IDisposable[], items: monaco.IDisposable | monaco.IDisposable[]) => void;
    scheduleTrackedEditorTimer: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>;
}

/**
 * 普通模式输入与预览编辑器的双向比例同步滚动。
 */
export function useEditorSyncScroll(deps: UseEditorSyncScrollDeps) {
    const {
        runtime,
        syncScrollEnabled,
        syncScrollDisposables,
        disposeAll,
        pushDisposables,
        scheduleTrackedEditorTimer,
    } = deps;

    const syncScrollByNativeAPI = (sourceEditor: monaco.editor.IStandaloneCodeEditor, targetEditor: monaco.editor.IStandaloneCodeEditor) => {
        if (!sourceEditor || !targetEditor) return;

        try {
            const sourceScrollTop = sourceEditor.getScrollTop();
            const sourceScrollLeft = sourceEditor.getScrollLeft();
            const sourceScrollHeight = sourceEditor.getScrollHeight();
            const targetScrollHeight = targetEditor.getScrollHeight();

            if (sourceScrollHeight > 0 && targetScrollHeight > 0) {
                const scrollRatio = sourceScrollTop / sourceScrollHeight;
                const targetScrollTop = Math.min(scrollRatio * targetScrollHeight, targetScrollHeight - (targetEditor.getDomNode()?.clientHeight || 0));

                targetEditor.setScrollTop(targetScrollTop);
                targetEditor.setScrollLeft(sourceScrollLeft);
            }
        } catch {
            // 同步滚动异常时忽略，避免影响主编辑操作
        }
    };

    const setupSyncScroll = () => {
        disposeAll(syncScrollDisposables);
        if (!runtime.inputEditor || !runtime.outputEditor) return;

        let isSyncing = false;
        let scrollThrottleTimer: ReturnType<typeof setTimeout> | null = null;

        const attachSideSync = (
            getSource: () => monaco.editor.IStandaloneCodeEditor | null,
            getTarget: () => monaco.editor.IStandaloneCodeEditor | null,
        ) => {
            const source = getSource();
            if (!source) return;
            pushDisposables(syncScrollDisposables, source.onDidScrollChange(() => {
                const activeSource = getSource();
                const activeTarget = getTarget();
                if (!syncScrollEnabled.value || isSyncing || !activeSource || !activeTarget) return;
                if (scrollThrottleTimer) return;

                isSyncing = true;
                syncScrollByNativeAPI(activeSource, activeTarget);

                scrollThrottleTimer = scheduleTrackedEditorTimer(() => {
                    scrollThrottleTimer = null;
                }, 4);

                scheduleTrackedEditorTimer(() => {
                    isSyncing = false;
                }, 10);
            }));
        };

        attachSideSync(() => runtime.inputEditor, () => runtime.outputEditor);
        attachSideSync(() => runtime.outputEditor, () => runtime.inputEditor);
    };

    return {
        setupSyncScroll,
    };
}
