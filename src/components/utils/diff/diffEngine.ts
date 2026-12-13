// 行级 / 行内 diff 算法（纯函数，无 Vue / 无 monaco / 无 DOM 依赖）
//
// - DiffLineChange / InlineDiffSegment / InlineDiffResult：行级与行内片段的结构定义
// - computeLineDiff：基于 histogram-diff 主路径 + LCS 兜底，先线性裁公共前后缀
// - computeInlineDiff：先裁公共前后缀，再对有界窗口做字符级 diff

import { diffChars, type Change as DiffChange } from 'diff';
import { histogramDiff, type Region as HistogramRegion } from 'histogram-diff';

// 与旧 Monaco IDiffEditor.getLineChanges 结构兼容
export interface DiffLineChange {
    originalStartLineNumber: number;
    originalEndLineNumber: number; // < start 表示纯插入（左侧在此处插入空）
    modifiedStartLineNumber: number;
    modifiedEndLineNumber: number; // < start 表示纯删除（右侧在此处插入空）
}

/**
 * 行内差异片段。startCol / endCol 采用 Monaco 的 1-based 列号约定
 * （等同于 UTF-16 code unit 序号 + 1），可以直接构造 monaco.Range。
 */
export interface InlineDiffSegment {
    startCol: number;
    endCol: number;
}

export interface InlineDiffResult {
    leftSegments: InlineDiffSegment[];
    rightSegments: InlineDiffSegment[];
    /** 差异窗口过大、放弃精细化时为 true（此时整段被标为一个大片段） */
    tooLarge: boolean;
}

/** 前后缀裁剪后中间差异窗口超过这个阈值，放弃 diffChars，整段标记 */
const INLINE_DIFF_WINDOW_LIMIT = 100_000;
const FAST_DIFF_MIN_WINDOW_LINES = 2_000;
const HISTOGRAM_SUBGAP_MAX_LINES = 20_000;
const GREEDY_SYNC_LOOKAHEAD = 64;
const GREEDY_SYNC_MIN_MATCH = 3;

/**
 * 字符串外沿用连续空白压缩和首尾空白忽略，字符串内保持原文。
 * 跟踪 JSON5 单引号、转义和注释；跨行保留字符串状态，避免改写续行内容。
 * 归一化只用于行级匹配，差异的行号与行内列号仍对应原始文本。
 */
const normalizeLinesForDiff = (lines: string[]): string[] => {
    let quote: '"' | "'" | null = null;
    let inBlockComment = false;

    return lines.map((line) => {
        if (!quote && !inBlockComment && !line.includes('"') && !line.includes("'") && !line.includes('/*')) {
            return line.replace(/\s+/g, ' ').trim();
        }

        let normalized = '';
        let pendingWhitespace = false;
        let inLineComment = false;

        for (let index = 0; index < line.length; index++) {
            if (quote) {
                const start = index;
                while (index < line.length) {
                    const char = line[index++];
                    if (char === '\\' && index < line.length) {
                        index++;
                    } else if (char === quote) {
                        quote = null;
                        break;
                    }
                }
                normalized += line.slice(start, index);
                index--;
                continue;
            }

            const char = line[index];
            if (/\s/.test(char)) {
                pendingWhitespace = normalized.length > 0;
                continue;
            }
            if (pendingWhitespace) {
                normalized += ' ';
                pendingWhitespace = false;
            }
            normalized += char;

            if (inLineComment) continue;
            const next = line[index + 1];
            if (inBlockComment) {
                if (char === '*' && next === '/') {
                    normalized += next;
                    index++;
                    inBlockComment = false;
                }
                continue;
            }

            if (char === '"' || char === "'") {
                quote = char;
            } else if (char === '/' && next === '*') {
                normalized += next;
                index++;
                inBlockComment = true;
            } else if (char === '#' || (char === '/' && next === '/')) {
                inLineComment = true;
            }
        }

        return normalized;
    });
};

