import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { nextTick, onBeforeUnmount, type Ref } from 'vue';

import { evaluateJsonComplexity, getRuntimeJsonComplexityThresholds } from '../../utils/jsonComplexity';

import type { WorkbenchCoreRefs, WorkbenchLayoutDomState } from './context';

interface ArchiveLayoutSnapshot {
    count: number;
    width: number;
    collapsed: boolean;
}

interface ForceRelayoutWidthOptions {
    inputWidth?: number;
    outputWidth?: number;
    skipInput?: boolean;
    skipOutput?: boolean;
    trackSlowWrappedResize?: boolean;
}

interface UseWorkbenchPaneResizerDeps {
    runtime: WorkbenchCoreRefs['runtime'];
    maxLevel?: Ref<number>;
    layoutDom: WorkbenchLayoutDomState;
    getIsDemoMode: () => boolean;
    getArchiveLayoutState: () => ArchiveLayoutSnapshot;
    onHandleResize: () => void;
}

export function useWorkbenchPaneResizer(deps: UseWorkbenchPaneResizerDeps) {
    const { runtime, maxLevel, getIsDemoMode, getArchiveLayoutState, onHandleResize } = deps;
    const {
        leftPanelWidth,
        isResizing,
        mainEditorContainer,
        toolBarRef,
        canScrollLeft,
        canScrollRight,
    } = deps.layoutDom;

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
        outputScrollLeft: number;
        outputScrollTop: number;
    } | null = null;
    let resizeLayoutRaf: number | null = null;
    let stopResizeRestoreRaf: number | null = null;
    let toolbarResizeObserver: ResizeObserver | null = null;
    let toolbarScrollRaf: number | null = null;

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

    const isUsableLayoutSize = (value: number | undefined): value is number =>
        typeof value === 'number' && Number.isFinite(value) && value > 0;

    const measurePaneAvailableWidth = (container: HTMLElement, resizerEl?: HTMLElement | null) => {
        const rect = container.getBoundingClientRect();
        const resizerWidth = resizerEl?.offsetWidth || (container.querySelector('.resizer') as HTMLElement | null)?.offsetWidth || 22;
        let archiveOffset = 0;
        const archiveLayout = getArchiveLayoutState();
        if (archiveLayout.count > 0 && !archiveLayout.collapsed) {
            const sidebarEl = container.querySelector('.archive-sidebar') as HTMLElement | null;
            const archiveResizerEl = container.querySelector('.archive-resizer') as HTMLElement | null;
            archiveOffset = sidebarEl
                ? sidebarEl.offsetWidth + (archiveResizerEl?.offsetWidth ?? 3)
                : archiveLayout.width + 3;
        }
        return {
            rect,
            availableWidth: Math.max(0, rect.width - archiveOffset - resizerWidth),
        };
    };

    const setupWindowResizeListener = () => {
        if (typeof window === 'undefined') return;
        // 窗口宽度连续变化时立即同步，不能等拖动停止后才移动滚动条。
        window.addEventListener('resize', onHandleResize);
    };

    // 检查工具栏滚动状态（使用 nextTick 确保 DOM 更新后再检查）
    const checkToolBarScroll = () => {
        nextTick(() => {
            if (!toolBarRef.value) {
                canScrollLeft.value = false;
                canScrollRight.value = false;
                return;
            }

            const { scrollLeft, scrollWidth, clientWidth } = toolBarRef.value;
            canScrollLeft.value = scrollLeft > 1;
            canScrollRight.value = scrollLeft < scrollWidth - clientWidth - 1;
        });
    };

    const handleToolBarScroll = () => {
        checkToolBarScroll();
    };

    const scrollToolBar = (direction: 'left' | 'right') => {
        if (!toolBarRef.value) return;

        const scrollAmount = 200;
        const currentScroll = toolBarRef.value.scrollLeft;
        const targetScroll = direction === 'left' ? currentScroll - scrollAmount : currentScroll + scrollAmount;

        toolBarRef.value.scrollTo({
            left: targetScroll,
            behavior: 'smooth',
        });
    };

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

    const relayoutVisibleEditors = (updateOutputEditor: boolean = true, forceWidth?: ForceRelayoutWidthOptions) => {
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

        leftPanelWidth.value = newWidth;

        if (!resizeState.deferInputLayout || !resizeState.deferOutputLayout) {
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
            } catch {
                // 忽略错误
            }
        }

        window.removeEventListener('pointermove', handlePointerMove as EventListener);
        window.removeEventListener('pointerup', stopResize as EventListener);
        window.removeEventListener('pointercancel', stopResize as EventListener);
        window.removeEventListener('blur', stopResize as EventListener);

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

        resizeState = null;
    };

    const startResize = (e: PointerEvent) => {
        // 演示模式下锁定分割线，防止 Popover 锚点抖动导致引导卡片位置乱跳
        if (getIsDemoMode()) {
            e.preventDefault();
            return;
        }

        const initialX = getClientX(e);
        if (initialX === null) return;

        const editorContainer = getResizeContainerFromEvent(e);
        if (!editorContainer) return;

        const pointerCaptureElement = e.currentTarget instanceof HTMLElement ? e.currentTarget : null;

        // 获取容器与双栏可用宽度；脱离 DOM 或隐藏状态不能进入拖拽流程
        const { rect, availableWidth } = measurePaneAvailableWidth(editorContainer, pointerCaptureElement);
        if (!isUsableLayoutSize(rect.width) || !isUsableLayoutSize(availableWidth)) return;

        e.preventDefault();
        e.stopPropagation();

        // 捕获指针，避免拖过 Monaco 编辑器时被编辑器内部选区/拖拽逻辑抢走事件
        if (pointerCaptureElement) {
            try {
                pointerCaptureElement.setPointerCapture(e.pointerId);
            } catch {
                // 忽略错误
            }
        }

        isResizing.value = true;
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'col-resize';

        const minWidthPx = 0;
        const minWidthPercent = (minWidthPx / availableWidth) * 100;
        const maxWidthPercent = 100 - minWidthPercent;

        const outputScrollLeft = runtime.outputEditor?.getScrollLeft() ?? 0;
        const outputScrollTop = runtime.outputEditor?.getScrollTop() ?? 0;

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

        window.addEventListener('pointermove', handlePointerMove as EventListener, {
            passive: false,
        });
        window.addEventListener('pointerup', stopResize as EventListener);
        window.addEventListener('pointercancel', stopResize as EventListener);
        window.addEventListener('blur', stopResize as EventListener);
    };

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
        window.removeEventListener('resize', onHandleResize);
        window.removeEventListener('resize', checkToolBarScroll);
    });

    return {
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
    };
}
