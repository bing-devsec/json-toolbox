import { findNodeAtOffset, getLocation, getNodePath, parseTree, type Node as JsonAstNode } from 'jsonc-parser';
import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

import { normalizeJsonNumberLiteral, tryParseHighPrecisionWrapper, tryReadHighPrecisionWrapperObject } from '../utils/jsonEngine';
import { findJsonStringRangeByPrefix, findJsonStringRangeOnModelLine, LARGE_JSON_STRING_HIT_LIMIT } from '../utils/monaco/jsonStringHitTest';
import { monacoApi } from '../utils/monaco/monacoRuntime';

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

export const formatJsonPath = (segments: Array<string | number>): string => {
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

export const getJsonPathAtPosition = (model: monaco.editor.ITextModel, position: monaco.Position): string | null => {
    if (model.getLanguageId() !== 'json') {
        return null;
    }

    const content = model.getValue();
    const maxOffset = content.length;
    const rawOffset = model.getOffsetAt(position);
    const candidateOffsets = Array.from(new Set([Math.min(rawOffset, maxOffset), Math.min(Math.max(rawOffset - 1, 0), maxOffset)]));

    for (const candidateOffset of candidateOffsets) {
        const location = getLocation(content, candidateOffset);
        if (location.isAtPropertyKey) {
            const propertyPath = formatJsonPath(location.path.filter((segment) => segment !== ''));
            if (propertyPath) {
                return propertyPath;
            }
        }
        if (location.previousNode?.type === 'property') {
            const previousPropertyPath = formatJsonPath(location.path.filter((segment) => segment !== ''));
            if (previousPropertyPath) {
                return previousPropertyPath;
            }
        }
    }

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

export const tryParseHighPrecisionLiteral = (value: unknown): string | null => {
    const literal = typeof value === 'string' ? tryParseHighPrecisionWrapper(value) : tryReadHighPrecisionWrapperObject(value);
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

export const dedupeSimpleArray = (arr: unknown[]): unknown[] => {
    const seen = new Set<string>();
    const result: unknown[] = [];

    for (const item of arr) {
        let dedupeKey: string;
        if (item === null || item === undefined) {
            dedupeKey = 'null';
        } else if (typeof item === 'boolean') {
            dedupeKey = `boolean:${item}`;
        } else if (typeof item === 'number') {
            dedupeKey = `number:${String(item)}`;
        } else if (typeof item === 'string') {
            const highPrecisionLiteral = tryParseHighPrecisionLiteral(item);
            dedupeKey = highPrecisionLiteral !== null ? `number:${highPrecisionLiteral}` : `string:${item}`;
        } else {
            // 对象 / 数组：用紧凑 JSON 作为指纹，元素相同即视为重复。
            try {
                dedupeKey = `json:${JSON.stringify(item)}`;
            } catch {
                dedupeKey = `ref:${result.length}`; // 无法序列化时不去重，保留元素。
            }
        }

        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        result.push(item);
    }

    return result;
};

/**
 * 在任意层级的 JSON 树中提取指定 key 的 value：
 * - 数组节点继续递归每一项；
 * - 对象节点：先递归每个 value 寻找更深层的同名 key；
 * - 命中目标 key 时：值是简单类型（string/number/boolean/null）→ 收集；
 *                    值是复杂类型（对象/数组）→ 跳过并 +1，认为存在递归结构。
 */
export const extractValuesByKey = (data: unknown, targetKey: string): { values: unknown[]; skippedComplex: number } => {
    const values: unknown[] = [];
    let skippedComplex = 0;

    const isComplex = (v: unknown) => v !== null && typeof v === 'object';

    const walk = (node: unknown) => {
        if (Array.isArray(node)) {
            node.forEach(walk);
            return;
        }
        if (!node || typeof node !== 'object') return;

        for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
            if (key === targetKey) {
                if (isComplex(value)) {
                    skippedComplex += 1;
                } else {
                    values.push(value);
                }
            }
            // 即便命中目标 key，也继续往下走，以便处理嵌套同名 key 的情况。
            if (isComplex(value)) {
                walk(value);
            }
        }
    };

    walk(data);
    return { values, skippedComplex };
};
