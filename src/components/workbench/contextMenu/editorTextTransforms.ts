import { findNodeAtOffset, getLocation, getNodePath, parseTree, type Node as JsonAstNode } from 'jsonc-parser';
import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

import { normalizeJsonNumberLiteral, restoreDisplayEscapeText, tryParseHighPrecisionWrapper } from '../../../utils/jsonEngine';
import { LARGE_JSON_PATH_LIMIT, MAX_JSON_PATH_SCAN_LIMIT } from '../../../utils/monaco/editorSnapshot';
import { findJsonStringRangeByPrefix, findJsonStringRangeOnModelLine, LARGE_JSON_STRING_HIT_LIMIT } from '../../../utils/monaco/jsonStringHitTest';
import { monacoApi } from '../../../utils/monaco/monacoRuntime';

export { LARGE_JSON_PATH_LIMIT, MAX_JSON_PATH_SCAN_LIMIT };

export const findStringRangeByAst = (model: monaco.editor.ITextModel, position: monaco.Position): monaco.Range | null => {
    const languageId = model.getLanguageId();
    if (languageId !== 'json') {
        return null;
    }

    if (model.getValueLength() > LARGE_JSON_STRING_HIT_LIMIT) {
        const lineMatch = findJsonStringRangeOnModelLine(model, position);
        return lineMatch
            ? new monacoApi.Range(lineMatch.startLineNumber, lineMatch.startColumn, lineMatch.endLineNumber, lineMatch.endColumn)
            : null;
    }

    const content = model.getValue();
    const maxOffset = content.length;
    const rawOffset = model.getOffsetAt(position);
    const prefixMatch = findJsonStringRangeByPrefix(content, Math.min(rawOffset, maxOffset));
    if (prefixMatch) {
        const start = model.getPositionAt(prefixMatch.offset);
        const end = model.getPositionAt(prefixMatch.offset + prefixMatch.length);
        return new monacoApi.Range(start.lineNumber, start.column, end.lineNumber, end.column);
    }

    const root = parseTree(content, [], {
        allowTrailingComma: true,
        disallowComments: false,
        allowEmptyContent: true,
    });

    if (!root) {
        return null;
    }

    const candidateOffsets = Array.from(new Set([Math.min(rawOffset, maxOffset), Math.min(Math.max(rawOffset - 1, 0), maxOffset)]));

    const findInnermostStringNode = (node: JsonAstNode, targetOffset: number): JsonAstNode | null => {
        const nodeEnd = node.offset + node.length;
        const isWithinNode = targetOffset >= node.offset && targetOffset < nodeEnd;
        const isAtRightBoundary = targetOffset === nodeEnd;

        if (!isWithinNode && !isAtRightBoundary) {
            return null;
        }

        if (node.children) {
            for (const child of node.children) {
                const matched = findInnermostStringNode(child, targetOffset);
                if (matched) {
                    return matched;
                }
            }
        }

        if (node.type === 'string' && node.length >= 2) {
            return node;
        }

        return null;
    };

    for (const candidateOffset of candidateOffsets) {
        const matchedNode = findInnermostStringNode(root, candidateOffset);
        if (!matchedNode || matchedNode.length < 2) {
            continue;
        }

        const start = model.getPositionAt(matchedNode.offset);
        const end = model.getPositionAt(matchedNode.offset + matchedNode.length);
        return new monacoApi.Range(start.lineNumber, start.column, end.lineNumber, end.column);
    }

    return null;
};

