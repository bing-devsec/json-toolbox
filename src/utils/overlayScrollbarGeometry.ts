/** Geometry shared by the textarea scrollbar's pointer and keyboard controls. */
export function getOverlayScrollbarGeometry(viewport: number, content: number, track: number, offset: number) {
    const maxOffset = Math.max(0, content - viewport);
    const length = Math.min(track, Math.max(24, content > 0 ? track * viewport / content : track));
    const travel = Math.max(0, track - length);
    const position = maxOffset > 0 ? Math.min(maxOffset, Math.max(0, offset)) / maxOffset * travel : 0;
    return { maxOffset, length, travel, position };
}
