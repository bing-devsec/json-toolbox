/** 供 textarea 滚动条的指针与键盘控制逻辑共用的几何计算。 */
export function getOverlayScrollbarGeometry(viewport: number, content: number, track: number, offset: number) {
    const maxOffset = Math.max(0, content - viewport);
    const length = Math.min(track, Math.max(24, content > 0 ? track * viewport / content : track));
    const travel = Math.max(0, track - length);
    const position = maxOffset > 0 ? Math.min(maxOffset, Math.max(0, offset)) / maxOffset * travel : 0;
    return { maxOffset, length, travel, position };
}

export interface ViewportTargetScrollbarUpdateHints {
    sizeChanged: boolean;
    contentMutation: boolean;
    hostMutation?: boolean;
    appear?: boolean;
}

export interface ViewportTargetScrollbarState {
    hasOverflow: { x: boolean; y: boolean };
    overflowEdge: { x: number; y: number };
    overflowAmount: { x: number; y: number };
}

export interface ViewportTargetScrollbarElements {
    scrollbarHorizontal: { scrollbar: Pick<HTMLElement, 'style'> };
    scrollbarVertical: { scrollbar: Pick<HTMLElement, 'style'> };
}

export interface ViewportTargetScrollbarInstance {
    state: () => ViewportTargetScrollbarState;
    elements: () => ViewportTargetScrollbarElements;
    update: (force?: boolean) => boolean;
}

export interface ViewportScrollMetrics {
    scrollLeft: number;
    scrollTop: number;
    readonly clientWidth?: number;
    readonly clientHeight?: number;
    readonly scrollWidth: number;
    readonly scrollHeight: number;
}

const ZERO_TRANSLATE_RE = /^translate\(\s*-?0(?:px)?\s*,\s*-?0(?:px)?\s*\)$/;

function isNonZeroTranslateTransform(transform: string): boolean {
    const normalized = transform.trim();
    return Boolean(normalized) && normalized !== 'none' && !ZERO_TRANSLATE_RE.test(normalized);
}

/** 在 viewport === target 模式下消除滚动条自身 translate 偏移造成的自持假溢出。 */
export function reconcileViewportTargetScrollbarOverflow(element: ViewportScrollMetrics, instance: ViewportTargetScrollbarInstance, hints: ViewportTargetScrollbarUpdateHints): boolean {
    if (!hints.sizeChanged && !hints.contentMutation && !hints.hostMutation && !hints.appear) return false;
    const { hasOverflow, overflowEdge, overflowAmount } = instance.state();
    if (!hasOverflow.x && !hasOverflow.y) {
        // 当容器已无溢出但隐藏滚动状态下仍残留旧的滚动偏移时，及时归零避免内容区上方悬空。
        let reset = false;
        if (element.scrollLeft !== 0) {
            element.scrollLeft = 0;
            reset = true;
        }
        if (element.scrollTop !== 0) {
            element.scrollTop = 0;
            reset = true;
        }
        return reset;
    }
    const { scrollbarHorizontal, scrollbarVertical } = instance.elements();
    const hBar = scrollbarHorizontal?.scrollbar;
    const vBar = scrollbarVertical?.scrollbar;
    if (!hBar && !vBar) return false;
    const prevHTransform = hBar?.style.transform ?? '';
    const prevVTransform = vBar?.style.transform ?? '';
    const hasHTransform = isNonZeroTranslateTransform(prevHTransform);
    const hasVTransform = isNonZeroTranslateTransform(prevVTransform);
    const prevScrollLeft = element.scrollLeft;
    const prevScrollTop = element.scrollTop;
    if (hBar && hasHTransform) hBar.style.transform = '';
    if (vBar && hasVTransform) vBar.style.transform = '';
    const realScrollWidth = element.scrollWidth;
    const realScrollHeight = element.scrollHeight;
    const measuredWidth = overflowEdge.x + overflowAmount.x;
    const measuredHeight = overflowEdge.y + overflowAmount.y;
    if (measuredWidth - realScrollWidth >= 1 || measuredHeight - realScrollHeight >= 1) {
        const viewportWidth = typeof element.clientWidth === 'number' && element.clientWidth > 0 ? element.clientWidth : overflowEdge.x;
        const viewportHeight = typeof element.clientHeight === 'number' && element.clientHeight > 0 ? element.clientHeight : overflowEdge.y;
        const maxScrollLeft = Math.max(0, realScrollWidth - viewportWidth);
        const maxScrollTop = Math.max(0, realScrollHeight - viewportHeight);
        if (element.scrollLeft > maxScrollLeft) element.scrollLeft = maxScrollLeft;
        if (element.scrollTop > maxScrollTop) element.scrollTop = maxScrollTop;
        instance.update(true);
        return true;
    }
    if (hBar && hasHTransform) hBar.style.transform = prevHTransform;
    if (vBar && hasVTransform) vBar.style.transform = prevVTransform;
    if (element.scrollLeft !== prevScrollLeft) element.scrollLeft = prevScrollLeft;
    if (element.scrollTop !== prevScrollTop) element.scrollTop = prevScrollTop;
    return false;
}