const trimHistogramRegion = (leftNorm: string[], rightNorm: string[], region: HistogramRegion): HistogramRegion | null => {
    let [aLo, aHi, bLo, bHi] = region;

    while (aLo < aHi && bLo < bHi && leftNorm[aLo] === rightNorm[bLo]) {
        aLo++;
        bLo++;
    }

    while (aLo < aHi && bLo < bHi && leftNorm[aHi - 1] === rightNorm[bHi - 1]) {
        aHi--;
        bHi--;
    }

    if (aLo === aHi && bLo === bHi) return null;
    return [aLo, aHi, bLo, bHi];
};

const mapHistogramRegionsToLineChanges = (leftNorm: string[], rightNorm: string[], regions: HistogramRegion[], lineOffset: number): DiffLineChange[] => {
    return regions
        .map((region) => trimHistogramRegion(leftNorm, rightNorm, region))
        .filter((region): region is HistogramRegion => region !== null)
        .map(([aLo, aHi, bLo, bHi]) => ({
            originalStartLineNumber: lineOffset + aLo + 1,
            originalEndLineNumber: lineOffset + aHi,
            modifiedStartLineNumber: lineOffset + bLo + 1,
            modifiedEndLineNumber: lineOffset + bHi,
        }));
};

const offsetLineChangesSplit = (changes: DiffLineChange[], leftOffset: number, rightOffset: number): DiffLineChange[] => {
    if (leftOffset === 0 && rightOffset === 0) return changes;
    return changes.map((change) => ({
        originalStartLineNumber: change.originalStartLineNumber + leftOffset,
        originalEndLineNumber: change.originalEndLineNumber + leftOffset,
        modifiedStartLineNumber: change.modifiedStartLineNumber + rightOffset,
        modifiedEndLineNumber: change.modifiedEndLineNumber + rightOffset,
    }));
};

const mapHistogramRegionsToSubGap = (leftSub: string[], rightSub: string[], regions: HistogramRegion[], leftOffset: number, rightOffset: number): DiffLineChange[] => {
    return regions
        .map((region) => trimHistogramRegion(leftSub, rightSub, region))
        .filter((region): region is HistogramRegion => region !== null)
        .map(([aLo, aHi, bLo, bHi]) => ({
            originalStartLineNumber: leftOffset + aLo + 1,
            originalEndLineNumber: leftOffset + aHi,
            modifiedStartLineNumber: rightOffset + bLo + 1,
            modifiedEndLineNumber: rightOffset + bHi,
        }));
};

// Only reached if histogram fails. Bound the recovery matrix before allocating rows.
// Beyond this budget, a whole unmatched window is still an accurate edit, with coarser grouping.
const LCS_FALLBACK_MAX_CELLS = 250_000;