// 兜底：按当前行扫描，查找字符串的完整范围（包括引号）
export const findStringRangeByScan = (model: monaco.editor.ITextModel, position: monaco.Position): monaco.Range | null => {
    const lineNumber = position.lineNumber;
    if (lineNumber < 1 || lineNumber > model.getLineCount()) return null;
    const column = position.column;
    const lineContent = model.getLineContent(lineNumber);

    // Monaco 的 column 是从 1 开始的，转换为数组索引（从 0 开始）
    const currentIndex = column - 1;

    // 辅助函数：检查指定位置是否是转义的引号
    const isEscapedQuote = (index: number, content: string): boolean => {
        if (index <= 0) return false;
        let backslashCount = 0;
        let i = index - 1;
        // 向前查找连续的反斜杠
        while (i >= 0 && content[i] === '\\') {
            backslashCount++;
            i--;
        }
        // 如果反斜杠数量是奇数，说明引号被转义了
        return backslashCount % 2 === 1;
    };

    // 辅助函数：从指定位置向前查找最近的未转义的引号
    const findStartQuote = (startIndex: number, content: string): number | null => {
        for (let i = startIndex; i >= 0; i--) {
            if (content[i] === '"' && !isEscapedQuote(i, content)) {
                return i;
            }
        }
        return null;
    };

    // 辅助函数：从指定位置向后查找最近的未转义的引号
    const findEndQuote = (startIndex: number, content: string): number | null => {
        for (let i = startIndex; i < content.length; i++) {
            if (content[i] === '"' && !isEscapedQuote(i, content)) {
                return i;
            }
        }
        return null;
    };

    // 策略1: 如果当前位置是引号，判断它是开始还是结束
    if (currentIndex < lineContent.length && lineContent[currentIndex] === '"' && !isEscapedQuote(currentIndex, lineContent)) {
        // 尝试向后查找结束引号（假设这是开始引号）
        const endQuote = findEndQuote(currentIndex + 1, lineContent);
        if (endQuote !== null) {
            if (currentIndex <= endQuote) {
                return new monacoApi.Range(lineNumber, currentIndex + 1, lineNumber, endQuote + 2);
            }
        }

        // 尝试向前查找开始引号（假设这是结束引号）
        const startQuote = findStartQuote(currentIndex - 1, lineContent);
        if (startQuote !== null) {
            if (startQuote <= currentIndex) {
                return new monacoApi.Range(lineNumber, startQuote + 1, lineNumber, currentIndex + 2);
            }
        }
    }

    // 策略2: 当前位置不是引号，或者引号匹配失败，从当前位置向前查找字符串开始
    const nearestQuote = findStartQuote(currentIndex, lineContent);
    if (nearestQuote === null) {
        return null;
    }

    const endQuote = findEndQuote(nearestQuote + 1, lineContent);
    if (endQuote !== null) {
        if (currentIndex >= nearestQuote && currentIndex <= endQuote + 1) {
            return new monacoApi.Range(lineNumber, nearestQuote + 1, lineNumber, endQuote + 2);
        }
    }

    // 策略3: 尝试将最近的引号作为结束引号，向前查找开始引号
    const startQuote = findStartQuote(nearestQuote - 1, lineContent);
    if (startQuote !== null) {
        if (currentIndex >= startQuote && currentIndex <= nearestQuote + 1) {
            return new monacoApi.Range(lineNumber, startQuote + 1, lineNumber, nearestQuote + 2);
        }
    }

    return null;
};

// 查找字符串的完整范围（包括引号）
export const findStringRange = (model: monaco.editor.ITextModel, position: monaco.Position): monaco.Range | null => {
    if (model.getLanguageId() === 'json' && model.getValueLength() > LARGE_JSON_STRING_HIT_LIMIT) {
        return findStringRangeByAst(model, position);
    }
    return findStringRangeByAst(model, position) ?? findStringRangeByScan(model, position);
};

const formatJsonPath = (segments: Array<string | number>): string => {
    if (segments.length === 0) return '';

    let result = '';
    for (const segment of segments) {
        if (typeof segment === 'number') {
            result += `[${segment}]`;
        } else if (!result) {
            result = segment;
        } else {
            result += `.${segment}`;
        }
    }
    return result;
};

