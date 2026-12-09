// Diff 编辑器：Monaco 双编辑器实例 + 行级 diff 可视化 + 草稿持久化
//
// 这个组合式函数承担「diff 模式下的全部 editor 生命周期」：
//   1) 创建 / 销毁 左右两个 Monaco editor 实例（基础选项）
//   2) 行级 / 行内 diff 计算、同步按钮渲染、view zones 对齐
//   3) 跳转上 / 下一个 diff、左右一键同步
//   4) 同步滚动（带重入锁）
//   5) IndexedDB diff 草稿的保存 / 恢复
//   6) 布局调度（rAF debounce）
//
// 不包含：
//   - 进入 / 退出 diff 模式的页面状态机（留在主文件，因为涉及 normal editor 的销毁/恢复）
//   - 格式化 / 排序 / 复制 / 清空 / 上传 / 下载（这些跨普通模式 + diff 模式，留在主文件，
//     主文件通过 getDiffLeftEditor / getDiffRightEditor 拿到实例后调用 utils 中的
//     replaceEditorValuePreservingUndo 完成内容替换）
//
// 主文件的 helper（trackEditorFocus / setupDoubleClickSelectString / ...）通过 options
// 注入，避免反向 import 主文件。

// Monaco 按需引入：仅引核心编辑器 API + JSON 语言贡献，避免拉入 basic-languages 全家桶。
// 与主文件 JsonTool.client.vue 保持同一入口，确保 Vite 不会因为另一个 'monaco-editor'
// 入口而合并出完整产物 chunk。
import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { monacoApi } from '../utils/monaco/monacoRuntime';
import type { Ref } from 'vue';
import type { DiffEditorState } from '../utils/diff/diffEditorState';
import type { createDiffDrafts } from '../utils/diff/diffDrafts';

import { getJsonToolEditorTypography } from '../utils/monaco/editorTypography';
import type { DiffLineChange } from '../utils/diff/diffEngine';
import { getDiffLineRangeInfo } from '../utils/diff/diffLineRange';
import {
    LARGE_DIFF_VIEW_ZONE_LIMIT,
    DIFF_VIEWPORT_MAX_INLINE_LINES,
    collectVisibleInlinePairs,
    collectVisibleLineDecorations,
    collectVisibleSyncButtonIndices,
    createInlineDiffCache,
    expandVisibleLineWindow,
} from '../utils/diff/diffViewport';
import { createDiffWorkerController } from '../utils/diff/diffWorkerClient';
import type { DiffLocaleState } from '../utils/jsonToolLocaleTransition';
import { buildDiffViewZoneSpecs, getDiffChangeTop, layoutOneDiffEditor, replaceDiffViewZones } from '../utils/diff/diffMonaco';
import { withPreservedDiffScroll } from '../utils/diff/diffScroll';
import { JSON_TOOL_EDITOR_HORIZONTAL_SCROLLBAR_THICKNESS, JSON_TOOL_EDITOR_SCROLLBAR_THICKNESS } from '../utils/monaco/editorScrollbar';
import { getJsonToolWordWrapOptions } from '../utils/monaco/editorWordWrap';
import { getAlignedDiffNavigationBounds, getDiffNavigationScrollTop, getVisibleDiffNavigationMarker, type DiffNavigationBounds } from '../utils/diff/diffNavigation';
import { getJsonToolThemeForLanguage, type JsonToolThemeMode } from '../utils/monaco/monacoThemes';
import { ensureMonacoTextareaAttrs, type MonacoTextareaAttrObserver } from '../utils/monaco/monacoTextareaAttrs';
import { detachFormControlsForUnmount } from '../utils/dom/detachFormControls';
import { getModelDisplayIndentSize } from '../utils/monaco/modelIndentSize';

type DiffEngineModule = Pick<typeof import('../utils/diff/diffEngine'), 'computeLineDiff' | 'computeInlineDiff'>;
interface RepairComparisonChanges {
    changes: DiffLineChange[];
    navigationChanges: DiffLineChange[];
}

let diffEnginePromise: Promise<DiffEngineModule> | null = null;
let loadedDiffEngine: DiffEngineModule | null = null;

const loadDiffEngine = (): Promise<DiffEngineModule> => {
    if (loadedDiffEngine) return Promise.resolve(loadedDiffEngine);
    if (!diffEnginePromise) {
        diffEnginePromise = import('../utils/diff/diffEngine')
            .then(({ computeLineDiff, computeInlineDiff }) => {
                loadedDiffEngine = { computeLineDiff, computeInlineDiff };
                return loadedDiffEngine;
            })
            .catch(error => { diffEnginePromise = null; throw error; });
    }
    return diffEnginePromise;
};


interface DiffSyncButton {
    top: number;
    changeIndex: number;
}

interface DiffNavigationMarker {
    widget: monaco.editor.IOverlayWidget;
    node: HTMLElement;
    bar: HTMLElement;
    position: monaco.editor.IOverlayWidgetPositionCoordinates;
    animation: Animation | null;
}

export interface UseDiffEditorsOptions {
    localeState?: DiffLocaleState;
    // DOM 容器与状态条
    leftContainerRef: Ref<HTMLElement | null>;
    rightContainerRef: Ref<HTMLElement | null>;
    leftStatusRef: Ref<string>;
    rightStatusRef: Ref<string>;

    // 标签页隔离 & 通知
    tabId: Ref<string>;
    onError: (msg: string) => void;

    // 与普通模式共享的设置项（响应式 ref）
    showMinimap: Ref<boolean>;
    fontSize: Ref<number>;
    /** wordWrap.value === true 表示用户要"不换行"，与设置开关取反语义 */
    wordWrap: Ref<boolean>;
    themeMode: Ref<JsonToolThemeMode>;