const computeLineDiffWithLcsFallback = (leftNorm: string[], rightNorm: string[]): DiffLineChange[] => {
    const m = leftNorm.length;
    const n = rightNorm.length;
    if (m === 0 || n === 0 || n + 1 > LCS_FALLBACK_MAX_CELLS / (m + 1)) {
        return m || n ? [{
            originalStartLineNumber: 1,
            originalEndLineNumber: m,
            modifiedStartLineNumber: 1,
            modifiedEndLineNumber: n,
        }] : [];
    }
    const dp: number[][] = [];
    for (let i = 0; i <= m; i++) dp.push(new Array(n + 1).fill(0));
    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            if (leftNorm[i - 1] === rightNorm[j - 1]) {
                dp[i][j] = dp[i - 1][j - 1] + 1;
            } else {
                dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
            }
        }
    }

    // 回溯得到编辑脚本：sequence of 'eq' | 'del' | 'ins'
    const ops: Array<{ type: 'eq' | 'del' | 'ins'; left?: number; right?: number }> = [];
    let i = m,
        j = n;
    while (i > 0 && j > 0) {
        if (leftNorm[i - 1] === rightNorm[j - 1]) {
            ops.push({ type: 'eq', left: i, right: j });
            i--;
            j--;
        } else if (dp[i - 1][j] >= dp[i][j - 1]) {
            ops.push({ type: 'del', left: i });
            i--;
        } else {
            ops.push({ type: 'ins', right: j });
            j--;
        }
    }
    while (i > 0) {
        ops.push({ type: 'del', left: i-- });
    }
    while (j > 0) {
        ops.push({ type: 'ins', right: j-- });
    }
    ops.reverse();

    // 将连续的 del/ins 合并成一个 change 块，严格按行号升序
    const changes: DiffLineChange[] = [];
    let curOrigStart = -1,
        curOrigEnd = -1,
        curModStart = -1,
        curModEnd = -1;
    let lastLeft = 0,
        lastRight = 0;
    const flush = () => {
        if (curOrigStart === -1 && curModStart === -1) return;
        const origS = curOrigStart === -1 ? lastLeft : curOrigStart;
        const origE = curOrigEnd === -1 ? origS - 1 : curOrigEnd;
        const modS = curModStart === -1 ? lastRight : curModStart;
        const modE = curModEnd === -1 ? modS - 1 : curModEnd;
        changes.push({
            originalStartLineNumber: origS,
            originalEndLineNumber: origE,
            modifiedStartLineNumber: modS,
            modifiedEndLineNumber: modE,
        });
        curOrigStart = curOrigEnd = curModStart = curModEnd = -1;
    };

    for (const op of ops) {
        if (op.type === 'eq') {
            flush();
            lastLeft = op.left!;
            lastRight = op.right!;
        } else if (op.type === 'del') {
            if (curOrigStart === -1) {
                curOrigStart = op.left!;
                if (curModStart === -1) curModStart = lastRight + 1;
            }
            curOrigEnd = op.left!;
        } else {
            if (curModStart === -1) {
                curModStart = op.right!;
                if (curOrigStart === -1) curOrigStart = lastLeft + 1;
            }
            curModEnd = op.right!;
        }
    }
    flush();
    return changes;
};

/**
 * Fast path for large equal-line-count edits (e.g. masking a field across millions of rows):
 * returns exact 1x1 hunks in one linear pass with zero Map allocations, or null to fall back.
 */
const tryAlignedSingleLineDiff = (leftLines: string[], rightLines: string[], lineOffset: number): DiffLineChange[] | null => {
    const n = leftLines.length;
    if (n !== rightLines.length || n <= FAST_DIFF_MIN_WINDOW_LINES) return null;

    const changes: DiffLineChange[] = [];
    let mismatchRun = 0;
    for (let i = 0; i < n; i++) {
        if (leftLines[i] === rightLines[i]) {
            mismatchRun = 0;
            continue;
        }
        mismatchRun++;
        if (mismatchRun > 1) return null;
        const lineNum = lineOffset + i + 1;
        changes.push({
            originalStartLineNumber: lineNum,
            originalEndLineNumber: lineNum,
            modifiedStartLineNumber: lineNum,
            modifiedEndLineNumber: lineNum,
        });
    }
    return changes;
};

const hasConsecutiveSyncMatch = (leftLines: string[], rightLines: string[], a: number, b: number, aEnd: number, bEnd: number): boolean => {
    const maxCheck = Math.min(GREEDY_SYNC_MIN_MATCH, aEnd - a, bEnd - b);
    if (maxCheck <= 0) return false;
    // Allow shorter match only when both sides simultaneously reach EOF cleanly.
    if (maxCheck < GREEDY_SYNC_MIN_MATCH && (aEnd - a !== maxCheck || bEnd - b !== maxCheck)) return false;
    for (let k = 0; k < maxCheck; k++) {
        if (leftLines[a + k] !== rightLines[b + k]) return false;
    }
    return true;
};

