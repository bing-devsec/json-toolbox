// Diff 编辑器：Monaco 双编辑器实例 + 行级 diff 可视化 + 草稿持久化
//
// 这个组合式函数承担「diff 模式下的全部 editor 生命周期」：
//   1) 创建 / 销毁 左右两个 Monaco editor 实例（基础选项）
//   2) 行级 / 行内 diff 计算、同步按钮渲染、view zones 对齐
//   3) 跳转上 / 下一个 diff、左右一键同步
//   4) 同步滚动（带重入锁）
//   5) IndexedDB diff 草稿的保存 / 恢复
//   6) 布局调度（rAF debounce）

import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import type { Ref } from 'vue';

import { getErrorMessage } from '../../../utils/common';
import type { createDiffDrafts, SaveDiffDraftOptions } from '../../../utils/diff/diffDrafts';
import type { DiffEditorState } from '../../../utils/diff/diffEditorState';
import type { DiffLineChange } from '../../../utils/diff/diffEngine';
import { layoutOneDiffEditor, replaceDiffViewZones } from '../../../utils/diff/diffMonaco';
import { createDiffNavigationMarker, getNavigationBounds as computeNavigationBounds, hideDiffNavigationMarkers as hideNavigationMarkerPair, updateNavigationMarkerPair, type DiffNavigationMarker } from '../../../utils/diff/diffNavigationMarkers';
import { withPreservedDiffScroll } from '../../../utils/diff/diffScroll';
import { applyDiffChangeSync } from '../../../utils/diff/diffSyncActions';
import { countUnequalDiffViewZones, createInlineDiffCache, LARGE_DIFF_VIEW_ZONE_LIMIT } from '../../../utils/diff/diffViewport';
import { applyVisibleDiffDecorations } from '../../../utils/diff/diffViewportRendering';
import { createDiffWorkerController } from '../../../utils/diff/diffWorkerClient';
import { detachFormControlsForUnmount } from '../../../utils/dom/detachFormControls';
import { getLoadedWorkbenchTxt, type SettingsTxt } from '../../../utils/i18n';
import type { DiffLocaleState } from '../../../utils/jsonToolLocaleTransition';
import { attachEditorHttpLinks, pickEditorHttpLinkLabels } from '../../../utils/monaco/editorHttpLinkController';
import { HIDDEN_CONTEXT_MENU_COMMAND_IDS } from '../../../utils/monaco/editorSnapshot';
import { attachMonacoContextMenuTheme } from '../../../utils/monaco/monacoContextMenuTheme';
import { monacoApi, optimizeLargeEditorLineMapping } from '../../../utils/monaco/monacoRuntime';
import { ensureMonacoTextareaAttrs, type MonacoTextareaAttrObserver } from '../../../utils/monaco/monacoTextareaAttrs';
import type { JsonToolThemeMode } from '../../../utils/monaco/monacoThemes';

import { buildDiffEditorBaseOptions, computeDiffComparisonChanges, computeVisibleDiffSyncButtons, createDiffEditorOptionSyncers, getLoadedComputeInlineDiff, getModelLengthEstimate, loadDiffEngine, rebuildAlignedDiffViewZones, revealDiffChangeInViewports, syncOneSideDiffScroll, updateDiffModelDisplayOptions, type DiffSyncButton } from './diffEditorRuntimeHelpers';

export interface UseDiffEditorsOptions {
    localeState?: DiffLocaleState;
    // DOM 容器与状态条
    leftContainerRef: Ref<HTMLElement | null>;
    rightContainerRef: Ref<HTMLElement | null>;
    leftStatusRef: Ref<string>;
    rightStatusRef: Ref<string>;

    // 标签页隔离 & 通知
    tabId: Ref<string>;
    hasPersistedTabData?: Ref<boolean>;
    onPersistenceChange?: (hasData: boolean) => void;
    onError: (msg: string) => void;
    getDraftMessages?: () => Pick<SettingsTxt, 'msgDiffDraftTooLarge' | 'msgDiffDraftTabLimit' | 'msgDiffDraftSaveFail' | 'msgDiffDraftLoadFail'> | undefined;
    formatEngineLoadError?: (err: string) => string;

    // 与普通模式共享的设置项（响应式 ref）
    fontSize: Ref<number>;
    /** wordWrap.value === true 表示用户要“不换行”，与设置开关取反语义 */
    wordWrap: Ref<boolean>;
    themeMode: Ref<JsonToolThemeMode>;

