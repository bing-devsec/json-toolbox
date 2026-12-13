// JSON 结构分析与转义检查（纯函数）
import { isLineTerminator } from '../jsonEngine/scanner';

export const JSON_MAX_NESTING_LEVEL = 99;

// 计算 JSON 对象的最大深度或最大层级
export const calculateJsonStructure = (obj: unknown, mode: 'depth' | 'level' = 'depth', currentValue: number = mode === 'depth' ? 0 : 1): number => {
    if (typeof obj !== 'object' || obj === null) {
        return mode === 'depth' ? currentValue : currentValue - 1;
    }

    let maxValue = currentValue;
    const stack: Array<{ node: object; value: number }> = [{ node: obj, value: currentValue }];

    while (stack.length > 0) {
        const { node, value } = stack.pop()!;
        if (typeof node !== 'object' || node === null) {
            const leafValue = mode === 'depth' ? value : value - 1;
            if (leafValue > maxValue) maxValue = leafValue;
            if (mode === 'depth' && maxValue > JSON_MAX_NESTING_LEVEL) return 100;
            continue;
        }

        if (value > maxValue) maxValue = value;

        const isArray = Array.isArray(node);
        // A normal parsed array has an enumerable first index. Avoid allocating all
        // of its index strings just to prove it is nonempty. Keep the existing
        // own-enumerable-key check for empty, sparse and nonstandard arrays.
        if (!(isArray && Object.prototype.propertyIsEnumerable.call(node, '0')) && Object.keys(node).length === 0) {
            continue;
        }
        if (mode === 'depth' && maxValue > JSON_MAX_NESTING_LEVEL) return 100;

        const nextValue = value + 1;
        if (isArray) {
            const pushedStart = stack.length;
            for (let i = 0; i < node.length; i++) {
                const item: unknown = node[i];
                if (typeof item === 'object' && item !== null) {
                    stack.push({ node: item, value: nextValue });
                } else {
                    const leafValue = mode === 'depth' ? nextValue : value;
                    if (leafValue > maxValue) maxValue = leafValue;
                    if (mode === 'depth' && maxValue > JSON_MAX_NESTING_LEVEL) return 100;
                }
            }
            for (let l = pushedStart, r = stack.length - 1; l < r; l++, r--) {
                const tmp = stack[l];
                stack[l] = stack[r];
                stack[r] = tmp;
            }
        } else {
            const record = node as Record<string, unknown>;
            for (const key in record) {
                if (Object.prototype.hasOwnProperty.call(record, key)) {
                    const child = record[key];
                    if (typeof child === 'object' && child !== null) {
                        stack.push({ node: child, value: nextValue });
                    } else {
                        const leafValue = mode === 'depth' ? nextValue : value;
                        if (leafValue > maxValue) maxValue = leafValue;
                        if (mode === 'depth' && maxValue > JSON_MAX_NESTING_LEVEL) return 100;
                    }
                }
            }
        }
    }

    return maxValue;
};

// 计算 JSON 的最大层级
export const calculateMaxLevel = (obj: unknown, currentLevel: number = 1): number => {
    return calculateJsonStructure(obj, 'level', currentLevel);
};

const isLineTerminatorCode = (code: number): boolean => code === 10 || code === 13 || code === 0x2028 || code === 0x2029;
const isHexDigitCode = (code: number): boolean => (code >= 48 && code <= 57) || (code >= 65 && code <= 70) || (code >= 97 && code <= 102);
const isValidSimpleEscapeCode = (code: number): boolean => code === 34 || code === 92 || code === 47 || code === 98 || code === 102 || code === 110 || code === 114 || code === 116;
const isWhitespaceCode = (str: string, index: number): boolean => {
    const code = str.charCodeAt(index);
    return code === 32 || code === 9 || code === 10 || code === 13 || code === 0x0b || code === 0x0c || code === 0xa0 || code === 0xfeff || (code > 127 && /\s/.test(str[index]!));
};
const segmentStartsLikeJsonContainer = (str: string, start: number, end: number): boolean => {
    let p = start;
    while (p < end && isWhitespaceCode(str, p)) p++;
    if (p >= end) return false;
    const code = str.charCodeAt(p);
    return code === 123 || code === 91;
};

