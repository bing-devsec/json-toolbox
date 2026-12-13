// 仅绘制逻辑对齐间隙中在编辑器视口内可见的部分。
// top 为 null 表示该 view zone 当前被 Monaco 隐藏。
export const getVisibleDiffViewZone = (top: number | null, height: number, scrollTop: number, viewportHeight: number) => {
    if (top === null || height <= 0 || viewportHeight <= 0) return null;
    const visibleTop = Math.max(0, top - scrollTop);
    const visibleBottom = Math.min(viewportHeight, top + height - scrollTop);
    return visibleBottom > visibleTop ? { top: visibleTop, height: visibleBottom - visibleTop } : null;
};
