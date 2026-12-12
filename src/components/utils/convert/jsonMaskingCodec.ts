import { defineOwnJsonProperty } from '../common';
import { ESCAPE_PLACEHOLDER_LENGTH, ESCAPE_PLACEHOLDER_START } from '../jsonEngine/formatter';
import { tryParseHighPrecisionWrapper } from '../jsonEngine/numberLiteral';
import { parseJsonInput, stringifyJsonValue } from '../jsonEngine/service';

const decodeJson5EscapeSequence = (escape: string): string => {
    if (escape.length < 2 || escape[0] !== '\\') return escape;
    const tag = escape[1]!;
    if (tag === 'u') return /^\\u[0-9a-fA-F]{4}$/.test(escape) ? String.fromCharCode(parseInt(escape.slice(2), 16)) : escape;
    if (tag === 'x') return /^\\x[0-9a-fA-F]{2}$/.test(escape) ? String.fromCharCode(parseInt(escape.slice(2), 16)) : escape;
    if (tag >= '1' && tag <= '9') return escape;
    switch (tag) {
        case '0': return '\0';
        case 'v': return '\v';
        case 'b': return '\b';
        case 'f': return '\f';
        case 'n': return '\n';
        case 'r': return '\r';
        case 't': return '\t';
        default: return escape.slice(1);
    }
};

/** Internal numeric values must have the engine's runtime seal, not a user-forgeable marker. */
export const isMarkedNumberString = (value: unknown): value is string =>
    typeof value === 'string' && tryParseHighPrecisionWrapper(value) !== null;

export const extractMarkedNumber = (value: string): string => {
    const literal = tryParseHighPrecisionWrapper(value);
    if (literal === null) throw new TypeError('Expected a protected JSON number');
    return literal;
};

/** Masking operates on semantic strings, never the formatter's multi-character tokens. */
export const parseMaskingInput = (input: string, indentSize = 2): { data: unknown; stringify: (value: unknown) => string } => {
    const options = { indentSize, arrayNewLine: true, preserveNumberLiterals: true, encodingMode: false };
    const parsed = parseJsonInput(input, options);
    const decodedEscapes = new Map<string, string>();
    const outputEscapes = new Map<string, string>();
    for (const [token, escape] of parsed.escapeMap) {
        // JSON5 escape semantics differ from the formatter's optional UTF-8 decoder.
        // Decode only registered source escapes, not literal backslash text in data.
        const decoded = decodeJson5EscapeSequence(escape);
        decodedEscapes.set(token, decoded);
        if (/^\\u[0-9a-fA-F]{4}$/.test(escape)) {
            outputEscapes.set(token, escape);
        }
    }
    const decodeString = (value: string): string => {
        // Registered escapes always start with ESCAPE_PLACEHOLDER_START; ordinary strings need no rebuild.
        if (decodedEscapes.size === 0 || !value.includes(ESCAPE_PLACEHOLDER_START)) return value;
        let result = '';
        for (let i = 0; i < value.length;) {
            const token = value[i] === ESCAPE_PLACEHOLDER_START ? value.slice(i, i + ESCAPE_PLACEHOLDER_LENGTH) : '';
            const decoded = decodedEscapes.get(token);
            if (decoded !== undefined) { result += decoded; i += token.length; }
            else { result += value[i++]; }
        }
        return result;
    };
    const encodeString = (value: string, original: unknown): string => {
        if (typeof original !== 'string' || outputEscapes.size === 0 || !original.includes(ESCAPE_PLACEHOLDER_START)) return value;
        const decoded = decodeString(original);
        let prefix = 0;
        while (prefix < value.length && prefix < decoded.length && value[prefix] === decoded[prefix]) prefix++;
        let suffix = 0;
        while (suffix < value.length - prefix && suffix < decoded.length - prefix &&
            value[value.length - 1 - suffix] === decoded[decoded.length - 1 - suffix]) suffix++;
        const spellings = new Map<number, string>();
        for (let i = 0, position = 0; i < original.length;) {
            const token = original[i] === ESCAPE_PLACEHOLDER_START ? original.slice(i, i + ESCAPE_PLACEHOLDER_LENGTH) : '';
            const text = decodedEscapes.get(token);
            if (text !== undefined) {
                if (outputEscapes.has(token)) spellings.set(position, token);
                position += text.length;
                i += token.length;
            } else { i++; position++; }
        }
        let result = '';
        for (let i = 0; i < value.length; i++) {
            const sourceIndex = i < prefix ? i : i >= value.length - suffix ? decoded.length - (value.length - i) : -1;
            result += spellings.get(sourceIndex) ?? value[i];
        }
        return result;
    };
    const mapStrings = (value: unknown, transform: (text: string) => string): unknown => {
        if (typeof value === 'string') return isMarkedNumberString(value) ? value : transform(value);
        if (Array.isArray(value)) return value.map(item => mapStrings(item, transform));
        if (value && typeof value === 'object') {
            const record = value as Record<string, unknown>;
            const result = Object.create(null) as Record<string, unknown>;
            for (const key of Object.keys(record)) {
                defineOwnJsonProperty(result, transform(key), mapStrings(record[key], transform));
            }
            return result;
        }
        return value;
    };
    const restoreSpellings = (value: unknown, original: unknown): unknown => {
        if (typeof value === 'string') return isMarkedNumberString(value) ? value : encodeString(value, original);
        if (Array.isArray(value)) return value.map((item, index) => restoreSpellings(item, Array.isArray(original) ? original[index] : undefined));
        if (value && typeof value === 'object') {
            const record = value as Record<string, unknown>;
            const originalRecord = original && typeof original === 'object' && !Array.isArray(original)
                ? (original as Record<string, unknown>)
                : null;
            const sourceKeys = new Map<string, string>();
            if (originalRecord) {
                for (const key of Object.keys(originalRecord)) sourceKeys.set(decodeString(key), key);
            }
            const result = Object.create(null) as Record<string, unknown>;
            for (const key of Object.keys(record)) {
                const sourceKey = sourceKeys.get(key);
                defineOwnJsonProperty(
                    result,
                    encodeString(key, sourceKey),
                    restoreSpellings(record[key], sourceKey === undefined || !originalRecord ? undefined : originalRecord[sourceKey]),
                );
            }
            return result;
        }
        return value;
    };
    return {
        data: mapStrings(parsed.data, decodeString),
        stringify: value => stringifyJsonValue(restoreSpellings(value, parsed.data), outputEscapes, options),
    };
};