// JSON documents have comments and quoted strings; raw string content does not.
// Keep the original text scope as the default for existing callers.
export const detectIllegalEscapes = (str: string, context: 'text' | 'json' = 'text', failFast: boolean = false): { hasIllegal: boolean; details: string[] } => {
    const details: string[] = [];
    const len = str.length;
    const resolveLineContinuationEnd = (index: number): number => {
        let lookahead = index + 1;
        while (lookahead < len) {
            const c = str.charCodeAt(lookahead);
            if (c !== 32 && c !== 9) break;
            lookahead++;
        }
        if (lookahead >= len) return -1;
        const term = str.charCodeAt(lookahead);
        if (!isLineTerminatorCode(term)) return -1;
        return lookahead + (term === 13 && lookahead + 1 < len && str.charCodeAt(lookahead + 1) === 10 ? 2 : 1);
    };
    const checkEscapeAt = (index: number): number => {
        const continuationEnd = resolveLineContinuationEnd(index);
        if (continuationEnd !== -1) return continuationEnd;
        if (index + 1 >= len) {
            details.push('非法转义序列: \\');
            return index + 1;
        }
        const code = str.charCodeAt(index + 1);
        if (code === 117) {
            if (index + 5 >= len
                || !isHexDigitCode(str.charCodeAt(index + 2))
                || !isHexDigitCode(str.charCodeAt(index + 3))
                || !isHexDigitCode(str.charCodeAt(index + 4))
                || !isHexDigitCode(str.charCodeAt(index + 5))) {
                details.push(`非法Unicode转义: \\u${str.slice(index + 2, index + 6)}`);
            }
        } else if (code === 120) {
            if (index + 3 >= len
                || !isHexDigitCode(str.charCodeAt(index + 2))
                || !isHexDigitCode(str.charCodeAt(index + 3))) {
                details.push(`非法十六进制转义: \\x${str.slice(index + 2, index + 4)}`);
            }
        } else if (!isValidSimpleEscapeCode(code)) {
            details.push(`非法转义序列: \\${str[index + 1]}`);
        }
        return index + 2;
    };

    if (context === 'text') {
        let i = str.indexOf('\\');
        while (i !== -1) {
            const nextPos = checkEscapeAt(i);
            if (failFast && details.length > 0) return { hasIllegal: true, details };
            i = str.indexOf('\\', nextPos);
        }
    } else if (str.includes('\\')) {
        // Linear charCodeAt scan avoids per-delimiter RegExpExecArray allocations inside strings.
        let quoteCode = 0;
        let i = 0;
        while (i < len) {
            const code = str.charCodeAt(i);
            if (quoteCode !== 0) {
                if (code === 92) {
                    i = checkEscapeAt(i);
                    if (failFast && details.length > 0) return { hasIllegal: true, details };
                    continue;
                }
                if (code === quoteCode) {
                    quoteCode = 0;
                }
                i++;
                continue;
            }
            if (code === 34 || code === 39) {
                quoteCode = code;
                i++;
            } else if (code === 35 || (code === 47 && i + 1 < len && str.charCodeAt(i + 1) === 47)) {
                let end = i + (code === 35 ? 1 : 2);
                while (end < len && !isLineTerminatorCode(str.charCodeAt(end))) end++;
                i = end < len ? end + 1 : len;
            } else if (code === 47 && i + 1 < len && str.charCodeAt(i + 1) === 42) {
                const end = str.indexOf('*/', i + 2);
                i = end < 0 ? len : end + 2;
            } else {
                i++;
            }
        }
    }

    return { hasIllegal: details.length > 0, details };
};

// 检测转义符号数量是否「层级不自洽」（仅检测，不修改任何解析逻辑）。
// 原理：对被统一转义了 k 层的 JSON，结构引号前的反斜杠数为 2^k-1，
// 而嵌入 JSON 源文本里的反斜杠会被同层转义成 2^k 的整数倍。
// 例如结构引号是 \" 时，\u 是 \\u，字面量 \u 是 \\\\u，二者都自洽。
// 若某个 \u / \x 前的反斜杠数不是该层级的整数倍，则视为不自洽（如引号转义了 2 层但 \u 只转义了 1 层）。
// 仅在同一个字符串片段看起来像「被转义的 JSON 对象/数组」时才判定，
// 避免把不同 JSON 字段里的转义符号混在一起，或把普通字符串里的 \" 误当结构引号。
const looksLikeEscapedJsonStructure = (str: string): boolean => {
    const trimmed = str.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false;
    return /\\"\s*:/.test(str);
};

