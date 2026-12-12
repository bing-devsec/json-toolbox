import { formatJsonParseErrorMessage } from './parseErrorMessages';
import { isLineTerminator } from './scanner';
import { JsonInputParseError, type JsonParseErrorCode, type JsonParseErrorLocation } from './types';

type ScannedNumberToken =
    | { kind: 'keyword'; keyword: 'Infinity' | '-Infinity' | 'NaN' | 'null'; end: number }
    | { kind: 'hex'; sign: 1 | -1; hexBody: string; end: number }
    | { kind: 'decimal'; literal: string; hasDot: boolean; hasExp: boolean; end: number };

const ID_START_RE = /^[\p{L}\p{Nl}$_]$/u;
const ID_CONTINUE_RE = /^[\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}$\u200C\u200D_]$/u;
const NON_ASCII_SPACE_RE = /^\s$/;

export const HEX_4_RE = /^[0-9a-fA-F]{4}$/;
export const HEX_2_RE = /^[0-9a-fA-F]{2}$/;

export const BARE_VALUE_KEYWORDS: Readonly<Record<string, unknown>> = {
    null: null,
    undefined: null,
    None: null,
    nil: null,
    NULL: null,
    nullptr: null,
    inf: null,
    Inf: null,
    nan: null,
    true: true,
    True: true,
    TRUE: true,
    false: false,
    False: false,
    FALSE: false,
    Infinity: Infinity,
    NaN: NaN,
};

export const isAsciiDigitCode = (code: number): boolean => code >= 48 && code <= 57;
export const isAsciiHexDigitCode = (code: number): boolean => (code >= 48 && code <= 57) || (code >= 65 && code <= 70) || (code >= 97 && code <= 102);
export const isHighSurrogateCode = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
export const isLowSurrogateCode = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

const isAsciiWhitespaceCode = (code: number): boolean => code === 32 || code === 9 || code === 10 || code === 13 || code === 11 || code === 12;

const isIdStartChar = (ch: string): boolean => {
    const code = ch.charCodeAt(0);
    if (code < 0x80) return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 36 || code === 95;
    return ID_START_RE.test(ch);
};

const isIdContinueChar = (ch: string): boolean => {
    const code = ch.charCodeAt(0);
    if (code < 0x80) return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 36 || code === 95;
    return ID_CONTINUE_RE.test(ch);
};

/** 仅在出错路径惰性扫描换行计算 1-based 行号与列号，成功路径零开销。 */
const computeLineColumn = (input: string, offset: number): JsonParseErrorLocation => {
    const limit = Math.max(0, Math.min(offset, input.length));
    let lineNumber = 1;
    let lineStart = 0;
    for (let i = 0; i < limit; i++) {
        const code = input.charCodeAt(i);
        if (code === 13) {
            if (i + 1 < limit && input.charCodeAt(i + 1) === 10) i++;
            lineNumber++;
            lineStart = i + 1;
        } else if (code === 10 || code === 0x2028 || code === 0x2029) {
            lineNumber++;
            lineStart = i + 1;
        }
    }
    return { lineNumber, columnNumber: limit - lineStart + 1, offset: limit };
};

export const createCompatSyntaxError = (input: string, code: JsonParseErrorCode, offset: number, token?: string): JsonInputParseError => {
    const loc = computeLineColumn(input, offset);
    const detail = token === undefined ? { code } : { code, token };
    const message = formatJsonParseErrorMessage({ parseCode: code, parseToken: token, lineNumber: loc.lineNumber, columnNumber: loc.columnNumber }, 'zh');
    return new JsonInputParseError(message, loc, detail);
};

export const skipWhitespaceAndComments = (input: string, start: number): number => {
    const len = input.length;
    let pos = start;
    while (pos < len) {
        const code = input.charCodeAt(pos);
        if (code < 0x80) {
            if (isAsciiWhitespaceCode(code)) {
                pos++;
                continue;
            }
            if (code === 47) {
                const nextCode = pos + 1 < len ? input.charCodeAt(pos + 1) : -1;
                if (nextCode === 47) {
                    pos += 2;
                    while (pos < len && !isLineTerminator(input[pos]!)) pos++;
                    continue;
                }
                if (nextCode === 42) {
                    const closeIndex = input.indexOf('*/', pos + 2);
                    if (closeIndex === -1) throw createCompatSyntaxError(input, 'UNTERMINATED_BLOCK_COMMENT', pos);
                    pos = closeIndex + 2;
                    continue;
                }
                break;
            }
            if (code === 35) {
                pos++;
                while (pos < len && !isLineTerminator(input[pos]!)) pos++;
                continue;
            }
            break;
        }
        if (NON_ASCII_SPACE_RE.test(input[pos]!)) {
            pos++;
            continue;
        }
        break;
    }
    return pos;
};

