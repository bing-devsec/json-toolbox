import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { computed, nextTick, onBeforeUnmount, onMounted, type Ref } from 'vue';

import { showMessageError, showMessageSuccess, showMessageWarning } from '@/utils/jsonToolMessage';

import type { JsonArchive } from '../composables/useJsonArchives';
import { useTabId } from '../composables/useTabId';
import { useTabLifecycle } from '../composables/useTabLifecycle';
import { createLatestOperationGuard } from '../utils/asyncOperationGuard';
import { detectInputLanguage, getErrorMessage, type EditorContentLanguage } from '../utils/common';
import { scheduleIdleTask } from '../utils/idleTask';
import { evaluateJsonComplexity, getEffectiveLargeCharThreshold, getRuntimeJsonComplexityThresholds } from '../utils/jsonComplexity';
import { captureEditorSnapshot } from '../utils/monaco/editorSnapshot';
import { captureTransferFolding, restoreTransferFolding, restoreTransferFoldingWhenReady } from '../utils/monaco/editorTransferFolding';
import { reformatJsonIndentation } from '../utils/monaco/indentUtils';
import { getCachedModelIndentSize } from '../utils/monaco/modelIndentSize';
import { IDB_STORE_TAB_HEARTBEATS, idbDelete, resumeJsonToolDb, suspendJsonToolDb } from '../utils/storage/idb';
import { releaseRetainedTabData, retainTabData } from '../utils/storage/tabRetention';

import type { WorkbenchCoreRefs, WorkbenchDocumentState, WorkbenchLayoutDomState, WorkbenchSettingsState } from './context';
import type { useWorkbenchEditors } from './useWorkbenchEditors';

type EditorsApi = ReturnType<typeof useWorkbenchEditors>;

interface WorkbenchArchivesState {
    archives: Ref<JsonArchive[]>;
    hasPersistedArchives?: Ref<boolean>;
    archiveSidebarWidth: Ref<number>;
    isArchiveSidebarCollapsed?: Ref<boolean>;
    loadArchives: (onlyWhenMissing?: boolean) => Promise<void>;
    saveArchives: (onlyWhenLoaded?: boolean) => Promise<boolean>;
}

interface UseWorkbenchLayoutAndTabsDeps {
    core: Pick<WorkbenchCoreRefs, 'runtime' | 'settingsTxt' | 'diffMode'>;
    settings: Pick<WorkbenchSettingsState, 'indentSize'>;
    document: Pick<WorkbenchDocumentState, 'outputType' | 'inputContentLanguage'> & Partial<Pick<WorkbenchDocumentState, 'maxLevel'>>;
    layoutDom: WorkbenchLayoutDomState;
    getArchives: () => WorkbenchArchivesState;
    callbacks: {
        isComparisonMode: () => boolean;
        getIsDemoMode: () => boolean;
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
        onFlushActiveArchive?: () => Promise<boolean> | boolean;
        onArchivesRestored?: () => Promise<void> | void;
    };
}

