import type { DiffLineChange, InlineDiffResult } from './diffEngine';

export const LARGE_DIFF_VIEW_ZONE_LIMIT = 10_000;
export const DIFF_VIEWPORT_OVERSCAN_LINES = 40;
export const DIFF_VIEWPORT_MAX_INLINE_LINES = 120;
export const DIFF_VIEWPORT_INLINE_CACHE_LIMIT = 512;

export const countUnequalDiffViewZones = (changes: readonly DiffLineChange[]): number => {
    let unequal = 0;
    for (let i = 0; i < changes.length; i++) {
        const c = changes[i];
        const leftCount = c.originalEndLineNumber >= c.originalStartLineNumber ? c.originalEndLineNumber - c.originalStartLineNumber + 1 : 0;
        const rightCount = c.modifiedEndLineNumber >= c.modifiedStartLineNumber ? c.modifiedEndLineNumber - c.modifiedStartLineNumber + 1 : 0;
        if (leftCount !== rightCount) unequal++;
    }
    return unequal;
};

export interface DiffLineWindow {
    startLine: number;
    endLine: number;
}

export interface DiffVisibleLineDecoration {
    startLine: number;
    endLine: number;
}

export interface DiffVisibleInlinePair {
    leftLine: number;
    rightLine: number;
}

export const findFirstIntersectingChangeIndex = (changes: readonly DiffLineChange[], side: 'left' | 'right', startLine: number): number => {
    const startKey = side === 'left' ? 'originalStartLineNumber' : 'modifiedStartLineNumber';
    const endKey = side === 'left' ? 'originalEndLineNumber' : 'modifiedEndLineNumber';
    let low = 0;
    let high = changes.length;
    while (low < high) {
        const mid = (low + high) >>> 1;
        const change = changes[mid];
        if (Math.max(change[endKey], change[startKey]) < startLine) {
            low = mid + 1;
        } else {
            high = mid;
        }
    }
    return low;
};

export const expandVisibleLineWindow = (ranges: readonly { startLineNumber: number; endLineNumber: number }[], lineCount: number, overscan = DIFF_VIEWPORT_OVERSCAN_LINES): DiffLineWindow | null => {
    if (!ranges.length || lineCount <= 0) return null;
    const startLine = Math.max(1, ranges[0].startLineNumber - overscan);
    const endLine = Math.min(lineCount, ranges[ranges.length - 1].endLineNumber + overscan);
    return startLine <= endLine ? { startLine, endLine } : null;
};

export const collectVisibleLineDecorations = (changes: readonly DiffLineChange[], side: 'left' | 'right', startLine: number, endLine: number): DiffVisibleLineDecoration[] => {
    if (!changes.length || startLine > endLine) return [];
    const startKey = side === 'left' ? 'originalStartLineNumber' : 'modifiedStartLineNumber';
    const endKey = side === 'left' ? 'originalEndLineNumber' : 'modifiedEndLineNumber';
    const low = findFirstIntersectingChangeIndex(changes, side, startLine);
    const result: DiffVisibleLineDecoration[] = [];

    for (let i = low; i < changes.length && changes[i][startKey] <= endLine; i++) {
        const change = changes[i];
        if (change[endKey] < change[startKey]) continue;
        result.push({
            startLine: Math.max(startLine, change[startKey]),
            endLine: Math.min(endLine, change[endKey]),
        });
    }
    return result;
};

