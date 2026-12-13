import { flushUtf8HexByteRun, type HexEscapeToken } from '../convert/decode';

import { BARE_VALUE_KEYWORDS, createCompatSyntaxError, HEX_2_RE, HEX_4_RE, isAsciiDigitCode, isAsciiHexDigitCode, isHighSurrogateCode, isLowSurrogateCode, readBareWord, readIdentifierName, scanNumberOrSignedKeyword, skipWhitespaceAndComments } from './compatLex';
import { escapeJsonContent, formatDisplayEscapeSequence } from './formatter';
import { normalizeJsonNumberLiteral } from './numberLiteral';
import { isLineTerminator } from './scanner';
import { ChunkedStringBuilder } from './stringBuilder';
import type { JsonFormatterOptions } from './types';

type StreamFrame =
    | { kind: 'array'; expectingElement: boolean; count: number; indent: number; inlineBuffer: string[] | null }
    | { kind: 'object'; phase: 'keyOrEnd' | 'colon' | 'value' | 'commaOrEnd'; count: number; indent: number; seenKeys: Set<string>; lastArrayIndex: number; hasNonIndexKey: boolean };

const MAX_CACHED_INDENT_LEVEL = 128;

const parseArrayIndexKey = (key: string): number => {
    if (key === '0') return 0;
    if (key.length > 10 || key.charCodeAt(0) < 49 || key.charCodeAt(0) > 57) return -1;
    for (let i = 1; i < key.length; i++) {
        const code = key.charCodeAt(i);
        if (code < 48 || code > 57) return -1;
    }
    const value = Number(key);
    return value <= 0xfffffffe ? value : -1;
};

/**
 * 零 AST 流式格式化 / 压缩快路径（显式容器栈，仅 O(深度) 辅助内存）。
 * 值字符串直接流式写入输出构建器且复用单套缓冲区，遇重复键或 V8 数组下标重排时回退至 AST 保持语义完全一致。
 */