const findNextGreedySyncPair = (leftLines: string[], rightLines: string[], aStart: number, bStart: number, aEnd: number, bEnd: number): [number, number] | null => {
    const maxA = Math.min(GREEDY_SYNC_LOOKAHEAD, aEnd - aStart);
    const maxB = Math.min(GREEDY_SYNC_LOOKAHEAD, bEnd - bStart);

    for (let dist = 1; dist <= GREEDY_SYNC_LOOKAHEAD; dist++) {
        // 1. Small equal-height multi-line edit (dist = 2*k, up to 4 lines)
        if (dist <= 4 && dist <= maxA && dist <= maxB && hasConsecutiveSyncMatch(leftLines, rightLines, aStart + dist, bStart + dist, aEnd, bEnd)) {
            return [aStart + dist, bStart + dist];
        }
        // 2. Pure deletion (skip dist lines on left)
        if (dist <= maxA && hasConsecutiveSyncMatch(leftLines, rightLines, aStart + dist, bStart, aEnd, bEnd)) {
            return [aStart + dist, bStart];
        }
        // 3. Pure insertion (skip dist lines on right)
        if (dist <= maxB && hasConsecutiveSyncMatch(leftLines, rightLines, aStart, bStart + dist, aEnd, bEnd)) {
            return [aStart, bStart + dist];
        }
        // 4. Small mixed replacement
        if (dist <= 8) {
            const daMax = Math.min(dist - 1, maxA);
            for (let da = 1; da <= daMax; da++) {
                const db = dist - da;
                if (db > 0 && db <= maxB && hasConsecutiveSyncMatch(leftLines, rightLines, aStart + da, bStart + db, aEnd, bEnd)) {
                    return [aStart + da, bStart + db];
                }
            }
        }
    }
    return null;
};

const computeBoundedGreedySyncDiff = (leftLines: string[], rightLines: string[], aStart: number, aEnd: number, bStart: number, bEnd: number, lineOffset: number): DiffLineChange[] => {
    const changes: DiffLineChange[] = [];
    let a = aStart;
    let b = bStart;
    let hunkA = -1;
    let hunkB = -1;

    const flushHunk = (nextA: number, nextB: number) => {
        if (hunkA === -1) return;
        changes.push({
            originalStartLineNumber: lineOffset + hunkA + 1,
            originalEndLineNumber: lineOffset + nextA,
            modifiedStartLineNumber: lineOffset + hunkB + 1,
            modifiedEndLineNumber: lineOffset + nextB,
        });
        hunkA = -1;
        hunkB = -1;
    };

    while (a < aEnd && b < bEnd) {
        if (leftLines[a] === rightLines[b]) {
            flushHunk(a, b);
            a++;
            b++;
            continue;
        }
        if (hunkA === -1) {
            hunkA = a;
            hunkB = b;
        }
        const sync = findNextGreedySyncPair(leftLines, rightLines, a, b, aEnd, bEnd);
        if (sync) {
            flushHunk(sync[0], sync[1]);
            a = sync[0];
            b = sync[1];
        } else {
            a++;
            b++;
        }
    }

    if (hunkA !== -1 || a < aEnd || b < bEnd) {
        const startA = hunkA !== -1 ? hunkA : a;
        const startB = hunkB !== -1 ? hunkB : b;
        changes.push({
            originalStartLineNumber: lineOffset + startA + 1,
            originalEndLineNumber: lineOffset + aEnd,
            modifiedStartLineNumber: lineOffset + startB + 1,
            modifiedEndLineNumber: lineOffset + bEnd,
        });
    }
    return changes;
};