export const collectVisibleInlinePairs = (changes: readonly DiffLineChange[], leftWindow: DiffLineWindow | null, rightWindow: DiffLineWindow | null, maxLines = DIFF_VIEWPORT_MAX_INLINE_LINES): DiffVisibleInlinePair[] => {
    if (!changes.length || (!leftWindow && !rightWindow) || maxLines <= 0) return [];

    const leftStartIndex = leftWindow
        ? findFirstIntersectingChangeIndex(changes, 'left', leftWindow.startLine)
        : changes.length;
    const rightStartIndex = rightWindow
        ? findFirstIntersectingChangeIndex(changes, 'right', rightWindow.startLine)
        : changes.length;
    const startIndex = Math.min(leftStartIndex, rightStartIndex);

    const pairs: DiffVisibleInlinePair[] = [];
    const seen = new Set<string>();

    for (let i = startIndex; i < changes.length && pairs.length < maxLines; i++) {
        const c = changes[i];
        const pastLeft = !leftWindow || c.originalStartLineNumber > leftWindow.endLine;
        const pastRight = !rightWindow || c.modifiedStartLineNumber > rightWindow.endLine;
        if (pastLeft && pastRight) break;

        if (c.originalEndLineNumber < c.originalStartLineNumber || c.modifiedEndLineNumber < c.modifiedStartLineNumber) {
            continue;
        }
        const leftCount = c.originalEndLineNumber - c.originalStartLineNumber + 1;
        const rightCount = c.modifiedEndLineNumber - c.modifiedStartLineNumber + 1;
        if (leftCount !== rightCount) continue;

        const intervals: Array<[number, number]> = [];
        if (leftWindow) {
            const kStart = Math.max(0, leftWindow.startLine - c.originalStartLineNumber);
            const kEnd = Math.min(leftCount - 1, leftWindow.endLine - c.originalStartLineNumber);
            if (kStart <= kEnd) intervals.push([kStart, kEnd]);
        }
        if (rightWindow) {
            const kStart = Math.max(0, rightWindow.startLine - c.modifiedStartLineNumber);
            const kEnd = Math.min(leftCount - 1, rightWindow.endLine - c.modifiedStartLineNumber);
            if (kStart <= kEnd) intervals.push([kStart, kEnd]);
        }
        if (!intervals.length) continue;

        for (const [kStart, kEnd] of intervals) {
            for (let k = kStart; k <= kEnd && pairs.length < maxLines; k++) {
                const leftLine = c.originalStartLineNumber + k;
                const rightLine = c.modifiedStartLineNumber + k;
                const key = `${leftLine}:${rightLine}`;
                if (seen.has(key)) continue;
                seen.add(key);
                pairs.push({ leftLine, rightLine });
            }
        }
    }

    return pairs;
};

export const collectVisibleSyncButtonIndices = (changes: readonly DiffLineChange[], rightVisibleStart: number, rightVisibleEnd: number, leftVisibleStart?: number, leftVisibleEnd?: number): number[] => {
    if (!changes.length) return [];
    const indexSet = new Set<number>();
    const collectSide = (side: 'left' | 'right', visibleStart: number, visibleEnd: number) => {
        if (visibleEnd < visibleStart) return;
        const startKey = side === 'left' ? 'originalStartLineNumber' : 'modifiedStartLineNumber';
        const searchStart = Math.max(1, visibleStart - 2);
        // Include one preceding change in case an earlier large ViewZone spans into view.
        const low = Math.max(0, findFirstIntersectingChangeIndex(changes, side, searchStart) - 1);
        for (let i = low; i < changes.length && changes[i][startKey] <= visibleEnd + 2; i++) {
            indexSet.add(i);
        }
    };
    collectSide('right', rightVisibleStart, rightVisibleEnd);
    if (leftVisibleStart !== undefined && leftVisibleEnd !== undefined) {
        collectSide('left', leftVisibleStart, leftVisibleEnd);
    }
    return Array.from(indexSet).sort((a, b) => a - b);
};

export interface InlineDiffCache {
    get: (key: string) => InlineDiffResult | null | undefined;
    has: (key: string) => boolean;
    set: (key: string, value: InlineDiffResult | null) => void;
    clear: () => void;
}

export const createInlineDiffCache = (maxEntries = DIFF_VIEWPORT_INLINE_CACHE_LIMIT): InlineDiffCache => {
    const cache = new Map<string, InlineDiffResult | null>();
    return {
        get: (key) => cache.get(key),
        has: (key) => cache.has(key),
        set: (key, value) => {
            if (maxEntries <= 0) return;
            if (!cache.has(key) && cache.size >= maxEntries) {
                const oldestKey = cache.keys().next().value;
                if (oldestKey !== undefined) cache.delete(oldestKey);
            }
            cache.set(key, value);
        },
        clear: () => cache.clear(),
    };
};