/** 监听 viewport === target 容器内部子内容收缩与过渡完成，绕过滚动条自撑高造成的测量盲区。 */
export function observeViewportTargetContentChanges(
    element: HTMLElement,
    ignoredSelector: string,
    onContentChange: () => void,
): () => void {
    const fallbackIgnored = '.os-scrollbar, .os-size-observer, .os-trinsic-observer';
    const combinedIgnoredSelector = ignoredSelector ? `${ignoredSelector}, ${fallbackIgnored}` : fallbackIgnored;
    const isIgnoredElement = (node: unknown): boolean => (
        typeof Element === 'function' && node instanceof Element && Boolean(node.closest(combinedIgnoredSelector))
    );

    let destroyed = false;
    let scheduled = false;
    let scheduledFrame: number | undefined;
    const runScheduled = () => {
        scheduled = false;
        scheduledFrame = undefined;
        if (!destroyed) onContentChange();
    };
    const schedule = () => {
        if (destroyed || scheduled) return;
        scheduled = true;
        if (typeof requestAnimationFrame === 'function') {
            scheduledFrame = requestAnimationFrame(runScheduled);
        } else {
            queueMicrotask(runScheduled);
        }
    };

    const observedChildren = new Set<Element>();
    const childSizes = new WeakMap<Element, { width: number; height: number }>();
    const resizeObserver = typeof ResizeObserver === 'function'
        ? new ResizeObserver(entries => {
            let changedAfterMount = false;
            for (const entry of entries) {
                const { target, contentRect } = entry;
                const width = contentRect?.width ?? 0;
                const height = contentRect?.height ?? 0;
                const previous = childSizes.get(target);
                childSizes.set(target, { width, height });
                if (previous && (previous.width !== width || previous.height !== height)) {
                    changedAfterMount = true;
                }
            }
            if (changedAfterMount) schedule();
        })
        : undefined;

    const syncChildren = () => {
        if (!resizeObserver) return;
        const nextChildren = new Set<Element>();
        for (const child of Array.from(element.children ?? [])) {
            if (!isIgnoredElement(child)) nextChildren.add(child);
        }
        for (const child of observedChildren) {
            if (!nextChildren.has(child)) {
                resizeObserver.unobserve(child);
                observedChildren.delete(child);
                childSizes.delete(child);
            }
        }
        for (const child of nextChildren) {
            if (!observedChildren.has(child)) {
                observedChildren.add(child);
                resizeObserver.observe(child);
            }
        }
    };
    syncChildren();

    const mutationObserver = typeof MutationObserver === 'function'
        ? new MutationObserver(records => {
            let directChildrenChanged = false;
            let shouldSchedule = false;
            for (const record of records) {
                if (record.type === 'childList' && record.target === element) {
                    directChildrenChanged = true;
                    const hasContentMutation = Array.from(record.addedNodes ?? []).some(node => !isIgnoredElement(node))
                        || Array.from(record.removedNodes ?? []).some(node => !isIgnoredElement(node));
                    if (hasContentMutation) shouldSchedule = true;
                    continue;
                }
                if (record.target === element && record.type === 'attributes') continue;
                if (isIgnoredElement(record.target)) continue;
                shouldSchedule = true;
            }
            if (directChildrenChanged) syncChildren();
            if (shouldSchedule) schedule();
        })
        : undefined;
    mutationObserver?.observe(element, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden', 'open'],
    });

    const handleTransitionOrAnimationEnd = (event: Event) => {
        if (!isIgnoredElement(event.target)) schedule();
    };
    const eventNames = ['transitionend', 'transitioncancel', 'animationend'] as const;
    for (const eventName of eventNames) {
        element.addEventListener(eventName, handleTransitionOrAnimationEnd, { passive: true });
    }

    return () => {
        destroyed = true;
        scheduled = false;
        if (scheduledFrame !== undefined && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(scheduledFrame);
        }
        scheduledFrame = undefined;
        resizeObserver?.disconnect();
        mutationObserver?.disconnect();
        observedChildren.clear();
        for (const eventName of eventNames) {
            element.removeEventListener(eventName, handleTransitionOrAnimationEnd);
        }
    };
}
