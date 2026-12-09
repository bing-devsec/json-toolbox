// JSON 结构分析与转义检查（纯函数）

export const JSON_MAX_NESTING_LEVEL = 99;

// 计算 JSON 对象的最大深度或最大层级
export const calculateJsonStructure = (
    obj: unknown,
    mode: 'depth' | 'level' = 'depth',
    currentValue: number = mode === 'depth' ? 0 : 1,
): number => {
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

// JSON documents have comments and quoted strings; raw string content does not.
// Keep the original text scope as the default for existing callers.
export const detectIllegalEscapes = (str: string, context: 'text' | 'json' = 'text'): { hasIllegal: boolean; details: string[] } => {
    const details: string[] = [];
    const checkEscapeAt = (index: number) => {
        const char = str[index + 1];
        // The old /\\./g scan excludes line terminators and a trailing backslash.
        // Leave these existing line-continuation/syntax rules to the parser.
        if (!char || char === '\n' || char === '\r' || char === '\u2028' || char === '\u2029') return;
        const escapeSeq = str.slice(index, index + 2);
        if (char === 'u') {
            const remaining = str.substr(index + 2, 4);
            if (remaining.length < 4 || !/^[0-9a-fA-F]{4}$/.test(remaining)) {
                details.push(`非法Unicode转义: ${escapeSeq}${remaining.substring(0, 4)}`);
            }
        } else if (char === 'x') {
            const remaining = str.substr(index + 2, 2);
            if (remaining.length < 2 || !/^[0-9a-fA-F]{2}$/.test(remaining)) {
                details.push(`非法十六进制转义: ${escapeSeq}${remaining.substring(0, 2)}`);
            }
        } else if (!['"', '\\', '/', 'b', 'f', 'n', 'r', 't'].includes(char)) {
            details.push(`非法转义序列: ${escapeSeq}`);
        }
    };

    if (context === 'text') {
        const escapeRegex = /\\./g;
        let match;
        while ((match = escapeRegex.exec(str)) !== null) checkEscapeAt(match.index);
    } else if (str.includes('\\')) {
        // Jump between syntax characters rather than copying or formatting the document.
        const syntaxRegex = /["'\\/#]/g;
        let quote = '';
        let match;
        while ((match = syntaxRegex.exec(str)) !== null) {
            const char = match[0];
            const index = match.index;
            if (quote) {
                if (char === '\\') {
                    checkEscapeAt(index);
                    syntaxRegex.lastIndex = index + 2;
                } else if (char === quote) {
                    quote = '';
                }
                continue;
            }
            if (char === '"' || char === "'") {
                quote = char;
            } else if (char === '#' || (char === '/' && str[index + 1] === '/')) {
                const end = str.indexOf('\n', index + 1);
                syntaxRegex.lastIndex = end < 0 ? str.length : end + 1;
            } else if (char === '/' && str[index + 1] === '*') {
                const end = str.indexOf('*/', index + 2);
                syntaxRegex.lastIndex = end < 0 ? str.length : end + 2;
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

    const escapedQuoteRuns: Array<{ index: number; run: number }> = [];
    const unicodeRuns: Array<{ index: number; run: number }> = [];

    let i = 0;
    while (i < str.length) {
        if (str[i] === '\\') {
            const index = i;
            let run = 0;
            while (i < str.length && str[i] === '\\') {
                run++;
                i++;
            }
            const next = str[i] || '';
            if (next === '"') {
                // 奇数个反斜杠 + 引号 => 这是一个被转义的结构引号
                if (run % 2 === 1) escapedQuoteRuns.push({ index, run });
                i++;
            } else if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(str.substr(i + 1, 4))) {
                unicodeRuns.push({ index, run });
                i++;
            } else if (next === 'x' && /^[0-9a-fA-F]{2}$/.test(str.substr(i + 1, 2))) {
                unicodeRuns.push({ index, run });
                i++;
            }
        } else {
            i++;
        }
    }

    if (escapedQuoteRuns.length === 0 || unicodeRuns.length === 0) {
        return false;
    }

    // Both lists are in source order. Advance once instead of rescanning all
    // preceding quotes for every Unicode/hex escape (quadratic on large strings).
    let quoteIndex = 0;
    let previousQuoteRun: { index: number; run: number } | undefined;
    for (const unicodeRun of unicodeRuns) {
        while (quoteIndex < escapedQuoteRuns.length && escapedQuoteRuns[quoteIndex].index < unicodeRun.index) {
            previousQuoteRun = escapedQuoteRuns[quoteIndex++];
        }
        if (previousQuoteRun && !isEscapeRunConsistentWithQuoteRun(unicodeRun.run, previousQuoteRun.run)) return true;
    }
    return false;
};

const collectJsonStringSegments = (str: string): string[] => {
    const segments: string[] = [];
    let inString = false;
    let current = '';

    for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        if (ch !== '"') {
            if (inString) current += ch;
            continue;
        }

        let backslashCount = 0;
        for (let j = i - 1; j >= 0 && str[j] === '\\'; j--) {
            backslashCount++;
        }
        const isEscapedQuote = backslashCount % 2 === 1;

        if (inString) {
            if (isEscapedQuote) {
                current += ch;
            } else {
                segments.push(current);
                current = '';
                inString = false;
            }
            continue;
        }

        if (!isEscapedQuote) {
            inString = true;
            current = '';
        }
    }

    return segments;
};

export const detectInconsistentEscapeLevels = (str: string): boolean => {
    const segments = collectJsonStringSegments(str);
    if (segments.length > 0) {
        return segments.some(detectInconsistentEscapeLevelsInSegment);
    }
    return detectInconsistentEscapeLevelsInSegment(str);
};