    // 主文件提供的 editor 通用工具（注入，避免反向 import 主文件）
    trackEditorFocus: (editor: monaco.editor.IStandaloneCodeEditor) => monaco.IDisposable | void;
    setupDoubleClickSelectString: (editor: monaco.editor.IStandaloneCodeEditor, copy: boolean) => monaco.IDisposable | void;
    registerClipboardActions: (editor: monaco.editor.IStandaloneCodeEditor) => monaco.IDisposable[] | void;
    registerEncodingActions: (editor: monaco.editor.IStandaloneCodeEditor) => monaco.IDisposable[] | void;
    filterBuiltinContextMenuActions: (editor: monaco.editor.IStandaloneCodeEditor, hiddenIds: string[]) => void;
    setupSelectionListener: (editor: monaco.editor.IStandaloneCodeEditor, statusRef: Ref<string>) => monaco.IDisposable[];
    updateLineNumberWidth: (editor: monaco.editor.IStandaloneCodeEditor) => void;
    /** 内容变化时计算缩进，返回 tab 大小 */
    detectIndentSize: (content: string) => number;
    /** Opt into the built-in detector/cache with this live fallback; omitted for custom detectors. */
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
    captureDiffDraftFromEditors: () => void;
    saveDiffDraft: (reason: string) => Promise<void>;
    loadDiffDraftSnapshot: (onlyIfMissing?: boolean) => Promise<void>;
    restoreDiffDraftIntoEditors: () => Promise<void>;

    // 选项透传 / 布局
    updateDiffEditorOptions: (options: monaco.editor.IEditorOptions) => void;
    layoutDiffEditors: () => void;
}