const findLocationJsonPath = (content: string, candidateOffsets: number[]): string | null => {
    for (const candidateOffset of candidateOffsets) {
        const location = getLocation(content, candidateOffset);
        if (location.isAtPropertyKey || location.previousNode?.type === 'property') {
            const propertyPath = formatJsonPath(location.path.filter((segment) => segment !== ''));
            if (propertyPath) return propertyPath;
        }
    }
    return null;
};

const STREAM_PATH_CHUNK_SIZE = 2 * 1024 * 1024;

type StreamPathFrame = { type: 'obj'; key: string | null; expectKey: boolean } | { type: 'arr'; index: number };

const decodeStreamKeyBuffer = (raw: string, quote: '"' | "'", hasEscape: boolean): string => {
    if (!hasEscape || quote !== '"') return raw;
    try {
        return JSON.parse(`"${raw}"`);
    } catch {
        return raw;
    }
};

const findJsonPathByStreamingStack = (model: monaco.editor.ITextModel, totalLength: number, rawOffset: number): string | null => {
    if (typeof model.getValueInRange !== 'function' || typeof model.getPositionAt !== 'function') return null;
    const boundedOffset = Math.max(0, Math.min(totalLength, rawOffset));
    const scanLimit = Math.min(totalLength, boundedOffset + 1024);
    const stack: StreamPathFrame[] = [];

    let stringQuote: '"' | "'" | null = null;
    let stringEscaped = false;
    let stringIsKey = false;
    let keyHasEscape = false;
    let keyBuf = '';
    let commentMode: 'none' | 'line' | 'block' = 'none';
    let pendingSlash = false;
    let pendingStar = false;
    let inUnquotedKey = false;
    let unquotedKeyBuf = '';

    const finishUnquotedKey = () => {
        if (!inUnquotedKey) return;
        const top = stack[stack.length - 1];
        if (top && top.type === 'obj' && top.expectKey && unquotedKeyBuf) top.key = unquotedKeyBuf;
        inUnquotedKey = false;
        unquotedKeyBuf = '';
    };

    outer: for (let chunkStart = 0; chunkStart < scanLimit; chunkStart += STREAM_PATH_CHUNK_SIZE) {
        const chunkEnd = Math.min(scanLimit, chunkStart + STREAM_PATH_CHUNK_SIZE);
        const startPos = model.getPositionAt(chunkStart);
        const endPos = model.getPositionAt(chunkEnd);
        const chunk = model.getValueInRange({
            startLineNumber: startPos.lineNumber,
            startColumn: startPos.column,
            endLineNumber: endPos.lineNumber,
            endColumn: endPos.column,
        });
        if (!chunk) break;

        for (let idx = 0; idx < chunk.length; idx++) {
            const globalPos = chunkStart + idx;
            const pastTarget = globalPos > boundedOffset;
            if (pastTarget && !stringIsKey && !inUnquotedKey) break outer;

            const ch = chunk.charCodeAt(idx);
            if (commentMode === 'line') {
                if (ch === 10 || ch === 13) commentMode = 'none';
                continue;
            }
            if (commentMode === 'block') {
                if (pendingStar && ch === 47) {
                    commentMode = 'none';
                    pendingStar = false;
                } else {
                    pendingStar = ch === 42;
                }
                continue;
            }
            if (pendingSlash) {
                pendingSlash = false;
                if (ch === 47) { commentMode = 'line'; continue; }
                if (ch === 42) { commentMode = 'block'; pendingStar = false; continue; }
            }
            if (stringQuote !== null) {
                if (stringEscaped) {
                    if (stringIsKey && keyBuf.length < 4096) keyBuf += chunk[idx];
                    stringEscaped = false;
                    continue;
                }
                if (ch === 92) {
                    stringEscaped = true;
                    if (stringIsKey) {
                        keyHasEscape = true;
                        if (keyBuf.length < 4096) keyBuf += '\\';
                    }
                    continue;
                }
                if ((stringQuote === '"' && ch === 34) || (stringQuote === "'" && ch === 39)) {
                    if (stringIsKey) {
                        const top = stack[stack.length - 1];
                        if (top && top.type === 'obj') top.key = decodeStreamKeyBuffer(keyBuf, stringQuote, keyHasEscape);
                    }
                    const completedKey = stringIsKey;
                    stringQuote = null;
                    stringIsKey = false;
                    keyBuf = '';
                    keyHasEscape = false;
                    if (pastTarget && completedKey) break outer;
                    continue;
                }
                if (stringIsKey && keyBuf.length < 4096) keyBuf += chunk[idx];
                continue;
            }

            if (inUnquotedKey) {
                if (ch === 58 || ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 44 || ch === 125) {
                    finishUnquotedKey();
                    if (pastTarget) break outer;
                } else {
                    if (unquotedKeyBuf.length < 4096) unquotedKeyBuf += chunk[idx];
                    continue;
                }
            }

            if (ch === 32 || ch === 9 || ch === 10 || ch === 13) continue;
            if (ch === 47) { pendingSlash = true; continue; }
            if (ch === 34 || ch === 39) {
                const top = stack[stack.length - 1];
                stringQuote = ch === 34 ? '"' : "'";
                stringEscaped = false;
                stringIsKey = Boolean(top && top.type === 'obj' && top.expectKey);
                keyHasEscape = false;
                keyBuf = '';
                continue;
            }
            if (ch === 123) {
                stack.push({ type: 'obj', key: null, expectKey: true });
            } else if (ch === 91) {
                stack.push({ type: 'arr', index: 0 });
            } else if (ch === 125 || ch === 93) {
                if (stack.length > 0) stack.pop();
            } else if (ch === 44) {
                const top = stack[stack.length - 1];
                if (top) {
                    if (top.type === 'arr') top.index++;
                    else { top.key = null; top.expectKey = true; }
                }
            } else if (ch === 58) {
                const top = stack[stack.length - 1];
                if (top && top.type === 'obj') top.expectKey = false;
            } else {
                const top = stack[stack.length - 1];
                if (top && top.type === 'obj' && top.expectKey && ((ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch === 95 || ch === 36)) {
                    inUnquotedKey = true;
                    unquotedKeyBuf = chunk[idx];
                }
            }
        }
        if (chunkEnd >= scanLimit) break;
    }

    const segments: Array<string | number> = [];
    for (let i = 0; i < stack.length; i++) {
        const frame = stack[i];
        if (frame.type === 'obj') {
            if (frame.key !== null && frame.key !== '') segments.push(frame.key);
        } else {
            segments.push(frame.index);
        }
    }
    const path = formatJsonPath(segments);
    return path || null;
};

export const getJsonPathAtPosition = (model: monaco.editor.ITextModel, position: monaco.Position): string | null => {
    if (model.getLanguageId() !== 'json') {
        return null;
    }

    const totalLength = typeof model.getValueLength === 'function' ? model.getValueLength() : model.getValue().length;
    const rawOffset = model.getOffsetAt(position);
    if (rawOffset > MAX_JSON_PATH_SCAN_LIMIT) {
        return null;
    }

    if (totalLength > LARGE_JSON_PATH_LIMIT) {
        if (rawOffset > LARGE_JSON_PATH_LIMIT) {
            return findJsonPathByStreamingStack(model, totalLength, rawOffset);
        }
        const prefixEnd = Math.min(totalLength, rawOffset + 1024);
        const prefixEndPos = model.getPositionAt(prefixEnd);
        const prefix = model.getValueInRange({
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: prefixEndPos.lineNumber,
            endColumn: prefixEndPos.column,
        });
        const maxPrefixOffset = prefix.length;
        const candidateOffsets = Array.from(new Set([Math.min(rawOffset, maxPrefixOffset), Math.min(Math.max(rawOffset - 1, 0), maxPrefixOffset)]));
        const keyPath = findLocationJsonPath(prefix, candidateOffsets);
        if (keyPath) return keyPath;
        for (const candidateOffset of candidateOffsets) {
            const valuePath = formatJsonPath(getLocation(prefix, candidateOffset).path.filter((segment) => segment !== ''));
            if (valuePath) return valuePath;
        }
        return null;
    }

    const content = model.getValue();
    const maxOffset = content.length;
    const candidateOffsets = Array.from(new Set([Math.min(rawOffset, maxOffset), Math.min(Math.max(rawOffset - 1, 0), maxOffset)]));
    const locationPath = findLocationJsonPath(content, candidateOffsets);
    if (locationPath) return locationPath;

    const root = parseTree(content, [], {
        allowTrailingComma: true,
        disallowComments: false,
        allowEmptyContent: true,
    });
    if (!root) {
        return null;
    }

    for (const candidateOffset of candidateOffsets) {
        const rawNode = findNodeAtOffset(root, candidateOffset, true);
        if (!rawNode) continue;

        const targetNode = rawNode.type === 'property' ? rawNode : rawNode.parent?.type === 'property' ? rawNode.parent : rawNode;

        const path = formatJsonPath(getNodePath(targetNode));
        if (path) {
            return path;
        }
    }

    return null;
};

const tryParseHighPrecisionLiteral = (value: unknown): string | null => {
    const literal = typeof value === 'string' ? tryParseHighPrecisionWrapper(value) : null;
    return literal === null ? null : normalizeJsonNumberLiteral(literal);
};

export const buildArrayFromTextLines = (raw: string, indentSpacesCount: number, emptyMessage: string): string => {
    const lines = raw
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);

    if (lines.length === 0) {
        throw new Error(emptyMessage);
    }

    const isValidJsonArrayElement = (line: string): boolean => {
        const ch = line[0];
        const maybeJson = ch === '{' || ch === '[' || ch === '"' || ch === '-' || (ch >= '0' && ch <= '9') || line === 'true' || line === 'false' || line === 'null';
        if (!maybeJson) return false;
        try {
            JSON.parse(line);
            return true;
        } catch {
            return false;
        }
    };
    const elementLines = lines.map((line) => (isValidJsonArrayElement(line) ? line : JSON.stringify(line)));
    const indent = ' '.repeat(indentSpacesCount);
    return `[\n${elementLines.map((line) => `${indent}${line}`).join(',\n')}\n]`;
};