const solveDiffGap = (leftLines: string[], rightLines: string[], aLo: number, aHi: number, bLo: number, bHi: number, lineOffset: number): DiffLineChange[] => {
    if (aLo === aHi && bLo === bHi) return [];
    if (aLo === aHi || bLo === bHi || (aHi - aLo === 1 && bHi - bLo === 1)) {
        return [{
            originalStartLineNumber: lineOffset + aLo + 1,
            originalEndLineNumber: lineOffset + aHi,
            modifiedStartLineNumber: lineOffset + bLo + 1,
            modifiedEndLineNumber: lineOffset + bHi,
        }];
    }
    if ((aHi - aLo) + (bHi - bLo) <= HISTOGRAM_SUBGAP_MAX_LINES) {
        const subLeft = leftLines.slice(aLo, aHi);
        const subRight = rightLines.slice(bLo, bHi);
        try {
            return mapHistogramRegionsToSubGap(subLeft, subRight, histogramDiff(subLeft, subRight), lineOffset + aLo, lineOffset + bLo);
        } catch {
            return offsetLineChangesSplit(computeLineDiffWithLcsFallback(subLeft, subRight), lineOffset + aLo, lineOffset + bLo);
        }
    }
    return computeBoundedGreedySyncDiff(leftLines, rightLines, aLo, aHi, bLo, bHi, lineOffset);
};

const findUniqueCommonAnchors = (leftLines: string[], rightLines: string[]): Array<[number, number]> => {
    const aPos = new Map<string, number>();
    for (let i = 0; i < leftLines.length; i++) {
        const line = leftLines[i];
        const prev = aPos.get(line);
        if (prev === undefined) aPos.set(line, i);
        else if (prev !== -1) aPos.set(line, -1);
    }

    const bPos = new Map<string, number>();
    for (let j = 0; j < rightLines.length; j++) {
        const line = rightLines[j];
        const aIdx = aPos.get(line);
        if (aIdx === undefined || aIdx === -1) continue;
        const prev = bPos.get(line);
        if (prev === undefined) bPos.set(line, j);
        else if (prev !== -1) bPos.set(line, -1);
    }

    const pairs: Array<[number, number]> = [];
    for (const [line, bIdx] of bPos) {
        if (bIdx < 0) continue;
        const aIdx = aPos.get(line);
        if (aIdx !== undefined && aIdx >= 0) pairs.push([aIdx, bIdx]);
    }
    if (pairs.length <= 1) return pairs;
    pairs.sort((x, y) => x[0] - y[0]);

    // Patience LIS on right indices in O(U log U)
    const tails: number[] = [];
    const prevIdx = new Int32Array(pairs.length).fill(-1);
    for (let i = 0; i < pairs.length; i++) {
        const bVal = pairs[i][1];
        let lo = 0;
        let hi = tails.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (pairs[tails[mid]][1] < bVal) lo = mid + 1;
            else hi = mid;
        }
        if (lo > 0) prevIdx[i] = tails[lo - 1];
        tails[lo] = i;
    }

    const lis: Array<[number, number]> = [];
    let cur = tails[tails.length - 1] ?? -1;
    while (cur !== -1) {
        lis.push(pairs[cur]);
        cur = prevIdx[cur];
    }
    lis.reverse();
    return lis;
};

const computePatienceAnchorDiff = (leftLines: string[], rightLines: string[], lineOffset: number): DiffLineChange[] => {
    const anchors = findUniqueCommonAnchors(leftLines, rightLines);
    if (anchors.length === 0) {
        return solveDiffGap(leftLines, rightLines, 0, leftLines.length, 0, rightLines.length, lineOffset);
    }

    const changes: DiffLineChange[] = [];
    let aCur = 0;
    let bCur = 0;

    for (let k = 0; k <= anchors.length; k++) {
        let aMatchStart: number;
        let bMatchStart: number;
        let aMatchEnd: number;
        let bMatchEnd: number;

        if (k < anchors.length) {
            [aMatchStart, bMatchStart] = anchors[k];
            if (aMatchStart < aCur || bMatchStart < bCur) continue;
            aMatchEnd = aMatchStart + 1;
            bMatchEnd = bMatchStart + 1;
            while (aMatchStart > aCur && bMatchStart > bCur && leftLines[aMatchStart - 1] === rightLines[bMatchStart - 1]) {
                aMatchStart--;
                bMatchStart--;
            }
            while (aMatchEnd < leftLines.length && bMatchEnd < rightLines.length && leftLines[aMatchEnd] === rightLines[bMatchEnd]) {
                aMatchEnd++;
                bMatchEnd++;
            }
        } else {
            aMatchStart = leftLines.length;
            bMatchStart = rightLines.length;
            aMatchEnd = leftLines.length;
            bMatchEnd = rightLines.length;
        }

        let aLo = aCur;
        let aHi = aMatchStart;
        let bLo = bCur;
        let bHi = bMatchStart;
        while (aLo < aHi && bLo < bHi && leftLines[aLo] === rightLines[bLo]) {
            aLo++;
            bLo++;
        }
        while (aLo < aHi && bLo < bHi && leftLines[aHi - 1] === rightLines[bHi - 1]) {
            aHi--;
            bHi--;
        }

        if (aLo < aHi || bLo < bHi) {
            const subChanges = solveDiffGap(leftLines, rightLines, aLo, aHi, bLo, bHi, lineOffset);
            for (let s = 0; s < subChanges.length; s++) changes.push(subChanges[s]);
        }

        aCur = aMatchEnd;
        bCur = bMatchEnd;
    }

    return changes;
};