export const createDiffEditorRuntime = (
    opts: UseDiffEditorsOptions,
    state: DiffEditorState,
    drafts: ReturnType<typeof createDiffDrafts>,
): UseDiffEditorsReturn => {
    let pendingLocaleState = opts.localeState;
    let skipInitialDraftRestore = Boolean(pendingLocaleState);
    opts.localeState = undefined;
    const {
        leftContainerRef,
        rightContainerRef,
        leftStatusRef,
        rightStatusRef,
        onError,
        showMinimap,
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

    // ==================== 内部状态 ====================
    let diffLeftEditor: monaco.editor.IStandaloneCodeEditor | null = null;
    let diffRightEditor: monaco.editor.IStandaloneCodeEditor | null = null;

    let diffLineChanges: DiffLineChange[] = [];
    // Character alignment can split a block; counting/navigation retain the original contiguous blocks.
    let diffNavigationChanges: DiffLineChange[] = [];
    let diffLeftDecorations: string[] = [];
    let diffRightDecorations: string[] = [];
    let diffLeftViewZoneIds: string[] = [];
    let diffRightViewZoneIds: string[] = [];
    let leftNavigationMarker: DiffNavigationMarker | null = null;
    let rightNavigationMarker: DiffNavigationMarker | null = null;

    let diffSyncingScroll = false;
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
    let lastViewportDecorationKey = '';
    const inlineDiffCache = createInlineDiffCache();

    const { comparisonBusy, diffCount, activeDiffIndex, diffSyncButtons, diffDraftLeftText, diffDraftRightText } = state;
    let repairInlineRequestId = 0;
    let repairInlineRaf: number | null = null;
    let pendingRepairRevealIndex: number | null = null;
    const isLargeDiffMode = () => diffLineChanges.length > LARGE_DIFF_VIEW_ZONE_LIMIT;
    const isLargeRepairDiff = () => Boolean(opts.exactComparison?.value && isLargeDiffMode());
    let inlineLeftDecorations: string[] = [], inlineRightDecorations: string[] = [];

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
    diffWorker.onInline((data) => {
        if (data.requestId !== repairInlineRequestId || !diffLeftEditor || !diffRightEditor) return;
        const leftDecos: monaco.editor.IModelDeltaDecoration[] = [];
        const rightDecos: monaco.editor.IModelDeltaDecoration[] = [];
        for (const row of data.inline) {
            for (const seg of row.leftSegments) leftDecos.push({ range: new monacoApi.Range(row.leftLine, seg.startCol, row.leftLine, seg.endCol), options: { inlineClassName: 'diff-inline-delete' } });
            for (const seg of row.rightSegments) rightDecos.push({ range: new monacoApi.Range(row.rightLine, seg.startCol, row.rightLine, seg.endCol), options: { inlineClassName: 'diff-inline-insert' } });
        }
        inlineLeftDecorations = diffLeftEditor.deltaDecorations(inlineLeftDecorations, leftDecos);
        inlineRightDecorations = diffRightEditor.deltaDecorations(inlineRightDecorations, rightDecos);
        // Navigation must also bring a changed character at the end of a long line into view.
        if (pendingRepairRevealIndex !== null) {
            const navigationChange = diffNavigationChanges[pendingRepairRevealIndex];
            const row = data.inline.find((item) => item.changeIndex === pendingRepairRevealIndex);
            pendingRepairRevealIndex = null;
            if (row) {
                const segment = row.rightSegments[0] || row.leftSegments[0];
                const editor = row.rightSegments.length ? diffRightEditor : diffLeftEditor;
                const line = row.rightSegments.length ? row.rightLine : row.leftLine;
                if (segment) editor.revealRangeInCenterIfOutsideViewport(new monacoApi.Range(line, segment.startCol, line, segment.endCol));
            } else if (navigationChange) {
                // A whole inserted/deleted line (e.g. `]`) has no paired character diff.
                const hasRight = navigationChange.modifiedEndLineNumber >= navigationChange.modifiedStartLineNumber;
                const editor = hasRight ? diffRightEditor : diffLeftEditor;
                const line = hasRight ? navigationChange.modifiedStartLineNumber : navigationChange.originalStartLineNumber;
                editor.revealRangeInCenterIfOutsideViewport(new monacoApi.Range(line, 1, line, 1));
            }
        }
    });

    const cancelComparison = () => {
        clearNormalBusyTimer();
        clearScheduledRecompute();
        clearViewportRenderRaf();
        if (repairInlineRaf !== null) cancelAnimationFrame(repairInlineRaf);
        repairInlineRaf = null;
        pendingRepairRevealIndex = null;
        diffWorker.cancel();
        comparisonBusy.value = false;
    };

    const requestVisibleInline = () => {
        if (!opts.exactComparison?.value) return;
        if (repairInlineRaf !== null || !diffWorker.hasWorker() || diffWorker.isBusy() || comparisonBusy.value || !diffRightEditor) return;
        repairInlineRaf = requestAnimationFrame(() => {
            repairInlineRaf = null;
            if (!opts.exactComparison?.value || !diffWorker.hasWorker() || diffWorker.isBusy() || comparisonBusy.value || !diffRightEditor) return;
            const visible = diffRightEditor.getVisibleRanges();
            if (!visible.length) return;
            diffWorker.requestInline(visible[0].startLineNumber, visible[visible.length - 1].endLineNumber, ++repairInlineRequestId);
        });
    };
    const createDiffNavigationMarker = (editor: monaco.editor.IStandaloneCodeEditor, side: 'left' | 'right'): DiffNavigationMarker => {
        const node = document.createElement('div');
        node.className = 'diff-navigation-marker';
        node.dataset.side = side;
        node.setAttribute('aria-hidden', 'true');
        node.style.display = 'none';
        const bar = document.createElement('div');
        bar.className = 'diff-navigation-marker-bar';
        node.appendChild(bar);
        const position = { top: 0, left: 0 };
        const widget: monaco.editor.IOverlayWidget = {
            getId: () => `json-tool-diff-navigation-${side}`,
            getDomNode: () => node,
            getPosition: () => ({ preference: { ...position } }),
        };
        editor.addOverlayWidget(widget);
        return { node, bar, widget, position, animation: null };
    };

    const hideDiffNavigationMarkers = () => {
        for (const marker of [leftNavigationMarker, rightNavigationMarker]) {
            if (!marker) continue;
            marker.animation?.cancel();
            marker.animation = null;
            marker.node.style.display = 'none';
        }
    };

    const getSideNavigationBounds = (editor: monaco.editor.IStandaloneCodeEditor, start: number, end: number): DiffNavigationBounds | null => {
        if (end < start) return null;
        const lineCount = editor.getModel()?.getLineCount() ?? 1;
        const safeStart = Math.max(1, Math.min(start, lineCount));
        const safeEnd = Math.max(safeStart, Math.min(end, lineCount));
        return { top: editor.getTopForLineNumber(safeStart), bottom: editor.getBottomForLineNumber(safeEnd) };
    };

    const getNavigationBounds = (change: DiffLineChange) => {
        if (!diffLeftEditor || !diffRightEditor) return { left: null, right: null };
        const left = getSideNavigationBounds(diffLeftEditor, change.originalStartLineNumber, change.originalEndLineNumber);
        const right = getSideNavigationBounds(diffRightEditor, change.modifiedStartLineNumber, change.modifiedEndLineNumber);
        if (!isLargeRepairDiff()) {
            const aligned = getAlignedDiffNavigationBounds(left, right);
            return { left: aligned, right: aligned };
        }
        // Large comparisons omit alignment spacers. An empty side marks its
        // insertion point rather than copying the other editor's coordinates.
        const insertionPoint = (editor: monaco.editor.IStandaloneCodeEditor, start: number): DiffNavigationBounds => {
            const lineCount = editor.getModel()?.getLineCount() ?? 1;
            const top = editor.getTopForLineNumber(Math.max(1, Math.min(start, lineCount)));
            return { top, bottom: top + editor.getOption(monacoApi.editor.EditorOption.lineHeight) };
        };
        return {
            left: left ?? insertionPoint(diffLeftEditor, change.originalStartLineNumber),
            right: right ?? insertionPoint(diffRightEditor, change.modifiedStartLineNumber),
        };
    };

    const updateDiffNavigationMarkers = (animate = false) => {
        const change = diffNavigationChanges[activeDiffIndex.value];
        if (!change || !diffLeftEditor || !diffRightEditor || comparisonBusy.value) {
            hideDiffNavigationMarkers();
            return;
        }
        const bounds = getNavigationBounds(change);
        const update = (editor: monaco.editor.IStandaloneCodeEditor, marker: DiffNavigationMarker | null, target: DiffNavigationBounds | null) => {
            if (!marker) return;
            const layout = editor.getLayoutInfo();
            // The horizontal scrollbar covers the text area, not this gutter.
            const visible = target && getVisibleDiffNavigationMarker(target, editor.getScrollTop(), layout.height);
            if (!visible) {
                marker.node.style.display = 'none';
                return;
            }
            marker.position.top = visible.top;
            marker.position.left = layout.decorationsLeft + Math.max(0, layout.decorationsWidth - 4);
            marker.node.style.height = `${visible.height}px`;
            marker.node.style.display = '';
            marker.node.dataset.diffIndex = String(activeDiffIndex.value);
            editor.layoutOverlayWidget(marker.widget);
            if (animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                marker.animation?.cancel();
                marker.animation = marker.bar.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
            }
        };
        update(diffLeftEditor, leftNavigationMarker, bounds.left);
        update(diffRightEditor, rightNavigationMarker, bounds.right);
    };

    const updateDiffModelDisplayOptions = (model: monaco.editor.ITextModel, displayIndentSize: number) => {
        model.updateOptions({
            tabSize: displayIndentSize,
            indentSize: displayIndentSize,
            insertSpaces: true,
        });
    };

    // ==================== view zones / decoration ====================
    const clearDiffViewZones = () => {
        diffLeftViewZoneIds = replaceDiffViewZones(diffLeftEditor, diffLeftViewZoneIds, []);
        diffRightViewZoneIds = replaceDiffViewZones(diffRightEditor, diffRightViewZoneIds, []);
    };

    const rebuildDiffViewZones = (changes: DiffLineChange[]) => {
        // Avoid creating thousands of DOM view zones when either normal or repair Diff has huge changes.
        if (isLargeDiffMode()) { clearDiffViewZones(); return; }
        if (!diffLeftEditor || !diffRightEditor) {
            diffLeftViewZoneIds = [];
            diffRightViewZoneIds = [];
            return;
        }
        const { leftSpecs, rightSpecs } = buildDiffViewZoneSpecs(diffLeftEditor, diffRightEditor, changes);
        diffLeftViewZoneIds = replaceDiffViewZones(diffLeftEditor, diffLeftViewZoneIds, leftSpecs);
        diffRightViewZoneIds = replaceDiffViewZones(diffRightEditor, diffRightViewZoneIds, rightSpecs);
    };

    const getModelLengthEstimate = (model: monaco.editor.ITextModel | null): number => {
        if (!model) return 0;
        if (typeof model.getValueLength === 'function') return model.getValueLength();
        return (model.getLineCount?.() ?? 0) * 80;
    };

    const getModelLineText = (model: monaco.editor.ITextModel, lineNumber: number): string => {
        const modelWithLine = model as monaco.editor.ITextModel & { getLineContent?: (line: number) => string };
        if (typeof modelWithLine.getLineContent === 'function') return modelWithLine.getLineContent(lineNumber);
        return model.getLinesContent()[lineNumber - 1] ?? '';
    };

    const renderVisibleDiffDecorations = (force = false) => {
        if (!diffLeftEditor || !diffRightEditor) return;
        const leftModel = diffLeftEditor.getModel();
        const rightModel = diffRightEditor.getModel();
        if (!leftModel || !rightModel) return;

        if (diffLineChanges.length === 0) {
            lastViewportDecorationKey = '';
            if (diffLeftDecorations.length) diffLeftDecorations = diffLeftEditor.deltaDecorations(diffLeftDecorations, []);
            if (diffRightDecorations.length) diffRightDecorations = diffRightEditor.deltaDecorations(diffRightDecorations, []);
            if (inlineLeftDecorations.length) inlineLeftDecorations = diffLeftEditor.deltaDecorations(inlineLeftDecorations, []);
            if (inlineRightDecorations.length) inlineRightDecorations = diffRightEditor.deltaDecorations(inlineRightDecorations, []);
            return;
        }

        const isExact = Boolean(opts.exactComparison?.value);
        const leftWindow = expandVisibleLineWindow(diffLeftEditor.getVisibleRanges(), leftModel.getLineCount());
        const rightWindow = expandVisibleLineWindow(diffRightEditor.getVisibleRanges(), rightModel.getLineCount());
        const cacheKey = `${diffRevision}:${leftWindow?.startLine ?? 0}-${leftWindow?.endLine ?? 0}:${rightWindow?.startLine ?? 0}-${rightWindow?.endLine ?? 0}:${Boolean(loadedDiffEngine)}:${isExact}`;
        if (!force && cacheKey === lastViewportDecorationKey) return;
        lastViewportDecorationKey = cacheKey;

        const leftDecos: monaco.editor.IModelDeltaDecoration[] = [];
        const rightDecos: monaco.editor.IModelDeltaDecoration[] = [];

        if (leftWindow) {
            for (const block of collectVisibleLineDecorations(diffLineChanges, 'left', leftWindow.startLine, leftWindow.endLine)) {
                leftDecos.push({
                    range: new monacoApi.Range(block.startLine, 1, block.endLine, 1),
                    options: { isWholeLine: true, className: 'diff-line-delete' },
                });
            }
        }
        if (rightWindow) {
            for (const block of collectVisibleLineDecorations(diffLineChanges, 'right', rightWindow.startLine, rightWindow.endLine)) {
                rightDecos.push({
                    range: new monacoApi.Range(block.startLine, 1, block.endLine, 1),
                    options: { isWholeLine: true, className: 'diff-line-insert' },
                });
            }
        }

        if (!isExact) {
            const inlinePairs = collectVisibleInlinePairs(diffLineChanges, leftWindow, rightWindow, DIFF_VIEWPORT_MAX_INLINE_LINES);
            if (inlinePairs.length > 0) {
                if (!loadedDiffEngine) {
                    const currentRevision = diffRevision;
                    void loadDiffEngine()
                        .then(() => {
                            if (currentRevision === diffRevision && diffLeftEditor && diffRightEditor) {
                                renderVisibleDiffDecorations(true);
                            }
                        })
                        .catch(() => {});
                } else {
                    const leftVer = leftModel.getVersionId();
                    const rightVer = rightModel.getVersionId();
                    for (const { leftLine, rightLine } of inlinePairs) {
                        const pairKey = `${leftVer}:${rightVer}:${leftLine}:${rightLine}`;
                        let inline = inlineDiffCache.get(pairKey);
                        if (inline === undefined && !inlineDiffCache.has(pairKey)) {
                            inline = loadedDiffEngine.computeInlineDiff(
                                getModelLineText(leftModel, leftLine),
                                getModelLineText(rightModel, rightLine),
                            );
                            inlineDiffCache.set(pairKey, inline);
                        }
                        if (!inline) continue;
                        for (const seg of inline.leftSegments) {
                            leftDecos.push({
                                range: new monacoApi.Range(leftLine, seg.startCol, leftLine, seg.endCol),
                                options: { inlineClassName: 'diff-inline-delete' },
                            });
                        }
                        for (const seg of inline.rightSegments) {
                            rightDecos.push({
                                range: new monacoApi.Range(rightLine, seg.startCol, rightLine, seg.endCol),
                                options: { inlineClassName: 'diff-inline-insert' },
                            });
                        }
                    }
                }
            }
        }

        diffLeftDecorations = diffLeftEditor.deltaDecorations(diffLeftDecorations, leftDecos);
        diffRightDecorations = diffRightEditor.deltaDecorations(diffRightDecorations, rightDecos);
    };

    const scheduleViewportRender = () => {
        if (diffViewportRenderRaf !== null || !diffLeftEditor || !diffRightEditor) return;
        diffViewportRenderRaf = requestAnimationFrame(() => {
            diffViewportRenderRaf = null;
            renderVisibleDiffDecorations();
        });
    };

    // ==================== 布局调度 ====================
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

    // ==================== diff 重算 ====================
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

    const updateDiffEditorTabSize = (
        editor: monaco.editor.IStandaloneCodeEditor,
        changedModel?: monaco.editor.ITextModel,
        change?: monaco.editor.IModelContentChangedEvent,
    ) => {
        const model = editor.getModel();
        const detected = getBuiltinIndentFallback
            ? getModelDisplayIndentSize(model, 'json', getBuiltinIndentFallback(), model === changedModel ? change : undefined)
            : detectIndentSize((changedModel ?? model)?.getValue() ?? '');
        if (model) {
            updateDiffModelDisplayOptions(model, detected);
        }
        editor.updateOptions({ tabSize: detected, indentSize: detected } as monaco.editor.IEditorOptions);
    };

    function recomputeDiff() {
        const requestId = ++diffRecomputeRequestId;
        void recomputeDiffAsync(requestId).catch((error) => { if (requestId === diffRecomputeRequestId && error.message !== 'Cancelled') onError(error.message); });
    }

    const recomputeDiffAsync = async (requestId: number) => {
        clearNormalBusyTimer();
        hideDiffNavigationMarkers();
        if (!diffLeftEditor || !diffRightEditor) {
            diffLineChanges = [];
            diffNavigationChanges = [];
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
        let leftText = leftModel.getValue();
        let rightText = rightModel.getValue();
        const totalChars = leftText.length + rightText.length;

        if (isExact) {
            comparisonBusy.value = true;
            diffLineChanges = [];
            diffNavigationChanges = [];
            diffCount.value = 0;
            activeDiffIndex.value = -1;
            clearDiffViewZones();
            diffLeftDecorations = leftEditor.deltaDecorations(diffLeftDecorations, []);
            inlineLeftDecorations = leftEditor.deltaDecorations(inlineLeftDecorations, []);
            diffRightDecorations = rightEditor.deltaDecorations(diffRightDecorations, []);
            inlineRightDecorations = rightEditor.deltaDecorations(inlineRightDecorations, []);
        } else if (totalChars >= 500_000) {
            comparisonBusy.value = true;
        } else {
            normalBusyTimer = setTimeout(() => {
                normalBusyTimer = null;
                if (requestId === diffRecomputeRequestId) comparisonBusy.value = true;
            }, 120);
        }

        let workerChanges: RepairComparisonChanges;
        try {
            if (typeof Worker !== 'undefined') {
                const comparePromise = diffWorker.compare(leftText, rightText, { exact: isExact, keepText: isExact });
                // Drop huge raw strings before awaiting the Worker result.
                leftText = '';
                rightText = '';
                try {
                    workerChanges = await comparePromise;
                } catch (workerError: any) {
                    if (workerError?.name !== 'DiffWorkerInitError') throw workerError;
                    const diffEngine = await loadDiffEngine();
                    const changes = diffEngine.computeLineDiff(leftModel.getLinesContent(), rightModel.getLinesContent(), { exact: isExact });
                    workerChanges = { changes, navigationChanges: changes };
                }
            } else {
                const diffEngine = await loadDiffEngine();
                const leftLines = leftText.split(/\r\n|\r|\n/);
                const rightLines = rightText.split(/\r\n|\r|\n/);
                leftText = '';
                rightText = '';
                const changes = diffEngine.computeLineDiff(leftLines, rightLines, { exact: isExact });
                workerChanges = { changes, navigationChanges: changes };
            }
        } catch (error: any) {
            if (requestId === diffRecomputeRequestId && error?.message !== 'Cancelled') {
                onError(`diff 引擎加载失败：${error?.message ?? String(error)}`);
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

        diffLineChanges = workerChanges.changes;
        diffNavigationChanges = workerChanges.navigationChanges;
        diffCount.value = diffNavigationChanges.length;
        diffRevision++;
        inlineDiffCache.clear();
        lastViewportDecorationKey = '';

        // Removing alignment gaps briefly shrinks the shorter editor and clamps
        // its scroll position. Keep that intermediate layout out of scroll sync,
        // then restore both viewports once the final alignment is in place.
        const wasSyncingScroll = diffSyncingScroll;
        diffSyncingScroll = true;
        try {
            withPreservedDiffScroll([leftEditor, rightEditor], () => {
                clearDiffViewZones();
                rebuildDiffViewZones(diffLineChanges);
            });
        } finally {
            diffSyncingScroll = wasSyncingScroll;
        }

        if (pendingLocaleState) {
            const state = pendingLocaleState;
            pendingLocaleState = undefined;
            if (state.left.viewState) leftEditor.restoreViewState(state.left.viewState);
            if (state.right.viewState) rightEditor.restoreViewState(state.right.viewState);
            activeDiffIndex.value = state.activeDiffIndex;
        }
        if (activeDiffIndex.value >= diffCount.value) activeDiffIndex.value = diffCount.value - 1;
        renderVisibleDiffDecorations(true);
        updateDiffSyncButtons();
        requestVisibleInline();
    };

    const getUnalignedSyncButtonTop = (change: DiffLineChange, scrollTop: number): number => {
        if (!diffRightEditor) return -999;
        const model = diffRightEditor.getModel();
        const lineCount = Math.max(1, model?.getLineCount() ?? 1);
        const startLine = Math.max(1, Math.min(change.modifiedStartLineNumber, lineCount));
        if (change.modifiedEndLineNumber < change.modifiedStartLineNumber) {
            return diffRightEditor.getTopForLineNumber(startLine) - scrollTop;
        }
        const endLine = Math.max(startLine, Math.min(change.modifiedEndLineNumber, lineCount));
        const top = diffRightEditor.getTopForLineNumber(startLine);
        const lineHeight = diffRightEditor.getOption(monacoApi.editor.EditorOption.lineHeight);
        const bottom = endLine > startLine
            ? (diffRightEditor as monaco.editor.IStandaloneCodeEditor & { getBottomForLineNumber?: (n: number) => number }).getBottomForLineNumber?.(endLine)
              ?? (diffRightEditor.getTopForLineNumber(endLine) + lineHeight)
            : top + lineHeight;
        return (top + bottom) / 2 - scrollTop;
    };

    function updateDiffSyncButtons() {
        updateDiffNavigationMarkers();
        if (!diffLeftEditor || !diffRightEditor || diffLineChanges.length === 0) {
            diffSyncButtons.value = [];
            if (diffLineChanges.length === 0) activeDiffIndex.value = -1;
            return;
        }

        if (opts.exactComparison?.value) {
            scheduleViewportRender();
            requestVisibleInline();
            diffSyncButtons.value = [];
            return;
        }

        const visibleRanges = diffRightEditor.getVisibleRanges();
        if (!visibleRanges.length) {
            diffSyncButtons.value = [];
            return;
        }
        const visibleStart = visibleRanges[0].startLineNumber;
        const visibleEnd = visibleRanges[visibleRanges.length - 1].endLineNumber;
        const candidateIndices = collectVisibleSyncButtonIndices(diffLineChanges, visibleStart, visibleEnd);
        const scrollTop = diffRightEditor.getScrollTop();
        const viewportHeight = diffRightEditor.getLayoutInfo().height;
        const largeDiff = isLargeDiffMode();
        const buttons: DiffSyncButton[] = [];

        for (const index of candidateIndices) {
            const change = diffLineChanges[index];
            const buttonTop = largeDiff
                ? getUnalignedSyncButtonTop(change, scrollTop)
                : getDiffChangeTop(diffLeftEditor, diffRightEditor, change) - scrollTop;
            if (buttonTop < -30 || buttonTop > viewportHeight + 30) continue;
            buttons.push({ top: buttonTop, changeIndex: index });
        }
        diffSyncButtons.value = buttons;
    }

    // ==================== 跳转 / 同步 ====================
    const handleDiffSync = (changeIndex: number, direction: 'left' | 'right') => {
        if (opts.exactComparison?.value) return;
        if (!diffLeftEditor || !diffRightEditor) return;
        if (changeIndex < 0 || changeIndex >= diffLineChanges.length) return;
        activeDiffIndex.value = changeIndex;

        const origModel = diffLeftEditor.getModel();
        const modModel = diffRightEditor.getModel();
        if (!origModel || !modModel) return;

        const change = diffLineChanges[changeIndex];
        const origStart = change.originalStartLineNumber;
        const origEnd = change.originalEndLineNumber;
        const modStart = change.modifiedStartLineNumber;
        const modEnd = change.modifiedEndLineNumber;

        // 关键：把"同步箭头"整个操作包成一个独立的 undo step，
        // 这样 Ctrl+Z 能精准撤销这一次同步，而不会和用户之前/之后的手动输入合并。
        // 只对实际被修改的一侧模型切 undo step。
        const targetModel = direction === 'left' ? origModel : modModel;
        targetModel.pushStackElement();

        if (direction === 'left') {
            // 右 → 左：用 modified 的内容覆盖 original 的差异块
            const modContent = modEnd >= modStart ? modModel.getValueInRange(new monacoApi.Range(modStart, 1, modEnd, modModel.getLineMaxColumn(modEnd))) : '';
            if (origEnd < origStart) {
                // 左侧是纯插入点（没有对应行）→ 在 origStart 所指行之前插入。
                // A single blank inserted line has modContent === '', so the change
                // range, not the text, decides whether there is something to sync.
                if (modEnd >= modStart) {
                    const insertLine = Math.max(1, origStart);
                    const totalLines = origModel.getLineCount();
                    const range =
                        insertLine > totalLines
                            ? new monacoApi.Range(totalLines, origModel.getLineMaxColumn(totalLines), totalLines, origModel.getLineMaxColumn(totalLines))
                            : new monacoApi.Range(insertLine, 1, insertLine, 1);
                    const text = insertLine > totalLines ? '\n' + modContent : modContent + '\n';
                    diffLeftEditor.executeEdits('diff-sync-right-to-left', [{ range, text }]);
                }
            } else if (modEnd >= modStart) {
                diffLeftEditor.executeEdits('diff-sync-right-to-left', [
                    {
                        range: new monacoApi.Range(origStart, 1, origEnd, origModel.getLineMaxColumn(origEnd)),
                        text: modContent,
                    },
                ]);
            } else {
                const totalLines = origModel.getLineCount();
                const delEnd = origEnd + 1;
                const delRange =
                    delEnd <= totalLines
                        ? new monacoApi.Range(origStart, 1, delEnd, 1)
                        : new monacoApi.Range(
                              Math.max(1, origStart - 1),
                              origStart > 1 ? origModel.getLineMaxColumn(origStart - 1) : 1,
                              origEnd,
                              origModel.getLineMaxColumn(origEnd),
                          );
                diffLeftEditor.executeEdits('diff-sync-right-to-left', [{ range: delRange, text: '' }]);
            }
        } else {
            // 左 → 右：用 original 的内容覆盖 modified 的差异块
            const origContent =
                origEnd >= origStart ? origModel.getValueInRange(new monacoApi.Range(origStart, 1, origEnd, origModel.getLineMaxColumn(origEnd))) : '';
            if (modEnd < modStart) {
                if (origEnd >= origStart) {
                    const insertLine = Math.max(1, modStart);
                    const totalLines = modModel.getLineCount();
                    const range =
                        insertLine > totalLines
                            ? new monacoApi.Range(totalLines, modModel.getLineMaxColumn(totalLines), totalLines, modModel.getLineMaxColumn(totalLines))
                            : new monacoApi.Range(insertLine, 1, insertLine, 1);
                    const text = insertLine > totalLines ? '\n' + origContent : origContent + '\n';
                    diffRightEditor.executeEdits('diff-sync-left-to-right', [{ range, text }]);
                }
            } else if (origEnd >= origStart) {
                diffRightEditor.executeEdits('diff-sync-left-to-right', [
                    {
                        range: new monacoApi.Range(modStart, 1, modEnd, modModel.getLineMaxColumn(modEnd)),
                        text: origContent,
                    },
                ]);
            } else {
                const totalLines = modModel.getLineCount();
                const delEnd = modEnd + 1;
                const delRange =
                    delEnd <= totalLines
                        ? new monacoApi.Range(modStart, 1, delEnd, 1)
                        : new monacoApi.Range(
                              Math.max(1, modStart - 1),
                              modStart > 1 ? modModel.getLineMaxColumn(modStart - 1) : 1,
                              modEnd,
                              modModel.getLineMaxColumn(modEnd),
                          );
                diffRightEditor.executeEdits('diff-sync-left-to-right', [{ range: delRange, text: '' }]);
            }
        }

        // 同步后再切一次，确保后续的手动输入不会被合并进来
        targetModel.pushStackElement();
    };

    const revealDiffChange = (index: number) => {
        if (!diffLeftEditor || !diffRightEditor) return;
        if (index < 0 || index >= diffNavigationChanges.length) return;
        const change = diffNavigationChanges[index];
        activeDiffIndex.value = index;
        if (opts.exactComparison?.value) pendingRepairRevealIndex = index;
        const bounds = getNavigationBounds(change);
        if (isLargeDiffMode()) {
            diffSyncingScroll = true;
            try {
                for (const [editor, target] of [[diffLeftEditor, bounds.left], [diffRightEditor, bounds.right]] as const) {
                    if (!target) continue;
                    const layout = editor.getLayoutInfo();
                    const scrollTop = getDiffNavigationScrollTop(target, editor.getScrollTop(), layout.height - layout.horizontalScrollbarHeight, editor.getOption(monacoApi.editor.EditorOption.lineHeight));
                    if (scrollTop !== null) editor.setScrollTop(scrollTop);
                }
            } finally {
                diffSyncingScroll = false;
            }
            scheduleViewportRender();
            updateDiffSyncButtons();
            updateDiffNavigationMarkers(true);
            return;
        }
        if (!bounds.right) return;
        const layout = diffRightEditor.getLayoutInfo();
        const viewportHeight = layout.height - layout.horizontalScrollbarHeight;
        const rightLineHeight = diffRightEditor.getOption(monacoApi.editor.EditorOption.lineHeight);
        const targetScrollTop = getDiffNavigationScrollTop(bounds.right, diffRightEditor.getScrollTop(), viewportHeight, rightLineHeight);

        diffSyncingScroll = true;
        try {
            if (targetScrollTop !== null) {
                diffLeftEditor.setScrollTop(targetScrollTop);
                diffRightEditor.setScrollTop(targetScrollTop);
            }
        } finally {
            diffSyncingScroll = false;
        }
        scheduleViewportRender();
        requestVisibleInline();
        updateDiffNavigationMarkers(true);
    };

    const goToNextDiff = () => {
        if (diffNavigationChanges.length === 0) return;
        activeDiffIndex.value = activeDiffIndex.value < 0 ? 0 : (activeDiffIndex.value + 1) % diffNavigationChanges.length;
        revealDiffChange(activeDiffIndex.value);
        updateDiffSyncButtons();
    };

    const goToPrevDiff = () => {
        if (diffNavigationChanges.length === 0) return;
        activeDiffIndex.value =
            activeDiffIndex.value < 0 ? diffNavigationChanges.length - 1 : (activeDiffIndex.value - 1 + diffNavigationChanges.length) % diffNavigationChanges.length;
        revealDiffChange(activeDiffIndex.value);
        updateDiffSyncButtons();
    };

    // ==================== 草稿持久化 ====================
    const captureDiffDraftFromEditors = () => {
        if (!diffLeftEditor || !diffRightEditor) return;
        diffDraftLeftText.value = diffLeftEditor.getValue() ?? '';
        diffDraftRightText.value = diffRightEditor.getValue() ?? '';
    };

    const saveDiffDraft = drafts.saveDiffDraft;
    const loadDiffDraftSnapshot = drafts.loadDiffDraftSnapshot;
    const restoreDiffDraftIntoEditors = async () => {
        if (skipInitialDraftRestore) { skipInitialDraftRestore = false; return; }
        await drafts.restoreDiffDraftIntoEditors();
    };

    // ==================== 创建 / 销毁 ====================
    const createDiffEditor = () => {
        if (diffLeftEditor || diffRightEditor || !leftContainerRef.value || !rightContainerRef.value) return;

        const initialIndentSize = getBuiltinIndentFallback?.() ?? detectIndentSize('');
        const baseOptions: monaco.editor.IStandaloneEditorConstructionOptions = {
            language: 'json',
            theme: getJsonToolThemeForLanguage('json', themeMode.value),
            folding: false,
            readOnly: opts.exactComparison?.value ?? false,
            domReadOnly: opts.exactComparison?.value ?? false,
            minimap: { enabled: showMinimap.value },
            lineNumbers: 'on',
            lineNumbersMinChars: 2,
            roundedSelection: true,
            scrollBeyondLastLine: false,
            smoothScrolling: true,
            padding: { bottom: 0 },
            scrollbar: {
                horizontal: 'auto',
                verticalScrollbarSize: JSON_TOOL_EDITOR_SCROLLBAR_THICKNESS,
                horizontalScrollbarSize: JSON_TOOL_EDITOR_HORIZONTAL_SCROLLBAR_THICKNESS,
                verticalSliderSize: JSON_TOOL_EDITOR_SCROLLBAR_THICKNESS,
                horizontalSliderSize: JSON_TOOL_EDITOR_HORIZONTAL_SCROLLBAR_THICKNESS,
                ignoreHorizontalScrollbarInContentHeight: true,
                useShadows: false,
            },
            ...getJsonToolEditorTypography(fontSize.value),
            tabSize: initialIndentSize,
            // 注意：设置对话框里的 switch 做了值反转（active=false, inactive=true），
            // 所以 wordWrap.value === true 代表"用户要不换行"。
            // 此处必须与 getEditorOptions / updateWordWrap 保持同一语义约定，
            ...getJsonToolWordWrapOptions(wordWrap.value),
            unicodeHighlight: {
                ambiguousCharacters: true,
                invisibleCharacters: true,
                nonBasicASCII: false,
            },
            stickyScroll: { enabled: false },
            automaticLayout: false,
            renderLineHighlight: 'all',
            renderLineHighlightOnlyWhenFocus: true,
            // 与普通模式保持一致：禁用查找框打开时顶部预留的空行，
            // 否则 Cmd/Ctrl+F 弹出查找框时第一行上方会出现一段无行号的空白。
            find: {
                addExtraSpaceOnTop: false,
                autoFindInSelection: 'multiline' as const,
                seedSearchStringFromSelection: 'always' as const,
            },
            guides: {
                indentation: true,
                bracketPairs: true,
                highlightActiveIndentation: true,
            },
            bracketPairColorization: {
                enabled: true,
            },
        };

        const leftModel = monacoApi.editor.createModel(pendingLocaleState?.left.text ?? '', 'json');
        const rightModel = monacoApi.editor.createModel(pendingLocaleState?.right.text ?? '', 'json');
        updateDiffModelDisplayOptions(leftModel, initialIndentSize);
        updateDiffModelDisplayOptions(rightModel, initialIndentSize);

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
        pushDisposables(trackEditorFocus(diffLeftEditor));
        pushDisposables(trackEditorFocus(diffRightEditor));

        // 双击选中整段字符串（与普通模式 input 一致，仅选中不复制，方便就地修改）
        pushDisposables(setupDoubleClickSelectString(diffLeftEditor, false));
        pushDisposables(setupDoubleClickSelectString(diffRightEditor, false));

        // 右键菜单：Base64 / URL 编解码（与普通模式 input 一致，使用同一份 i18n 文案）
        pushDisposables(registerClipboardActions(diffLeftEditor));
        pushDisposables(registerClipboardActions(diffRightEditor));
        if (!opts.exactComparison?.value) {
            pushDisposables(registerEncodingActions(diffLeftEditor));
            pushDisposables(registerEncodingActions(diffRightEditor));
        }
        filterBuiltinContextMenuActions(diffLeftEditor, [
            'editor.action.changeAll',
            'editor.action.clipboardCutAction',
            'editor.action.clipboardCopyAction',
            'editor.action.clipboardPasteAction',
        ]);
        filterBuiltinContextMenuActions(diffRightEditor, [
            'editor.action.changeAll',
            'editor.action.clipboardCutAction',
            'editor.action.clipboardCopyAction',
            'editor.action.clipboardPasteAction',
        ]);

        diffContentDisposables.push(
            ...setupSelectionListener(diffLeftEditor, leftStatusRef),
            ...setupSelectionListener(diffRightEditor, rightStatusRef),
            leftModel.onDidChangeContent((change) => {
                if (diffLeftEditor) updateDiffEditorTabSize(diffLeftEditor, leftModel, change);
                if (diffLeftEditor) updateLineNumberWidth(diffLeftEditor);
                scheduleDiffRecompute();
            }),
            rightModel.onDidChangeContent((change) => {
                if (diffRightEditor) updateDiffEditorTabSize(diffRightEditor, rightModel, change);
                if (diffRightEditor) updateLineNumberWidth(diffRightEditor);
                scheduleDiffRecompute();
            }),
            diffLeftEditor.onDidScrollChange((e) => {
                if (isLargeRepairDiff()) { scheduleViewportRender(); updateDiffSyncButtons(); return; }
                if (diffSyncingScroll || !diffRightEditor) return;
                diffSyncingScroll = true;
                try {
                    diffRightEditor.setScrollTop(e.scrollTop);
                    diffRightEditor.setScrollLeft(e.scrollLeft);
                } finally {
                    diffSyncingScroll = false;
                }
                scheduleViewportRender();
                updateDiffSyncButtons();
            }),
            diffRightEditor.onDidScrollChange((e) => {
                if (isLargeRepairDiff()) { scheduleViewportRender(); updateDiffSyncButtons(); return; }
                if (diffSyncingScroll || !diffLeftEditor) return;
                diffSyncingScroll = true;
                try {
                    diffLeftEditor.setScrollTop(e.scrollTop);
                    diffLeftEditor.setScrollLeft(e.scrollLeft);
                } finally {
                    diffSyncingScroll = false;
                }
                scheduleViewportRender();
                updateDiffSyncButtons();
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
        scheduleDiffRecompute();
    };

    const destroyDiffEditor = () => {
        pendingLocaleState = undefined;
        skipInitialDraftRestore = false;
        cancelComparison();
        diffWorker.dispose();
        inlineDiffCache.clear();
        lastViewportDecorationKey = '';
        diffRevision++;
        hideDiffNavigationMarkers();
        inlineLeftDecorations = []; inlineRightDecorations = [];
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
        clearScheduledRecompute();
        clearViewportRenderRaf();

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
        diffLineChanges = [];
        diffNavigationChanges = [];
        diffLeftDecorations = [];
        diffRightDecorations = [];
        diffLeftViewZoneIds = [];
        diffRightViewZoneIds = [];
        leftNavigationMarker = null;
        rightNavigationMarker = null;
        diffCount.value = 0;
    };

    // ==================== 选项透传 ====================
    const updateDiffEditorOptions = (options: monaco.editor.IEditorOptions) => {
        diffLeftEditor?.updateOptions(options);
        diffRightEditor?.updateOptions(options);
    };

    return {
        comparisonBusy, cancelComparison,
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

        captureDiffDraftFromEditors,
        saveDiffDraft,
        loadDiffDraftSnapshot,
        restoreDiffDraftIntoEditors,

        updateDiffEditorOptions,
        layoutDiffEditors,
    };
};