    // 主文件提供的 editor 通用工具（注入，避免反向 import 主文件）
    trackEditorFocus: (editor: monaco.editor.IStandaloneCodeEditor) => monaco.IDisposable | void;
    setupDoubleClickSelectString: (editor: monaco.editor.IStandaloneCodeEditor, copy: boolean) => monaco.IDisposable | void;
    registerClipboardActions: (editor: monaco.editor.IStandaloneCodeEditor) => monaco.IDisposable[] | void;
    registerEncodingActions: (editor: monaco.editor.IStandaloneCodeEditor) => monaco.IDisposable[] | void;
    filterBuiltinContextMenuActions: (editor: monaco.editor.IStandaloneCodeEditor, hiddenIds: readonly string[]) => void;
    setupSelectionListener: (editor: monaco.editor.IStandaloneCodeEditor, statusRef: Ref<string>) => monaco.IDisposable[];
    updateLineNumberWidth: (editor: monaco.editor.IStandaloneCodeEditor) => void;
    /** 内容变化时计算缩进，返回 tab 大小 */
    detectIndentSize: (content: string) => number;
    /** 传入实时兜底值以启用内置检测器与缓存；使用自定义检测器时可省略。 */
    getBuiltinIndentFallback?: () => number;
    /** 销毁 editor 前的钩子，让主文件清理诸如 lastFocusedEditor 的引用 */
    exactComparison?: Ref<boolean>;
    onBeforeDisposeEditor?: (editor: monaco.editor.IStandaloneCodeEditor) => void;
}

export interface UseDiffEditorsReturn {
    comparisonBusy: Ref<boolean>;
    cancelComparison: () => void;
    // 视图层使用的响应式状态
    diffCount: Ref<number>;
    activeDiffIndex: Ref<number>;
    diffSyncButtons: Ref<DiffSyncButton[]>;
    diffDraftLeftText: Ref<string>;
    diffDraftRightText: Ref<string>;

    // editor 实例的访问器
    getDiffLeftEditor: () => monaco.editor.IStandaloneCodeEditor | null;
    getDiffRightEditor: () => monaco.editor.IStandaloneCodeEditor | null;
    getDiffSideEditor: (side: 'left' | 'right') => monaco.editor.IStandaloneCodeEditor | null;
    isDiffEditorReady: () => boolean;

    // 生命周期
    createDiffEditor: () => void | Promise<void>;
    destroyDiffEditor: () => void;

    // 调度
    scheduleDiffEditorLayout: () => void;
    scheduleDiffRecompute: () => void;

    // 计算 / 跳转 / 同步
    recomputeDiff: () => void;
    updateDiffSyncButtons: () => void;
    goToNextDiff: () => void;
    goToPrevDiff: () => void;
    revealDiffChange: (index: number) => void;
    handleDiffSync: (changeIndex: number, direction: 'left' | 'right') => void;

    // 草稿
    captureDiffDraftFromEditors: () => boolean;
    saveDiffDraft: (reason: string, options?: SaveDiffDraftOptions) => Promise<boolean>;
    loadDiffDraftSnapshot: (onlyIfMissing?: boolean) => Promise<void>;
    restoreDiffDraftIntoEditors: () => Promise<void>;

    // 选项透传 / 布局
    updateDiffEditorOptions: (options: monaco.editor.IEditorOptions) => void;
    layoutDiffEditors: () => void;
}

/**
 * 创建 Diff 左右 Monaco 编辑器及其运行时状态。
 * 统一负责模型/编辑器生命周期、差异重算、view zone、滚动同步、草稿恢复和同步按钮；
 * 调用方只通过返回句柄操作，不直接持有 Monaco 实例。
 */