export const transformLines = (raw: string, transform: (line: string) => string, emptyMessage: string): string => {
    if (!raw.trim()) {
        throw new Error(emptyMessage);
    }
    const lines = raw.split(/\r?\n/);
    // 文本若以换行结尾，split 会产生一个末尾空字符串。它代表的是"末尾换行"本身，
    // 不应该被加上前后缀（否则会凭空多出一行）。其余空行（首部或中间）都要参与 transform，
    // 这样"批量添加前后缀"对空行也能生效。
    const trailingEmpty = lines.length > 1 && lines[lines.length - 1] === '';
    return lines.map((line, idx) => (trailingEmpty && idx === lines.length - 1 ? line : transform(line))).join('\n');
};

const serializeCanonicalValue = (root: unknown, escapeMap: ReadonlyMap<string, string> | undefined, fallbackId: number): string => {
    type Frame =
        | { kind: 'visit'; value: unknown }
        | { kind: 'exit-array'; count: number; obj: object }
        | { kind: 'exit-object'; keys: string[]; obj: object };

    const stack: Frame[] = [{ kind: 'visit', value: root }];
    const outStack: string[] = [];
    const ancestors = new WeakSet<object>();

    while (stack.length > 0) {
        const frame = stack.pop()!;
        if (frame.kind === 'exit-array') {
            ancestors.delete(frame.obj);
            const parts: string[] = new Array(frame.count);
            for (let i = frame.count - 1; i >= 0; i--) parts[i] = outStack.pop()!;
            outStack.push(`[${parts.join(',')}]`);
            continue;
        }
        if (frame.kind === 'exit-object') {
            ancestors.delete(frame.obj);
            const parts: string[] = new Array(frame.keys.length);
            for (let i = frame.keys.length - 1; i >= 0; i--) {
                const rawKey = frame.keys[i]!;
                const normalizedKey = restoreDisplayEscapeText(rawKey, escapeMap);
                parts[i] = `${JSON.stringify(normalizedKey)}:${outStack.pop()!}`;
            }
            outStack.push(`{${parts.join(',')}}`);
            continue;
        }

        const val = frame.value;
        if (val === null || val === undefined) {
            outStack.push('null');
        } else if (typeof val === 'boolean') {
            outStack.push(`b:${String(val)}`);
        } else if (typeof val === 'number') {
            outStack.push(`n:${String(val)}`);
        } else if (typeof val === 'string') {
            const hp = tryParseHighPrecisionLiteral(val);
            outStack.push(hp !== null ? `n:${hp}` : `s:${JSON.stringify(restoreDisplayEscapeText(val, escapeMap))}`);
        } else if (typeof val === 'object') {
            if (ancestors.has(val)) {
                outStack.push(`ref:${fallbackId}`);
                continue;
            }
            ancestors.add(val);
            if (Array.isArray(val)) {
                stack.push({ kind: 'exit-array', count: val.length, obj: val });
                for (let i = val.length - 1; i >= 0; i--) stack.push({ kind: 'visit', value: val[i] });
            } else {
                const record = val as Record<string, unknown>;
                const keys = Object.keys(record).sort();
                stack.push({ kind: 'exit-object', keys, obj: val });
                for (let i = keys.length - 1; i >= 0; i--) stack.push({ kind: 'visit', value: record[keys[i]!] });
            }
        } else {
            outStack.push(`ref:${fallbackId}`);
        }
    }

    return outStack[0] ?? `ref:${fallbackId}`;
};

