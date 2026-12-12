import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { computed, nextTick, onBeforeUnmount, onMounted, type Ref } from 'vue';

import { showMessageError, showMessageSuccess, showMessageWarning } from '@/utils/jsonToolMessage';

import type { JsonArchive } from '../composables/useJsonArchives';
import { useTabId } from '../composables/useTabId';
import { useTabLifecycle } from '../composables/useTabLifecycle';
import { createLatestOperationGuard } from '../utils/asyncOperationGuard';
import { detectInputLanguage, getErrorMessage, type EditorContentLanguage } from '../utils/common';
import { scheduleIdleTask } from '../utils/idleTask';
import { captureEditorSnapshot } from '../utils/monaco/editorSnapshot';
import { captureTransferFolding, restoreTransferFolding, restoreTransferFoldingWhenReady } from '../utils/monaco/editorTransferFolding';
import { reformatJsonIndentation } from '../utils/monaco/indentUtils';
import { getCachedModelIndentSize } from '../utils/monaco/modelIndentSize';
import { IDB_STORE_TAB_HEARTBEATS, idbDelete, resumeJsonToolDb, suspendJsonToolDb } from '../utils/storage/idb';
import { releaseRetainedTabData, retainTabData } from '../utils/storage/tabRetention';

import type { WorkbenchCoreRefs, WorkbenchDocumentState, WorkbenchLayoutDomState, WorkbenchSettingsState } from './context';
import type { useWorkbenchEditors } from './useWorkbenchEditors';

type EditorsApi = ReturnType<typeof useWorkbenchEditors>;

export interface WorkbenchArchivesState {
    archives: Ref<JsonArchive[]>;
    archiveSidebarWidth: Ref<number>;
    loadArchives: (onlyWhenMissing?: boolean) => Promise<void>;
    saveArchives: (onlyWhenLoaded?: boolean) => Promise<boolean>;
}

export interface UseWorkbenchLayoutAndTabsDeps {
    core: Pick<WorkbenchCoreRefs, 'runtime' | 'settingsTxt' | 'diffMode'>;
    settings: Pick<WorkbenchSettingsState, 'indentSize'>;
    document: Pick<WorkbenchDocumentState, 'outputType' | 'inputContentLanguage'>;
    layoutDom: WorkbenchLayoutDomState;
    getArchives: () => WorkbenchArchivesState;
    callbacks: {
        isComparisonMode: () => boolean;
        getIsDemoMode: () => boolean;
        isWalkthroughActive: () => boolean;
        isRepairBusy?: () => boolean;
        onExitComparisonMode: () => Promise<void>;
        onHandleResize: () => void;
        onUpdateEditorLayout: () => void;
        onSetInputEditorValue: EditorsApi['setInputEditorValue'];
        onSetOutputEditorValue: EditorsApi['setOutputEditorValue'];
        onRunWithoutSyncScroll?: <T>(callback: () => T) => T;
        onRefreshEditorStatus: EditorsApi['refreshEditorStatus'];
        inputEditorStatus: Ref<string>;
        onClearOutputFoldingInfo: () => void;
    };
}

