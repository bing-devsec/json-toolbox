import parseJSON5 from 'json5/lib/parse.js';

import { decodeUTF8Bytes, getUtf8SequenceLength } from '../convert/decode';

import { createHighPrecisionNumberWrapper, normalizeJsonNumberLiteral, tryParseHighPrecisionWrapper, tryReadHighPrecisionWrapperObject } from './numberLiteral';
import { preprocessSpecialJsonValues, scanOutsideStringsAndComments } from './preprocess';
import { getNextSignificantChar, isLineTerminator } from './scanner';
import { ChunkedStringBuilder } from './stringBuilder';
import { JsonInputParseError } from './types';

interface PendingHexByte {
    value: number;
    escape: string;
}

export const ESCAPE_PLACEHOLDER_START = '\uE000';
export const ESCAPE_PLACEHOLDER_PREFIX_LENGTH = 11;
export const ESCAPE_PLACEHOLDER_ID_LENGTH = 3;
export const ESCAPE_PLACEHOLDER_LENGTH = ESCAPE_PLACEHOLDER_PREFIX_LENGTH + ESCAPE_PLACEHOLDER_ID_LENGTH;

const isHighSurrogateCode = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogateCode = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;
const isSurrogateCode = (code: number): boolean => code >= 0xd800 && code <= 0xdfff;
const isJsonControlCodePoint = (code: number): boolean => code <= 0x1f || code === 0x7f || (code >= 0x80 && code <= 0x9f);
const formatUnicodeEscapeCode = (code: number): string => '\\u' + code.toString(16).padStart(4, '0').toUpperCase();
const VALID_SHORT_JSON_ESCAPES = new Set(['\\"', '\\\\', '\\/', '\\b', '\\f', '\\n', '\\r', '\\t']);

const escapeJsonContent = (text: string, escapeMap?: ReadonlyMap<string, string>): string => {
    let result = '';
    for (let i = 0; i < text.length; i++) {
        if (escapeMap && text[i] === ESCAPE_PLACEHOLDER_START && i + ESCAPE_PLACEHOLDER_LENGTH <= text.length) {
            const originalEscape = escapeMap.get(text.slice(i, i + ESCAPE_PLACEHOLDER_LENGTH));
            if (originalEscape !== undefined) {
                result += formatDisplayEscapeSequence(originalEscape);
                i += ESCAPE_PLACEHOLDER_LENGTH - 1;
                continue;
            }
        }
        const char = text[i];
        const code = text.charCodeAt(i);
        if (isHighSurrogateCode(code) && i + 1 < text.length && isLowSurrogateCode(text.charCodeAt(i + 1))) {
            result += char + text[i + 1];
            i++;
        } else if (isSurrogateCode(code)) {
            result += formatUnicodeEscapeCode(code);
        } else if (char === '\n') {
            result += '\\n';
        } else if (char === '\t') {
            result += '\\t';
        } else if (char === '\r') {
            result += '\\r';
        } else if (char === '\b') {
            result += '\\b';
        } else if (char === '\f') {
            result += '\\f';
        } else if (char === '"') {
            result += '\\"';
        } else if (char === '\\') {
            result += '\\\\';
        } else if (isJsonControlCodePoint(code)) {
            result += formatUnicodeEscapeCode(code);
        } else {
            result += char;
        }
    }
    return result;
};

const formatDisplayEscapeSequence = (escape: string): string => {
    if (/^\\x[0-9a-fA-F]{2}$/.test(escape)) {
        return '\\u00' + escape.slice(2).toUpperCase();
    }
    if (VALID_SHORT_JSON_ESCAPES.has(escape) || /^\\u[0-9a-fA-F]{4}$/.test(escape)) {
        return escape;
    }
    return '\\\\' + escapeJsonContent(escape.slice(1));
};