/**
 * 计算两组字符串数组之间的行级差异，返回与 Monaco IDiffEditor.getLineChanges()
 * 结构兼容的 DiffLineChange 数组。
 *
 * 先线性裁掉公共前后缀；小中文件直接走 histogram diff + LCS 兜底，
 * 大文件先走单行原地替换快路径与 Patience 锚点切分，避免 O(N²) 退化。
 */
export const computeLineDiff = (leftLines: string[], rightLines: string[], options: { exact?: boolean } = {}): DiffLineChange[] => {
    const m = leftLines.length;
    const n = rightLines.length;

    if (m === 0 && n === 0) return [];

    // When one pane is a completely empty editor (`[""]`) and the other is multi-line,
    // prevent a trailing newline `""` from matching line 1 and creating a massive
    // `afterLineNumber: 0` alignment ViewZone that pushes line 1 to the bottom.
    if (!options.exact) {
        if ((m > 1 && n === 1 && rightLines[0] === '') || (n > 1 && m === 1 && leftLines[0] === '')) {
            return [{
                originalStartLineNumber: 1,
                originalEndLineNumber: m,
                modifiedStartLineNumber: 1,
                modifiedEndLineNumber: n,
            }];
        }
    }

    let leftNorm = options.exact ? leftLines : normalizeLinesForDiff(leftLines);
    let rightNorm = options.exact ? rightLines : normalizeLinesForDiff(rightLines);

    let prefixLen = 0;
    const minLen = Math.min(m, n);
    while (prefixLen < minLen && leftNorm[prefixLen] === rightNorm[prefixLen]) {
        prefixLen++;
    }

    if (prefixLen === m && prefixLen === n) return [];

    let leftTrimEnd = m;
    let rightTrimEnd = n;
    while (leftTrimEnd > prefixLen && rightTrimEnd > prefixLen && leftNorm[leftTrimEnd - 1] === rightNorm[rightTrimEnd - 1]) {
        leftTrimEnd--;
        rightTrimEnd--;
    }

    const leftWindow = leftNorm.slice(prefixLen, leftTrimEnd);
    const rightWindow = rightNorm.slice(prefixLen, rightTrimEnd);
    leftNorm = [];
    rightNorm = [];
    if (leftWindow.length === 0 && rightWindow.length === 0) return [];

    if (leftWindow.length + rightWindow.length > FAST_DIFF_MIN_WINDOW_LINES) {
        const singleLineFast = tryAlignedSingleLineDiff(leftWindow, rightWindow, prefixLen);
        if (singleLineFast !== null) return singleLineFast;
        return computePatienceAnchorDiff(leftWindow, rightWindow, prefixLen);
    }

    try {
        return mapHistogramRegionsToLineChanges(leftWindow, rightWindow, histogramDiff(leftWindow, rightWindow), prefixLen);
    } catch {
        return offsetLineChangesSplit(computeLineDiffWithLcsFallback(leftWindow, rightWindow), prefixLen, prefixLen);
    }
};