export function useWorkbenchLayoutAndTabs(deps: UseWorkbenchLayoutAndTabsDeps) {
    const { runtime, settingsTxt, diffMode } = deps.core;
    const { indentSize } = deps.settings;
    const { outputType, inputContentLanguage } = deps.document;
    const {
        leftPanelWidth,
        stableLeftPanelWidth,
        isInputMaximized,
        isOutputMaximized,
        isResizing,
        mainEditorContainer,
        editorContainerWidth,
        toolBarRef,
        canScrollLeft,
        canScrollRight,
    } = deps.layoutDom;
    const { getArchives } = deps;
    const {
        isComparisonMode,
        getIsDemoMode,
        isWalkthroughActive,
        isRepairBusy: onIsRepairBusy,
        onExitComparisonMode,
        onHandleResize,
        onUpdateEditorLayout,
        onSetInputEditorValue,
        onSetOutputEditorValue,
        onRunWithoutSyncScroll,
        onRefreshEditorStatus,
        inputEditorStatus,
        onClearOutputFoldingInfo,
    } = deps.callbacks;

    const comparisonMode = {
        get value() {
            return isComparisonMode();
        },
    };
    const isDemoMode = {
        get value() {
            return getIsDemoMode();
        },
    };
    const walkthrough = {
        active: {
            get value() {
                return isWalkthroughActive();
            },
        },
    };
    const archives = {
        get value() {
            return getArchives().archives.value;
        },
    };
    const archiveSidebarWidth = {
        get value() {
            return getArchives().archiveSidebarWidth.value;
        },
    };
    const loadArchives = (onlyWhenMissing?: boolean) => getArchives().loadArchives(onlyWhenMissing);
    const saveArchives = (onlyWhenLoaded?: boolean) => getArchives().saveArchives(onlyWhenLoaded);
    const exitComparisonMode = () => onExitComparisonMode();
    const isRepairBusy = () => onIsRepairBusy?.() ?? false;
    const handleResize = () => onHandleResize();
    const updateEditorLayout = () => onUpdateEditorLayout();
    const setInputEditorValue: EditorsApi['setInputEditorValue'] = (value, language, beforeWrite, options) =>
        onSetInputEditorValue(value, language, beforeWrite, options);
    const setOutputEditorValue: EditorsApi['setOutputEditorValue'] = (value, language, forcePlainText) =>
        onSetOutputEditorValue(value, language, forcePlainText);
    const runWithoutSyncScroll = <T>(callback: () => T): T =>
        (onRunWithoutSyncScroll ? onRunWithoutSyncScroll(callback) : callback());
    const refreshEditorStatus: EditorsApi['refreshEditorStatus'] = (editor, statusRef) =>
        onRefreshEditorStatus(editor, statusRef);
    const clearOutputFoldingInfo = () => onClearOutputFoldingInfo();

    const toggleInputMaximize = () => {
        // 演示模式下禁用面板最大化（双击面板头），避免 Popover 锚点突变导致引导错位
        if (isDemoMode.value || walkthrough.active.value) return;
        if (isInputMaximized.value) {
            // 从最大化恢复均分
            isInputMaximized.value = false;
            isOutputMaximized.value = false;
            leftPanelWidth.value = 50;
            stableLeftPanelWidth.value = 50;
        } else {
            // 最大化编辑区域
            isInputMaximized.value = true;
            isOutputMaximized.value = false;
            leftPanelWidth.value = 100;
            stableLeftPanelWidth.value = 100;
        }
        nextTick(() => {
            updateEditorLayout();
        });
    };

    // 切换预览区域最大化状态
    const toggleOutputMaximize = () => {
        // 演示模式下禁用面板最大化（双击面板头），避免 Popover 锚点突变导致引导错位
        if (isDemoMode.value || walkthrough.active.value) return;
        if (isOutputMaximized.value) {
            // 从最大化恢复均分
            isInputMaximized.value = false;
            isOutputMaximized.value = false;
            leftPanelWidth.value = 50;
            stableLeftPanelWidth.value = 50;
        } else {
            // 最大化预览区域
            isInputMaximized.value = false;
            isOutputMaximized.value = true;
            leftPanelWidth.value = 0;
            stableLeftPanelWidth.value = 0;
        }
        nextTick(() => {
            updateEditorLayout();
        });
    };

    // 监听 ESC 键退出 Diff 模式
    const handleEscapeKey = (event: KeyboardEvent) => {
        if (walkthrough.active.value) return;
        if (event.key === 'Escape' && diffMode.isDiffMode.value) {
            void exitComparisonMode();
        }
    };

    // ==================== Tab/Storage（IndexedDB + 标签页隔离） ====================
    const { tabId, runtimeInstanceId, isTabPageClosing, setupTabIdChannel, ensureUniqueTabIdForThisPage, disposeTabIdChannel } = useTabId();

    const { setupTabGcChannel, startTabHeartbeat, stopTabHeartbeat, refreshTabHeartbeat, suspendTabLifecycle, garbageCollectClosedTabs, disposeTabGcChannel } = useTabLifecycle({
        tabId,
        runtimeInstanceId,
        isTabPageClosing,
    });

    let tabInitialization: Promise<void> | null = null;
    let startupGcScheduled = false;
    let cancelStartupGc: (() => void) | null = null;
    let pageSuspended = false;
    const pageLifecycleGuard = createLatestOperationGuard();
    let pageLifecycleDisposed = false;

    const isPageActive = () => !pageLifecycleDisposed && !pageSuspended && !isTabPageClosing.value;
    const scheduleStartupGc = () => {
        if (startupGcScheduled || !isPageActive()) return;
        startupGcScheduled = true;
        cancelStartupGc = scheduleIdleTask(() => {
            cancelStartupGc = null;
            void tabInitialization?.then(() => {
                if (isPageActive()) return garbageCollectClosedTabs();
            }).catch(() => { /* 非关键清理不阻塞编辑 */ });
        });
    };

    // Hidden is also reached when a tab is closed on platforms without beforeunload.
    // It only saves drafts: a cancelled navigation must not disable the workbench.
    const persistPageDraft = () => {
        if (!isPageActive()) return;
        diffMode.captureDiffDraftFromEditors();
        void diffMode.saveDiffDraft('页面隐藏');
    };
    const handlePageVisibility = () => {
        if (document.visibilityState === 'hidden') persistPageDraft();
    };
    const handlePageHide = (event: PageTransitionEvent) => {
        pageLifecycleGuard.cancel();
        diffMode.captureDiffDraftFromEditors();
        if (cancelStartupGc) {
            cancelStartupGc();
            cancelStartupGc = null;
            startupGcScheduled = false;
        }
        suspendTabLifecycle();
        disposeTabIdChannel();
        pageSuspended = event.persisted;
        isTabPageClosing.value = !event.persisted;
        if (event.persisted) {
            retainTabData(tabId.value, runtimeInstanceId);
            // Keep editor models, undo stacks and snapshots in the cached JS heap.
            // Do not turn a suspended document into a permanently closed tab.
            suspendJsonToolDb();
        } else {
            releaseRetainedTabData(runtimeInstanceId);
            void diffMode.saveDiffDraft('页面离开');
            if (tabId.value) void idbDelete(IDB_STORE_TAB_HEARTBEATS, tabId.value).catch(() => {});
        }
    };
    const handlePageShow = (event: PageTransitionEvent) => {
        if (!event.persisted || pageLifecycleDisposed) return;
        const current = pageLifecycleGuard.begin(isPageActive);
        pageSuspended = false;
        isTabPageClosing.value = false;
        retainTabData(tabId.value, runtimeInstanceId);
        resumeJsonToolDb();
        setupTabIdChannel();
        setupTabGcChannel();
        void (async () => {
            // Protect the existing ID immediately, before asynchronous identity probing.
            await refreshTabHeartbeat();
            if (!current()) return;
            await tabInitialization?.catch(() => {});
            if (!current()) return;
            // If initial loading was interrupted, verify ownership before reading any
            // bucket. A duplicated tab must never adopt another live tab's archives.
            await ensureUniqueTabIdForThisPage();
            if (!current()) return;
            retainTabData(tabId.value, runtimeInstanceId);
            await refreshTabHeartbeat();
            if (!current()) return;
            startTabHeartbeat();
            if (!comparisonMode.value) {
                await diffMode.loadDiffDraftSnapshot(true);
                if (!current()) return;
                await loadArchives(true);
            }
            if (!current()) return;
            // A long-frozen page may have had its persisted bucket reclaimed. Restore
            // the in-memory snapshot under the verified ID, never reload over editors.
            if (!comparisonMode.value) {
                await saveArchives(true);
                if (!current()) return;
                await diffMode.saveDiffDraft('往返缓存恢复');
            }
            if (current()) scheduleStartupGc();
        })().catch(() => { /* 存储不可用时仍保留内存中的编辑内容 */ });
    };

    onMounted(() => {
        retainTabData(tabId.value, runtimeInstanceId);
        window.addEventListener('pagehide', handlePageHide);
        window.addEventListener('pageshow', handlePageShow);
        document.addEventListener('visibilitychange', handlePageVisibility);
        setupTabIdChannel();
        setupTabGcChannel();
        const initializationIsCurrent = pageLifecycleGuard.begin(isPageActive);
        tabInitialization = (async () => {
            await ensureUniqueTabIdForThisPage();
            if (!initializationIsCurrent()) return;
            retainTabData(tabId.value, runtimeInstanceId);
            startTabHeartbeat();
            if (!comparisonMode.value) {
                if (!runtime.restoringLocaleDiff) await diffMode.loadDiffDraftSnapshot();
                if (initializationIsCurrent()) await loadArchives();
            }
        })();
        void tabInitialization.catch(() => { /* 存储不可用时仍允许编辑 */ });
    });

    onBeforeUnmount(() => {
        pageLifecycleDisposed = true;
        pageLifecycleGuard.cancel();
        releaseRetainedTabData(runtimeInstanceId);
        isTabPageClosing.value = true;
        window.removeEventListener('pagehide', handlePageHide);
        window.removeEventListener('pageshow', handlePageShow);
        document.removeEventListener('visibilitychange', handlePageVisibility);
        cancelStartupGc?.();
        cancelStartupGc = null;
        stopTabHeartbeat();
        if (tabId.value) void idbDelete(IDB_STORE_TAB_HEARTBEATS, tabId.value).catch(() => {});
        disposeTabIdChannel();
        disposeTabGcChannel();
    });

    // End page lifecycle
    let stableWidthUpdateTimer: ReturnType<typeof setTimeout> | null = null; // 稳定宽度更新定时器
    // 拖动相关状态（提升到外层作用域，避免每次拖动创建新变量）
    let resizeState: {
        initialX: number;
        initialPercentage: number;
        container: HTMLElement;
        rect: DOMRect;
        minWidthPercent: number;
        maxWidthPercent: number;
        minWidthPx: number;
        pointerId: number | null;
        pointerCaptureElement: HTMLElement | null;
        // 预览区域滚动位置（用于在拖动过程中保持滚动内容位置不变）
        outputScrollLeft: number; // 拖动开始时的水平滚动位置
        outputScrollTop: number; // 拖动开始时的垂直滚动位置
    } | null = null;

    const getMainEditorContainer = (): HTMLElement | null => {
        const container = mainEditorContainer.value;
        if (container?.isConnected) {
            return container;
        }

        return document.querySelector('.json-tool-container > .editor-container:not(.diff-editor-container)') as HTMLElement | null;
    };

    const getResizeContainerFromEvent = (event?: Event): HTMLElement | null => {
        const currentTarget = event?.currentTarget;
        if (currentTarget instanceof HTMLElement) {
            const container = currentTarget.closest('.editor-container');
            if (container instanceof HTMLElement && container.isConnected) {
                return container;
            }
        }

        return getMainEditorContainer();
    };

    const isUsableLayoutSize = (value: number | undefined): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

    // 防抖更新稳定宽度值，避免极快拖动时按钮状态频繁切换
    const updateStableWidth = () => {
        // 清除之前的定时器
        if (stableWidthUpdateTimer) {
            clearTimeout(stableWidthUpdateTimer);
        }
        // 延迟更新稳定宽度值（100ms后），确保拖动稳定后才更新按钮显示状态
        stableWidthUpdateTimer = setTimeout(() => {
            stableLeftPanelWidth.value = leftPanelWidth.value;
        }, 100);
    };

    // 按钮显示临界宽度（像素）：标题 + 两个按钮 + gap + padding 的总宽度
    // 计算："编辑区域"(约60px) + "清空"按钮(约70px) + "上传"按钮(约70px) + gap(12px) + padding(30px) ≈ 242px
    // 设置为 260px 以确保有足够余量，避免换行
    const BUTTON_MIN_WIDTH = 260;

    // 计算属性：判断编辑区域是否显示按钮
    // 非拖动时使用稳定宽度值，避免频繁计算
    const showInputActions = computed(() => {
        if (editorContainerWidth.value === 0) return true; // 初始化时显示

        // 拖动时使用实时宽度，确保按钮立即响应（解决标题换行问题）
        // 非拖动时使用稳定宽度，避免不必要的计算
        const widthToUse = isResizing.value ? leftPanelWidth.value : stableLeftPanelWidth.value;
        const leftPanelWidthPx = (widthToUse / 100) * editorContainerWidth.value;

        // 宽度小于临界值时立即隐藏按钮，确保标题不换行
        return leftPanelWidthPx >= BUTTON_MIN_WIDTH;
    });

    // 计算属性：判断预览区域是否显示按钮
    // 非拖动时使用稳定宽度值，避免频繁计算
    const showOutputActions = computed(() => {
        if (editorContainerWidth.value === 0) return true; // 初始化时显示

        // 拖动时使用实时宽度，确保按钮立即响应（解决标题换行问题）
        // 非拖动时使用稳定宽度，避免不必要的计算
        const widthToUse = isResizing.value ? leftPanelWidth.value : stableLeftPanelWidth.value;
        const rightPanelWidthPx = ((100 - widthToUse) / 100) * editorContainerWidth.value;

        // 宽度小于临界值时立即隐藏按钮，确保标题不换行
        return rightPanelWidthPx >= BUTTON_MIN_WIDTH;
    });


    const setupWindowResizeListener = () => {
        if (typeof window === 'undefined') return;
        // 窗口宽度连续变化时立即同步，不能等拖动停止后才移动滚动条。
        window.addEventListener('resize', handleResize);
    };

    // 初始化容器宽度
    let initContainerWidthTimer: ReturnType<typeof setTimeout> | null = null;
    let stopResizeRestoreRaf: number | null = null;
    const initializeContainerWidth = () => {
        if (initContainerWidthTimer) clearTimeout(initContainerWidthTimer);
        initContainerWidthTimer = setTimeout(() => {
            initContainerWidthTimer = null;
            const container = getMainEditorContainer();
            if (container) {
                editorContainerWidth.value = container.getBoundingClientRect().width;
            }
        }, 300);
    };

    // 检查工具栏滚动状态（使用nextTick确保DOM更新后再检查）
    const checkToolBarScroll = () => {
        nextTick(() => {
            if (!toolBarRef.value) {
                canScrollLeft.value = false;
                canScrollRight.value = false;
                return;
            }

            const { scrollLeft, scrollWidth, clientWidth } = toolBarRef.value;
            canScrollLeft.value = scrollLeft > 1; // 大于1是为了处理浮点数精度问题
            canScrollRight.value = scrollLeft < scrollWidth - clientWidth - 1; // 减1是为了处理浮点数精度问题
        });
    };

    // 处理工具栏滚动事件
    const handleToolBarScroll = () => {
        checkToolBarScroll();
    };

    // 滚动工具栏
    const scrollToolBar = (direction: 'left' | 'right') => {
        if (!toolBarRef.value) return;

        const scrollAmount = 200; // 每次滚动200px
        const currentScroll = toolBarRef.value.scrollLeft;
        const targetScroll = direction === 'left' ? currentScroll - scrollAmount : currentScroll + scrollAmount;

        toolBarRef.value.scrollTo({
            left: targetScroll,
            behavior: 'smooth',
        });
    };

    let toolbarResizeObserver: ResizeObserver | null = null;
    let toolbarScrollTimer: ReturnType<typeof setTimeout> | null = null;

    const relayoutVisibleEditors = (updateOutputEditor: boolean = true, forceWidth?: { inputWidth?: number; outputWidth?: number }) => {
        // 如果没有传入强制宽度，使用面板的实际宽度，避免受到存档侧边栏宽度的影响
        let inputWidth = forceWidth?.inputWidth;
        let outputWidth = forceWidth?.outputWidth;

        if (inputWidth === undefined || outputWidth === undefined) {
            const panels = getMainEditorContainer()?.querySelectorAll('.editor-panel') as NodeListOf<HTMLElement> | undefined;
            if (panels && panels.length >= 2) {
                const [leftPanel, rightPanel] = panels;
                inputWidth = inputWidth ?? leftPanel.clientWidth;
                outputWidth = outputWidth ?? rightPanel.clientWidth;
            }
        }

        if (runtime.inputEditor && isUsableLayoutSize(inputWidth)) {
            const container = runtime.inputEditor.getContainerDomNode();
            if (isUsableLayoutSize(container.clientHeight)) {
                runtime.inputEditor.layout({
                    width: inputWidth,
                    height: container.clientHeight,
                });
            }
        }
        if (runtime.outputEditor && updateOutputEditor && isUsableLayoutSize(outputWidth)) {
            const container = runtime.outputEditor.getContainerDomNode();
            if (isUsableLayoutSize(container.clientHeight)) {
                runtime.outputEditor.layout({
                    width: outputWidth,
                    height: container.clientHeight,
                });
            }
        }
    };

    // 获取事件中的 clientX（统一处理不同事件类型）
    const getClientX = (e: MouseEvent | TouchEvent | PointerEvent): number | null => {
        if ('touches' in e && e.touches.length > 0) {
            return e.touches[0].clientX;
        } else if ('clientX' in e) {
            return e.clientX;
        }
        return null;
    };

    // 处理指针移动（提升到外层作用域，避免每次拖动创建新函数）
    const handlePointerMove = (moveEvent: MouseEvent | TouchEvent | PointerEvent) => {
        if (!isResizing.value || !resizeState) return;

        if (typeof PointerEvent !== 'undefined' && moveEvent instanceof PointerEvent && resizeState.pointerId !== null && moveEvent.pointerId !== resizeState.pointerId) {
            return;
        }

        if (moveEvent.cancelable) {
            moveEvent.preventDefault();
        }

        const clientX = getClientX(moveEvent);
        if (clientX === null) return;

        // 实时更新容器尺寸（来回拖动时容器可能变化）
        if (!resizeState.container.isConnected) {
            stopResize();
            return;
        }

        const currentRect = resizeState.container.getBoundingClientRect();
        if (!isUsableLayoutSize(currentRect.width)) {
            return;
        }
        resizeState.rect = currentRect;
        resizeState.minWidthPercent = (resizeState.minWidthPx / currentRect.width) * 100;
        resizeState.maxWidthPercent = 100 - resizeState.minWidthPercent;

        // 立即计算新宽度（不使用 rAF 节流，确保极快拖动时也能实时响应）
        const clampedX = Math.max(resizeState.rect.left + resizeState.minWidthPx, Math.min(clientX, resizeState.rect.right - resizeState.minWidthPx));

        // 计算新的百分比宽度
        const deltaX = clampedX - resizeState.initialX;
        const deltaPercentage = (deltaX / resizeState.rect.width) * 100;
        const newWidth = Math.min(Math.max(resizeState.initialPercentage + deltaPercentage, resizeState.minWidthPercent), resizeState.maxWidthPercent);
        if (!Number.isFinite(newWidth)) {
            return;
        }

        // 立即更新宽度值（不检查阈值，确保每次移动都响应）
        leftPanelWidth.value = newWidth;

        // 触发防抖更新稳定宽度值
        updateStableWidth();

        // 这样可以确保 Monaco Editor 接收到准确的宽度，从而正确计算滚动条位置
        const containerWidth = resizeState.rect.width;
        const archiveWidth = archives.value.length ? archiveSidebarWidth.value : 0;
        const archiveResizerWidth = archives.value.length ? 3 : 0;
        const resizerWidth = 24; // 中间分割线宽度（固定值）
        const availableWidth = containerWidth - archiveWidth - archiveResizerWidth - resizerWidth;
        if (!isUsableLayoutSize(availableWidth)) {
            return;
        }

        // 计算面板的实际宽度（考虑存档侧边栏和分割线）
        const inputWidth = Math.round((newWidth / 100) * availableWidth);
        const outputWidth = Math.round(((100 - newWidth) / 100) * availableWidth);

        // 使用计算出的宽度强制更新布局，确保滚动条实时紧贴边界
        relayoutVisibleEditors(true, { inputWidth, outputWidth });
    };

    // 停止拖动（提升到外层作用域）
    const stopResize = () => {
        if (!isResizing.value) return;

        isResizing.value = false;
        document.body.style.userSelect = '';
        document.body.style.cursor = '';

        // 恢复 CSS transition（拖动结束后恢复平滑动画）
        if (resizeState && resizeState.container) {
            const panels = resizeState.container.querySelectorAll('.editor-panel');
            panels.forEach((panel: Element) => {
                (panel as HTMLElement).style.transition = '';
            });
        }

        // 清除防抖定时器，立即同步稳定宽度值
        if (stableWidthUpdateTimer) {
            clearTimeout(stableWidthUpdateTimer);
            stableWidthUpdateTimer = null;
        }
        stableLeftPanelWidth.value = leftPanelWidth.value;

        // 释放指针捕获
        if (resizeState?.pointerCaptureElement && resizeState.pointerId !== null) {
            try {
                resizeState.pointerCaptureElement.releasePointerCapture(resizeState.pointerId);
            } catch (err) {
                // 忽略错误
            }
        }

        // 移除事件监听（只使用 pointer 事件，现代浏览器已足够）
        window.removeEventListener('pointermove', handlePointerMove as EventListener);
        window.removeEventListener('pointerup', stopResize as EventListener);
        window.removeEventListener('pointercancel', stopResize as EventListener);
        window.removeEventListener('blur', stopResize as EventListener);

        // 保存滚动位置（在布局更新前保存，因为布局更新可能会改变滚动位置）
        const savedScrollLeft = resizeState?.outputScrollLeft || 0;
        const savedScrollTop = resizeState?.outputScrollTop || 0;

        // 立即执行一次布局更新，确保最终状态正确（不再执行1000次！）
        // 拖动结束后，同时更新两个编辑器的布局，确保最终状态正确
        nextTick(() => {
            relayoutVisibleEditors(true);

            // 布局更新后，恢复之前保存的滚动位置（确保预览区域的滚动条位置不变）
            if (runtime.outputEditor) {
                if (stopResizeRestoreRaf !== null) cancelAnimationFrame(stopResizeRestoreRaf);
                // 使用 requestAnimationFrame 确保在布局完全更新后再恢复滚动位置
                stopResizeRestoreRaf = requestAnimationFrame(() => {
                    stopResizeRestoreRaf = null;
                    if (runtime.outputEditor) {
                        // 通过 Monaco Editor 的滚动容器 DOM 元素恢复滚动位置
                        const scrollableElement = runtime.outputEditor.getContainerDomNode().querySelector('.monaco-scrollable-element') as HTMLElement;
                        if (scrollableElement) {
                            // 总是恢复滚动位置，即使为 0 也可能是有效的顶部位置
                            scrollableElement.scrollLeft = savedScrollLeft;
                            scrollableElement.scrollTop = savedScrollTop;
                        }
                    }
                });
            }
        });

        // 清理状态
        resizeState = null;
    };

    // 分割线拖动实现
    const startResize = (e: PointerEvent) => {
        // 演示模式下锁定分割线，防止 Popover 锚点抖动导致引导卡片位置乱跳
        if (isDemoMode.value || walkthrough.active.value) {
            e.preventDefault();
            return;
        }

        // 获取初始位置
        const initialX = getClientX(e);
        if (initialX === null) return;

        const editorContainer = getResizeContainerFromEvent(e);
        if (!editorContainer) return;

        // 获取容器尺寸。旧 DOM、diff/普通模式切换后的脱离 DOM、或隐藏状态都不能进入拖拽流程。
        const rect = editorContainer.getBoundingClientRect();
        if (!isUsableLayoutSize(rect.width)) return;

        e.preventDefault();
        e.stopPropagation();

        // 捕获指针，避免拖过 Monaco 编辑器时被编辑器内部 selection/drag 逻辑抢走事件。
        const pointerCaptureElement = e.currentTarget instanceof HTMLElement ? e.currentTarget : null;
        if (pointerCaptureElement) {
            try {
                pointerCaptureElement.setPointerCapture(e.pointerId);
            } catch (err) {
                // 忽略错误
            }
        }

        isResizing.value = true;

        // 清除之前的防抖定时器，立即同步稳定宽度值
        if (stableWidthUpdateTimer) {
            clearTimeout(stableWidthUpdateTimer);
            stableWidthUpdateTimer = null;
        }
        stableLeftPanelWidth.value = leftPanelWidth.value;

        // 禁用选择和默认事件
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'col-resize';

        // 禁用 CSS transition，避免拖动时的动画延迟（确保实时响应）
        const panels = editorContainer.querySelectorAll('.editor-panel');
        panels.forEach((panel: Element) => {
            (panel as HTMLElement).style.transition = 'none';
        });

        editorContainerWidth.value = rect.width;

        // 计算最小/最大宽度限制（允许折叠到0）
        const minWidthPx = 0;
        const minWidthPercent = (minWidthPx / rect.width) * 100;
        const maxWidthPercent = 100 - minWidthPercent;

        // 获取预览区域容器并保存初始状态（用于恢复滚动内容位置）
        const outputPanel = editorContainer.querySelector('.editor-panel-output') as HTMLElement;
        let outputScrollLeft = 0;
        let outputScrollTop = 0;

        if (outputPanel && runtime.outputEditor) {
            const scrollableElement = runtime.outputEditor.getContainerDomNode().querySelector('.monaco-scrollable-element') as HTMLElement;
            if (scrollableElement) {
                outputScrollLeft = scrollableElement.scrollLeft;
                outputScrollTop = scrollableElement.scrollTop;
            }
        }

        // 保存拖动状态
        resizeState = {
            initialX,
            initialPercentage: leftPanelWidth.value,
            container: editorContainer,
            rect: rect,
            minWidthPercent,
            maxWidthPercent,
            minWidthPx,
            pointerId: e.pointerId,
            pointerCaptureElement,
            // 预览区域滚动位置（用于在拖动过程中保持滚动内容位置不变）
            outputScrollLeft,
            outputScrollTop,
        };

        // 添加事件监听（只使用 pointer 事件，已覆盖鼠标和触摸）
        window.addEventListener('pointermove', handlePointerMove as EventListener, {
            passive: false,
        });
        window.addEventListener('pointerup', stopResize as EventListener);
        window.addEventListener('pointercancel', stopResize as EventListener);
        window.addEventListener('blur', stopResize as EventListener);
    };

    // 添加将预览区域内容转移到编辑区域的方法
    const transferRequestGuard = createLatestOperationGuard();
    onBeforeUnmount(() => { transferRequestGuard.cancel(); });
    const hasNonWhitespace = (text: string): boolean => {
        for (let i = 0; i < text.length; i++) {
            const code = text.charCodeAt(i);
            if (code !== 32 && (code < 9 || code > 13) && (code <= 127 || /\S/.test(text[i]!))) return true;
        }
        return false;
    };
    const resolveTransferInputLanguage = (type: typeof outputType.value, content: string): EditorContentLanguage => {
        if (type === 'json') return 'json';
        if (type === 'yaml' || type === 'toml' || type === 'xml' || type === 'typescript') return type;
        if (type === 'text') return detectInputLanguage(content);
        return 'plaintext';
    };
    const transferToInput = (e: MouseEvent) => {
        // 阻止事件冒泡，防止触发分割线的拖动
        e.stopPropagation();
        if (isDemoMode?.value || isRepairBusy?.()) return;
        const isTransferSequenceCurrent = transferRequestGuard.begin(
            () => !isTabPageClosing.value && !runtime.normalEditorsDisposed && !diffMode.isDiffMode.value && !comparisonMode.value,
        );
        const LARGE_TRANSFER_CHAR_THRESHOLD = 8 * 1024 * 1024;

        try {
            const sourceEditor = runtime.outputEditor, targetEditor = runtime.inputEditor;
            if (!sourceEditor || !targetEditor) return;
            const sourceModel = sourceEditor.getModel();
            if (!sourceModel || sourceModel.isDisposed?.() || sourceModel.getValueLength?.() === 0) {
                showMessageWarning(settingsTxt.value.msgTransferOutputEmpty);
                return;
            }
            let outputContent = sourceEditor.getValue();
            if (!hasNonWhitespace(outputContent)) {
                showMessageWarning(settingsTxt.value.msgTransferOutputEmpty);
                return;
            }

            const previousOutputType = outputType.value;
            const releaseOutputBeforeWrite = outputContent.length > LARGE_TRANSFER_CHAR_THRESHOLD;
            const sourceIsCurrent = captureEditorSnapshot(() => runtime.outputEditor);
            const previousInputModel = targetEditor.getModel();
            const previousInputVersion = previousInputModel?.getVersionId();
            const sourceLanguage = sourceModel.getLanguageId();
            const restoreLanguage = previousOutputType === 'text' ? 'plaintext' : previousOutputType;
            const targetIndentSize = indentSize.value; // 使用用户设置的缩进大小
            const shouldReformatOnTransfer = previousOutputType === 'json';
            const cachedSourceIndent = shouldReformatOnTransfer && typeof getCachedModelIndentSize === 'function'
                ? getCachedModelIndentSize(sourceModel)
                : null;
            const needsReformat = shouldReformatOnTransfer && cachedSourceIndent !== targetIndentSize;
            const deferLargeReformat = releaseOutputBeforeWrite && needsReformat && cachedSourceIndent !== null;
            let formattedContent = outputContent;
            const targetInputLanguage: EditorContentLanguage = resolveTransferInputLanguage(previousOutputType, outputContent);

            if (needsReformat && !deferLargeReformat) {
                try {
                    // 仅重排缩进空白，不解析或改写字符串内转义序列
                    formattedContent = reformatJsonIndentation(outputContent, targetIndentSize);
                } catch {
                    formattedContent = outputContent;
                }
            }

            let unchangedText = !deferLargeReformat && formattedContent === outputContent;
            if (!deferLargeReformat && !unchangedText) outputContent = '';
            const viewState = sourceEditor.saveViewState();
            const foldingSnapshot = captureTransferFolding(sourceEditor, viewState, unchangedText);
            if (!sourceIsCurrent() || sourceEditor.getModel()?.getLanguageId() !== sourceLanguage
                || runtime.inputEditor !== targetEditor || targetEditor.getModel() !== previousInputModel
                || previousInputModel?.getVersionId() !== previousInputVersion || isTabPageClosing.value) return;

            const restoreLargeOutput = (contentToRestore: string) => {
                if (releaseOutputBeforeWrite && runtime.outputEditor === sourceEditor && !isTabPageClosing.value) {
                    outputType.value = previousOutputType;
                    setOutputEditorValue(contentToRestore, restoreLanguage, previousOutputType === 'json');
                }
            };

            if (releaseOutputBeforeWrite) {
                clearOutputFoldingInfo();
                outputType.value = 'json';
                setOutputEditorValue('', 'json', true);
                if (deferLargeReformat) {
                    try {
                        formattedContent = reformatJsonIndentation(outputContent, targetIndentSize);
                    } catch {
                        formattedContent = outputContent;
                    }
                    unchangedText = formattedContent === outputContent;
                }
                outputContent = '';
            }

            let transferredModel: monaco.editor.ITextModel | null = null;
            let transferredVersion = -1;
            let inputWritten = false;
            try {
                inputWritten = setInputEditorValue(formattedContent, targetInputLanguage, (model, version) => {
                    transferredModel = model;
                    transferredVersion = version;
                }, { preserveFolding: true });
            } catch (writeError) {
                restoreLargeOutput(formattedContent);
                formattedContent = '';
                throw writeError;
            }
            if (!inputWritten) {
                restoreLargeOutput(formattedContent);
                formattedContent = '';
                return;
            }
            // Native setValue increments once; the prepared-small-model branch starts at version 1.
            // Reject synchronous content listeners that changed/replaced this transfer's text.
            const isCurrent = () => isTransferSequenceCurrent() && runtime.inputEditor === targetEditor
                && targetEditor.getModel() === transferredModel && Boolean(transferredModel && !transferredModel.isDisposed()
                    && transferredModel.getVersionId() === transferredVersion) && inputContentLanguage.value === targetInputLanguage;
            if (!isCurrent()) {
                restoreLargeOutput(formattedContent);
                formattedContent = '';
                return;
            }
            const restoreView = runWithoutSyncScroll ?? (<T>(callback: () => T): T => callback());
            const restored = viewState && restoreTransferFolding(targetEditor, foldingSnapshot, viewState, unchangedText, isCurrent, restoreView);
            if (viewState && !restored) {
                nextTick(() => {
                    if (!isCurrent()) return;
                    void restoreTransferFoldingWhenReady(targetEditor, foldingSnapshot, viewState, unchangedText, isCurrent, restoreView).then(() => {
                        if (isCurrent()) refreshEditorStatus(targetEditor, inputEditorStatus);
                    }, (error: unknown) => {
                        if (isCurrent()) showMessageError(settingsTxt.value.msgTransferFail(error instanceof Error ? error.message : String(error)));
                    });
                });
            }
            if (!isCurrent() || (!releaseOutputBeforeWrite && !sourceIsCurrent())) {
                if (!isCurrent()) restoreLargeOutput(formattedContent);
                formattedContent = '';
                return;
            }
            formattedContent = '';

            // 清空预览区域
            if (!releaseOutputBeforeWrite && runtime.outputEditor === sourceEditor) {
                clearOutputFoldingInfo();
                outputType.value = 'json';
                setOutputEditorValue('', 'json', true);
            }

            showMessageSuccess(settingsTxt.value.msgTransferSuccess);
        } catch (error: unknown) {
            showMessageError(settingsTxt.value.msgTransferFail(getErrorMessage(error)));
        }
    };

    // End transferToInput

    const cancelPendingTransfer = () => {
        transferRequestGuard.cancel();
    };

    const initToolbarScrollObserver = () => {
        toolbarScrollTimer = setTimeout(() => {
            checkToolBarScroll();
            if (typeof ResizeObserver !== 'undefined' && toolBarRef.value) {
                toolbarResizeObserver = new ResizeObserver(checkToolBarScroll);
                toolbarResizeObserver.observe(toolBarRef.value);
                window.addEventListener('resize', checkToolBarScroll);
            }
        }, 300);
    };

    onBeforeUnmount(() => {
        stopResize();
        if (initContainerWidthTimer) {
            clearTimeout(initContainerWidthTimer);
            initContainerWidthTimer = null;
        }
        if (stopResizeRestoreRaf !== null) {
            cancelAnimationFrame(stopResizeRestoreRaf);
            stopResizeRestoreRaf = null;
        }
        toolbarResizeObserver?.disconnect();
        toolbarResizeObserver = null;
        if (toolbarScrollTimer) {
            clearTimeout(toolbarScrollTimer);
            toolbarScrollTimer = null;
        }
        window.removeEventListener('resize', handleResize);
        window.removeEventListener('resize', checkToolBarScroll);
        window.removeEventListener('keydown', handleEscapeKey);
    });

    return {
        tabId,
        runtimeInstanceId,
        isTabPageClosing,
        scheduleStartupGc,
        toggleInputMaximize,
        toggleOutputMaximize,
        handleEscapeKey,
        getMainEditorContainer,
        isUsableLayoutSize,
        updateStableWidth,
        showInputActions,
        showOutputActions,
        setupWindowResizeListener,
        initializeContainerWidth,
        checkToolBarScroll,
        handleToolBarScroll,
        scrollToolBar,
        initToolbarScrollObserver,
        relayoutVisibleEditors,
        stopResize,
        startResize,
        transferToInput,
        cancelPendingTransfer,
    };
}