export const dedupeSimpleArray = (arr: unknown[], escapeMap?: ReadonlyMap<string, string>): unknown[] => {
    const seen = new Set<string>();
    const result: unknown[] = [];

    for (const item of arr) {
        const dedupeKey = serializeCanonicalValue(item, escapeMap, result.length);
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        result.push(item);
    }

    return result;
};

/**
 * 在任意层级的 JSON 树中按源码顺序迭代提取指定 key 的 value（显式栈防爆栈）：
 * - 数组节点继续遍历每一项；
 * - 对象节点遇到目标 key 时，简单值直接收集，复杂值计入 skippedComplex；
 * - 即使命中复杂值，仍继续深入子树寻找嵌套同名 key。
 */
export const extractValuesByKey = (data: unknown, targetKey: string): { values: unknown[]; skippedComplex: number } => {
    const values: unknown[] = [];
    let skippedComplex = 0;

    const isComplex = (v: unknown) => v !== null && typeof v === 'object';
    type ExtractFrame = { kind: 'node'; value: unknown } | { kind: 'prop'; key: string; value: unknown };
    const stack: ExtractFrame[] = [{ kind: 'node', value: data }];

    while (stack.length > 0) {
        const frame = stack.pop()!;
        if (frame.kind === 'prop') {
            if (frame.key === targetKey) {
                if (isComplex(frame.value)) skippedComplex += 1;
                else values.push(frame.value);
            }
            if (isComplex(frame.value)) {
                stack.push({ kind: 'node', value: frame.value });
            }
            continue;
        }

        const node = frame.value;
        if (Array.isArray(node)) {
            for (let i = node.length - 1; i >= 0; i--) stack.push({ kind: 'node', value: node[i] });
        } else if (node && typeof node === 'object') {
            const entries = Object.entries(node as Record<string, unknown>);
            for (let i = entries.length - 1; i >= 0; i--) {
                const [key, value] = entries[i]!;
                stack.push({ kind: 'prop', key, value });
            }
        }
    }

    return { values, skippedComplex };
};
