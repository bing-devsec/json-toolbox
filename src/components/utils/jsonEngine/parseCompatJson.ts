import { defineOwnJsonProperty } from '../common';
import { flushUtf8HexByteRun, type HexEscapeToken } from '../convert/decode';

import { BARE_VALUE_KEYWORDS, createCompatSyntaxError, HEX_2_RE, HEX_4_RE, isAsciiDigitCode, isAsciiHexDigitCode, isHighSurrogateCode, isLowSurrogateCode, readBareWord, readIdentifierName, scanNumberOrSignedKeyword, skipWhitespaceAndComments } from './compatLex';
import { createHighPrecisionNumberWrapper } from './numberLiteral';
import { isLineTerminator } from './scanner';
import { ChunkedStringBuilder } from './stringBuilder';

interface CompatJsonParseOptions {
    encodingMode: boolean;
    preserveNumberLiterals: boolean;
    allocateEscapePlaceholder: (escapeSeq: string) => string;
}

type ContainerFrame =
    | { kind: 'array'; target: unknown[]; expectingElement: boolean }
    | { kind: 'object'; target: Record<string, unknown>; phase: 'keyOrEnd' | 'colon' | 'value' | 'commaOrEnd'; currentKey: string };

/**
 * 单遍迭代式 JSON / JSON5 兼容解析器。
 * 统一处理注释、换行、字符串转义/解码、高精度字面量与跨语言关键字，消除多遍文本预处理分歧与递归栈溢出。
 */
