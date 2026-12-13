import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

const MAX_SEARCH_RESULTS = 1073741824;
const MAX_CACHED_NEEDLE_LENGTH = 8192;
const LARGE_QUERY_THRESHOLD = 1024 * 1024;
// 固定窗口用于均摊 Monaco 范围与行索引查询开销，避免随选区或文档增大而膨胀；64 KiB 窗口曾导致全文档扫描退化。
const SEARCH_BLOCK_LENGTH = 1024 * 1024;

// 每个存活 model 仅缓存一条结果，绝不建立全文档级的匹配/范围索引；
// 编辑、撤销/重做与 EOL 变更都会改变版本号，从而避免复用过期计数。
const counts = new WeakMap<monaco.editor.ITextModel, { version: number; text: string; count: number }>();

const hasLoneSurrogate = (text: string) => {
    // Monaco 在片段内使用 Unicode 正则搜索，但在跨行边界回退时使用 indexOf；
    // 此处为孤立代理查询保留一致行为。
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
            const next = text.charCodeAt(++i);
            if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
        } else if (code >= 0xdc00 && code <= 0xdfff) {
            return true;
        }
    }
    return false;
};

// 通过单个有界范围实现随机访问（包括碎片化 model）。
// 持有所有 createSnapshot() 分块将导致内存无界：Monaco 会把编辑过的片段拼接成新字符串，累积后等同拷贝整份文档。
const indexedModel = (model: monaco.editor.ITextModel, normalizeEOL: boolean) => {
    const length = model.getValueLength(normalizeEOL ? 1 : 0);
    const crlf = normalizeEOL && model.getEOL() === '\r\n';
    const positionAt = (offset: number) => {
        if (!crlf) return model.getPositionAt(offset);
        // CRLF model 按 LF 规范化后的行首位置等于原生偏移量减去前面 CR 的数量；
        // 直接复用 Monaco 的行索引，避免再建一份文档级换行索引或扫描/拷贝所有 snapshot 分块。
        let low = 1, high = model.getLineCount();
        while (low < high) {
            const mid = Math.floor((low + high + 1) / 2);
            const start = model.getOffsetAt({ lineNumber: mid, column: 1 }) - mid + 1;
            if (start <= offset) low = mid;
            else high = mid - 1;
        }
        return model.getPositionAt(offset + low - 1);
    };
    const read = (offset: number, size: number) => {
        // 保护边界，避免 Monaco 钳制 EOL 边界或扩展代理对边界时超出所需单元范围。
        const start = positionAt(Math.max(0, offset - 2));
        const end = positionAt(Math.min(length, offset + size + 2));
        const range = model.validateRange({ startLineNumber: start.lineNumber, startColumn: start.column,
            endLineNumber: end.lineNumber, endColumn: end.column });
        const actualStart = model.getOffsetAt(range.getStartPosition()) - (crlf ? range.startLineNumber - 1 : 0);
        return model.getValueInRange(range, normalizeEOL ? 1 : 0).slice(offset - actualStart, offset - actualStart + size);
    };
    let cached = '', startOffset = 0;
    return {
        length,
        read,
        charCodeAt(offset: number): number {
            if (offset < 0 || offset >= length) return NaN;
            if (offset < startOffset || offset >= startOffset + cached.length) {
                startOffset = Math.floor(offset / SEARCH_BLOCK_LENGTH) * SEARCH_BLOCK_LENGTH;
                cached = read(startOffset, Math.min(SEARCH_BLOCK_LENGTH, length - startOffset));
            }
            return cached.charCodeAt(offset - startOffset);
        },
    };
};

// 常规选区在有界窗口上使用原生字符串操作。稀疏前缀使超长查询可以按块校验，
// 无需在 JS 中对每个查询字符进行分解；若遇到大量重复误命中并耗尽工作预算，
// 则返回 null 切换回 Two-Way 算法，避免退化为平方级复杂度。
const countWithAnchor = (haystack: ReturnType<typeof indexedModel>, needle: string, validBoundary: (offset: number) => boolean) => {
    const anchor = needle.slice(0, MAX_CACHED_NEEDLE_LENGTH);
    let offset = 0, count = 0, compared = 0, windowStart = 0, window = '';
    while (offset <= haystack.length - needle.length) {
        if (offset < windowStart || offset + anchor.length > windowStart + window.length) {
            windowStart = offset;
            window = haystack.read(offset, Math.min(SEARCH_BLOCK_LENGTH, haystack.length - offset));
        }
        const found = window.indexOf(anchor, offset - windowStart);
        if (found === -1) {
            offset = windowStart + window.length - anchor.length + 1;
            continue;
        }
        const candidate = windowStart + found;
        if (candidate > haystack.length - needle.length) break;
        compared += anchor.length;
        if (compared > haystack.length) return null;
        let matches = true;
        for (let i = anchor.length; i < needle.length; i += SEARCH_BLOCK_LENGTH) {
            const size = Math.min(SEARCH_BLOCK_LENGTH, needle.length - i);
            compared += size;
            if (compared > haystack.length) return null;
            if (haystack.read(candidate + i, size) !== needle.slice(i, i + size)) { matches = false; break; }
        }
        if (matches && validBoundary(candidate)) {
            count++;
            offset = candidate + needle.length;
        } else offset = candidate + 1;
    }
    return count;
};

// Two-Way 字面量搜索的临界分解；与 KMP 前缀表不同，即使面对超大选区，该预处理也只需常数级辅助空间。
const maximalSuffix = (text: string, reverse: boolean) => {
    let suffix = -1, candidate = 0, compared = 1, period = 1;
    while (candidate + compared < text.length) {
        const a = text.charCodeAt(candidate + compared), b = text.charCodeAt(suffix + compared);
        if (reverse ? a > b : a < b) {
            candidate += compared;
            compared = 1;
            period = candidate - suffix;
        } else if (a === b) {
            if (compared === period) {
                candidate += period;
                compared = 1;
            } else compared++;
        } else {
            suffix = candidate++;
            compared = period = 1;
        }
    }
    return { suffix, period };
};

