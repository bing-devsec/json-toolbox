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
const chunkScanSize = 256 * 1024;

type LinePrefixScanResult =
    | { status: 'found'; offset: number; length: number }
    | { status: 'unterminated'; startOffset: number }
    | { status: 'none' };

const scanLinePrefixForString = (lineContent: string, targetIndex: number): LinePrefixScanResult => {
    if (!Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex > lineContent.length) {
        return { status: 'none' };
    }

    for (let i = 0; i < lineContent.length; i++) {
        const ch = lineContent.charCodeAt(i);
        if (ch === 34) {
            const start = i;
            if (targetIndex < start) return { status: 'none' };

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
            if (end === -1) return { status: 'unterminated', startOffset: start };
            if (targetIndex <= end + 1) {
                return { status: 'found', offset: start, length: end - start + 1 };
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

    return { status: 'none' };
};

/**
 * Single-pass left-to-right JSON lexical scan on one formatted line.
 * Accurately tracks string escapes and inline comments so numbers/punctuation
 * between adjacent strings (e.g. `"id": 123, "name": "ok"`) never match.
 */
export const findJsonStringRangeOnLine = (lineContent: string, targetIndex: number): JsonStringOffsets | null => {
    const result = scanLinePrefixForString(lineContent, targetIndex);
    return result.status === 'found' ? { offset: result.offset, length: result.length } : null;
};

const isEscapedInChunk = (model: monaco.editor.ITextModel, lineNumber: number, chunkStartCol: number, chunk: string, index: number): boolean => {
    let backslashCount = 0;
    let i = index - 1;
    for (; i >= 0 && chunk.charCodeAt(i) === 92; i--) {
        backslashCount++;
    }
    if (i < 0 && chunkStartCol > 1) {
        let cursorCol = chunkStartCol;
        let lookback = 64;
        while (cursorCol > 1) {
            const startCol = Math.max(1, cursorCol - lookback);
            const slice = model.getValueInRange({
                startLineNumber: lineNumber,
                startColumn: startCol,
                endLineNumber: lineNumber,
                endColumn: cursorCol,
            });
            let j = slice.length - 1;
            for (; j >= 0 && slice.charCodeAt(j) === 92; j--) {
                backslashCount++;
            }
            if (j >= 0 || startCol === 1) break;
            cursorCol = startCol;
            lookback = Math.min(chunkScanSize, lookback * 4);
        }
    }
    return backslashCount % 2 === 1;
};

const findUnescapedQuoteInChunkLeft = (model: monaco.editor.ITextModel, lineNumber: number, chunkStartCol: number, chunk: string, fromIndex: number): number => {
    let cursor = fromIndex;
    while (cursor >= 0) {
        const idx = chunk.lastIndexOf('"', cursor);
        if (idx === -1) return -1;
        if (!isEscapedInChunk(model, lineNumber, chunkStartCol, chunk, idx)) {
            return chunkStartCol + idx;
        }
        cursor = idx - 1;
    }
    return -1;
};

const findUnescapedQuoteInChunkRight = (model: monaco.editor.ITextModel, lineNumber: number, chunkStartCol: number, chunk: string, fromIndex: number): number => {
    let cursor = Math.max(0, fromIndex);
    while (cursor < chunk.length) {
        const idx = chunk.indexOf('"', cursor);
        if (idx === -1) return -1;
        if (!isEscapedInChunk(model, lineNumber, chunkStartCol, chunk, idx)) {
            return chunkStartCol + idx;
        }
        cursor = idx + 1;
    }
    return -1;
};

const findUnescapedQuoteLeft = (model: monaco.editor.ITextModel, lineNumber: number, fromCol: number): number => {
    let endColExclusive = fromCol + 1;
    while (endColExclusive > 1) {
        const startCol = Math.max(1, endColExclusive - chunkScanSize);
        const chunk = model.getValueInRange({
            startLineNumber: lineNumber,
            startColumn: startCol,
            endLineNumber: lineNumber,
            endColumn: endColExclusive,
        });
        if (!chunk) return -1;
        const hitCol = findUnescapedQuoteInChunkLeft(model, lineNumber, startCol, chunk, chunk.length - 1);
        if (hitCol !== -1) return hitCol;
        endColExclusive = startCol;
    }
    return -1;
};

const findUnescapedQuoteRight = (model: monaco.editor.ITextModel, lineNumber: number, fromCol: number, lineLength: number): number => {
    let startCol = fromCol;
    while (startCol <= lineLength) {
        const endColExclusive = Math.min(lineLength + 1, startCol + chunkScanSize);
        const chunk = model.getValueInRange({
            startLineNumber: lineNumber,
            startColumn: startCol,
            endLineNumber: lineNumber,
            endColumn: endColExclusive,
        });
        if (!chunk) return -1;
        const hitCol = findUnescapedQuoteInChunkRight(model, lineNumber, startCol, chunk, 0);
        if (hitCol !== -1) return hitCol;
        startCol = endColExclusive;
    }
    return -1;
};

/**
 * O(lineLength) zero-document-copy JSON string lookup for large models.
 * Avoids `model.getValue()` and whole-document `parseTree()`, serving short
 * strings on minified lines from a `±64 KiB` window while chunk-expanding
 * outward when a single string spans megabytes.
 */
export const findJsonStringRangeOnModelLine = (model: monaco.editor.ITextModel, position: monaco.Position): JsonLineStringRange | null => {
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

    if (windowStartCol === 1) {
        const result = scanLinePrefixForString(windowText, targetIndex);
        if (result.status === 'found') {
            return {
                startLineNumber: lineNumber,
                startColumn: 1 + result.offset,
                endLineNumber: lineNumber,
                endColumn: 1 + result.offset + result.length,
            };
        }
        if (result.status === 'none') return null;
        const endQuoteCol = findUnescapedQuoteRight(model, lineNumber, windowEndCol, lineLength);
        if (endQuoteCol === -1) return null;
        return {
            startLineNumber: lineNumber,
            startColumn: 1 + result.startOffset,
            endLineNumber: lineNumber,
            endColumn: endQuoteCol + 1,
        };
    }

    const localIndex = position.column - windowStartCol;
    if (
        localIndex < windowText.length
        && windowText.charCodeAt(localIndex) === 34
        && !isEscapedInChunk(model, lineNumber, windowStartCol, windowText, localIndex)
    ) {
        let rightQuoteCol = findUnescapedQuoteInChunkRight(model, lineNumber, windowStartCol, windowText, localIndex + 1);
        if (rightQuoteCol === -1) rightQuoteCol = findUnescapedQuoteRight(model, lineNumber, windowEndCol, lineLength);
        if (rightQuoteCol !== -1) {
            return {
                startLineNumber: lineNumber,
                startColumn: position.column,
                endLineNumber: lineNumber,
                endColumn: rightQuoteCol + 1,
            };
        }

        let leftQuoteCol = findUnescapedQuoteInChunkLeft(model, lineNumber, windowStartCol, windowText, localIndex - 1);
        if (leftQuoteCol === -1) leftQuoteCol = findUnescapedQuoteLeft(model, lineNumber, windowStartCol - 1);
        if (leftQuoteCol !== -1) {
            return {
                startLineNumber: lineNumber,
                startColumn: leftQuoteCol,
                endLineNumber: lineNumber,
                endColumn: position.column + 1,
            };
        }
        return null;
    }

    let leftQuoteCol = findUnescapedQuoteInChunkLeft(
        model,
        lineNumber,
        windowStartCol,
        windowText,
        Math.min(localIndex, windowText.length - 1),
    );
    if (leftQuoteCol === -1) leftQuoteCol = findUnescapedQuoteLeft(model, lineNumber, windowStartCol - 1);
    if (leftQuoteCol === -1) return null;

    let rightQuoteCol = findUnescapedQuoteInChunkRight(
        model,
        lineNumber,
        windowStartCol,
        windowText,
        Math.max(0, localIndex),
    );
    if (rightQuoteCol === -1) rightQuoteCol = findUnescapedQuoteRight(model, lineNumber, windowEndCol, lineLength);

    if (rightQuoteCol !== -1 && position.column <= rightQuoteCol + 1) {
        return {
            startLineNumber: lineNumber,
            startColumn: leftQuoteCol,
            endLineNumber: lineNumber,
            endColumn: rightQuoteCol + 1,
        };
    }

    if (rightQuoteCol === -1 && position.column === leftQuoteCol + 1) {
        let openingQuoteCol = -1;
        if (leftQuoteCol - 1 >= windowStartCol) {
            openingQuoteCol = findUnescapedQuoteInChunkLeft(
                model,
                lineNumber,
                windowStartCol,
                windowText,
                leftQuoteCol - 1 - windowStartCol,
            );
        }
        if (openingQuoteCol === -1) {
            openingQuoteCol = findUnescapedQuoteLeft(model, lineNumber, Math.min(leftQuoteCol - 1, windowStartCol - 1));
        }
        if (openingQuoteCol !== -1) {
            return {
                startLineNumber: lineNumber,
                startColumn: openingQuoteCol,
                endLineNumber: lineNumber,
                endColumn: leftQuoteCol + 1,
            };
        }
    }

    return null;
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