/**
 * 修复可能在修改内容的同时添加数组外壳等新行。将不等长差异块里可以可靠
 * 对应的行拆出来，避免把新增的 `[` 和修改后的日志强配对或跳过字符高亮。
 * 只在附近寻找有足够公共前后缀的行；无法确认时保留原来的整块差异。
 */
export const refineRepairLineChanges = (left: string[], right: string[], changes: DiffLineChange[]): DiffLineChange[] => {
    const result: DiffLineChange[] = [];
    let remainingComparisons = 10_000;
    const similarity = (a: string, b: string): number => {
        if (--remainingComparisons < 0) return 0;
        a = a.trim(); b = b.trim();
        if (!a.length || !b.length) return 0;
        const minLength = Math.min(a.length, b.length);
        let prefix = 0, suffix = 0;
        while (prefix < minLength && a.charCodeAt(prefix) === b.charCodeAt(prefix)) prefix++;
        while (suffix < minLength - prefix && a.charCodeAt(a.length - suffix - 1) === b.charCodeAt(b.length - suffix - 1)) suffix++;
        const common = prefix + suffix;
        return common >= Math.min(4, minLength) ? common / Math.max(a.length, b.length) : 0;
    };
    const append = (aStart: number, aEnd: number, bStart: number, bEnd: number) => {
        if (aStart === aEnd && bStart === bEnd) return;
        const previous = result[result.length - 1];
        // Keep adjacent paired replacements in one block; inserted/deleted lines stay separate.
        if (aEnd - aStart > 0 && aEnd - aStart === bEnd - bStart && previous &&
            previous.originalEndLineNumber - previous.originalStartLineNumber === previous.modifiedEndLineNumber - previous.modifiedStartLineNumber &&
            previous.originalEndLineNumber >= previous.originalStartLineNumber &&
            previous.originalEndLineNumber === aStart && previous.modifiedEndLineNumber === bStart) {
            previous.originalEndLineNumber = aEnd; previous.modifiedEndLineNumber = bEnd;
        } else {
            result.push({ originalStartLineNumber: aStart + 1, originalEndLineNumber: aEnd,
                modifiedStartLineNumber: bStart + 1, modifiedEndLineNumber: bEnd });
        }
    };
    for (const change of changes) {
        let a = change.originalStartLineNumber - 1, b = change.modifiedStartLineNumber - 1;
        const aEnd = change.originalEndLineNumber, bEnd = change.modifiedEndLineNumber;
        while (a < aEnd && b < bEnd && aEnd - a !== bEnd - b) {
            let bestScore = similarity(left[a], right[b]), skipLeft = 0, skipRight = 0;
            // Only skip on the longer side, and bound the work on large corrupted documents.
            const extraLeft = Math.max(0, (aEnd - a) - (bEnd - b));
            const extraRight = Math.max(0, (bEnd - b) - (aEnd - a));
            for (let offset = 1; offset <= Math.min(8, Math.max(extraLeft, extraRight)) && bestScore < 0.98 && remainingComparisons > 0; offset++) {
                const score = extraLeft ? similarity(left[a + offset], right[b]) : similarity(left[a], right[b + offset]);
                if (score > bestScore) { bestScore = score; skipLeft = extraLeft ? offset : 0; skipRight = extraRight ? offset : 0; }
            }
            if (bestScore < 0.6) break;
            append(a, a + skipLeft, b, b + skipRight);
            a += skipLeft; b += skipRight;
            if (left[a] !== right[b]) append(a, a + 1, b, b + 1);
            a++; b++;
        }
        append(a, aEnd, b, bEnd);
    }
    return result;
};

/**
 * 计算两行字符串的行内字符级差异，返回可直接用于 Monaco inlineClassName
 * 装饰的列号片段。内部做了前后缀公共串裁剪 + 差异窗口兜底，
 * 能安全处理 ~1MB 长字符串的常见 case（差异集中在一小段）。
 */
