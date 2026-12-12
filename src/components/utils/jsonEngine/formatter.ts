import { isHighSurrogateCode, isLowSurrogateCode } from './compatLex';
import { normalizeJsonNumberLiteral, tryParseHighPrecisionWrapper } from './numberLiteral';
import { parseCompatJson } from './parseCompatJson';
import { ChunkedStringBuilder } from './stringBuilder';

export const ESCAPE_PLACEHOLDER_START = '\uE000';
const ESCAPE_PLACEHOLDER_PREFIX_LENGTH = 11;
const ESCAPE_PLACEHOLDER_ID_LENGTH = 3;
export const ESCAPE_PLACEHOLDER_LENGTH = ESCAPE_PLACEHOLDER_PREFIX_LENGTH + ESCAPE_PLACEHOLDER_ID_LENGTH;

const isSurrogateCode = (code: number): boolean => code >= 0xd800 && code <= 0xdfff;
const isJsonControlCodePoint = (code: number): boolean => code <= 0x1f || code === 0x7f || (code >= 0x80 && code <= 0x9f);
const formatUnicodeEscapeCode = (code: number): string => '\\u' + code.toString(16).padStart(4, '0').toUpperCase();
const VALID_SHORT_JSON_ESCAPES = new Set(['\\"', '\\\\', '\\/', '\\b', '\\f', '\\n', '\\r', '\\t']);

const getRandomInt = (maxExclusive: number): number => {
    const cryptoObj = globalThis.crypto;
    if (cryptoObj?.getRandomValues) {
        const values = new Uint32Array(1);
        cryptoObj.getRandomValues(values);
        return values[0] % maxExclusive;
    }
    return Math.floor(Math.random() * maxExclusive);
};

const createRandomEscapePlaceholderPrefix = (): string => {
    let prefix = ESCAPE_PLACEHOLDER_START;
    for (let i = 1; i < ESCAPE_PLACEHOLDER_PREFIX_LENGTH; i++) {
        prefix += String.fromCharCode(0xe001 + getRandomInt(0xf8ff - 0xe001 + 1));
    }
    return prefix;
};

const createIndexedEscapePlaceholderPrefix = (index: number): string => {
    let prefix = ESCAPE_PLACEHOLDER_START;
    let value = index;
    for (let i = 1; i < ESCAPE_PLACEHOLDER_PREFIX_LENGTH; i++) {
        prefix += String.fromCharCode(0xe001 + (value & 0x7ff));
        value = value >>> 11;
    }
    return prefix;
};

export const createCollisionFreeEscapePrefix = (input: string): string => {
    for (let attempt = 0; attempt < 16; attempt++) {
        const prefix = createRandomEscapePlaceholderPrefix();
        if (!input.includes(prefix)) return prefix;
    }
    for (let index = 0; index < 4096; index++) {
        const prefix = createIndexedEscapePlaceholderPrefix(index);
        if (!input.includes(prefix)) return prefix;
    }
    return createRandomEscapePlaceholderPrefix();
};

export const formatEscapePlaceholder = (prefix: string, id: number): string => {
    const c0 = 0xe001 + ((id >>> 20) & 0x3ff);
    const c1 = 0xe001 + ((id >>> 10) & 0x3ff);
    const c2 = 0xe001 + (id & 0x3ff);
    return prefix + String.fromCharCode(c0, c1, c2);
};

export const escapeJsonContent = (text: string, escapeMap?: ReadonlyMap<string, string>): string => {
    let result = '';
    let unchangedStart = 0;
    for (let i = 0; i < text.length; i++) {
        if (escapeMap && text[i] === ESCAPE_PLACEHOLDER_START && i + ESCAPE_PLACEHOLDER_LENGTH <= text.length) {
            const originalEscape = escapeMap.get(text.slice(i, i + ESCAPE_PLACEHOLDER_LENGTH));
            if (originalEscape !== undefined) {
                result += text.slice(unchangedStart, i) + formatDisplayEscapeSequence(originalEscape);
                i += ESCAPE_PLACEHOLDER_LENGTH - 1;
                unchangedStart = i + 1;
                continue;
            }
        }
        const char = text[i];
        const code = text.charCodeAt(i);
        if (isHighSurrogateCode(code) && i + 1 < text.length && isLowSurrogateCode(text.charCodeAt(i + 1))) {
            i++;
            continue;
        }
        let replacement: string | undefined;
        if (isSurrogateCode(code)) replacement = formatUnicodeEscapeCode(code);
        else if (char === '\n') replacement = '\\n';
        else if (char === '\t') replacement = '\\t';
        else if (char === '\r') replacement = '\\r';
        else if (char === '\b') replacement = '\\b';
        else if (char === '\f') replacement = '\\f';
        else if (char === '"') replacement = '\\"';
        else if (char === '\\') replacement = '\\\\';
        else if (isJsonControlCodePoint(code)) replacement = formatUnicodeEscapeCode(code);
        if (replacement !== undefined) {
            result += text.slice(unchangedStart, i) + replacement;
            unchangedStart = i + 1;
        }
    }
    if (unchangedStart === 0) return text;
    return unchangedStart < text.length ? result + text.slice(unchangedStart) : result;
};

export const formatDisplayEscapeSequence = (escape: string): string => {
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
        this.escapePlaceholderPrefix = '';
        this.indentCache = [''];
    }

    private prepareEscapePlaceholders(input: string): void {
        this.escapePlaceholderCounter = 0;
        this.escapePlaceholderPrefix = createCollisionFreeEscapePrefix(input);
    }

    // 解析 JSON5 / 兼容格式，支持非法转义、扩展关键字与高精度数字保护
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
                // 不是严格 JSON 时继续走单遍兼容解析器。
            }
        }

        const escapeToPlaceholder = new Map<string, string>();
        const data = parseCompatJson(input, {
            encodingMode: this.encodingMode,
            preserveNumberLiterals: this.preserveNumberLiterals,
            allocateEscapePlaceholder: (escapeSeq: string) => this.internEscapePlaceholder(escapeSeq, escapeMap, escapeToPlaceholder),
        });
        return { data, escapeMap };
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

    // 同一展示转义序列复用同一占位符，保证关闭解码时重复转义 key 语义去重并降低大文件内存。
    private internEscapePlaceholder(escapeSeq: string, escapeMap: Map<string, string>, escapeToPlaceholder: Map<string, string>): string {
        const displayKey = formatDisplayEscapeSequence(escapeSeq);
        const existing = escapeToPlaceholder.get(displayKey);
        if (existing !== undefined) return existing;
        const placeholder = this.createEscapePlaceholder();
        escapeMap.set(placeholder, escapeSeq);
        escapeToPlaceholder.set(displayKey, placeholder);
        return placeholder;
    }

    // 生成转义占位符
    private createEscapePlaceholder(): string {
        return formatEscapePlaceholder(this.escapePlaceholderPrefix, this.escapePlaceholderCounter++);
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