const countLargeOrMultiline = (model: monaco.editor.ITextModel, needle: string, multiline: boolean): number => {
    // 原生多行搜索只规范化 model 而不规范化查询串，因此实际包含 CRLF 的选区在该 LF-only 文本中匹配数必为 0。
    if (multiline && needle.indexOf('\r') !== -1) return 0;
    const haystack = indexedModel(model, multiline);
    if (needle.length > haystack.length) return 0;
    // 在 /u 标志下，字面量孤立代理无法匹配半个 Unicode 代理对；只需检查查询串的外侧边界，内部码元按字面量匹配。
    const first = needle.charCodeAt(0), last = needle.charCodeAt(needle.length - 1);
    const startsWithLow = multiline && first >= 0xdc00 && first <= 0xdfff;
    const endsWithHigh = multiline && last >= 0xd800 && last <= 0xdbff;
    const validBoundary = (offset: number) => {
        const before = startsWithLow ? haystack.charCodeAt(offset - 1) : NaN;
        const after = endsWithHigh ? haystack.charCodeAt(offset + needle.length) : NaN;
        return !(before >= 0xd800 && before <= 0xdbff) && !(after >= 0xdc00 && after <= 0xdfff);
    };
    const anchored = countWithAnchor(haystack, needle, validBoundary);
    if (anchored !== null) return anchored;

    const left = maximalSuffix(needle, false), right = maximalSuffix(needle, true);
    const factor = left.suffix > right.suffix ? left : right;
    const split = factor.suffix + 1;
    let period = factor.period;
    let periodic = true;
    for (let i = 0; i < split; i++) {
        if (needle.charCodeAt(i) !== needle.charCodeAt(i + period)) { periodic = false; break; }
    }
    const remembered = periodic ? needle.length - period : 0;
    if (!periodic) period = Math.max(split - 1, needle.length - split) + 1;

    let offset = 0, memory = 0, count = 0;
    while (offset <= haystack.length - needle.length) {
        let i = Math.max(split, memory);
        while (i < needle.length && needle.charCodeAt(i) === haystack.charCodeAt(offset + i)) i++;
        if (i < needle.length) {
            offset += i - split + 1;
            memory = 0;
            continue;
        }
        i = split;
        while (i > memory && needle.charCodeAt(i - 1) === haystack.charCodeAt(offset + i - 1)) i--;
        if (i <= memory) {
            if (validBoundary(offset)) {
                count++;
                offset += needle.length; // 保持相同的贪心、非重叠匹配语义。
                memory = 0;
                continue;
            }
        }
        offset += period;
        memory = remembered;
    }
    return count;
};

// 精确、区分大小写且非重叠的字面量匹配，与状态栏的 findMatches(text, false, false, true, null, false, ...) 一致；
// 通过 snapshot 分块避免整文档 getValue 拷贝及为每次命中分配 Range 对象。
export const countSelectionMatches = (model: monaco.editor.ITextModel, text: string): number => {
    if (model.isDisposed()) throw new Error('Cannot search a disposed model');
    if (!text) return 0;
    const version = model.getVersionId();
    const cached = counts.get(model);
    if (cached?.version === version && cached.text === text) return cached.count;

    let count = 0;
    const multiline = text.indexOf('\n') !== -1;
    const needsNativeSingleLine = !multiline && (text.indexOf('\r') !== -1 || hasLoneSurrogate(text));
    if (!needsNativeSingleLine && !multiline && text.length <= MAX_CACHED_NEEDLE_LENGTH) {
        const snapshot = model.createSnapshot();
        let tail = '';
        let nextStart = 0;
        let chunk: string | null;
        while ((chunk = snapshot.read()) !== null) {
            const content = tail + chunk;
            let match: number;
            while ((match = content.indexOf(text, nextStart)) !== -1) {
                count++;
                nextStart = match + text.length;
            }
            // 仅保留未搜索的边界部分，绝不重复匹配上一分块中已消耗的重叠项。
            const tailStart = Math.max(nextStart, content.length - text.length + 1);
            tail = content.slice(tailStart);
            nextStart = 0;
        }
    } else if (needsNativeSingleLine || text.length <= LARGE_QUERY_THRESHOLD) {
        // 保留现有的短查询路径：有界范围查询在该场景下反而更慢；而超长选区会触发已证实的正则内存分配峰值，
        // 切换算法并不会限制匹配计数上限。原生单行搜索混用了片段级 Unicode 正则与行边界 indexOf 回退，
        // 需保留其特殊的 CR/孤立代理行为，而非当作普通 Unicode 搜索处理。
        count = model.findMatches(text, false, false, true, null, false, MAX_SEARCH_RESULTS).length;
    } else {
        count = countLargeOrMultiline(model, text, multiline);
    }

    if (text.length <= MAX_CACHED_NEEDLE_LENGTH) {
        if (!cached) {
            // 较短的 getValueInRange 结果仍可能引用巨大的父字符串；
            // 内容变更时立即释放，即使选区已清空且状态栏不再请求计数也是如此。
            model.onDidChangeContent(() => {
                const previous = counts.get(model);
                if (previous && previous.version !== model.getVersionId()) previous.text = '';
            });
            model.onWillDispose(() => counts.delete(model));
        }
        counts.set(model, { version, text, count });
    } else if (cached) {
        // 释放先前的短查询引用，避免下次请求时再注册新的 model 监听器；绝不保留大型选区字符串。
        cached.text = '';
    }
    return count;
};
