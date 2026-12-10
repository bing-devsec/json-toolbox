import { visit } from 'jsonc-parser';
import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

export interface JsonStringOffsets {
    offset: number;
    length: number;
}

export interface JsonLineStringRange {
    startLineNumber: number;
    startColumn: number;
    endLineNumber: number;
    endColumn: number;
}

export const LARGE_JSON_STRING_HIT_LIMIT = 512 * 1024;

const stopVisit = Symbol('stop JSON string hit test');
const maxPrefixLength = 256 * 1024;
const maxSingleLineScanLength = 256 * 1024;
const minifiedLineWindowRadius = 64 * 1024;

const isEscapedAt = (text: string, index: number): boolean => {
    let backslashCount = 0;
    for (let i = index - 1; i >= 0 && text.charCodeAt(i) === 92; i--) {
        backslashCount++;
    }
    return backslashCount % 2 === 1;
};

/**
 * Single-pass left-to-right JSON lexical scan on one formatted line.
 * Accurately tracks string escapes and inline comments so numbers/punctuation
 * between adjacent strings (e.g. `"id": 123, "name": "ok"`) never match.
 */
export const findJsonStringRangeOnLine = (lineContent: string, targetIndex: number): JsonStringOffsets | null => {
    if (!Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex > lineContent.length) return null;

    for (let i = 0; i < lineContent.length; i++) {
        const ch = lineContent.charCodeAt(i);
        if (ch === 34) {
            const start = i;
            if (targetIndex < start) return null;

            let end = -1;
            for (i++; i < lineContent.length; i++) {
                const strCh = lineContent.charCodeAt(i);
                if (strCh === 92) {
                    i++;
                } else if (strCh === 34) {
                    end = i;
                    break;
                }
            }
            if (end === -1) return null;
            if (targetIndex <= end + 1) {
                return { offset: start, length: end - start + 1 };
            }
        } else if (ch === 47) {
            const next = lineContent.charCodeAt(i + 1);
            if (next === 47) break;
            if (next === 42) {
                const close = lineContent.indexOf('*/', i + 2);
                if (close === -1) break;
                i = close + 1;
            }
        }
    }

    return null;
};

const findLocalUnescapedStringInWindow = (windowText: string, localIndex: number): JsonStringOffsets | null => {
    if (localIndex < 0 || localIndex > windowText.length) return null;
    if (localIndex < windowText.length && windowText.charCodeAt(localIndex) === 34 && !isEscapedAt(windowText, localIndex)) {
        for (let i = localIndex + 1; i < windowText.length; i++) {
            if (windowText.charCodeAt(i) === 34 && !isEscapedAt(windowText, i)) {
                return { offset: localIndex, length: i - localIndex + 1 };
            }
        }
        for (let i = localIndex - 1; i >= 0; i--) {
            if (windowText.charCodeAt(i) === 34 && !isEscapedAt(windowText, i)) {
                return { offset: i, length: localIndex - i + 1 };
            }
        }
        return null;
    }

    let start = -1;
    for (let i = Math.min(localIndex, windowText.length - 1); i >= 0; i--) {
        if (windowText.charCodeAt(i) === 34 && !isEscapedAt(windowText, i)) {
            start = i;
            break;
        }
    }
    if (start === -1) return null;
    for (let i = start + 1; i < windowText.length; i++) {
        if (windowText.charCodeAt(i) === 34 && !isEscapedAt(windowText, i)) {
            if (localIndex <= i + 1) {
                return { offset: start, length: i - start + 1 };
            }
            break;
        }
    }
    return null;
};

/**
 * O(lineLength) zero-document-copy JSON string lookup for large models.
 * Avoids `model.getValue()` and whole-document `parseTree()`, bounding very long
 * minified lines with a local range read around the cursor.
 */