export const createDiffEditorRuntime = (opts: UseDiffEditorsOptions, state: DiffEditorState, drafts: ReturnType<typeof createDiffDrafts>): UseDiffEditorsReturn => {
    let pendingLocaleState = opts.localeState;
    let skipInitialDraftRestore = Boolean(pendingLocaleState);
    opts.localeState = undefined;
    const {
        leftContainerRef,
        rightContainerRef,
        leftStatusRef,
        rightStatusRef,
        onError,
        fontSize,
        wordWrap,
        themeMode,
        trackEditorFocus,
        setupDoubleClickSelectString,
        registerClipboardActions,
        registerEncodingActions,
        filterBuiltinContextMenuActions,
        setupSelectionListener,
        updateLineNumberWidth,
        detectIndentSize,
        getBuiltinIndentFallback,
        onBeforeDisposeEditor,
    } = opts;

    // 内部状态
    let diffLeftEditor: monaco.editor.IStandaloneCodeEditor | null = null;
    let diffRightEditor: monaco.editor.IStandaloneCodeEditor | null = null;

    let diffLineChanges: DiffLineChange[] = [];
    // 字符级对齐会拆分块；计数与跳转仍保留原始连续差异块。
    let diffNavigationChanges: DiffLineChange[] = [];
    let diffLeftDecorations: string[] = [];
    let diffRightDecorations: string[] = [];
    let diffLeftViewZoneIds: string[] = [];
    let diffRightViewZoneIds: string[] = [];
    let leftNavigationMarker: DiffNavigationMarker | null = null;
    let rightNavigationMarker: DiffNavigationMarker | null = null;

    let diffSyncingScroll = false;
    const withSyncLock = (callback: () => void) => {
        diffSyncingScroll = true;
        try {
            callback();
        } finally {
            diffSyncingScroll = false;
        }
    };

    let diffContentDisposables: monaco.IDisposable[] = [];
    let diffLeftResizeObserver: ResizeObserver | null = null;
    let diffRightResizeObserver: ResizeObserver | null = null;
    let diffLeftTextareaAttrObserver: MonacoTextareaAttrObserver | null = null;
    let diffRightTextareaAttrObserver: MonacoTextareaAttrObserver | null = null;
    let diffEditorLayoutRaf: number | null = null;
    let diffRecomputeRaf: number | null = null;
    let diffRecomputeTimer: ReturnType<typeof setTimeout> | null = null;
    let diffViewportRenderRaf: number | null = null;
    let normalBusyTimer: ReturnType<typeof setTimeout> | null = null;
    let diffRecomputeRequestId = 0;
    let diffRevision = 0;
    let diffComputedLeftVersion = -1;
    let diffComputedRightVersion = -1;
    let lastViewportDecorationKey = '';

    const isDiffDataStale = (): boolean => {
        if (!diffLeftEditor || !diffRightEditor) return true;
        const leftModel = diffLeftEditor.getModel();
        const rightModel = diffRightEditor.getModel();
        if (!leftModel || !rightModel) return true;
        return leftModel.getVersionId() !== diffComputedLeftVersion || rightModel.getVersionId() !== diffComputedRightVersion;
    };

    const inlineDiffCache = createInlineDiffCache();
    const { syncDiffEditorLargeFileOptions, updateDiffEditorTabSize } = createDiffEditorOptionSyncers({
        getBuiltinIndentFallback,
        detectIndentSize,
    });

    const { comparisonBusy, diffCount, activeDiffIndex, diffSyncButtons, diffDraftLeftText, diffDraftRightText } = state;
    let pendingRepairRevealIndex: number | null = null;
    let diffUnequalViewZoneCount = 0;
    const setDiffLineChanges = (next: DiffLineChange[]) => {
        diffLineChanges = next;
        diffUnequalViewZoneCount = countUnequalDiffViewZones(next);
    };
    const isLargeDiffMode = () => diffUnequalViewZoneCount > LARGE_DIFF_VIEW_ZONE_LIMIT;

    const clearNormalBusyTimer = () => {
        if (normalBusyTimer !== null) {
            clearTimeout(normalBusyTimer);
            normalBusyTimer = null;
        }
    };

    const clearScheduledRecompute = () => {
        if (diffRecomputeRaf !== null) {
            cancelAnimationFrame(diffRecomputeRaf);
            diffRecomputeRaf = null;
        }
        if (diffRecomputeTimer !== null) {
            clearTimeout(diffRecomputeTimer);
            diffRecomputeTimer = null;
        }
    };

    const clearViewportRenderRaf = () => {
        if (diffViewportRenderRaf !== null) {
            cancelAnimationFrame(diffViewportRenderRaf);
            diffViewportRenderRaf = null;
        }
    };

    const diffWorker = createDiffWorkerController(undefined, (message) => onError(message));

    const cancelComparison = () => {
        clearNormalBusyTimer();
        clearScheduledRecompute();
        clearViewportRenderRaf();
        pendingRepairRevealIndex = null;
        diffWorker.cancel();
        comparisonBusy.value = false;
    };

    const hideDiffNavigationMarkers = () => {
        hideNavigationMarkerPair([leftNavigationMarker, rightNavigationMarker]);
    };

    const getNavigationBounds = (change: DiffLineChange) =>
        computeNavigationBounds(diffLeftEditor, diffRightEditor, change, isLargeDiffMode());

    const updateDiffNavigationMarkers = (animate = false) => {
        updateNavigationMarkerPair({
            leftEditor: diffLeftEditor,
            rightEditor: diffRightEditor,
            leftMarker: leftNavigationMarker,
            rightMarker: rightNavigationMarker,
            change: diffNavigationChanges[activeDiffIndex.value],
            activeDiffIndex: activeDiffIndex.value,
            comparisonBusy: comparisonBusy.value,
            largeRepairDiff: isLargeDiffMode(),
            animate,
        });
    };

    // 视图区域与装饰（view zone / decoration）
    const clearDiffViewZones = () => {
        diffLeftViewZoneIds = replaceDiffViewZones(diffLeftEditor, diffLeftViewZoneIds, []);
        diffRightViewZoneIds = replaceDiffViewZones(diffRightEditor, diffRightViewZoneIds, []);
    };

    const rebuildDiffViewZones = (changes: DiffLineChange[]) => {
        const nextZones = rebuildAlignedDiffViewZones({
            leftEditor: diffLeftEditor,
            rightEditor: diffRightEditor,
            leftZoneIds: diffLeftViewZoneIds,
            rightZoneIds: diffRightViewZoneIds,
            changes,
            largeDiff: isLargeDiffMode(),
        });
        diffLeftViewZoneIds = nextZones.leftZoneIds;
        diffRightViewZoneIds = nextZones.rightZoneIds;
    };

    const renderVisibleDiffDecorations = (force = false) => {
        if (!diffLeftEditor || !diffRightEditor || isDiffDataStale()) return;
        const result = applyVisibleDiffDecorations({
            leftEditor: diffLeftEditor,
            rightEditor: diffRightEditor,
            changes: diffLineChanges,
            diffRevision,
            isExact: Boolean(opts.exactComparison?.value),
            lastViewportDecorationKey,
            leftDecorations: diffLeftDecorations,
            rightDecorations: diffRightDecorations,
            inlineDiffCache,
            loadedComputeInlineDiff: getLoadedComputeInlineDiff(),
            pendingRevealIndex: pendingRepairRevealIndex,
            navigationChanges: diffNavigationChanges,
            onRequestLoadDiffEngine: (currentRevision) => {
                void loadDiffEngine()
                    .then(() => {
                        if (currentRevision === diffRevision && diffLeftEditor && diffRightEditor) {
                            renderVisibleDiffDecorations(true);
                        }
                    })
                    .catch(() => {});
            },
            force,
        });
        if (!result) return;
        lastViewportDecorationKey = result.lastViewportDecorationKey;
        diffLeftDecorations = result.leftDecorations;
        diffRightDecorations = result.rightDecorations;
        if (result.revealedPendingIndex) {
            pendingRepairRevealIndex = null;
        }
    };

    const scheduleViewportRender = () => {
        if (diffViewportRenderRaf !== null || !diffLeftEditor || !diffRightEditor) return;
        diffViewportRenderRaf = requestAnimationFrame(() => {
            diffViewportRenderRaf = null;
            renderVisibleDiffDecorations();
        });
    };

    // 布局调度
    const layoutDiffEditors = () => {
        layoutOneDiffEditor(diffLeftEditor, leftContainerRef.value);
        layoutOneDiffEditor(diffRightEditor, rightContainerRef.value);
    };

    const scheduleDiffEditorLayout = () => {
        if (diffEditorLayoutRaf != null) return;
        diffEditorLayoutRaf = requestAnimationFrame(() => {
            diffEditorLayoutRaf = null;
            layoutDiffEditors();
            // 下一帧再 layout 一次，确保容器在尺寸恢复后 Monaco 内容正确渲染
            diffEditorLayoutRaf = requestAnimationFrame(() => {
                diffEditorLayoutRaf = null;
                layoutDiffEditors();
            });
            updateDiffSyncButtons();
        });
    };

    // diff 重算
    const scheduleDiffRecompute = () => {
        clearScheduledRecompute();
        const totalChars =
            getModelLengthEstimate(diffLeftEditor?.getModel() ?? null) +
            getModelLengthEstimate(diffRightEditor?.getModel() ?? null);
        if (totalChars < 200_000) {
            diffRecomputeRaf = requestAnimationFrame(() => {
                diffRecomputeRaf = null;
                recomputeDiff();
            });
            return;
        }
        const delayMs = totalChars < 4 * 1024 * 1024 ? 180 : 350;
        diffRecomputeTimer = setTimeout(() => {
            diffRecomputeTimer = null;
            recomputeDiff();
        }, delayMs);
    };

    function recomputeDiff() {
        const requestId = ++diffRecomputeRequestId;
        void recomputeDiffAsync(requestId).catch((error) => {
            if (requestId === diffRecomputeRequestId && error.message !== 'Cancelled') onError(error.message);
        });
    }

    /**
     * 重新计算行级/字符级差异并刷新编辑器装饰。
     * 异步期间模型或编辑器变化则丢弃本次结果；view zone 重建期间暂停滚动同步。
     */
    const recomputeDiffAsync = async (requestId: number) => {
        clearNormalBusyTimer();
        hideDiffNavigationMarkers();
        if (!diffLeftEditor || !diffRightEditor) {
            setDiffLineChanges([]);
            diffNavigationChanges = [];
            diffComputedLeftVersion = -1;
            diffComputedRightVersion = -1;
            diffCount.value = 0;
            diffSyncButtons.value = [];
            inlineDiffCache.clear();
            lastViewportDecorationKey = '';
            clearDiffViewZones();
            return;
        }
        const leftEditor = diffLeftEditor;
        const rightEditor = diffRightEditor;
        const leftModel = leftEditor.getModel();
        const rightModel = rightEditor.getModel();
        if (!leftModel || !rightModel) return;

        const isExact = Boolean(opts.exactComparison?.value);
        const leftVersion = leftModel.getVersionId();
        const rightVersion = rightModel.getVersionId();
        const totalChars = getModelLengthEstimate(leftModel) + getModelLengthEstimate(rightModel);

        if (isExact) {
            comparisonBusy.value = true;
            setDiffLineChanges([]);
            diffNavigationChanges = [];
            diffCount.value = 0;
            activeDiffIndex.value = -1;
            clearDiffViewZones();
            diffLeftDecorations = leftEditor.deltaDecorations(diffLeftDecorations, []);
            diffRightDecorations = rightEditor.deltaDecorations(diffRightDecorations, []);
        } else if (totalChars >= 500_000) {
            comparisonBusy.value = true;
        } else {
            normalBusyTimer = setTimeout(() => {
                normalBusyTimer = null;
                if (requestId === diffRecomputeRequestId) comparisonBusy.value = true;
            }, 120);
        }

        let workerChanges: Awaited<ReturnType<typeof computeDiffComparisonChanges>>;
        try {
            workerChanges = await computeDiffComparisonChanges({
                diffWorker,
                leftModel,
                rightModel,
                isExact,
                totalChars,
            });
        } catch (error) {
            const errorMessage = getErrorMessage(error, String(error));
            if (requestId === diffRecomputeRequestId && errorMessage !== 'Cancelled') {
                onError(opts.formatEngineLoadError ? opts.formatEngineLoadError(errorMessage) : `diff 引擎加载失败：${errorMessage}`);
            }
            return;
        } finally {
            clearNormalBusyTimer();
            if (requestId === diffRecomputeRequestId) comparisonBusy.value = false;
        }

        if (
            requestId !== diffRecomputeRequestId ||
            diffLeftEditor !== leftEditor ||
            diffRightEditor !== rightEditor ||
            leftEditor.getModel() !== leftModel ||
            rightEditor.getModel() !== rightModel ||
            leftModel.getVersionId() !== leftVersion || rightModel.getVersionId() !== rightVersion
        ) {
            return;
        }

        setDiffLineChanges(workerChanges.changes);
        diffNavigationChanges = workerChanges.navigationChanges;
        diffCount.value = diffNavigationChanges.length;
        diffComputedLeftVersion = leftVersion;
        diffComputedRightVersion = rightVersion;
        diffRevision++;
        inlineDiffCache.clear();
        lastViewportDecorationKey = '';

        // 移除对齐占位会短暂缩短较短一侧编辑器的高度并钳制其滚动位置。
        // 需将该中间布局排除在滚动同步之外，待最终对齐就绪后再恢复两侧视口。
        const wasSyncingScroll = diffSyncingScroll;
        diffSyncingScroll = true;
        try {
            withPreservedDiffScroll([leftEditor, rightEditor], () => {
                rebuildDiffViewZones(diffLineChanges);
            });
        } finally {
            diffSyncingScroll = wasSyncingScroll;
        }

        if (pendingLocaleState) {
            const localeState = pendingLocaleState;
            pendingLocaleState = undefined;
            if (localeState.left.viewState) leftEditor.restoreViewState(localeState.left.viewState);
            if (localeState.right.viewState) rightEditor.restoreViewState(localeState.right.viewState);
            activeDiffIndex.value = localeState.activeDiffIndex;
        }
        if (activeDiffIndex.value >= diffCount.value) activeDiffIndex.value = diffCount.value - 1;
        renderVisibleDiffDecorations(true);
        updateDiffSyncButtons();
    };

    /** 只渲染当前视口附近的同步按钮，并按行块视觉中心计算垂直位置。 */
    function updateDiffSyncButtons(animateMarkers = false) {
        if (isDiffDataStale()) {
            hideDiffNavigationMarkers();
            diffSyncButtons.value = [];
            return;
        }
        updateDiffNavigationMarkers(animateMarkers);
        if (!diffLeftEditor || !diffRightEditor || diffLineChanges.length === 0) {
            diffSyncButtons.value = [];
            if (diffLineChanges.length === 0) activeDiffIndex.value = -1;
            return;
        }

        if (opts.exactComparison?.value) {
            diffSyncButtons.value = [];
            return;
        }

        diffSyncButtons.value = computeVisibleDiffSyncButtons({
            leftEditor: diffLeftEditor,
            rightEditor: diffRightEditor,
            changes: diffLineChanges,
            largeDiff: isLargeDiffMode(),
        });
    }

    // 跳转 / 同步
    /** 把指定差异块从一侧同步到另一侧，并将整次操作包成独立 undo step。 */
    const handleDiffSync = (changeIndex: number, direction: 'left' | 'right') => {
        if (opts.exactComparison?.value) return;
        if (isDiffDataStale()) {
            diffSyncButtons.value = [];
            return;
        }
        if (!diffLeftEditor || !diffRightEditor) return;
        if (changeIndex < 0 || changeIndex >= diffLineChanges.length) return;
        activeDiffIndex.value = changeIndex;
        applyDiffChangeSync(diffLeftEditor, diffRightEditor, diffLineChanges[changeIndex], direction);
    };

    /** 跳转到指定差异并同步两侧视口；大文件修复对比使用轻量导航边界。 */
    const revealDiffChange = (index: number) => {
        if (!diffLeftEditor || !diffRightEditor || isDiffDataStale()) return;
        if (index < 0 || index >= diffNavigationChanges.length) return;
        const change = diffNavigationChanges[index];
        activeDiffIndex.value = index;
        if (opts.exactComparison?.value) pendingRepairRevealIndex = index;
        const revealed = revealDiffChangeInViewports({
            leftEditor: diffLeftEditor,
            rightEditor: diffRightEditor,
            bounds: getNavigationBounds(change),
            largeDiff: isLargeDiffMode(),
            centerTallBlock: !opts.exactComparison?.value,
            withSyncLock,
        });
        if (!revealed) return;
        scheduleViewportRender();
        if (opts.exactComparison?.value) {
            renderVisibleDiffDecorations(true);
        }
        updateDiffSyncButtons(true);
    };

    const goToNextDiff = () => {
        if (diffNavigationChanges.length === 0) return;
        activeDiffIndex.value = activeDiffIndex.value < 0 ? 0 : (activeDiffIndex.value + 1) % diffNavigationChanges.length;
        revealDiffChange(activeDiffIndex.value);
    };

    const goToPrevDiff = () => {
        if (diffNavigationChanges.length === 0) return;
        activeDiffIndex.value =
            activeDiffIndex.value < 0 ? diffNavigationChanges.length - 1 : (activeDiffIndex.value - 1 + diffNavigationChanges.length) % diffNavigationChanges.length;
        revealDiffChange(activeDiffIndex.value);
    };

    // 草稿持久化
    const saveDiffDraft = drafts.saveDiffDraft;
    const loadDiffDraftSnapshot = drafts.loadDiffDraftSnapshot;
    const restoreDiffDraftIntoEditors = async () => {
        if (skipInitialDraftRestore) { skipInitialDraftRestore = false; return; }
        await drafts.restoreDiffDraftIntoEditors();
    };

    // 创建 / 销毁
    const createDiffEditor = () => {
        if (diffLeftEditor || diffRightEditor || !leftContainerRef.value || !rightContainerRef.value) return;

        const initialIndentSize = getBuiltinIndentFallback?.() ?? detectIndentSize('');
        const baseOptions = buildDiffEditorBaseOptions({
            initialIndentSize,
            themeMode: themeMode.value,
            exactComparison: opts.exactComparison?.value ?? false,
            fontSize: fontSize.value,
            wordWrap: wordWrap.value,
        });

        const leftModel = monacoApi.editor.createModel(pendingLocaleState?.left.text ?? '', 'json');
        const rightModel = monacoApi.editor.createModel(pendingLocaleState?.right.text ?? '', 'json');
        updateDiffModelDisplayOptions(leftModel, initialIndentSize);
        updateDiffModelDisplayOptions(rightModel, initialIndentSize);

        try {
            diffLeftEditor = monacoApi.editor.create(leftContainerRef.value, {
                ...baseOptions,
                model: leftModel,
                ariaLabel: document.documentElement.lang.startsWith('en') ? 'Left JSON comparison editor' : '左侧 JSON 对比编辑器',
            });
            diffRightEditor = monacoApi.editor.create(rightContainerRef.value, {
                ...baseOptions,
                model: rightModel,
                ariaLabel: document.documentElement.lang.startsWith('en') ? 'Right JSON comparison editor' : '右侧 JSON 对比编辑器',
            });
        } catch (error) {
            if (diffLeftEditor) {
                onBeforeDisposeEditor?.(diffLeftEditor);
                diffLeftEditor.dispose();
                diffLeftEditor = null;
            }
            if (diffRightEditor) {
                onBeforeDisposeEditor?.(diffRightEditor);
                diffRightEditor.dispose();
                diffRightEditor = null;
            }
            leftModel.dispose();
            rightModel.dispose();
            throw error;
        }
        optimizeLargeEditorLineMapping?.(diffLeftEditor);
        optimizeLargeEditorLineMapping?.(diffRightEditor);
        syncDiffEditorLargeFileOptions(diffLeftEditor);
        syncDiffEditorLargeFileOptions(diffRightEditor);
        leftNavigationMarker = createDiffNavigationMarker(diffLeftEditor, 'left');
        rightNavigationMarker = createDiffNavigationMarker(diffRightEditor, 'right');
        updateDiffEditorTabSize(diffLeftEditor);
        updateDiffEditorTabSize(diffRightEditor);

        diffLeftTextareaAttrObserver?.disconnect();
        diffRightTextareaAttrObserver?.disconnect();
        diffLeftTextareaAttrObserver = ensureMonacoTextareaAttrs(leftContainerRef.value, 'monaco-diff-left-editor');
        diffRightTextareaAttrObserver = ensureMonacoTextareaAttrs(rightContainerRef.value, 'monaco-diff-right-editor');

        updateLineNumberWidth(diffLeftEditor);
        updateLineNumberWidth(diffRightEditor);

        const pushDisposables = (item: monaco.IDisposable | monaco.IDisposable[] | void) => {
            if (!item) return;
            if (Array.isArray(item)) {
                for (const d of item) {
                    if (d && typeof d.dispose === 'function') diffContentDisposables.push(d);
                }
            } else if (typeof item.dispose === 'function') {
                diffContentDisposables.push(item);
            }
        };

        // 跟踪左右 diff 编辑器的聚焦，让 Cmd/Ctrl+F 全局快捷键能正确定位到当前激活的一侧
        pushDisposables(attachMonacoContextMenuTheme(diffLeftEditor));
        pushDisposables(attachMonacoContextMenuTheme(diffRightEditor));
        pushDisposables(trackEditorFocus(diffLeftEditor));
        pushDisposables(trackEditorFocus(diffRightEditor));

        // 双击选中整段字符串（与普通模式 input 一致，仅选中不复制，方便就地修改）
        pushDisposables(setupDoubleClickSelectString(diffLeftEditor, false));
        pushDisposables(setupDoubleClickSelectString(diffRightEditor, false));

        const getDiffHttpLinkLabels = () => {
            const locale = typeof document !== 'undefined' && document.documentElement?.lang?.startsWith('en') ? 'en' : 'zh';
            return pickEditorHttpLinkLabels(getLoadedWorkbenchTxt(locale));
        };
        pushDisposables(attachEditorHttpLinks(diffLeftEditor, { getLabels: getDiffHttpLinkLabels }));
        pushDisposables(attachEditorHttpLinks(diffRightEditor, { getLabels: getDiffHttpLinkLabels }));

        // 右键菜单：Base64 / URL 编解码（与普通模式 input 一致，使用同一份 i18n 文案）
        pushDisposables(registerClipboardActions(diffLeftEditor));
        pushDisposables(registerClipboardActions(diffRightEditor));
        if (!opts.exactComparison?.value) {
            pushDisposables(registerEncodingActions(diffLeftEditor));
            pushDisposables(registerEncodingActions(diffRightEditor));
        }
        filterBuiltinContextMenuActions(diffLeftEditor, HIDDEN_CONTEXT_MENU_COMMAND_IDS);
        filterBuiltinContextMenuActions(diffRightEditor, HIDDEN_CONTEXT_MENU_COMMAND_IDS);

        const syncDiffScroll = (sourceEditor: monaco.editor.IStandaloneCodeEditor, targetEditor: monaco.editor.IStandaloneCodeEditor | null, e: monaco.IScrollEvent, fromSide: 'left' | 'right') => {
            syncOneSideDiffScroll({
                sourceEditor,
                targetEditor,
                event: e,
                changes: diffLineChanges,
                fromSide,
                largeDiff: isLargeDiffMode(),
                isSyncingScroll: diffSyncingScroll,
                withSyncLock,
            });
            scheduleViewportRender();
            updateDiffSyncButtons();
        };

        diffContentDisposables.push(
            ...setupSelectionListener(diffLeftEditor, leftStatusRef),
            ...setupSelectionListener(diffRightEditor, rightStatusRef),
            leftModel.onDidChangeContent((change) => {
                diffSyncButtons.value = [];
                hideDiffNavigationMarkers();
                if (diffLeftEditor) {
                    syncDiffEditorLargeFileOptions(diffLeftEditor);
                    updateDiffEditorTabSize(diffLeftEditor, leftModel, change);
                    updateLineNumberWidth(diffLeftEditor);
                }
                scheduleDiffRecompute();
            }),
            rightModel.onDidChangeContent((change) => {
                diffSyncButtons.value = [];
                hideDiffNavigationMarkers();
                if (diffRightEditor) {
                    syncDiffEditorLargeFileOptions(diffRightEditor);
                    updateDiffEditorTabSize(diffRightEditor, rightModel, change);
                    updateLineNumberWidth(diffRightEditor);
                }
                scheduleDiffRecompute();
            }),
            diffLeftEditor.onDidScrollChange((e) => {
                if (diffLeftEditor) syncDiffScroll(diffLeftEditor, diffRightEditor, e, 'left');
            }),
            diffRightEditor.onDidScrollChange((e) => {
                if (diffRightEditor) syncDiffScroll(diffRightEditor, diffLeftEditor, e, 'right');
            }),
            diffLeftEditor.onDidLayoutChange(() => { scheduleViewportRender(); updateDiffSyncButtons(); }),
            diffRightEditor.onDidLayoutChange(() => { scheduleViewportRender(); updateDiffSyncButtons(); }),
        );

        // ResizeObserver 分别监听两个容器
        if (typeof ResizeObserver !== 'undefined') {
            diffLeftResizeObserver?.disconnect();
            diffRightResizeObserver?.disconnect();
            diffLeftResizeObserver = new ResizeObserver(() => scheduleDiffEditorLayout());
            diffRightResizeObserver = new ResizeObserver(() => scheduleDiffEditorLayout());
            diffLeftResizeObserver.observe(leftContainerRef.value);
            diffRightResizeObserver.observe(rightContainerRef.value);
        }

        scheduleDiffEditorLayout();
        if (getModelLengthEstimate(leftModel) > 0 || getModelLengthEstimate(rightModel) > 0) {
            scheduleDiffRecompute();
        }
    };

    const destroyDiffEditor = () => {
        pendingLocaleState = undefined;
        skipInitialDraftRestore = false;
        cancelComparison();
        diffWorker.dispose();
        inlineDiffCache.clear();
        lastViewportDecorationKey = '';
        diffRevision++;
        diffComputedLeftVersion = -1;
        diffComputedRightVersion = -1;
        hideDiffNavigationMarkers();
        diffRecomputeRequestId++;
        diffContentDisposables.forEach((d) => d.dispose());
        diffContentDisposables = [];
        diffSyncButtons.value = [];
        activeDiffIndex.value = -1;
        leftStatusRef.value = '';
        rightStatusRef.value = '';
        clearDiffViewZones();

        if (diffLeftResizeObserver) {
            diffLeftResizeObserver.disconnect();
            diffLeftResizeObserver = null;
        }
        if (diffRightResizeObserver) {
            diffRightResizeObserver.disconnect();
            diffRightResizeObserver = null;
        }
        if (diffLeftTextareaAttrObserver) {
            diffLeftTextareaAttrObserver.disconnect();
            diffLeftTextareaAttrObserver = null;
        }
        if (diffRightTextareaAttrObserver) {
            diffRightTextareaAttrObserver.disconnect();
            diffRightTextareaAttrObserver = null;
        }
        if (diffEditorLayoutRaf != null) {
            cancelAnimationFrame(diffEditorLayoutRaf);
            diffEditorLayoutRaf = null;
        }

        if (diffLeftEditor) {
            const m = diffLeftEditor.getModel();
            const dom = typeof diffLeftEditor.getContainerDomNode === 'function' ? diffLeftEditor.getContainerDomNode() : null;
            onBeforeDisposeEditor?.(diffLeftEditor);
            diffLeftEditor.dispose();
            m?.dispose();
            detachFormControlsForUnmount(dom, { clearRoot: true });
            diffLeftEditor = null;
        }
        if (diffRightEditor) {
            const m = diffRightEditor.getModel();
            const dom = typeof diffRightEditor.getContainerDomNode === 'function' ? diffRightEditor.getContainerDomNode() : null;
            onBeforeDisposeEditor?.(diffRightEditor);
            diffRightEditor.dispose();
            m?.dispose();
            detachFormControlsForUnmount(dom, { clearRoot: true });
            diffRightEditor = null;
        }
        setDiffLineChanges([]);
        diffNavigationChanges = [];
        diffLeftDecorations = [];
        diffRightDecorations = [];
        diffLeftViewZoneIds = [];
        diffRightViewZoneIds = [];
        leftNavigationMarker = null;
        rightNavigationMarker = null;
        diffCount.value = 0;
    };

    // 选项透传
    const updateDiffEditorOptions = (options: monaco.editor.IEditorOptions) => {
        diffLeftEditor?.updateOptions(options);
        diffRightEditor?.updateOptions(options);
    };

    return {
        comparisonBusy,
        cancelComparison,
        diffCount,
        activeDiffIndex,
        diffSyncButtons,
        diffDraftLeftText,
        diffDraftRightText,

        getDiffLeftEditor: () => diffLeftEditor,
        getDiffRightEditor: () => diffRightEditor,
        getDiffSideEditor: (side) => (side === 'left' ? diffLeftEditor : diffRightEditor),
        isDiffEditorReady: () => diffLeftEditor != null && diffRightEditor != null,

        createDiffEditor,
        destroyDiffEditor,

        scheduleDiffEditorLayout,
        scheduleDiffRecompute,

        recomputeDiff,
        updateDiffSyncButtons,
        goToNextDiff,
        goToPrevDiff,
        revealDiffChange,
        handleDiffSync,

        captureDiffDraftFromEditors: drafts.captureDiffDraftFromEditors,
        saveDiffDraft,
        loadDiffDraftSnapshot,
        restoreDiffDraftIntoEditors,

        updateDiffEditorOptions,
        layoutDiffEditors,
    };
};
