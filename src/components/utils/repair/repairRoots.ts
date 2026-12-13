import { isLineTerminator } from '../jsonEngine/scanner';

import { canonicalPunctuation, getClosingQuote, STRICT_PRIMITIVE_PATTERN } from './repairLexicon';
import { selectRepairRootCandidates, type RepairRootCandidate } from './repairRootPriority';

// 方括号内的原始日期时间属于日志标记，而非可修复的 JSON 数组。
// 仅探测较短的根级切片；带引号的字符串和嵌套容器会先被跳过。
const logTimestamp = /^\[[ \t]*\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])[ T](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?[ \t]*\]/;

const skipString = (input: string, start: number): number => {
    const endQuote = getClosingQuote(input[start]);
    let index = start + 1;
    while (index < input.length) {
        if (input[index] === '\\') {
            index = Math.min(index + 2, input.length);
            continue;
        }
        if (input[index++] === endQuote) break;
    }
    return index;
};

const skipComment = (input: string, index: number): number => {
    if (input[index] === '#' || (input[index] === '/' && input[index + 1] === '/' && input[index - 1] !== ':')) {
        let end = index + 1;
        while (end < input.length && !isLineTerminator(input[end])) end++;
        return end;
    }
    if (input[index] === '/' && input[index + 1] === '*') {
        const end = input.indexOf('*/', index + 2);
        return end < 0 ? input.length : end + 2;
    }
    return index;
};

const skipRegex = (input: string, start: number): number => {
    if (input[start] !== '/' || input[start + 1] === '/' || input[start + 1] === '*') return start;
    // URL 路径或 https:// 中的第二个斜杠不是正则的起始分隔符。
    if (/[\p{L}\p{N}_$/]/u.test(input[start - 1] || '')) return start;
    let inCharacterClass = false;
    for (let index = start + 1; index < input.length; index++) {
        const char = input[index];
        if (char === '\n' || char === '\r') return index;
        if (char === '\\') { index++; continue; }
        if (char === '[') inCharacterClass = true;
        else if (char === ']') inCharacterClass = false;
        else if (char === '/' && !inCharacterClass) {
            index++;
            while (/[a-z]/i.test(input[index] || '') && index < input.length) index++;
            return index;
        }
    }
    // 同样将畸形的正则文本保留在一起，避免重复扫描未闭合的字符类。
    return input.length;
};

const containerEnd = (input: string, start: number): number => {
    let depth = 0, index = start;
    while (index < input.length) {
        const char = input[index];
        if (getClosingQuote(char)) {
            index = skipString(input, index);
            continue;
        }
        const commentEnd = skipComment(input, index);
        if (commentEnd !== index) {
            index = commentEnd;
            continue;
        }
        const regexEnd = skipRegex(input, index);
        if (regexEnd !== index) {
            index = regexEnd;
            continue;
        }
        const normalized = canonicalPunctuation(char);
        if (normalized === '{' || normalized === '[') depth++;
        else if (normalized === '}' || normalized === ']') {
            if (--depth === 0) return index + 1;
        }
        index++;
    }
    // 完整保留被截断的容器，由修复解析器补充缺失的闭合符。
    return input.length;
};

/** 仅识别输入开头的显式原始日期时间日志标记。 */
export function hasLeadingLogTimestamp(input: string): boolean {
    const start = input.search(/\S/);
    return start >= 0 && logTimestamp.test(input.slice(start, start + 64));
}

export interface RepairRootBoundary { end: number; profileText?: string }

/** 按顺序保留对等记录；存在明确主文档时可排除浅层辅助根节点。 */
export function selectRepairRoots(input: string, readContainerEnd?: (input: string, start: number) => number | RepairRootBoundary | undefined): string {
    const values: RepairRootCandidate[] = [];
    let hasContainer = false;
    let ignoredLogTimestamp = false;
    let index = 0;
    while (index < input.length) {
        const char = input[index];
        if (/\s/.test(char) || char === ',' || char === ';') {
            index++;
            continue;
        }
        const commentEnd = skipComment(input, index);
        if (commentEnd !== index) {
            index = commentEnd;
            continue;
        }
        if (getClosingQuote(char)) {
            const end = skipString(input, index);
            // 根节点选择绝不能将后续的孤立字段误转为普通文本。
            if (hasContainer || ignoredLogTimestamp) {
                let next = end;
                while (next < input.length) {
                    if (/\s/.test(input[next])) { next++; continue; }
                    const afterComment = skipComment(input, next);
                    if (afterComment === next) break;
                    next = afterComment;
                }
                if (input[next] === ':' || input[next] === '：') return input;
            }
            index = end;
            continue;
        }
        const regexEnd = skipRegex(input, index);
        if (regexEnd !== index) { index = regexEnd; continue; }
        const timestamp = char === '[' ? logTimestamp.exec(input.slice(index, index + 64))?.[0] : undefined;
        if (timestamp) {
            index += timestamp.length;
            ignoredLogTimestamp = true;
            continue;
        }
        if (char === '{' || char === '[' || (readContainerEnd && (char === '｛' || char === '［'))) {
            const boundary = readContainerEnd?.(input, index);
            const end = typeof boundary === 'number' ? boundary : boundary?.end ?? containerEnd(input, index);
            values.push({ text: input.slice(index, end), start: index,
                end, profileText: typeof boundary === 'object' ? boundary.profileText : undefined });
            hasContainer = true;
            index = end;
            continue;
        }
        const start = index++;
        while (index < input.length) {
            const char = input[index];
            if (char === '\n' || char === '\r' || char === ',' || char === ';' || char === '{' || char === '[' || (readContainerEnd && (char === '｛' || char === '［'))) break;
            if (skipComment(input, index) !== index) break;
            if (skipRegex(input, index) !== index) break;
            // 单词内部的撇号（don't / it's）属于周围普通文本的一部分。
            if (getClosingQuote(char) && (char !== "'" || !/[\p{L}\p{N}_]/u.test(input[index - 1]))) break;
            index++;
        }
        const text = input.slice(start, index);
        // 容器后出现多余的闭合符，可能是容器内部存在未转义的引号导致的。
        // 交由修复解析器处理整段输入，而不是静默截断字段。
        if (hasContainer && /[}\]]/.test(text)) return input;
        // 根节点外部的无引号键和不完整值也同样保留以便审阅。
        if (hasContainer || ignoredLogTimestamp) {
            const identifier = /^[$_\p{ID_Start}][$_\u200c\u200d\p{ID_Continue}]*/u.exec(text.trim())?.[0];
            if (identifier) {
                const rest = text.trim().slice(identifier.length);
                if (/^\s*[:：]/.test(rest)) return input;
                if (!rest.trim()) {
                    let next = index;
                    while (next < input.length) {
                        if (/\s/.test(input[next])) { next++; continue; }
                        const afterComment = skipComment(input, next);
                        if (afterComment === next) break;
                        next = afterComment;
                    }
                    if (input[next] === ':' || input[next] === '：') return input;
                }
            }
        }
        const tokens = [...text.matchAll(/\S+/g)];
        if (tokens.every(token => STRICT_PRIMITIVE_PATTERN.test(token[0]))) {
            for (const token of tokens) values.push({ text: token[0], start: start + token.index, end: start + token.index + token[0].length });
        }
    }
    if (!hasContainer) return input;
    const selected = selectRepairRootCandidates(input, values).roots;
    return selected.length === 1 ? selected[0].text : '[\n' + selected.map(value => value.text).join(',\n') + '\n]';
}