/** Resolve internal escape placeholders back to visible JSON escape text (for comparison/sorting only). */
export const restoreDisplayEscapeText = (text: string, escapeMap?: ReadonlyMap<string, string>): string => {
    if (!escapeMap?.size || !text.includes(ESCAPE_PLACEHOLDER_START)) return text;
    let output = '';
    let unchangedStart = 0;
    let index = text.indexOf(ESCAPE_PLACEHOLDER_START);
    while (index !== -1 && index + ESCAPE_PLACEHOLDER_LENGTH <= text.length) {
        const originalEscape = escapeMap.get(text.slice(index, index + ESCAPE_PLACEHOLDER_LENGTH));
        if (originalEscape !== undefined) {
            output += text.slice(unchangedStart, index) + formatDisplayEscapeSequence(originalEscape);
            unchangedStart = index + ESCAPE_PLACEHOLDER_LENGTH;
            index = text.indexOf(ESCAPE_PLACEHOLDER_START, unchangedStart);
        } else {
            index = text.indexOf(ESCAPE_PLACEHOLDER_START, index + 1);
        }
    }
    if (unchangedStart === 0) return text;
    return output + text.slice(unchangedStart);
};

export class JsonPlusFormatter {
    private encodingMode: boolean;
    private indentSize: number;
    private arrayNewLine: boolean;
    private preserveNumberLiterals: boolean;
    private escapePlaceholderCounter: number;
    private escapePlaceholderPrefix: string;
    private indentCache: string[];
    private static readonly SIMPLE_STRING_ESCAPE_RE = /["\\\u0000-\u001f\u007f-\u009f\uD800-\uDFFF\uE000]/;
    private static readonly NUMBER_LITERAL_PROTECTION_CANDIDATE_RE = /(?:\d\.|\.\d|\d[eE][+-]?\d|\d{16,}|0[xX][\da-fA-F]{14})/;

    constructor(encodingMode: boolean, indentSize: number, arrayNewLine: boolean, preserveNumberLiterals: boolean = false) {
        this.encodingMode = encodingMode;
        this.indentSize = indentSize;
        this.arrayNewLine = arrayNewLine;
        this.preserveNumberLiterals = preserveNumberLiterals;
        this.escapePlaceholderCounter = 0;
        this.escapePlaceholderPrefix = JsonPlusFormatter.createIndexedEscapePlaceholderPrefix(0);
        this.indentCache = [''];
    }

    // Decoded bytes use the same escaping rules, without placeholder interpretation.
    private escapeDecodedString(str: string, quote: string = '"'): string {
        const escaped = this.quoteString(str).slice(1, -1);
        return quote === "'" ? escaped.replace(/'/g, "\\'") : escaped;
    }

    // 将无法组成合法 UTF-8 的 JSON5 Hex 字节先占位，最终输出为合法 JSON Unicode escape。
    private preservePendingHexByte(byte: PendingHexByte, escapeMap: Map<string, string>): string {
        const placeholder = this.createEscapePlaceholder();
        escapeMap.set(placeholder, byte.escape);
        return placeholder;
    }

    private flushPendingHexBytes(pendingBytes: PendingHexByte[], escapeMap: Map<string, string>, quote: string = '"'): string {
        if (pendingBytes.length === 0) {
            return '';
        }

        let result = '';
        let i = 0;
        while (i < pendingBytes.length) {
            const byte = pendingBytes[i];
            const sequenceLength = getUtf8SequenceLength(byte.value);
            if (sequenceLength === null || i + sequenceLength > pendingBytes.length) {
                result += this.preservePendingHexByte(byte, escapeMap);
                i++;
                continue;
            }

            const sequence = pendingBytes.slice(i, i + sequenceLength);
            const decoded = decodeUTF8Bytes(sequence.map((item) => item.value));
            if (decoded !== null) {
                result += this.escapeDecodedString(decoded, quote);
                i += sequenceLength;
                continue;
            }

            result += this.preservePendingHexByte(byte, escapeMap);
            i++;
        }

        pendingBytes.length = 0;
        return result;
    }

    private static getRandomInt(maxExclusive: number): number {
        const cryptoObj = globalThis.crypto;
        if (cryptoObj?.getRandomValues) {
            const values = new Uint32Array(1);
            cryptoObj.getRandomValues(values);
            return values[0] % maxExclusive;
        }
        return Math.floor(Math.random() * maxExclusive);
    }

    private static createRandomEscapePlaceholderPrefix(): string {
        let prefix = ESCAPE_PLACEHOLDER_START;
        for (let i = 1; i < ESCAPE_PLACEHOLDER_PREFIX_LENGTH; i++) {
            prefix += String.fromCharCode(0xe001 + JsonPlusFormatter.getRandomInt(0xf8ff - 0xe001 + 1));
        }
        return prefix;
    }

    private static createIndexedEscapePlaceholderPrefix(index: number): string {
        let prefix = ESCAPE_PLACEHOLDER_START;
        let value = index;
        for (let i = 1; i < ESCAPE_PLACEHOLDER_PREFIX_LENGTH; i++) {
            prefix += String.fromCharCode(0xe001 + (value & 0x7ff));
            value = value >>> 11;
        }
        return prefix;
    }

    private prepareEscapePlaceholders(input: string): void {
        this.escapePlaceholderCounter = 0;

        for (let attempt = 0; attempt < 16; attempt++) {
            const prefix = JsonPlusFormatter.createRandomEscapePlaceholderPrefix();
            if (!input.includes(prefix)) {
                this.escapePlaceholderPrefix = prefix;
                return;
            }
        }

        for (let index = 0; index < 4096; index++) {
            const prefix = JsonPlusFormatter.createIndexedEscapePlaceholderPrefix(index);
            if (!input.includes(prefix)) {
                this.escapePlaceholderPrefix = prefix;
                return;
            }
        }

        this.escapePlaceholderPrefix = JsonPlusFormatter.createRandomEscapePlaceholderPrefix();
    }

    // 处理 \uXXXX 转义，返回 { consumed, append }
    private handleUnicodeEscape(input: string, startIndex: number, quote: string, escapeMap: Map<string, string>): { consumed: number; append: string } {
        // startIndex 指向反斜杠位置 '\\'
        const i = startIndex;
        if (i + 5 < input.length && /^[0-9a-fA-F]{4}$/.test(input.substr(i + 2, 4))) {
            const unicodeSeq = input.substr(i, 6); // \uXXXX
            if (this.encodingMode) {
                // 解码模式：保留 \uXXXX 交给 JSON 解析器自然解码为对应字符
                return { consumed: 6, append: unicodeSeq };
            } else {
                // 不解码模式：用占位符保护 \uXXXX，防止被 JSON 解析器解码
                const placeholder = this.createEscapePlaceholder();
                escapeMap.set(placeholder, unicodeSeq);
                return { consumed: 6, append: placeholder };
            }
        } else {
            // 非法 \u 转义，收集最多4个十六进制字符作为非法序列
            let invalidUSeq = '\\u';
            let idx = i + 2;
            let count = 0;
            while (idx < input.length && input[idx] !== quote && count < 4) {
                if (/^[0-9a-fA-F]$/.test(input[idx])) {
                    invalidUSeq += input[idx];
                    count++;
                    idx++;
                } else {
                    break;
                }
            }
            const placeholder = this.createEscapePlaceholder();
            escapeMap.set(placeholder, invalidUSeq);
            return { consumed: 2 + count, append: placeholder };
        }
    }

    // 处理 \xHH 转义，支持收集字节用于后续 UTF-8 解码
    private handleHexEscape(input: string, startIndex: number, quote: string, escapeMap: Map<string, string>, pendingBytes: PendingHexByte[]): { consumed: number; append: string } {
        const i = startIndex;
        if (i + 3 < input.length && /^[0-9a-fA-F]{2}$/.test(input.substr(i + 2, 2))) {
            const hexSeq = input.substr(i, 4); // \xHH
            const byte = parseInt(input.substr(i + 2, 2), 16);
            if (this.encodingMode) {
                // 收集字节用于 UTF-8 解码，暂不 append
                pendingBytes.push({ value: byte, escape: hexSeq });
                return { consumed: 4, append: '' };
            } else {
                // 不解码模式：占位，输出时按标准 JSON 规范转为 \u00HH
                const placeholder = this.createEscapePlaceholder();
                escapeMap.set(placeholder, hexSeq);
                return { consumed: 4, append: placeholder };
            }
        } else {
            // 遇到非法 \x 前先落盘已收集的合法字节，避免非法占位符与解码字节顺序颠倒
            const flushed = this.flushPendingHexBytes(pendingBytes, escapeMap, quote);
            // 非法 \x 转义，收集连续十六进制字符（最多2个）
            let invalidXSeq = '\\x';
            let idx = i + 2;
            while (idx < input.length && input[idx] !== quote && /^[0-9a-fA-F]$/.test(input[idx])) {
                invalidXSeq += input[idx];
                idx++;
            }
            const placeholder = this.createEscapePlaceholder();
            escapeMap.set(placeholder, invalidXSeq);
            return { consumed: idx - i, append: flushed + placeholder };
        }
    }

    // 解析 JSON5 字符串，支持非法转义和特殊值
    parseJson5(input: string): { data: unknown; escapeMap: Map<string, string> } {
        this.prepareEscapePlaceholders(input);
        const escapeMap = new Map<string, string>();
        const needsNumberProtection = this.preserveNumberLiterals && this.mayContainNumberLiteralNeedingProtection(input);

        if (!needsNumberProtection && this.canUseNativeJsonParseFastPath(input)) {
            try {
                const data = JSON.parse(input);
                return {
                    data,
                    escapeMap,
                };
            } catch (error) {
                if (!(error instanceof SyntaxError)) throw error;
                // 不是严格 JSON 时继续走兼容预处理路径。
            }
        }

        // 预处理字符串，处理特殊值、转义等
        let processedInput: string | null = preprocessSpecialJsonValues(input);
        if (needsNumberProtection) {
            processedInput = this.preprocessHighPrecisionNumbers(processedInput);
        }
        processedInput = this.preprocessString(processedInput, escapeMap);

        try {
            let data: unknown;
            try {
                data = JSON.parse(processedInput);
            } catch (error) {
                if (!(error instanceof SyntaxError)) throw error;
                data = parseJSON5(processedInput);
            }
            processedInput = null;
            return { data, escapeMap };
        } catch (error) {
            if (!(error instanceof SyntaxError)) throw error;
            throw new JsonInputParseError('JSON5 解析失败: ' + error.message);
        }
    }

    private mayContainNumberLiteralNeedingProtection(input: string): boolean {
        return JsonPlusFormatter.NUMBER_LITERAL_PROTECTION_CANDIDATE_RE.test(input);
    }

    private canUseNativeJsonParseFastPath(input: string): boolean {
        // 非解码模式下当前 formatter 会保护 \uXXXX / \xHH，直接 JSON.parse 会改变输出策略。
        if (!this.encodingMode && /\\[ux]/.test(input)) {
            return false;
        }
        return true;
    }

    private preprocessHighPrecisionNumbers(input: string): string {
        const numberToken = /[+-]?(?:(0[xX][\da-fA-F]+)|(?:(?:0|[1-9]\d*)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)/y;
        return scanOutsideStringsAndComments(input, (source, index, previous) => {
            if (previous && !':[,'.includes(previous)) return null;
            const char = source[index];
            if (!(char >= '0' && char <= '9') && char !== '.' && char !== '+' && char !== '-') return null;

            numberToken.lastIndex = index;
            const match = numberToken.exec(source);
            if (!match) return null;
            let literal = match[0];
            const hex = match[1];
            if (hex) {
                // The wrapper contains a strict JSON decimal, so every downstream format can read it.
                if (Number.isSafeInteger(Number(hex))) return null;
            } else if (!/[.eE]/.test(literal) && Number.isSafeInteger(Number(literal))) {
                return null;
            }

            const nextIndex = numberToken.lastIndex;
            const next = getNextSignificantChar(source, nextIndex);
            if (next && !',]}'.includes(next)) return null;
            if (hex) literal = (literal.startsWith('-') ? '-' : '') + BigInt(hex).toString();
            return { replacement: JSON.stringify(createHighPrecisionNumberWrapper(literal)), nextIndex };
        });
    }

    // 生成转义占位符
    private createEscapePlaceholder(): string {
        const id = this.escapePlaceholderCounter++;
        const c0 = 0xe001 + ((id >>> 20) & 0x3ff);
        const c1 = 0xe001 + ((id >>> 10) & 0x3ff);
        const c2 = 0xe001 + (id & 0x3ff);
        return this.escapePlaceholderPrefix + String.fromCharCode(c0, c1, c2);
    }

    // 预处理字符串，处理非法转义和注释
    private preprocessString(input: string, escapeMap: Map<string, string>, forRepair = false): string {
        const result = new ChunkedStringBuilder();
        let i = 0;

        while (i < input.length) {
            const char = input[i];
            const nextChar = input[i + 1] || '';

            // 处理注释
            if (char === '/' && nextChar === '/' && (!forRepair || input[i - 1] !== ':')) {
                // 单行注释 //
                const start = i;
                i += 2;
                while (i < input.length && !isLineTerminator(input[i])) {
                    i++;
                }
                if (forRepair) {
                    result.append(input.slice(start, i));
                    if (i < input.length && input[i] !== '\n') {
                        result.append('\n');
                        if (input[i] === '\r' && input[i + 1] === '\n') i += 2;
                        else i++;
                    }
                }
                continue;
            } else if (char === '/' && nextChar === '*') {
                // 多行注释 /* */
                const start = i;
                i += 2;
                let closed = false;
                while (i < input.length - 1) {
                    if (input[i] === '*' && input[i + 1] === '/') {
                        i += 2;
                        closed = true;
                        break;
                    }
                    i++;
                }
                if (!closed) {
                    i = input.length;
                    if (forRepair) {
                        result.append(input.slice(start));
                    } else {
                        throw new JsonInputParseError('JSON5 解析失败: 未闭合的多行注释 /*');
                    }
                    continue;
                }
                if (forRepair) {
                    result.append(input.slice(start, i));
                } else {
                    // 块注释在词法上属于分隔符，剥离时补一个空格防止相邻 token 粘连（如 [1/*c*/2] 误变为 [12]）。
                    result.append(' ');
                }
                continue;
            } else if (char === '#') {
                // # 单行注释（扩展支持）
                const start = i;
                i++;
                while (i < input.length && !isLineTerminator(input[i])) {
                    i++;
                }
                if (forRepair) {
                    result.append('//' + input.slice(start + 1, i));
                    if (i < input.length && input[i] !== '\n') {
                        result.append('\n');
                        if (input[i] === '\r' && input[i + 1] === '\n') i += 2;
                        else i++;
                    }
                }
                continue;
            }

            if (char === '"' || char === "'") {
                // 处理字符串
                const quote = char;
                result.append(quote);
                i++;

                const pendingBytes: PendingHexByte[] = []; // 用于收集连续的\xHH字节

                while (i < input.length && input[i] !== quote) {
                    if (input[i] === '\\') {
                        // 处理转义
                        if (i + 1 < input.length) {
                            const nextChar = input[i + 1];

                            if (
                                nextChar === '\r' ||
                                nextChar === '\n' ||
                                nextChar === '\u2028' ||
                                nextChar === '\u2029' ||
                                nextChar === ' ' ||
                                nextChar === '\t'
                            ) {
                                let j = i + 1;
                                while (j < input.length && (input[j] === ' ' || input[j] === '\t')) {
                                    j++;
                                }
                                const ch = input[j] || '';
                                if (ch === '\r' || ch === '\n' || ch === '\u2028' || ch === '\u2029') {
                                    result.append(this.flushPendingHexBytes(pendingBytes, escapeMap, quote));

                                    if (ch === '\r' && input[j + 1] === '\n') {
                                        i = j + 2;
                                    } else {
                                        i = j + 1;
                                    }
                                    continue;
                                }
                            }

                            if (quote === "'" && nextChar === "'") {
                                result.append(this.flushPendingHexBytes(pendingBytes, escapeMap, quote));
                                result.append("\\'");
                                i += 2;
                                continue;
                            }

                            // 对于非标准转义
                            if (!['"', '\\', '/', 'b', 'f', 'n', 'r', 't'].includes(nextChar)) {
                                // 特殊处理 \u转义（包括非法格式）
                                if (nextChar === 'u') {
                                    result.append(this.flushPendingHexBytes(pendingBytes, escapeMap, quote));

                                    const res = this.handleUnicodeEscape(input, i, quote, escapeMap);
                                    result.append(res.append);
                                    i += res.consumed;
                                    continue;
                                }
                                // 特殊处理 \xHH（包括非法格式）
                                if (nextChar === 'x') {
                                    const res = this.handleHexEscape(input, i, quote, escapeMap, pendingBytes);
                                    result.append(res.append);
                                    i += res.consumed;
                                    continue;
                                } else {
                                    result.append(this.flushPendingHexBytes(pendingBytes, escapeMap, quote));

                                    // 其他非法转义：完整保留代理对字符，避免劈裂非 BMP 字符
                                    const hasSurrogatePair = isHighSurrogateCode(nextChar.charCodeAt(0))
                                        && i + 2 < input.length
                                        && isLowSurrogateCode(input.charCodeAt(i + 2));
                                    const escapedChar = hasSurrogatePair ? input.slice(i + 1, i + 3) : nextChar;
                                    const escapeSeq = '\\' + escapedChar;
                                    const placeholder = this.createEscapePlaceholder();
                                    escapeMap.set(placeholder, escapeSeq);
                                    result.append(placeholder);
                                    i += 1 + escapedChar.length; // 跳过转义序列
                                }
                            } else {
                                result.append(this.flushPendingHexBytes(pendingBytes, escapeMap, quote));

                                // 标准转义序列直接保留，不需要占位符
                                // JSON5 能正确解析这些标准转义序列（如 \n \t \r 等）
                                // 这样可以避免占位符恢复时产生实际的控制字符破坏 JSON 结构
                                result.append('\\' + nextChar);
                                i += 2; // 跳过转义序列
                            }
                        } else {
                            result.append(this.flushPendingHexBytes(pendingBytes, escapeMap, quote));

                            result.append('\\');
                            i++;
                        }
                    } else {
                        result.append(this.flushPendingHexBytes(pendingBytes, escapeMap, quote));

                        const start = i;
                        do {
                            i++;
                        } while (i < input.length && input[i] !== quote && input[i] !== '\\');
                        result.append(input.slice(start, i));
                    }
                }

                result.append(this.flushPendingHexBytes(pendingBytes, escapeMap, quote));

                if (i < input.length) {
                    result.append(quote);
                }
            } else {
                const start = i;
                do {
                    i++;
                } while (
                    i < input.length && input[i] !== '"' && input[i] !== "'" &&
                    input[i] !== '/' && input[i] !== '#'
                );
                result.append(input.slice(start, i));
                continue;
            }
            i++;
        }

        return result.toString();
    }

    // Repair uses the same escape policy as normal formatting, but leaves comments for the repair parser.
    prepareRepairInput(input: string): { text: string; escapeMap: Map<string, string> } {
        this.prepareEscapePlaceholders(input);
        const escapeMap = new Map<string, string>();
        if (!/[\\#]/.test(input) && !(input.includes('//') && /[\r\u2028\u2029]/.test(input))) {
            return { text: input, escapeMap };
        }
        return { text: this.preprocessString(input, escapeMap, true), escapeMap };
    }

    restoreRepairEscapes(input: string, escapeMap: Map<string, string>): string {
        if (!escapeMap.size) return input;
        // All placeholders share a collision-checked prefix. One pass, not N full-string replacements.
        const prefix = this.escapePlaceholderPrefix;
        const parts: string[] = [];
        let start = 0, pos = input.indexOf(prefix);
        while (pos >= 0) {
            const formatted = this.formatEscapePlaceholderAt(input, pos, escapeMap);
            if (formatted) {
                parts.push(input.slice(start, pos), formatted.text);
                start = pos + formatted.length;
            }
            pos = input.indexOf(prefix, formatted ? start : pos + prefix.length);
        }
        parts.push(input.slice(start));
        return parts.join('');
    }

    // 格式化输出
    format(data: unknown, escapeMap: Map<string, string>): string {
        return this.customStringify(data, escapeMap);
    }

    // 压缩模式 - 生成紧凑的JSON字符串，不带缩进和换行
    compress(data: unknown, escapeMap: Map<string, string>): string {
        return this.customStringify(data, escapeMap, 0, true);
    }

    private static readonly MAX_CACHED_INDENT_LEVEL = 128;

    private getIndent(level: number): string {
        if (level >= JsonPlusFormatter.MAX_CACHED_INDENT_LEVEL) {
            return ' '.repeat(level * this.indentSize);
        }
        if (this.indentCache[level] === undefined) {
            this.indentCache[level] = ' '.repeat(level * this.indentSize);
        }
        return this.indentCache[level];
    }

    private formatEscapePlaceholderAt(value: string, index: number, escapeMap: Map<string, string>): { text: string; length: number } | null {
        if (value[index] !== ESCAPE_PLACEHOLDER_START) {
            return null;
        }

        if (index + ESCAPE_PLACEHOLDER_LENGTH > value.length) {
            return null;
        }

        const placeholder = value.slice(index, index + ESCAPE_PLACEHOLDER_LENGTH);
        const originalEscape = escapeMap.get(placeholder);
        if (!originalEscape) {
            return null;
        }

        return {
            text: formatDisplayEscapeSequence(originalEscape),
            length: ESCAPE_PLACEHOLDER_LENGTH,
        };
    }

    // 格式化数字
    private formatNumber(num: number): string {
        // Parsing keeps the sign of -0, but Number#toString would discard it.
        return Object.is(num, -0) ? '-0' : num.toString();
    }

    private formatPrimitiveOrWrapper(data: unknown, escapeMap: Map<string, string>): string | null {
        if (data === null || data === undefined) {
            return 'null';
        }
        if (typeof data === 'boolean') {
            return data ? 'true' : 'false';
        }
        if (typeof data === 'number') {
            if (isNaN(data) || !isFinite(data)) {
                return 'null';
            }
            return this.formatNumber(data);
        }
        const highPrecisionObjectLiteral = tryReadHighPrecisionWrapperObject(data);
        if (highPrecisionObjectLiteral !== null) {
            const normalizedLiteral = normalizeJsonNumberLiteral(highPrecisionObjectLiteral);
            if (normalizedLiteral !== null) return normalizedLiteral;
        }
        if (typeof data === 'string') {
            return this.formatString(data, escapeMap);
        }
        if (typeof data === 'function' || typeof data === 'symbol' || typeof data !== 'object') {
            return 'null';
        }
        return null;
    }

    private isSimpleInlineArray(arr: unknown[]): boolean {
        for (let i = 0; i < arr.length; i++) {
            const item = arr[i];
            if (!(typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean' || item === null)) {
                return false;
            }
        }
        return true;
    }

    // 迭代字符串化函数（避免深层嵌套导致调用栈溢出）
    private customStringify(data: unknown, escapeMap: Map<string, string>, indent: number = 0, compressed: boolean = false): string {
        const rootPrimitive = this.formatPrimitiveOrWrapper(data, escapeMap);
        if (rootPrimitive !== null) {
            return rootPrimitive;
        }

        type StringifyFrame =
            | { kind: 'array'; items: unknown[]; index: number; indent: number; compressed: boolean; simpleInline: boolean }
            | { kind: 'object'; obj: Record<string, unknown>; keys: string[]; index: number; indent: number; compressed: boolean };

        const out = new ChunkedStringBuilder();
        const stack: StringifyFrame[] = [];

        const appendValue = (value: unknown, indentLevel: number, isCompressed: boolean) => {
            const primitive = this.formatPrimitiveOrWrapper(value, escapeMap);
            if (primitive !== null) {
                out.append(primitive);
                return;
            }

            if (Array.isArray(value)) {
                if (value.length === 0) {
                    out.append('[]');
                    return;
                }
                const simpleInline = !isCompressed && !this.arrayNewLine && this.isSimpleInlineArray(value);
                out.append(isCompressed || simpleInline ? '[' : '[\n');
                stack.push({ kind: 'array', items: value, index: 0, indent: indentLevel, compressed: isCompressed, simpleInline });
                return;
            }

            const obj = value as Record<string, unknown>;
            const keys = Object.keys(obj);
            if (keys.length === 0) {
                out.append('{}');
                return;
            }
            out.append(isCompressed ? '{' : '{\n');
            stack.push({ kind: 'object', obj, keys, index: 0, indent: indentLevel, compressed: isCompressed });
        };

        appendValue(data, indent, compressed);

        while (stack.length > 0) {
            const frame = stack[stack.length - 1];
            if (frame.kind === 'array') {
                if (frame.index >= frame.items.length) {
                    stack.pop();
                    if (frame.compressed || frame.simpleInline) {
                        out.append(']');
                    } else {
                        out.append('\n');
                        out.append(this.getIndent(frame.indent));
                        out.append(']');
                    }
                    continue;
                }
                const idx = frame.index++;
                if (idx > 0) {
                    out.append(frame.compressed ? ',' : frame.simpleInline ? ', ' : ',\n');
                }
                if (!frame.compressed && !frame.simpleInline) {
                    out.append(this.getIndent(frame.indent + 1));
                }
                appendValue(frame.items[idx], frame.compressed || frame.simpleInline ? 0 : frame.indent + 1, frame.compressed);
            } else {
                if (frame.index >= frame.keys.length) {
                    stack.pop();
                    if (frame.compressed) {
                        out.append('}');
                    } else {
                        out.append('\n');
                        out.append(this.getIndent(frame.indent));
                        out.append('}');
                    }
                    continue;
                }
                const idx = frame.index++;
                const key = frame.keys[idx];
                if (idx > 0) {
                    out.append(frame.compressed ? ',' : ',\n');
                }
                if (!frame.compressed) {
                    out.append(this.getIndent(frame.indent + 1));
                }
                out.append(this.quoteString(key, escapeMap));
                out.append(frame.compressed ? ':' : ': ');
                appendValue(frame.obj[key], frame.compressed ? 0 : frame.indent + 1, frame.compressed);
            }
        }

        return out.toString();
    }

    // Values may carry a protected numeric literal; object keys never do.
    private formatString(str: string, escapeMap: Map<string, string>): string {
        const highPrecisionLiteral = tryParseHighPrecisionWrapper(str);
        if (highPrecisionLiteral !== null) {
            const normalizedLiteral = normalizeJsonNumberLiteral(highPrecisionLiteral);
            if (normalizedLiteral !== null) return normalizedLiteral;
        }
        return this.quoteString(str, escapeMap);
    }

    // Shared JSON string escaping for keys and ordinary values. No decoding or numeric coercion.
    private quoteString(key: string, escapeMap?: Map<string, string>): string {
        if (!JsonPlusFormatter.SIMPLE_STRING_ESCAPE_RE.test(key)) {
            return '"' + key + '"';
        }
        return '"' + escapeJsonContent(key, escapeMap) + '"';
    }
}