export const readIdentifierName = (input: string, start: number): { name: string; end: number } => {
    const len = input.length;
    let pos = start;
    let out = '';
    let first = true;
    while (pos < len) {
        const ch = input[pos]!;
        if (ch === '\\') {
            if (pos + 1 >= len || input[pos + 1] !== 'u') throw createCompatSyntaxError(input, 'INVALID_IDENTIFIER_ESCAPE', pos);
            pos += 2;
            if (pos + 4 > len) throw createCompatSyntaxError(input, 'INCOMPLETE_IDENTIFIER_UNICODE_ESCAPE', pos);
            const hex = input.slice(pos, pos + 4);
            if (!HEX_4_RE.test(hex)) throw createCompatSyntaxError(input, 'INVALID_IDENTIFIER_UNICODE_ESCAPE', pos, hex);
            pos += 4;
            const decoded = String.fromCharCode(parseInt(hex, 16));
            if (first ? !isIdStartChar(decoded) : !isIdContinueChar(decoded)) {
                throw createCompatSyntaxError(input, 'INVALID_IDENTIFIER_CHAR', pos - 6);
            }
            out += decoded;
            first = false;
            continue;
        }
        const cp = input.codePointAt(pos)!;
        const unit = cp > 0xffff ? String.fromCodePoint(cp) : ch;
        if (first) {
            if (!isIdStartChar(unit)) throw createCompatSyntaxError(input, 'UNEXPECTED_CHAR', start, unit);
            out += unit;
            pos += unit.length;
            first = false;
            continue;
        }
        if (!isIdContinueChar(unit)) break;
        out += unit;
        pos += unit.length;
    }
    return { name: out, end: pos };
};

export const readBareWord = (input: string, start: number): { word: string; end: number } => {
    const len = input.length;
    let end = start;
    while (end < len) {
        const code = input.charCodeAt(end);
        if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 36 || code === 95) {
            end++;
        } else {
            break;
        }
    }
    if (end < len) {
        const tail = String.fromCodePoint(input.codePointAt(end)!);
        if (tail === '\\' || isIdContinueChar(tail)) {
            throw createCompatSyntaxError(input, 'INVALID_LITERAL_TOKEN', start);
        }
    }
    return { word: input.slice(start, end), end };
};

export const scanNumberOrSignedKeyword = (input: string, start: number): ScannedNumberToken => {
    const len = input.length;
    let pos = start;
    const firstChar = input[pos]!;
    let sign: 1 | -1 = 1;
    if (firstChar === '+' || firstChar === '-') {
        if (firstChar === '-') sign = -1;
        pos++;
        if (pos >= len) throw createCompatSyntaxError(input, 'LONE_SIGN', start);
    }

    const bodyStart = pos;
    const bodyChar = input[bodyStart]!;
    if (bodyChar === 'I' || bodyChar === 'N' || bodyChar === 'i' || bodyChar === 'n') {
        const { word, end } = readBareWord(input, bodyStart);
        if (word === 'Infinity') return { kind: 'keyword', keyword: sign < 0 ? '-Infinity' : 'Infinity', end };
        if (word === 'NaN') return { kind: 'keyword', keyword: 'NaN', end };
        if (word === 'Inf' || word === 'inf' || word === 'nan') return { kind: 'keyword', keyword: 'null', end };
        throw createCompatSyntaxError(input, 'UNSUPPORTED_SIGNED_LITERAL', start, input.slice(start, end));
    }

    if (bodyChar === '0' && bodyStart + 1 < len && (input[bodyStart + 1] === 'x' || input[bodyStart + 1] === 'X')) {
        const hexStart = bodyStart + 2;
        let hexEnd = hexStart;
        while (hexEnd < len && isAsciiHexDigitCode(input.charCodeAt(hexEnd))) hexEnd++;
        if (hexEnd === hexStart) throw createCompatSyntaxError(input, 'INCOMPLETE_HEX_NUMBER', start);
        if (hexEnd < len) {
            const next = String.fromCodePoint(input.codePointAt(hexEnd)!);
            if (next === '.' || isIdContinueChar(next)) throw createCompatSyntaxError(input, 'INVALID_HEX_NUMBER', start);
        }
        return { kind: 'hex', sign, hexBody: input.slice(bodyStart, hexEnd), end: hexEnd };
    }

    let hasIntegerDigits = false;
    let hasDot = false;
    let hasFractionDigits = false;
    let hasExp = false;

    if (pos < len && isAsciiDigitCode(input.charCodeAt(pos))) {
        hasIntegerDigits = true;
        if (input.charCodeAt(pos) === 48 && pos + 1 < len && isAsciiDigitCode(input.charCodeAt(pos + 1))) {
            throw createCompatSyntaxError(input, 'LEADING_ZERO_NUMBER', start);
        }
        while (pos < len && isAsciiDigitCode(input.charCodeAt(pos))) pos++;
    }

    if (pos < len && input[pos] === '.') {
        hasDot = true;
        pos++;
        while (pos < len && isAsciiDigitCode(input.charCodeAt(pos))) {
            hasFractionDigits = true;
            pos++;
        }
    }

    if (!hasIntegerDigits && !hasFractionDigits) {
        throw createCompatSyntaxError(input, 'INVALID_NUMBER_LITERAL', start);
    }

    if (pos < len && (input[pos] === 'e' || input[pos] === 'E')) {
        hasExp = true;
        pos++;
        if (pos < len && (input[pos] === '+' || input[pos] === '-')) pos++;
        const expStart = pos;
        while (pos < len && isAsciiDigitCode(input.charCodeAt(pos))) pos++;
        if (pos === expStart) throw createCompatSyntaxError(input, 'MISSING_EXPONENT_DIGITS', start);
    }

    if (pos < len) {
        const after = String.fromCodePoint(input.codePointAt(pos)!);
        if (after === '.' || isIdContinueChar(after)) {
            throw createCompatSyntaxError(input, 'INVALID_NUMBER_SUFFIX', start);
        }
    }

    return { kind: 'decimal', literal: input.slice(start, pos), hasDot, hasExp, end: pos };
};