export const computeInlineDiff = (left: string, right: string): InlineDiffResult | null => {
    if (left === right) return null;
    const splitsSurrogate = (text: string, index: number) =>
        index > 0 && index < text.length && text.charCodeAt(index - 1) >= 0xD800 && text.charCodeAt(index - 1) <= 0xDBFF &&
        text.charCodeAt(index) >= 0xDC00 && text.charCodeAt(index) <= 0xDFFF;

    // 1. 最长公共前缀
    const minLen = Math.min(left.length, right.length);
    let prefixLen = 0;
    while (prefixLen < minLen && left.charCodeAt(prefixLen) === right.charCodeAt(prefixLen)) {
        prefixLen++;
    }
    // Monaco columns count UTF-16 units, but the changed window must retain complete code points.
    if (splitsSurrogate(left, prefixLen) || splitsSurrogate(right, prefixLen)) prefixLen--;
    // 2. 最长公共后缀（不能和前缀重叠）
    let suffixLen = 0;
    const maxSuffix = minLen - prefixLen;
    while (suffixLen < maxSuffix && left.charCodeAt(left.length - 1 - suffixLen) === right.charCodeAt(right.length - 1 - suffixLen)) {
        suffixLen++;
    }
    if (splitsSurrogate(left, left.length - suffixLen) || splitsSurrogate(right, right.length - suffixLen)) suffixLen--;

    const leftMidLen = left.length - prefixLen - suffixLen;
    const rightMidLen = right.length - prefixLen - suffixLen;

    // 裁剪后完全一致（理论上不该走到，留作防御）
    if (leftMidLen === 0 && rightMidLen === 0) return null;

    // 差异窗口过大，直接整段标记，不再跑 diffChars
    if (leftMidLen + rightMidLen > INLINE_DIFF_WINDOW_LIMIT) {
        return {
            leftSegments: leftMidLen > 0 ? [{ startCol: prefixLen + 1, endCol: prefixLen + leftMidLen + 1 }] : [],
            rightSegments: rightMidLen > 0 ? [{ startCol: prefixLen + 1, endCol: prefixLen + rightMidLen + 1 }] : [],
            tooLarge: true,
        };
    }

    const leftMid = left.slice(prefixLen, left.length - suffixLen);
    const rightMid = right.slice(prefixLen, right.length - suffixLen);

    let changes: DiffChange[] | undefined;
    try {
        changes = diffChars(leftMid, rightMid, { timeout: 50, maxEditLength: 2000 });
        if (!changes) throw new Error('Inline diff exceeded its work budget');
    } catch {
        // jsdiff 在极端输入下可能抛错，安全降级
        return {
            leftSegments: leftMidLen > 0 ? [{ startCol: prefixLen + 1, endCol: prefixLen + leftMidLen + 1 }] : [],
            rightSegments: rightMidLen > 0 ? [{ startCol: prefixLen + 1, endCol: prefixLen + rightMidLen + 1 }] : [],
            tooLarge: true,
        };
    }

    const leftSegments: InlineDiffSegment[] = [];
    const rightSegments: InlineDiffSegment[] = [];
    let leftPos = prefixLen;
    let rightPos = prefixLen;

    for (const change of changes) {
        const len = change.value.length;
        if (change.added) {
            if (len > 0) {
                rightSegments.push({
                    startCol: rightPos + 1,
                    endCol: rightPos + len + 1,
                });
            }
            rightPos += len;
        } else if (change.removed) {
            if (len > 0) {
                leftSegments.push({
                    startCol: leftPos + 1,
                    endCol: leftPos + len + 1,
                });
            }
            leftPos += len;
        } else {
            leftPos += len;
            rightPos += len;
        }
    }

    return { leftSegments, rightSegments, tooLarge: false };
};

// Shared range semantics are also used by the lazy Monaco presentation runtime.
export { getDiffLineRangeInfo } from './diffLineRange';
