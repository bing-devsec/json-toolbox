import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import type { Ref } from 'vue';

import type { WorkbenchRuntimeState } from './context';

export interface UseEditorSyncScrollDeps {
    runtime: WorkbenchRuntimeState;
    syncScrollEnabled: Ref<boolean>;
    syncScrollDisposables: monaco.IDisposable[];
    disposeAll: (disposables: monaco.IDisposable[]) => void;
    pushDisposables: (target: monaco.IDisposable[], items: monaco.IDisposable | monaco.IDisposable[]) => void;
}

/** 按最大可滚动距离比例映射纵向 scrollTop，确保两端顶/底精准对齐；不可滚动时返回 null。 */
export const computeSyncedScrollTop = (sourceScrollTop: number, sourceScrollHeight: number, sourceViewportHeight: number, targetScrollHeight: number, targetViewportHeight: number): number | null => {
    const sourceMaxTop = sourceScrollHeight - sourceViewportHeight;
    const targetMaxTop = targetScrollHeight - targetViewportHeight;
    if (sourceMaxTop <= 0 || targetMaxTop <= 0) return null;
    const ratio = Math.min(1, Math.max(0, sourceScrollTop / sourceMaxTop));
    return Math.round(ratio * targetMaxTop);
};

/** 映射横向 scrollLeft 并钳位到目标可滚动范围；目标无横向溢出时返回 null。 */
export const computeSyncedScrollLeft = (sourceScrollLeft: number, targetScrollWidth: number, targetViewportWidth: number): number | null => {
    const targetMaxLeft = targetScrollWidth - targetViewportWidth;
    if (targetMaxLeft <= 0) return null;
    return Math.round(Math.min(targetMaxLeft, Math.max(0, sourceScrollLeft)));
};

const getViewportHeight = (editor: monaco.editor.IStandaloneCodeEditor): number =>
    editor.getLayoutInfo?.()?.height ?? editor.getDomNode?.()?.clientHeight ?? 0;

const getViewportContentWidth = (editor: monaco.editor.IStandaloneCodeEditor): number =>
    editor.getLayoutInfo?.()?.contentWidth ?? editor.getDomNode?.()?.clientWidth ?? 0;

const hasSameLineAnchorMode = (sourceEditor: monaco.editor.IStandaloneCodeEditor, targetEditor: monaco.editor.IStandaloneCodeEditor): boolean => {
    const sourceLines = sourceEditor.getModel?.()?.getLineCount?.();
    const targetLines = targetEditor.getModel?.()?.getLineCount?.();
    return Boolean(
        sourceLines && sourceLines > 1 && sourceLines === targetLines
        && typeof sourceEditor.getVisibleRanges === 'function'
        && typeof sourceEditor.getTopForLineNumber === 'function'
        && typeof targetEditor.getTopForLineNumber === 'function',
    );
};

/** 两侧行数相同时按视口首行模型行号对齐；目标侧折叠隐藏内部行时稳定停留在折叠头行。 */
export const computeLineAnchoredScrollTop = (sourceEditor: monaco.editor.IStandaloneCodeEditor, targetEditor: monaco.editor.IStandaloneCodeEditor, event: monaco.IScrollEvent): number | null => {
    if (!hasSameLineAnchorMode(sourceEditor, targetEditor)) return null;
    const sourceLines = sourceEditor.getModel()!.getLineCount();
    const targetLines = targetEditor.getModel()!.getLineCount();
    const sourceMaxTop = event.scrollHeight - getViewportHeight(sourceEditor);
    const targetMaxTop = targetEditor.getScrollHeight() - getViewportHeight(targetEditor);
    if (sourceMaxTop <= 0 || targetMaxTop <= 0) return null;
    if (event.scrollTop <= 0) return 0;
    if (event.scrollTop >= sourceMaxTop) return Math.round(targetMaxTop);

    const topLine = sourceEditor.getVisibleRanges()?.[0]?.startLineNumber;
    if (!topLine || topLine < 1 || topLine > sourceLines) return null;

    const targetLineTop = targetEditor.getTopForLineNumber(topLine);
    const isHiddenOnTarget = topLine > 1 && targetLineTop === targetEditor.getTopForLineNumber(topLine - 1);
    let subOffset = 0;
    if (!isHiddenOnTarget) {
        const rawOffset = Math.max(0, event.scrollTop - sourceEditor.getTopForLineNumber(topLine));
        const targetLineSpan = topLine < targetLines
            ? Math.max(0, targetEditor.getTopForLineNumber(topLine + 1) - targetLineTop)
            : Math.max(0, targetEditor.getScrollHeight() - targetLineTop);
        subOffset = Math.min(rawOffset, targetLineSpan);
    }
    return Math.round(Math.min(targetMaxTop, Math.max(0, targetLineTop + subOffset)));
};