export const tryStreamFormatCompatJson = (input: string, options: JsonFormatterOptions, compressed: boolean = false): string | null => {
    const len = input.length;
    const encodingMode = options.encodingMode ?? false;
    const indentSize = options.indentSize;
    const arrayNewLine = options.arrayNewLine;
    const preserveNumberLiterals = options.preserveNumberLiterals;
    let pos = 0;

    const indentCache: string[] = [''];
    const getIndent = (level: number): string => {
        if (level >= MAX_CACHED_INDENT_LEVEL) return ' '.repeat(level * indentSize);
        if (indentCache[level] === undefined) indentCache[level] = ' '.repeat(level * indentSize);
        return indentCache[level]!;
    };

    const out = new ChunkedStringBuilder();
    const sharedPendingBytes: HexEscapeToken[] = [];
    const scratchRawParts: string[] = [];
    const scratchBufferParts: string[] = [];

    const scanCleanDoubleQuotedEnd = (contentStart: number): number => {
        let fastEnd = contentStart;
        while (fastEnd < len) {
            const code = input.charCodeAt(fastEnd);
            if (code === 34) return fastEnd;
            if (code === 92 || code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f) || (code >= 0xd800 && code <= 0xdfff)) {
                return -fastEnd - 1;
            }
            fastEnd++;
        }
        return -len - 1;
    };

    const writePiece = (target: string[] | null, piece: string): void => {
        if (!piece) return;
        if (target !== null) target.push(piece);
        else out.append(piece);
    };

    const streamQuotedInner = (quoteChar: '"' | "'", resumePos: number, target: string[] | null): void => {
        const openQuotePos = pos - 1;
        const quoteCode = quoteChar.charCodeAt(0);
        let rawFirst: string | null = null;
        let hasRawParts = false;
        scratchRawParts.length = 0;
        sharedPendingBytes.length = 0;

        const appendRaw = (piece: string): void => {
            if (!piece) return;
            if (hasRawParts) {
                scratchRawParts.push(piece);
            } else if (rawFirst === null) {
                rawFirst = piece;
            } else {
                scratchRawParts.push(rawFirst, piece);
                rawFirst = null;
                hasRawParts = true;
            }
        };
        const flushRaw = (): void => {
            if (hasRawParts) {
                writePiece(target, escapeJsonContent(scratchRawParts.join('')));
                scratchRawParts.length = 0;
                hasRawParts = false;
            } else if (rawFirst !== null) {
                writePiece(target, escapeJsonContent(rawFirst));
                rawFirst = null;
            }
        };
        const emitPreserved = (escapeSeq: string): void => {
            flushRaw();
            writePiece(target, formatDisplayEscapeSequence(escapeSeq));
        };
        const flushBytes = (): void => {
            if (sharedPendingBytes.length > 0) flushUtf8HexByteRun(sharedPendingBytes, appendRaw, emitPreserved);
        };

        pos = resumePos;
        let spanStart = resumePos;
        while (pos < len) {
            const code = input.charCodeAt(pos);
            if (code === quoteCode) {
                if (sharedPendingBytes.length > 0) flushBytes();
                if (pos > spanStart) appendRaw(input.slice(spanStart, pos));
                flushRaw();
                pos++;
                return;
            }
            if (code === 10 || code === 13) {
                scratchRawParts.length = 0;
                sharedPendingBytes.length = 0;
                throw createCompatSyntaxError(input, 'UNESCAPED_STRING_NEWLINE', pos);
            }
            if (code === 92) {
                if (pos > spanStart) {
                    if (sharedPendingBytes.length > 0) flushBytes();
                    appendRaw(input.slice(spanStart, pos));
                }
                if (pos + 1 >= len) {
                    scratchRawParts.length = 0;
                    sharedPendingBytes.length = 0;
                    throw createCompatSyntaxError(input, 'UNTERMINATED_STRING_ESCAPE', pos);
                }
                const next = input[pos + 1]!;
                if (next === ' ' || next === '\t' || isLineTerminator(next)) {
                    let lookahead = pos + 1;
                    while (lookahead < len && (input[lookahead] === ' ' || input[lookahead] === '\t')) lookahead++;
                    const term = lookahead < len ? input[lookahead]! : '';
                    if (term && isLineTerminator(term)) {
                        pos = lookahead + (term === '\r' && input[lookahead + 1] === '\n' ? 2 : 1);
                        spanStart = pos;
                        continue;
                    }
                }
                if (next === 'x') {
                    const hex2 = input.slice(pos + 2, pos + 4);
                    if (hex2.length === 2 && HEX_2_RE.test(hex2)) {
                        const escapeSeq = input.slice(pos, pos + 4);
                        if (encodingMode) {
                            sharedPendingBytes.push({ value: parseInt(hex2, 16), escape: escapeSeq });
                        } else {
                            emitPreserved(escapeSeq);
                        }
                        pos += 4;
                    } else {
                        if (sharedPendingBytes.length > 0) flushBytes();
                        let end = pos + 2;
                        while (end < len && input[end] !== quoteChar && isAsciiHexDigitCode(input.charCodeAt(end))) end++;
                        emitPreserved(input.slice(pos, end));
                        pos = end;
                    }
                    spanStart = pos;
                    continue;
                }

                if (sharedPendingBytes.length > 0) flushBytes();
                switch (next) {
                    case '"':
                    case "'":
                    case '\\':
                    case '/':
                        appendRaw(next);
                        pos += 2;
                        break;
                    case 'b':
                        appendRaw('\b');
                        pos += 2;
                        break;
                    case 'f':
                        appendRaw('\f');
                        pos += 2;
                        break;
                    case 'n':
                        appendRaw('\n');
                        pos += 2;
                        break;
                    case 'r':
                        appendRaw('\r');
                        pos += 2;
                        break;
                    case 't':
                        appendRaw('\t');
                        pos += 2;
                        break;
                    case 'u': {
                        const hex4 = input.slice(pos + 2, pos + 6);
                        if (hex4.length === 4 && HEX_4_RE.test(hex4)) {
                            if (encodingMode) {
                                appendRaw(String.fromCharCode(parseInt(hex4, 16)));
                            } else {
                                emitPreserved(input.slice(pos, pos + 6));
                            }
                            pos += 6;
                        } else {
                            let end = pos + 2;
                            let count = 0;
                            while (end < len && input[end] !== quoteChar && count < 4 && isAsciiHexDigitCode(input.charCodeAt(end))) {
                                end++;
                                count++;
                            }
                            emitPreserved(input.slice(pos, end));
                            pos = end;
                        }
                        break;
                    }
                    default: {
                        const nextCode = next.charCodeAt(0);
                        const hasSurrogatePair = isHighSurrogateCode(nextCode) && pos + 2 < len && isLowSurrogateCode(input.charCodeAt(pos + 2));
                        const escapedChar = hasSurrogatePair ? input.slice(pos + 1, pos + 3) : next;
                        emitPreserved('\\' + escapedChar);
                        pos += 1 + escapedChar.length;
                        break;
                    }
                }
                spanStart = pos;
                continue;
            }
            pos++;
        }
        scratchRawParts.length = 0;
        sharedPendingBytes.length = 0;
        throw createCompatSyntaxError(input, 'UNTERMINATED_STRING', openQuotePos);
    };

    const readQuotedKeyInner = (quoteChar: '"' | "'"): string => {
        const contentStart = pos + 1;
        pos = contentStart;
        if (quoteChar === '"') {
            const scanResult = scanCleanDoubleQuotedEnd(contentStart);
            if (scanResult >= 0) {
                pos = scanResult + 1;
                return input.slice(contentStart, scanResult);
            }
            const cleanStop = -scanResult - 1;
            scratchBufferParts.length = 0;
            if (cleanStop > contentStart) scratchBufferParts.push(input.slice(contentStart, cleanStop));
            streamQuotedInner(quoteChar, cleanStop, scratchBufferParts);
            const result = scratchBufferParts.length === 1 ? scratchBufferParts[0]! : scratchBufferParts.join('');
            scratchBufferParts.length = 0;
            return result;
        }
        scratchBufferParts.length = 0;
        streamQuotedInner(quoteChar, contentStart, scratchBufferParts);
        const result = scratchBufferParts.length === 1 ? scratchBufferParts[0]! : scratchBufferParts.join('');
        scratchBufferParts.length = 0;
        return result;
    };

    const formatNumberOrKeyword = (): string => {
        const scanned = scanNumberOrSignedKeyword(input, pos);
        pos = scanned.end;
        if (scanned.kind === 'keyword') return 'null';
        if (scanned.kind === 'hex') {
            const numeric = Number(scanned.hexBody);
            if (preserveNumberLiterals && !Number.isSafeInteger(numeric)) {
                return (scanned.sign < 0 ? '-' : '') + BigInt(scanned.hexBody).toString();
            }
            const value = scanned.sign < 0 ? -numeric : numeric;
            if (!Number.isFinite(value)) return 'null';
            return Object.is(value, -0) ? '-0' : value.toString();
        }
        const numeric = Number(scanned.literal);
        if (preserveNumberLiterals && (scanned.hasDot || scanned.hasExp || !Number.isSafeInteger(numeric))) {
            const normalized = normalizeJsonNumberLiteral(scanned.literal);
            if (normalized !== null) return normalized;
        }
        if (!Number.isFinite(numeric)) return 'null';
        return Object.is(numeric, -0) ? '-0' : numeric.toString();
    };

    const formatBareKeyword = (): string => {
        const { word, end } = readBareWord(input, pos);
        pos = end;
        if (!Object.hasOwn(BARE_VALUE_KEYWORDS, word)) {
            throw createCompatSyntaxError(input, 'UNKNOWN_KEYWORD', pos - word.length, word);
        }
        const value = BARE_VALUE_KEYWORDS[word];
        if (value === true) return 'true';
        if (value === false) return 'false';
        return 'null';
    };

    const stack: StreamFrame[] = [];
    const seenKeySetPool: Set<string>[] = [];
    const releaseObjectFrame = (frame: Extract<StreamFrame, { kind: 'object' }>): void => {
        frame.seenKeys.clear();
        seenKeySetPool.push(frame.seenKeys);
    };
    let hasRoot = false;

    const flushInlineArrayToMultiLine = (arrayFrame: Extract<StreamFrame, { kind: 'array' }>): void => {
        if (arrayFrame.inlineBuffer === null) return;
        out.append('[\n');
        const childIndent = getIndent(arrayFrame.indent + 1);
        for (let k = 0; k < arrayFrame.inlineBuffer.length; k++) {
            if (k > 0) out.append(',\n');
            out.append(childIndent);
            out.append(arrayFrame.inlineBuffer[k]!);
        }
        arrayFrame.count = arrayFrame.inlineBuffer.length;
        arrayFrame.inlineBuffer = null;
    };

    const emitValuePrefixInParent = (isContainer: boolean): { childIndent: number } => {
        if (stack.length === 0) return { childIndent: 0 };
        const parent = stack[stack.length - 1]!;
        if (parent.kind === 'array') {
            if (isContainer) flushInlineArrayToMultiLine(parent);
            if (parent.inlineBuffer === null) {
                if (parent.count > 0) out.append(compressed ? ',' : ',\n');
                if (!compressed) out.append(getIndent(parent.indent + 1));
                parent.count++;
            }
            parent.expectingElement = false;
            return { childIndent: compressed ? 0 : parent.indent + 1 };
        }
        parent.phase = 'commaOrEnd';
        return { childIndent: compressed ? 0 : parent.indent + 1 };
    };

    const emitScalarToken = (tokenText: string): void => {
        if (stack.length === 0) {
            out.append(tokenText);
            hasRoot = true;
            return;
        }
        const parent = stack[stack.length - 1]!;
        if (parent.kind === 'array') {
            if (parent.inlineBuffer !== null) {
                parent.inlineBuffer.push(tokenText);
                parent.count++;
            } else {
                if (parent.count > 0) out.append(compressed ? ',' : ',\n');
                if (!compressed) out.append(getIndent(parent.indent + 1));
                out.append(tokenText);
                parent.count++;
            }
            parent.expectingElement = false;
        } else {
            out.append(tokenText);
            parent.phase = 'commaOrEnd';
        }
    };

    const emitQuotedValueScalar = (quoteChar: '"' | "'"): void => {
        const openQuotePos = pos;
        const contentStart = openQuotePos + 1;
        pos = contentStart;
        const parent = stack.length > 0 ? stack[stack.length - 1]! : null;
        const bufferedInline = parent !== null && parent.kind === 'array' && parent.inlineBuffer !== null;

        if (quoteChar === '"') {
            const scanResult = scanCleanDoubleQuotedEnd(contentStart);
            if (scanResult >= 0) {
                pos = scanResult + 1;
                emitScalarToken(input.slice(openQuotePos, scanResult + 1));
                return;
            }
            const cleanStop = -scanResult - 1;
            if (bufferedInline) {
                scratchBufferParts.length = 0;
                scratchBufferParts.push('"');
                if (cleanStop > contentStart) scratchBufferParts.push(input.slice(contentStart, cleanStop));
                streamQuotedInner(quoteChar, cleanStop, scratchBufferParts);
                scratchBufferParts.push('"');
                const quotedToken = scratchBufferParts.join('');
                scratchBufferParts.length = 0;
                emitScalarToken(quotedToken);
                return;
            }
            emitValuePrefixInParent(false);
            hasRoot = true;
            out.append('"');
            if (cleanStop > contentStart) out.append(input.slice(contentStart, cleanStop));
            streamQuotedInner(quoteChar, cleanStop, null);
            out.append('"');
            return;
        }

        if (bufferedInline) {
            scratchBufferParts.length = 0;
            scratchBufferParts.push('"');
            streamQuotedInner(quoteChar, contentStart, scratchBufferParts);
            scratchBufferParts.push('"');
            const quotedToken = scratchBufferParts.join('');
            scratchBufferParts.length = 0;
            emitScalarToken(quotedToken);
            return;
        }
        emitValuePrefixInParent(false);
        hasRoot = true;
        out.append('"');
        streamQuotedInner(quoteChar, contentStart, null);
        out.append('"');
    };

    const readNextValue = (): void => {
        const ch = input[pos]!;
        if (ch === '{') {
            const nextPos = skipWhitespaceAndComments(input, pos + 1);
            if (nextPos < len && input[nextPos] === '}') {
                pos = nextPos + 1;
                emitValuePrefixInParent(true);
                out.append('{}');
                hasRoot = true;
                return;
            }
            const { childIndent } = emitValuePrefixInParent(true);
            pos++;
            out.append(compressed ? '{' : '{\n');
            hasRoot = true;
            stack.push({
                kind: 'object',
                phase: 'keyOrEnd',
                count: 0,
                indent: childIndent,
                seenKeys: seenKeySetPool.pop() ?? new Set<string>(),
                lastArrayIndex: -1,
                hasNonIndexKey: false,
            });
            return;
        }
        if (ch === '[') {
            const nextPos = skipWhitespaceAndComments(input, pos + 1);
            if (nextPos < len && input[nextPos] === ']') {
                pos = nextPos + 1;
                emitValuePrefixInParent(true);
                out.append('[]');
                hasRoot = true;
                return;
            }
            const { childIndent } = emitValuePrefixInParent(true);
            pos++;
            hasRoot = true;
            if (compressed) {
                out.append('[');
                stack.push({ kind: 'array', expectingElement: true, count: 0, indent: 0, inlineBuffer: null });
            } else if (!arrayNewLine) {
                stack.push({ kind: 'array', expectingElement: true, count: 0, indent: childIndent, inlineBuffer: [] });
            } else {
                out.append('[\n');
                stack.push({ kind: 'array', expectingElement: true, count: 0, indent: childIndent, inlineBuffer: null });
            }
            return;
        }
        if (ch === '"' || ch === "'") {
            emitQuotedValueScalar(ch);
            return;
        }
        const code = ch.charCodeAt(0);
        if (code === 43 || code === 45 || code === 46 || isAsciiDigitCode(code)) {
            emitScalarToken(formatNumberOrKeyword());
            return;
        }
        if (ch === 'n' || ch === 't' || ch === 'f' || ch === 'u' || ch === 'N' || ch === 'T' || ch === 'F' || ch === 'I' || ch === 'i') {
            emitScalarToken(formatBareKeyword());
            return;
        }
        throw createCompatSyntaxError(input, 'UNEXPECTED_CHAR', pos, ch);
    };

    pos = skipWhitespaceAndComments(input, pos);
    if (pos >= len) throw createCompatSyntaxError(input, 'EMPTY_INPUT', pos);
    readNextValue();

    while (stack.length > 0) {
        const top = stack[stack.length - 1]!;
        pos = skipWhitespaceAndComments(input, pos);

        if (top.kind === 'array') {
            if (pos >= len) throw createCompatSyntaxError(input, 'UNTERMINATED_ARRAY', pos);
            const ch = input[pos]!;
            if (top.expectingElement) {
                if (ch === ']') {
                    pos++;
                    stack.pop();
                    if (top.inlineBuffer !== null) {
                        out.append('[' + top.inlineBuffer.join(', ') + ']');
                    } else if (compressed) {
                        out.append(']');
                    } else {
                        out.append('\n' + getIndent(top.indent) + ']');
                    }
                    continue;
                }
                readNextValue();
                continue;
            }
            if (ch === ',') {
                pos++;
                top.expectingElement = true;
                continue;
            }
            if (ch === ']') {
                pos++;
                stack.pop();
                if (top.inlineBuffer !== null) {
                    out.append('[' + top.inlineBuffer.join(', ') + ']');
                } else if (compressed) {
                    out.append(']');
                } else {
                    out.append('\n' + getIndent(top.indent) + ']');
                }
                continue;
            }
            throw createCompatSyntaxError(input, 'EXPECTED_ARRAY_SEPARATOR', pos, ch);
        }

        if (top.phase === 'keyOrEnd') {
            if (pos >= len) throw createCompatSyntaxError(input, 'UNTERMINATED_OBJECT', pos);
            const ch = input[pos]!;
            if (ch === '}') {
                pos++;
                stack.pop();
                releaseObjectFrame(top);
                out.append(compressed ? '}' : '\n' + getIndent(top.indent) + '}');
                continue;
            }
            let innerKey: string;
            if (ch === '"' || ch === "'") {
                innerKey = readQuotedKeyInner(ch);
            } else {
                const ident = readIdentifierName(input, pos);
                pos = ident.end;
                innerKey = escapeJsonContent(ident.name);
            }
            if (top.seenKeys.has(innerKey)) return null;
            top.seenKeys.add(innerKey);
            const arrIdx = parseArrayIndexKey(innerKey);
            if (arrIdx >= 0) {
                if (top.hasNonIndexKey || arrIdx <= top.lastArrayIndex) return null;
                top.lastArrayIndex = arrIdx;
            } else {
                top.hasNonIndexKey = true;
            }

            if (top.count > 0) out.append(compressed ? ',' : ',\n');
            if (!compressed) out.append(getIndent(top.indent + 1));
            out.append('"');
            out.append(innerKey);
            out.append(compressed ? '":' : '": ');
            top.count++;
            top.phase = 'colon';
            continue;
        }

        if (top.phase === 'colon') {
            if (pos >= len || input[pos] !== ':') {
                throw createCompatSyntaxError(input, 'MISSING_OBJECT_COLON', pos);
            }
            pos++;
            top.phase = 'value';
            continue;
        }

        if (top.phase === 'value') {
            if (pos >= len) throw createCompatSyntaxError(input, 'MISSING_OBJECT_VALUE', pos);
            readNextValue();
            continue;
        }

        if (pos >= len) throw createCompatSyntaxError(input, 'UNTERMINATED_OBJECT', pos);
        const ch = input[pos]!;
        if (ch === ',') {
            pos++;
            top.phase = 'keyOrEnd';
            continue;
        }
        if (ch === '}') {
            pos++;
            stack.pop();
            releaseObjectFrame(top);
            out.append(compressed ? '}' : '\n' + getIndent(top.indent) + '}');
            continue;
        }
        throw createCompatSyntaxError(input, 'EXPECTED_OBJECT_SEPARATOR', pos, ch);
    }

    pos = skipWhitespaceAndComments(input, pos);
    if (pos < len || !hasRoot) {
        throw createCompatSyntaxError(input, 'TRAILING_CONTENT', pos, input[pos] ?? '');
    }

    return out.toString();
};