const isEscapeRunConsistentWithQuoteRun = (escapeRun: number, quoteRun: number): boolean => {
    const unitRun = quoteRun + 1;
    return unitRun > 0 && escapeRun >= unitRun && escapeRun % unitRun === 0;
};

const detectInconsistentEscapeLevelsInSegment = (str: string): boolean => {
    if (!looksLikeEscapedJsonStructure(str)) {
        return false;
    }

    let lastEscapedQuoteRun = 0;
    let i = 0;
    while (i < str.length) {
        if (str[i] === '\\') {
            let run = 0;
            while (i < str.length && str[i] === '\\') {
                run++;
                i++;
            }
            const next = str[i] || '';
            if (next === '"') {
                // 奇数个反斜杠 + 引号 => 这是一个被转义的结构引号
                if (run % 2 === 1) lastEscapedQuoteRun = run;
                i++;
            } else if (
                (next === 'u' && /^[0-9a-fA-F]{4}$/.test(str.slice(i + 1, i + 5)))
                || (next === 'x' && /^[0-9a-fA-F]{2}$/.test(str.slice(i + 1, i + 3)))
            ) {
                if (lastEscapedQuoteRun > 0 && !isEscapeRunConsistentWithQuoteRun(run, lastEscapedQuoteRun)) {
                    return true;
                }
                i++;
            }
        } else {
            i++;
        }
    }

    return false;
};

export const detectInconsistentEscapeLevels = (str: string): boolean => {
    if (!str.includes('\\"') || (!str.includes('\\u') && !str.includes('\\x'))) return false;

    let hasAnyStringSegment = false;
    let i = 0;
    const len = str.length;

    while (i < len) {
        const ch = str[i];
        if (ch === '\\') {
            let run = 0;
            while (i < len && str[i] === '\\') {
                run++;
                i++;
            }
            if (i < len && (str[i] === '"' || str[i] === "'") && run % 2 === 1) i++;
            continue;
        }
        if (ch === '/' && str[i + 1] === '/') {
            i += 2;
            while (i < len && !isLineTerminator(str[i]!)) i++;
            continue;
        }
        if (ch === '#') {
            i++;
            while (i < len && !isLineTerminator(str[i]!)) i++;
            continue;
        }
        if (ch === '/' && str[i + 1] === '*') {
            const close = str.indexOf('*/', i + 2);
            i = close < 0 ? len : close + 2;
            continue;
        }
        if (ch !== '"' && ch !== "'") {
            i++;
            continue;
        }

        const quote = ch;
        i++;
        const contentStart = i;
        let sawEscapedQuote = false;
        let sawUnicodeOrHex = false;
        let closed = false;
        while (i < len) {
            const cur = str[i];
            if (cur === '\\') {
                let run = 0;
                while (i < len && str[i] === '\\') {
                    run++;
                    i++;
                }
                if (i >= len) break;
                const next = str[i]!;
                if (next === quote) {
                    if (run % 2 === 1) {
                        if (quote === '"') sawEscapedQuote = true;
                        i++;
                        continue;
                    }
                    hasAnyStringSegment = true;
                    if (sawEscapedQuote && sawUnicodeOrHex && segmentStartsLikeJsonContainer(str, contentStart, i)
                        && detectInconsistentEscapeLevelsInSegment(str.slice(contentStart, i))) {
                        return true;
                    }
                    i++;
                    closed = true;
                    break;
                }
                if (next === '"' && run % 2 === 1) {
                    sawEscapedQuote = true;
                    i++;
                } else if (next === 'u' || next === 'x') {
                    sawUnicodeOrHex = true;
                    i++;
                }
                continue;
            }
            if (cur === quote) {
                hasAnyStringSegment = true;
                if (sawEscapedQuote && sawUnicodeOrHex && segmentStartsLikeJsonContainer(str, contentStart, i)
                    && detectInconsistentEscapeLevelsInSegment(str.slice(contentStart, i))) {
                    return true;
                }
                i++;
                closed = true;
                break;
            }
            i++;
        }
        if (!closed) break;
    }

    if (hasAnyStringSegment) return false;
    return detectInconsistentEscapeLevelsInSegment(str);
};