export const parseCompatJson = (input: string, options: CompatJsonParseOptions): unknown => {
    const len = input.length;
    const { encodingMode, preserveNumberLiterals, allocateEscapePlaceholder } = options;
    let pos = 0;

    const readQuotedString = (quoteChar: '"' | "'"): string => {
        const openQuotePos = pos;
        const quoteCode = quoteChar.charCodeAt(0);
        pos++;
        let firstPiece: string | null = null;
        let builder: ChunkedStringBuilder | null = null;
        const appendPiece = (piece: string): void => {
            if (!piece) return;
            if (builder) {
                builder.append(piece);
            } else if (firstPiece === null) {
                firstPiece = piece;
            } else {
                builder = new ChunkedStringBuilder();
                builder.append(firstPiece);
                builder.append(piece);
                firstPiece = null;
            }
        };

        const pendingBytes: HexEscapeToken[] = [];
        const flushPendingHexBytes = (): void => {
            flushUtf8HexByteRun(pendingBytes, appendPiece, (escapeSeq) => appendPiece(allocateEscapePlaceholder(escapeSeq)));
        };

        let spanStart = pos;
        while (pos < len) {
            const code = input.charCodeAt(pos);
            if (code === quoteCode) {
                if (pos > spanStart) {
                    flushPendingHexBytes();
                    appendPiece(input.slice(spanStart, pos));
                } else {
                    flushPendingHexBytes();
                }
                pos++;
                if (builder) return (builder as ChunkedStringBuilder).toString();
                return firstPiece ?? '';
            }
            if (code === 10 || code === 13) {
                throw createCompatSyntaxError(input, 'UNESCAPED_STRING_NEWLINE', pos);
            }
            if (code === 92) {
                if (pos > spanStart) {
                    flushPendingHexBytes();
                    appendPiece(input.slice(spanStart, pos));
                }
                if (pos + 1 >= len) throw createCompatSyntaxError(input, 'UNTERMINATED_STRING_ESCAPE', pos);
                const next = input[pos + 1]!;
                if (next === ' ' || next === '\t' || isLineTerminator(next)) {
                    let lookahead = pos + 1;
                    while (lookahead < len && (input[lookahead] === ' ' || input[lookahead] === '\t')) lookahead++;
                    const term = lookahead < len ? input[lookahead]! : '';
                    if (term && isLineTerminator(term)) {
                        // Line continuation keeps adjacent \xHH UTF-8 sequences intact across wrapped lines.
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
                            pendingBytes.push({ value: parseInt(hex2, 16), escape: escapeSeq });
                        } else {
                            appendPiece(allocateEscapePlaceholder(escapeSeq));
                        }
                        pos += 4;
                    } else {
                        flushPendingHexBytes();
                        let end = pos + 2;
                        while (end < len && input[end] !== quoteChar && isAsciiHexDigitCode(input.charCodeAt(end))) end++;
                        appendPiece(allocateEscapePlaceholder(input.slice(pos, end)));
                        pos = end;
                    }
                    spanStart = pos;
                    continue;
                }

                flushPendingHexBytes();
                switch (next) {
                    case '"':
                    case "'":
                    case '\\':
                    case '/':
                        appendPiece(next);
                        pos += 2;
                        break;
                    case 'b':
                        appendPiece('\b');
                        pos += 2;
                        break;
                    case 'f':
                        appendPiece('\f');
                        pos += 2;
                        break;
                    case 'n':
                        appendPiece('\n');
                        pos += 2;
                        break;
                    case 'r':
                        appendPiece('\r');
                        pos += 2;
                        break;
                    case 't':
                        appendPiece('\t');
                        pos += 2;
                        break;
                    case 'u': {
                        const hex4 = input.slice(pos + 2, pos + 6);
                        if (hex4.length === 4 && HEX_4_RE.test(hex4)) {
                            if (encodingMode) {
                                appendPiece(String.fromCharCode(parseInt(hex4, 16)));
                            } else {
                                appendPiece(allocateEscapePlaceholder(input.slice(pos, pos + 6)));
                            }
                            pos += 6;
                        } else {
                            let end = pos + 2;
                            let count = 0;
                            while (end < len && input[end] !== quoteChar && count < 4 && isAsciiHexDigitCode(input.charCodeAt(end))) {
                                end++;
                                count++;
                            }
                            appendPiece(allocateEscapePlaceholder(input.slice(pos, end)));
                            pos = end;
                        }
                        break;
                    }
                    default: {
                        // Non-standard escapes (including \0, \v, \q, \😀, \<TAB>) preserve surrogate pairs and literal backslash.
                        const nextCode = next.charCodeAt(0);
                        const hasSurrogatePair = isHighSurrogateCode(nextCode) && pos + 2 < len && isLowSurrogateCode(input.charCodeAt(pos + 2));
                        const escapedChar = hasSurrogatePair ? input.slice(pos + 1, pos + 3) : next;
                        appendPiece(allocateEscapePlaceholder('\\' + escapedChar));
                        pos += 1 + escapedChar.length;
                        break;
                    }
                }
                spanStart = pos;
                continue;
            }
            pos++;
        }
        throw createCompatSyntaxError(input, 'UNTERMINATED_STRING', openQuotePos);
    };

    const readNumberOrSignedKeyword = (): unknown => {
        const scanned = scanNumberOrSignedKeyword(input, pos);
        pos = scanned.end;
        if (scanned.kind === 'keyword') {
            if (scanned.keyword === 'Infinity') return Infinity;
            if (scanned.keyword === '-Infinity') return -Infinity;
            if (scanned.keyword === 'NaN') return NaN;
            return null;
        }
        if (scanned.kind === 'hex') {
            const numeric = Number(scanned.hexBody);
            if (preserveNumberLiterals && !Number.isSafeInteger(numeric)) {
                return createHighPrecisionNumberWrapper((scanned.sign < 0 ? '-' : '') + BigInt(scanned.hexBody).toString());
            }
            return scanned.sign < 0 ? -numeric : numeric;
        }
        const numeric = Number(scanned.literal);
        if (preserveNumberLiterals && (scanned.hasDot || scanned.hasExp || !Number.isSafeInteger(numeric))) {
            return createHighPrecisionNumberWrapper(scanned.literal);
        }
        return numeric;
    };

    const stack: ContainerFrame[] = [];
    let hasRoot = false;
    let rootValue: unknown = undefined;

    const attachValue = (value: unknown): void => {
        if (stack.length === 0) {
            rootValue = value;
            hasRoot = true;
            return;
        }
        const parent = stack[stack.length - 1]!;
        if (parent.kind === 'array') {
            parent.target.push(value);
            parent.expectingElement = false;
        } else {
            defineOwnJsonProperty(parent.target, parent.currentKey, value);
            parent.phase = 'commaOrEnd';
        }
    };

    const readAndPushOrAttachValue = (): void => {
        const ch = input[pos]!;
        if (ch === '{') {
            pos++;
            const obj: Record<string, unknown> = {};
            attachValue(obj);
            stack.push({ kind: 'object', target: obj, phase: 'keyOrEnd', currentKey: '' });
            return;
        }
        if (ch === '[') {
            pos++;
            const arr: unknown[] = [];
            attachValue(arr);
            stack.push({ kind: 'array', target: arr, expectingElement: true });
            return;
        }
        if (ch === '"' || ch === "'") {
            attachValue(readQuotedString(ch));
            return;
        }
        const code = ch.charCodeAt(0);
        if (code === 43 || code === 45 || code === 46 || isAsciiDigitCode(code)) {
            attachValue(readNumberOrSignedKeyword());
            return;
        }
        if (ch === 'n' || ch === 't' || ch === 'f' || ch === 'u' || ch === 'N' || ch === 'T' || ch === 'F' || ch === 'I' || ch === 'i') {
            const { word, end } = readBareWord(input, pos);
            pos = end;
            if (Object.hasOwn(BARE_VALUE_KEYWORDS, word)) {
                attachValue(BARE_VALUE_KEYWORDS[word]);
                return;
            }
            throw createCompatSyntaxError(input, 'UNKNOWN_KEYWORD', pos - word.length, word);
        }
        throw createCompatSyntaxError(input, 'UNEXPECTED_CHAR', pos, ch);
    };

    pos = skipWhitespaceAndComments(input, pos);
    if (pos >= len) throw createCompatSyntaxError(input, 'EMPTY_INPUT', pos);
    readAndPushOrAttachValue();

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
                    continue;
                }
                readAndPushOrAttachValue();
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
                continue;
            }
            if (ch === '"' || ch === "'") {
                top.currentKey = readQuotedString(ch);
            } else {
                const ident = readIdentifierName(input, pos);
                top.currentKey = ident.name;
                pos = ident.end;
            }
            top.phase = 'colon';
            continue;
        }

        if (top.phase === 'colon') {
            if (pos >= len || input[pos] !== ':') {
                throw createCompatSyntaxError(input, 'MISSING_OBJECT_COLON', pos, top.currentKey);
            }
            pos++;
            top.phase = 'value';
            continue;
        }

        if (top.phase === 'value') {
            if (pos >= len) throw createCompatSyntaxError(input, 'MISSING_OBJECT_VALUE', pos, top.currentKey);
            readAndPushOrAttachValue();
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
            continue;
        }
        throw createCompatSyntaxError(input, 'EXPECTED_OBJECT_SEPARATOR', pos, ch);
    }

    pos = skipWhitespaceAndComments(input, pos);
    if (pos < len || !hasRoot) {
        throw createCompatSyntaxError(input, 'TRAILING_CONTENT', pos, input[pos] ?? '');
    }

    return rootValue;
};
