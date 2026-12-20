import type { DiffLineChange } from './diffEngine';

// 空侧通过结束行号小于起始行号来表示。
export const getDiffLineRangeInfo = (change: DiffLineChange) => {
    const hasLeft = change.originalEndLineNumber >= change.originalStartLineNumber;
    const hasRight = change.modifiedEndLineNumber >= change.modifiedStartLineNumber;
    const leftLineCount = hasLeft ? change.originalEndLineNumber - change.originalStartLineNumber + 1 : 0;
    const rightLineCount = hasRight ? change.modifiedEndLineNumber - change.modifiedStartLineNumber + 1 : 0;
    return { hasLeft, hasRight, leftLineCount, rightLineCount };
};