/**
 * 普通模式输入与预览编辑器的双向比例同步滚动。
 * 按横向/纵向变化事件分轴独立同步，避免跨轴重置或触发 DOM 强制回流。
 */
export function useEditorSyncScroll(deps: UseEditorSyncScrollDeps) {
    const { runtime, syncScrollEnabled, syncScrollDisposables, disposeAll, pushDisposables } = deps;
    let isSyncing = false;
    let suspendDepth = 0;

    /** 暂停同步滚动执行回调（用于恢复视图状态等场景，防止双向覆盖滚动位置）。 */
    const runWithoutSyncScroll = <T>(callback: () => T): T => {
        suspendDepth++;
        try {
            return callback();
        } finally {
            suspendDepth--;
        }
    };

    const syncEditorScroll = (sourceEditor: monaco.editor.IStandaloneCodeEditor, targetEditor: monaco.editor.IStandaloneCodeEditor, event: monaco.IScrollEvent) => {
        const syncTop = event.scrollTopChanged;
        const syncLeft = event.scrollLeftChanged;
        if (!syncTop && !syncLeft) return;

        const targetModel = targetEditor.getModel?.();
        if (targetModel?.isDisposed?.() || targetModel?.getValueLength?.() === 0) return;

        try {
            if (syncTop) {
                const anchoredTop = computeLineAnchoredScrollTop(sourceEditor, targetEditor, event);
                const nextTop = anchoredTop !== null
                    ? anchoredTop
                    : hasSameLineAnchorMode(sourceEditor, targetEditor)
                        ? null
                        : computeSyncedScrollTop(
                            event.scrollTop,
                            event.scrollHeight,
                            getViewportHeight(sourceEditor),
                            targetEditor.getScrollHeight(),
                            getViewportHeight(targetEditor),
                        );
                if (nextTop !== null && targetEditor.getScrollTop() !== nextTop) {
                    targetEditor.setScrollTop(nextTop);
                }
            }

            if (syncLeft) {
                const nextLeft = computeSyncedScrollLeft(
                    event.scrollLeft,
                    targetEditor.getScrollWidth(),
                    getViewportContentWidth(targetEditor),
                );
                if (nextLeft !== null && targetEditor.getScrollLeft() !== nextLeft) {
                    targetEditor.setScrollLeft(nextLeft);
                }
            }
        } catch {
            // 同步滚动异常时忽略，避免影响主编辑操作
        }
    };

    const setupSyncScroll = () => {
        disposeAll(syncScrollDisposables);
        isSyncing = false;
        if (!runtime.inputEditor || !runtime.outputEditor) return;

        const attachSideSync = (getSource: () => monaco.editor.IStandaloneCodeEditor | null, getTarget: () => monaco.editor.IStandaloneCodeEditor | null) => {
            const source = getSource();
            if (!source) return;
            pushDisposables(syncScrollDisposables, source.onDidScrollChange((event) => {
                const activeSource = getSource();
                const activeTarget = getTarget();
                if (!syncScrollEnabled.value || isSyncing || suspendDepth > 0 || !activeSource || !activeTarget) return;
                if (!event.scrollTopChanged && !event.scrollLeftChanged) return;

                isSyncing = true;
                try {
                    syncEditorScroll(activeSource, activeTarget, event);
                } finally {
                    isSyncing = false;
                }
            }));
        };

        attachSideSync(() => runtime.inputEditor, () => runtime.outputEditor);
        attachSideSync(() => runtime.outputEditor, () => runtime.inputEditor);
    };

    return {
        setupSyncScroll,
        runWithoutSyncScroll,
    };
}