export function useWorkbenchLayoutAndTabs(deps: UseWorkbenchLayoutAndTabsDeps) {
    const { runtime, settingsTxt, diffMode } = deps.core;
    const { indentSize } = deps.settings;
    const { outputType, inputContentLanguage, maxLevel } = deps.document;
    const {
        leftPanelWidth,
        isResizing,
        mainEditorContainer,
        toolBarRef,
        canScrollLeft,
        canScrollRight,
    } = deps.layoutDom;
    const { getArchives } = deps;
    const {
        isComparisonMode,
        getIsDemoMode,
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
        onFlushActiveArchive,
        onArchivesRestored,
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

    const PANEL_COLLAPSE_EPSILON = 0.1;
    const isInputMaximized = computed(() => leftPanelWidth.value >= 100 - PANEL_COLLAPSE_EPSILON);
    const isOutputMaximized = computed(() => leftPanelWidth.value <= PANEL_COLLAPSE_EPSILON);

    let panelLayoutRaf: number | null = null;
    let pendingPanelFocus: 'input' | 'output' | null = null;

    const flushPanelLayout = () => {
        if (pageLifecycleDisposed) {
            pendingPanelFocus = null;
            return;
        }
        const focusSide = pendingPanelFocus;
        pendingPanelFocus = null;
        updateEditorLayout();
        if (focusSide) {
            (focusSide === 'input' ? runtime.inputEditor : runtime.outputEditor)?.focus?.();
        }
    };

    const schedulePanelLayout = (focusSide: 'input' | 'output' | null = null) => {
        pendingPanelFocus = focusSide;
        if (typeof requestAnimationFrame === 'function') {
            if (panelLayoutRaf !== null) return;
            panelLayoutRaf = requestAnimationFrame(() => {
                panelLayoutRaf = null;
                void nextTick(flushPanelLayout);
            });
            return;
        }
        void nextTick(flushPanelLayout);
    };

    const isSingleEditorFocused = (editor: monaco.editor.IStandaloneCodeEditor | null): boolean => {
        if (!editor) return false;
        if (editor.hasTextFocus?.() || editor.hasWidgetFocus?.()) return true;
        const domNode = editor.getContainerDomNode?.() ?? editor.getDomNode?.();
        const active = typeof document !== 'undefined' ? document.activeElement : null;
        return Boolean(active && typeof Node !== 'undefined' && domNode instanceof Node && domNode.contains(active));
    };

    const getFocusedEditorSide = (): 'input' | 'output' | null => {
        if (isSingleEditorFocused(runtime.inputEditor)) return 'input';
        if (isSingleEditorFocused(runtime.outputEditor)) return 'output';
        return null;
    };

    const togglePanelMaximize = (side: 'input' | 'output') => {
        // 演示模式下禁用面板最大化（双击/偶次连击面板头），避免 Popover 锚点突变导致引导错位
        if (isDemoMode.value) return;
        const alreadyMaximized = side === 'input' ? isInputMaximized.value : isOutputMaximized.value;
        const focusedSide = getFocusedEditorSide();
        // 未获焦的初始空态下仅切换布局宽度，不主动抢焦点（保持空态蒙版一致存在）；已获焦时保留或转移至可见面板
        const nextFocusSide = focusedSide === null ? null : (alreadyMaximized ? focusedSide : side);
        leftPanelWidth.value = alreadyMaximized ? 50 : side === 'input' ? 100 : 0;
        if (nextFocusSide && nextFocusSide !== focusedSide) {
            void nextTick(() => {
                if (pageLifecycleDisposed) return;
                (nextFocusSide === 'input' ? runtime.inputEditor : runtime.outputEditor)?.focus?.();
            });
        }
        schedulePanelLayout(nextFocusSide);
    };

    // 监听 ESC 键退出 Diff 模式
    const handleEscapeKey = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && diffMode.isDiffMode.value) {
            void exitComparisonMode();
        }
    };

    // Tab/Storage（IndexedDB + 标签页隔离）
    const { tabId, runtimeInstanceId, isTabPageClosing, hasPersistedTabData, markTabHasPersistedData, setupTabIdChannel, ensureUniqueTabIdForThisPage, disposeTabIdChannel } = useTabId();

    const { setupTabGcChannel, startTabHeartbeat, stopTabHeartbeat, refreshTabHeartbeat, suspendTabLifecycle, garbageCollectClosedTabs, disposeTabGcChannel } = useTabLifecycle({
        tabId,
        runtimeInstanceId,
        isTabPageClosing,
    });

    const hasTabPersistedContent = () =>
        Boolean(getArchives().hasPersistedArchives?.value) || Boolean(diffMode.diffDraftLeftText?.value || diffMode.diffDraftRightText?.value);

    let tabInitialization: Promise<void> | null = null;
    let startupGcScheduled = false;
    let cancelStartupGc: (() => void) | null = null;
    let pageSuspended = false;
    const pageLifecycleGuard = createLatestOperationGuard();
    let pageLifecycleDisposed = false;
    let tabPersistenceActive = false;

    const isPageActive = () => !pageLifecycleDisposed && !pageSuspended && !isTabPageClosing.value;
    const activateTabPersistence = () => {
        if (comparisonMode.value || !isPageActive()) return;
        markTabHasPersistedData(true);
        if (tabPersistenceActive) return;
        tabPersistenceActive = true;
        retainTabData(tabId.value, runtimeInstanceId);
        startTabHeartbeat();
    };
    const deactivateTabPersistence = () => {
        const wasActive = tabPersistenceActive || hasPersistedTabData.value;
        tabPersistenceActive = false;
        markTabHasPersistedData(false);
        if (!wasActive) return;
        stopTabHeartbeat();
        releaseRetainedTabData(runtimeInstanceId);
        if (tabId.value) void idbDelete(IDB_STORE_TAB_HEARTBEATS, tabId.value).catch(() => {});
    };
    const syncTabPersistence = () => {
        if (comparisonMode.value) return;
        if (hasTabPersistedContent()) activateTabPersistence();
        else deactivateTabPersistence();
    };
    const scheduleStartupGc = () => {
        if (startupGcScheduled || !isPageActive()) return;
        startupGcScheduled = true;
        cancelStartupGc = scheduleIdleTask(() => {
            cancelStartupGc = null;
            void tabInitialization?.then(async () => {
                if (!isPageActive()) return;
                await garbageCollectClosedTabs();
                if (!isPageActive()) return;
                const [{ pruneExpiredRepairSnapshots }, { pruneExpiredMaskingSnapshots }] = await Promise.all([
                    import('../utils/repair/repairSnapshots'),
                    import('../utils/masking/maskingSnapshots'),
                ]);
                if (!isPageActive()) return;
                await Promise.allSettled([pruneExpiredRepairSnapshots(), pruneExpiredMaskingSnapshots()]);
            }).catch(() => {
                // 非关键清理不阻塞编辑
            });
        });
    };

    // 在不支持 beforeunload 的平台上，关闭标签页也会触发 hidden。
    // 此处仅保存草稿：被取消的页面跳转不得让工作台进入禁用状态。
    const persistPageDraft = () => {
        if (!isPageActive()) return;
        if (typeof onFlushActiveArchive === 'function') void onFlushActiveArchive();
        diffMode.captureDiffDraftFromEditors();
        void diffMode.saveDiffDraft('页面隐藏');
    };
    const handlePageVisibility = () => {
        if (document.visibilityState === 'hidden') persistPageDraft();
    };
    const handlePageHide = (event: PageTransitionEvent) => {
        pageLifecycleGuard.cancel();
        if (!event.persisted && typeof onFlushActiveArchive === 'function') void onFlushActiveArchive();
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
        const hasContent = !comparisonMode.value && hasTabPersistedContent();
        const wasPersisted = tabPersistenceActive || hasPersistedTabData.value;
        if (hasContent) markTabHasPersistedData(true);
        else if (!comparisonMode.value && !event.persisted) markTabHasPersistedData(false);
        if (event.persisted) {
            if (wasPersisted || hasContent) retainTabData(tabId.value, runtimeInstanceId);
            // 将编辑器模型、撤销栈和快照保留在缓存的 JS 堆内存中。
            // 切勿把挂起进入往返缓存的文档标记为永久关闭的标签页。
            suspendJsonToolDb();
        } else {
            tabPersistenceActive = false;
            if (wasPersisted) releaseRetainedTabData(runtimeInstanceId);
            void diffMode.saveDiffDraft('页面离开');
            if (wasPersisted && tabId.value) void idbDelete(IDB_STORE_TAB_HEARTBEATS, tabId.value).catch(() => {});
        }
    };
    const handlePageShow = (event: PageTransitionEvent) => {
        if (!event.persisted || pageLifecycleDisposed) return;
        const current = pageLifecycleGuard.begin(isPageActive);
        pageSuspended = false;
        isTabPageClosing.value = false;
        const initiallyPersisted = !comparisonMode.value && (hasPersistedTabData.value || hasTabPersistedContent());
        if (initiallyPersisted) retainTabData(tabId.value, runtimeInstanceId);
        resumeJsonToolDb();
        setupTabIdChannel();
        setupTabGcChannel();
        void (async () => {
            // 在异步探测标签页身份之前，立即刷新心跳以保护现有 ID。
            if (initiallyPersisted) {
                await refreshTabHeartbeat();
                if (!current()) return;
            }
            await tabInitialization?.catch(() => {});
            if (!current()) return;
            // 若首次加载曾被中断，读取任何存储桶前都必须校验归属权；
            // 复制出的标签页绝不能接管另一个存活标签页的存档。
            await ensureUniqueTabIdForThisPage();
            if (!current()) return;
            const needsPersistence = !comparisonMode.value && (hasPersistedTabData.value || hasTabPersistedContent());
            if (!needsPersistence) {
                tabPersistenceActive = false;
                if (initiallyPersisted) releaseRetainedTabData(runtimeInstanceId);
                if (current()) scheduleStartupGc();
                return;
            }
            tabPersistenceActive = true;
            markTabHasPersistedData(true);
            retainTabData(tabId.value, runtimeInstanceId);
            await refreshTabHeartbeat();
            if (!current()) return;
            startTabHeartbeat();
            await diffMode.loadDiffDraftSnapshot(true);
            if (!current()) return;
            await loadArchives(true);
            if (!current()) return;
            if (typeof onArchivesRestored === 'function') await onArchivesRestored();
            if (!current()) return;
            // 长时间冻结的页面可能已被回收持久化存储桶；
            // 请在已校验的 ID 下写回内存快照，绝不能从存储重新加载并覆盖当前编辑器。
            await saveArchives(true);
            if (!current()) return;
            await diffMode.saveDiffDraft('往返缓存恢复', { force: true });
            if (!current()) return;
            if (!hasTabPersistedContent()) deactivateTabPersistence();
            if (current()) scheduleStartupGc();
        })().catch(() => {
            // 存储不可用时仍保留内存中的编辑内容
        });
    };

    onMounted(() => {
        const initiallyPersisted = !comparisonMode.value && (hasPersistedTabData.value || hasTabPersistedContent());
        if (initiallyPersisted) retainTabData(tabId.value, runtimeInstanceId);
        window.addEventListener('pagehide', handlePageHide);
        window.addEventListener('pageshow', handlePageShow);
        document.addEventListener('visibilitychange', handlePageVisibility);
        setupTabIdChannel();
        setupTabGcChannel();
        const initializationIsCurrent = pageLifecycleGuard.begin(isPageActive);
        tabInitialization = (async () => {
            await ensureUniqueTabIdForThisPage();
            if (!initializationIsCurrent()) return;
            const needsPersistence = !comparisonMode.value && (hasPersistedTabData.value || hasTabPersistedContent());
            if (!needsPersistence) {
                if (initiallyPersisted) releaseRetainedTabData(runtimeInstanceId);
                return;
            }
            tabPersistenceActive = true;
            markTabHasPersistedData(true);
            retainTabData(tabId.value, runtimeInstanceId);
            startTabHeartbeat();
            if (!runtime.restoringLocaleDiff) await diffMode.loadDiffDraftSnapshot();
            if (initializationIsCurrent()) await loadArchives();
            if (!initializationIsCurrent()) return;
            if (typeof onArchivesRestored === 'function') await onArchivesRestored();
            if (!initializationIsCurrent()) return;
            if (!hasTabPersistedContent()) deactivateTabPersistence();
        })();
        void tabInitialization.catch(() => {
            // 存储不可用时仍允许编辑
        });
    });

    onBeforeUnmount(() => {
        pageLifecycleDisposed = true;
        pageLifecycleGuard.cancel();
        const wasPersisted = tabPersistenceActive || hasPersistedTabData.value;
        tabPersistenceActive = false;
        if (wasPersisted) releaseRetainedTabData(runtimeInstanceId);
        isTabPageClosing.value = true;
        window.removeEventListener('pagehide', handlePageHide);
        window.removeEventListener('pageshow', handlePageShow);
        document.removeEventListener('visibilitychange', handlePageVisibility);
        cancelStartupGc?.();
        cancelStartupGc = null;
        stopTabHeartbeat();
        if (wasPersisted && tabId.value) void idbDelete(IDB_STORE_TAB_HEARTBEATS, tabId.value).catch(() => {});
        disposeTabIdChannel();
        disposeTabGcChannel();
    });

    // 页面生命周期结束
    // 拖动相关状态（提升到外层作用域，避免每次拖动创建新变量）
    let resizeState: {
        initialX: number;
        initialPercentage: number;
        container: HTMLElement;
        availableWidth: number;
        minWidthPercent: number;
        maxWidthPercent: number;
        minWidthPx: number;
        pointerId: number | null;
        pointerCaptureElement: HTMLElement | null;
        deferInputLayout: boolean;
        deferOutputLayout: boolean;
        pendingInputWidth: number | null;
        pendingOutputWidth: number | null;
        // 预览区域滚动位置（用于在拖动过程中保持滚动内容位置不变）
        outputScrollLeft: number; // 拖动开始时的水平滚动位置
        outputScrollTop: number; // 拖动开始时的垂直滚动位置
    } | null = null;
    let resizeLayoutRaf: number | null = null;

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

    const measurePaneAvailableWidth = (container: HTMLElement, resizerEl?: HTMLElement | null) => {
        const rect = container.getBoundingClientRect();
        const resizerWidth = resizerEl?.offsetWidth || (container.querySelector('.resizer') as HTMLElement | null)?.offsetWidth || 22;
        let archiveOffset = 0;
        if (archives.value.length > 0 && !getArchives().isArchiveSidebarCollapsed?.value) {
            const sidebarEl = container.querySelector('.archive-sidebar') as HTMLElement | null;
            const archiveResizerEl = container.querySelector('.archive-resizer') as HTMLElement | null;
            archiveOffset = sidebarEl
                ? sidebarEl.offsetWidth + (archiveResizerEl?.offsetWidth ?? 3)
                : archiveSidebarWidth.value + 3;
        }
        return {
            rect,
            availableWidth: Math.max(0, rect.width - archiveOffset - resizerWidth),
        };
    };

    const setupWindowResizeListener = () => {
        if (typeof window === 'undefined') return;
        // 窗口宽度连续变化时立即同步，不能等拖动停止后才移动滚动条。
        window.addEventListener('resize', handleResize);
    };

    let stopResizeRestoreRaf: number | null = null;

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
    let toolbarScrollRaf: number | null = null;

    const slowWrappedResizeModels = new WeakMap<monaco.editor.ITextModel, number>();

    const isEditorWordWrapEnabled = (editor: monaco.editor.IStandaloneCodeEditor | null): boolean => {
        if (!editor) return false;
        const rawWrap = editor.getRawOptions?.()?.wordWrap;
        return typeof rawWrap === 'string' && rawWrap !== 'off';
    };

    const shouldDeferEditorLayoutDuringResize = (editor: monaco.editor.IStandaloneCodeEditor | null): boolean => {
        if (!editor || !isEditorWordWrapEnabled(editor)) return false;
        const model = editor.getModel?.();
        if (!model || model.isDisposed?.()) return false;
        const versionId = typeof model.getVersionId === 'function' ? model.getVersionId() : 0;
        if (slowWrappedResizeModels.get(model) === versionId) return true;
        const lineCount = typeof model.getLineCount === 'function' ? model.getLineCount() : 0;
        const valueLength = typeof model.getValueLength === 'function' ? model.getValueLength() : 0;
        const depth = model.getLanguageId?.() === 'json' ? (maxLevel?.value ?? 0) : 0;
        return evaluateJsonComplexity({ chars: valueLength, lines: lineCount, depth }).deferWrappedResize;
    };

    const layoutSingleEditor = (editor: monaco.editor.IStandaloneCodeEditor, width: number, height: number, trackSlowWrappedResize: boolean): boolean => {
        const measure = trackSlowWrappedResize && isEditorWordWrapEnabled(editor) && typeof performance !== 'undefined';
        const startedAt = measure ? performance.now() : 0;
        editor.layout({ width, height });
        if (!measure) return false;
        const elapsed = performance.now() - startedAt;
        if (elapsed < getRuntimeJsonComplexityThresholds().slowLayoutMs) return false;
        const model = editor.getModel?.();
        if (model && !model.isDisposed?.() && typeof model.getVersionId === 'function') {
            slowWrappedResizeModels.set(model, model.getVersionId());
        }
        return true;
    };

    const relayoutVisibleEditors = (updateOutputEditor: boolean = true, forceWidth?: { inputWidth?: number; outputWidth?: number; skipInput?: boolean; skipOutput?: boolean; trackSlowWrappedResize?: boolean }) => {
        // 如果没有传入强制宽度，使用面板的实际宽度，避免受到存档侧边栏宽度的影响
        let inputWidth = forceWidth?.inputWidth;
        let outputWidth = forceWidth?.outputWidth;
        const trackSlow = Boolean(forceWidth?.trackSlowWrappedResize);

        if ((!forceWidth?.skipInput && inputWidth === undefined) || (updateOutputEditor && !forceWidth?.skipOutput && outputWidth === undefined)) {
            const panels = getMainEditorContainer()?.querySelectorAll('.editor-panel') as NodeListOf<HTMLElement> | undefined;
            if (panels && panels.length >= 2) {
                const [leftPanel, rightPanel] = panels;
                inputWidth = inputWidth ?? leftPanel.clientWidth;
                outputWidth = outputWidth ?? rightPanel.clientWidth;
            }
        }

        if (!forceWidth?.skipInput && runtime.inputEditor && isUsableLayoutSize(inputWidth)) {
            const container = runtime.inputEditor.getContainerDomNode();
            if (isUsableLayoutSize(container.clientHeight)) {
                const slow = layoutSingleEditor(runtime.inputEditor, inputWidth, container.clientHeight, trackSlow);
                if (slow && resizeState) resizeState.deferInputLayout = true;
            }
        }
        if (!forceWidth?.skipOutput && runtime.outputEditor && updateOutputEditor && isUsableLayoutSize(outputWidth)) {
            const container = runtime.outputEditor.getContainerDomNode();
            if (isUsableLayoutSize(container.clientHeight)) {
                const slow = layoutSingleEditor(runtime.outputEditor, outputWidth, container.clientHeight, trackSlow);
                if (slow && resizeState) resizeState.deferOutputLayout = true;
            }
        }
    };

    const flushResizeEditorLayout = () => {
        resizeLayoutRaf = null;
        if (!isResizing.value || !resizeState) return;
        if (resizeState.deferInputLayout && resizeState.deferOutputLayout) return;
        relayoutVisibleEditors(!resizeState.deferOutputLayout, {
            inputWidth: resizeState.pendingInputWidth ?? undefined,
            outputWidth: resizeState.pendingOutputWidth ?? undefined,
            skipInput: resizeState.deferInputLayout,
            skipOutput: resizeState.deferOutputLayout,
            trackSlowWrappedResize: true,
        });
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

        const availableWidth = resizeState.availableWidth;
        if (!isUsableLayoutSize(availableWidth)) {
            return;
        }

        // 按双栏可用宽度直接换算百分比偏移，保证有存档栏或拖到极限边缘时仍精确跟手
        const deltaX = clientX - resizeState.initialX;
        const deltaPercentage = (deltaX / availableWidth) * 100;
        const newWidth = Math.min(Math.max(resizeState.initialPercentage + deltaPercentage, resizeState.minWidthPercent), resizeState.maxWidthPercent);
        if (!Number.isFinite(newWidth)) {
            return;
        }

        // 立即更新宽度值（不检查阈值，确保每次移动都响应）
        leftPanelWidth.value = newWidth;

        if (!resizeState.deferInputLayout || !resizeState.deferOutputLayout) {
            // 计算面板的实际宽度（基于真实可用宽度，确保滚动条实时紧贴边界）
            resizeState.pendingInputWidth = Math.round((newWidth / 100) * availableWidth);
            resizeState.pendingOutputWidth = Math.round(((100 - newWidth) / 100) * availableWidth);

            // 使用 rAF 合并同一帧内的高频 pointermove，避免重复 layout
            if (typeof requestAnimationFrame === 'function') {
                if (resizeLayoutRaf === null) {
                    resizeLayoutRaf = requestAnimationFrame(flushResizeEditorLayout);
                }
            } else {
                flushResizeEditorLayout();
            }
        }
    };

    // 停止拖动（提升到外层作用域）
    const stopResize = () => {
        if (!isResizing.value) return;

        if (resizeLayoutRaf !== null) {
            if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(resizeLayoutRaf);
            resizeLayoutRaf = null;
        }

        const hadDeferredOutputLayout = Boolean(resizeState?.deferOutputLayout);

        isResizing.value = false;
        document.body.style.userSelect = '';
        document.body.style.cursor = '';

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

        nextTick(() => {
            relayoutVisibleEditors(true);

            // 布局更新后使用 Monaco 官方 API 恢复滚动位置（换行大文件松手重排时保留 Monaco 行锚点）
            if (!hadDeferredOutputLayout && runtime.outputEditor) {
                if (stopResizeRestoreRaf !== null) cancelAnimationFrame(stopResizeRestoreRaf);
                stopResizeRestoreRaf = requestAnimationFrame(() => {
                    stopResizeRestoreRaf = null;
                    runtime.outputEditor?.setScrollPosition({
                        scrollLeft: savedScrollLeft,
                        scrollTop: savedScrollTop,
                    });
                });
            }
        });

        // 清理状态
        resizeState = null;
    };

    // 分割线拖动实现
    const startResize = (e: PointerEvent) => {
        // 演示模式下锁定分割线，防止 Popover 锚点抖动导致引导卡片位置乱跳
        if (isDemoMode.value) {
            e.preventDefault();
            return;
        }

        // 获取初始位置
        const initialX = getClientX(e);
        if (initialX === null) return;

        const editorContainer = getResizeContainerFromEvent(e);
        if (!editorContainer) return;

        const pointerCaptureElement = e.currentTarget instanceof HTMLElement ? e.currentTarget : null;

        // 获取容器与双栏可用宽度。旧 DOM、diff/普通模式切换后的脱离 DOM、或隐藏状态都不能进入拖拽流程。
        const { rect, availableWidth } = measurePaneAvailableWidth(editorContainer, pointerCaptureElement);
        if (!isUsableLayoutSize(rect.width) || !isUsableLayoutSize(availableWidth)) return;

        e.preventDefault();
        e.stopPropagation();

        // 捕获指针，避免拖过 Monaco 编辑器时被编辑器内部 selection/drag 逻辑抢走事件。
        if (pointerCaptureElement) {
            try {
                pointerCaptureElement.setPointerCapture(e.pointerId);
            } catch (err) {
                // 忽略错误
            }
        }

        isResizing.value = true;

        // 禁用选择和默认事件
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'col-resize';

        // 计算最小/最大宽度限制（允许折叠到0）
        const minWidthPx = 0;
        const minWidthPercent = (minWidthPx / availableWidth) * 100;
        const maxWidthPercent = 100 - minWidthPercent;

        // 通过 Monaco API 读取初始滚动位置，拖动完成后无痕恢复
        const outputScrollLeft = runtime.outputEditor?.getScrollLeft() ?? 0;
        const outputScrollTop = runtime.outputEditor?.getScrollTop() ?? 0;

        // 保存拖动状态
        resizeState = {
            initialX,
            initialPercentage: leftPanelWidth.value,
            container: editorContainer,
            availableWidth,
            minWidthPercent,
            maxWidthPercent,
            minWidthPx,
            pointerId: e.pointerId,
            pointerCaptureElement,
            deferInputLayout: shouldDeferEditorLayoutDuringResize(runtime.inputEditor),
            deferOutputLayout: shouldDeferEditorLayoutDuringResize(runtime.outputEditor),
            pendingInputWidth: null,
            pendingOutputWidth: null,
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
        const largeTransferThreshold = getEffectiveLargeCharThreshold();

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
            const releaseOutputBeforeWrite = outputContent.length > largeTransferThreshold;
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
            // 原生 setValue 会使版本号递增 1；预构建小模型分支则从版本 1 起步。
            // 拒绝已被同步内容监听器修改或替换掉本次传送文本的场景。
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

    // transferToInput 结束

    const initToolbarScrollObserver = () => {
        nextTick(() => {
            checkToolBarScroll();
            if (typeof ResizeObserver !== 'undefined' && toolBarRef.value && !toolbarResizeObserver) {
                toolbarResizeObserver = new ResizeObserver(checkToolBarScroll);
                toolbarResizeObserver.observe(toolBarRef.value);
                window.addEventListener('resize', checkToolBarScroll);
            }
            if (typeof requestAnimationFrame === 'function') {
                if (toolbarScrollRaf !== null) cancelAnimationFrame(toolbarScrollRaf);
                toolbarScrollRaf = requestAnimationFrame(() => {
                    toolbarScrollRaf = null;
                    checkToolBarScroll();
                });
            }
        });
    };

    onBeforeUnmount(() => {
        stopResize();
        if (resizeLayoutRaf !== null) {
            cancelAnimationFrame(resizeLayoutRaf);
            resizeLayoutRaf = null;
        }
        if (panelLayoutRaf !== null) {
            cancelAnimationFrame(panelLayoutRaf);
            panelLayoutRaf = null;
        }
        pendingPanelFocus = null;
        if (stopResizeRestoreRaf !== null) {
            cancelAnimationFrame(stopResizeRestoreRaf);
            stopResizeRestoreRaf = null;
        }
        toolbarResizeObserver?.disconnect();
        toolbarResizeObserver = null;
        if (toolbarScrollRaf !== null) {
            cancelAnimationFrame(toolbarScrollRaf);
            toolbarScrollRaf = null;
        }
        window.removeEventListener('resize', handleResize);
        window.removeEventListener('resize', checkToolBarScroll);
        window.removeEventListener('keydown', handleEscapeKey);
    });

    return {
        tabId,
        runtimeInstanceId,
        isTabPageClosing,
        hasPersistedTabData,
        syncTabPersistence,
        scheduleStartupGc,
        isInputMaximized,
        isOutputMaximized,
        togglePanelMaximize,
        handleEscapeKey,
        getMainEditorContainer,
        isUsableLayoutSize,
        setupWindowResizeListener,
        checkToolBarScroll,
        handleToolBarScroll,
        scrollToolBar,
        initToolbarScrollObserver,
        relayoutVisibleEditors,
        stopResize,
        startResize,
        transferToInput,
    };
}