export const findJsonStringRangeOnModelLine = (
    model: monaco.editor.ITextModel,
    position: monaco.Position,
): JsonLineStringRange | null => {
    const lineNumber = position.lineNumber;
    if (lineNumber < 1 || lineNumber > model.getLineCount()) return null;

    const lineLength = model.getLineLength(lineNumber);
    if (lineLength <= 0) return null;

    const targetIndex = position.column - 1;
    if (targetIndex < 0 || targetIndex > lineLength) return null;

    if (lineLength <= maxSingleLineScanLength) {
        const match = findJsonStringRangeOnLine(model.getLineContent(lineNumber), targetIndex);
        if (!match) return null;
        return {
            startLineNumber: lineNumber,
            startColumn: match.offset + 1,
            endLineNumber: lineNumber,
            endColumn: match.offset + match.length + 1,
        };
    }

    const windowStartCol = Math.max(1, position.column - minifiedLineWindowRadius);
    const windowEndCol = Math.min(lineLength + 1, position.column + minifiedLineWindowRadius);
    const windowText = model.getValueInRange({
        startLineNumber: lineNumber,
        startColumn: windowStartCol,
        endLineNumber: lineNumber,
        endColumn: windowEndCol,
    });

    const match = windowStartCol === 1
        ? findJsonStringRangeOnLine(windowText, targetIndex)
        : findLocalUnescapedStringInWindow(windowText, position.column - windowStartCol);

    if (!match) return null;
    return {
        startLineNumber: lineNumber,
        startColumn: windowStartCol + match.offset,
        endLineNumber: lineNumber,
        endColumn: windowStartCol + match.offset + match.length,
    };
};

// Only opt into a prefix parse when a short, local line scan suggests a string.
// Without this gate, a double-click on a number near EOF would scan the document
// once here and again in the AST fallback. Long/minified lines stay on the
// original path. A false negative only skips the optimization, never the lookup.
const mayHitStringOnLine = (content: string, targetOffset: number): boolean => {
    const maxLinePrefix = 2048;
    let lineStart = targetOffset;
    while (lineStart > 0) {
        const previous = content.charCodeAt(lineStart - 1);
        if (previous === 10 || previous === 13) break;
        if (targetOffset - lineStart >= maxLinePrefix) return false;
        lineStart--;
    }

    let inString = false;
    let escaped = false;
    let atStringEnd = false;
    for (let offset = lineStart; offset < targetOffset; offset++) {
        const character = content.charCodeAt(offset);
        if (inString) {
            if (escaped) escaped = false;
            else if (character === 92) escaped = true;
            else if (character === 34) {
                inString = false;
                atStringEnd = offset + 1 === targetOffset;
            }
        } else if (character === 34) {
            inString = true;
        } else if (character === 47) {
            // Comment context is uncertain without parsing earlier lines.
            return false;
        }
    }
    return inString || atStringEnd || content.charCodeAt(targetOffset) === 34;
};

/**
 * A conservative fast path for the editor's primary UTF-16 offset. The visitor
 * uses the same parser/options as parseTree, without building a document tree.
 * A successful callback identifies the first string covering that offset,
 * including its right boundary, just like the existing depth-first AST search.
 * Later syntax errors cannot remove an already emitted string from that tree.
 *
 * A parse error, non-string token, or missed offset is deliberately inconclusive:
 * callers must retain the AST search, including its offset-minus-one retry.
 * Only the first 256 Ki UTF-16 units are eligible. Truncating the visitor input
 * also bounds scanning of a huge unterminated token/comment; a truncated token
 * is inconclusive and falls back. No document tree or prefix is cached.
 */
export const findJsonStringRangeByPrefix = (content: string, targetOffset: number): JsonStringOffsets | null => {
    if (!Number.isInteger(targetOffset) || targetOffset < 0 || targetOffset > content.length) return null;
    if (targetOffset > maxPrefixLength) return null;
    if (!mayHitStringOnLine(content, targetOffset)) return null;

    let matched: JsonStringOffsets | null = null;
    const stopAtOrBefore = (offset: number) => {
        if (targetOffset <= offset) throw stopVisit;
    };
    const onString = (_value: string, offset: number, length: number) => {
        if (targetOffset <= offset + length) {
            if (targetOffset >= offset && length >= 2) matched = { offset, length };
            throw stopVisit;
        }
    };

    try {
        visit(content.length > maxPrefixLength ? content.slice(0, maxPrefixLength) : content, {
            onObjectBegin: stopAtOrBefore,
            onArrayBegin: stopAtOrBefore,
            onObjectEnd: stopAtOrBefore,
            onArrayEnd: stopAtOrBefore,
            onObjectProperty: onString,
            onLiteralValue: (value, offset, length) => {
                if (typeof value === 'string') onString(value, offset, length);
                else stopAtOrBefore(offset + length);
            },
            onSeparator: (_separator, offset) => stopAtOrBefore(offset),
            onComment: (offset, length) => stopAtOrBefore(offset + length),
            onError: () => { throw stopVisit; },
        }, {
            allowTrailingComma: true,
            disallowComments: false,
            allowEmptyContent: true,
        });
    } catch (error) {
        if (error !== stopVisit) throw error;
    }

    return matched;
};
