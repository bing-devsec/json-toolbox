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
    readonly scrollWidth: number;
    readonly scrollHeight: number;
}

/** 在 viewport === target 模式下消除滚动条自身 translate 偏移造成的自持假溢出。 */
export function reconcileViewportTargetScrollbarOverflow(element: ViewportScrollMetrics, instance: ViewportTargetScrollbarInstance, hints: ViewportTargetScrollbarUpdateHints): boolean {
    if (!hints.sizeChanged && !hints.contentMutation && !hints.hostMutation && !hints.appear) return false;
    const { hasOverflow, overflowEdge, overflowAmount } = instance.state();
    if (!hasOverflow.x && !hasOverflow.y) return false;
    const { scrollbarHorizontal, scrollbarVertical } = instance.elements();
    const hBar = scrollbarHorizontal?.scrollbar;
    const vBar = scrollbarVertical?.scrollbar;
    if (!hBar && !vBar) return false;
    const prevHTransform = hBar?.style.transform ?? '';
    const prevVTransform = vBar?.style.transform ?? '';
    const prevScrollLeft = element.scrollLeft;
    const prevScrollTop = element.scrollTop;
    if (hBar) hBar.style.transform = '';
    if (vBar) vBar.style.transform = '';
    const realScrollWidth = element.scrollWidth;
    const realScrollHeight = element.scrollHeight;
    const measuredWidth = overflowEdge.x + overflowAmount.x;
    const measuredHeight = overflowEdge.y + overflowAmount.y;
    if (measuredWidth - realScrollWidth >= 1 || measuredHeight - realScrollHeight >= 1) {
        instance.update(true);
        return true;
    }
    if (hBar) hBar.style.transform = prevHTransform;
    if (vBar) vBar.style.transform = prevVTransform;
    if (element.scrollLeft !== prevScrollLeft) element.scrollLeft = prevScrollLeft;
    if (element.scrollTop !== prevScrollTop) element.scrollTop = prevScrollTop;
    return false;
}
