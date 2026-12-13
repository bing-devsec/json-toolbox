import { defineOwnJsonProperty } from '../common';
import { ESCAPE_PLACEHOLDER_LENGTH, ESCAPE_PLACEHOLDER_START } from '../jsonEngine/formatter';
import { tryParseHighPrecisionWrapper } from '../jsonEngine/numberLiteral';
import { parseJsonInput, stringifyJsonValue } from '../jsonEngine/service';

export type ArraySourceIndexMap = WeakMap<readonly unknown[], readonly number[]>;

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

/** 内部数值必须带有引擎的运行时封装标记，而非可由用户伪造的普通标记。 */
export const isMarkedNumberString = (value: unknown): value is string =>
    typeof value === 'string' && tryParseHighPrecisionWrapper(value) !== null;

export const extractMarkedNumber = (value: string): string => {
    const literal = tryParseHighPrecisionWrapper(value);
    if (literal === null) throw new TypeError('Expected a protected JSON number');
    return literal;
};

const createEmptyContainer = (sample: unknown): unknown[] | Record<string, unknown> =>
    Array.isArray(sample) ? new Array<unknown>(sample.length) : Object.create(null);

/** 脱敏仅作用于语义化字符串，而非格式化器的多字符占位 token。 */
export const parseMaskingInput = (input: string, indentSize = 2): { data: unknown; stringify: (value: unknown, arraySourceIndices?: ArraySourceIndexMap) => string } => {
    const options = { indentSize, arrayNewLine: true, preserveNumberLiterals: true, encodingMode: false };
    const parsed = parseJsonInput(input, options);
    const decodedEscapes = new Map<string, string>();
    const outputEscapes = new Map<string, string>();
    for (const [token, escape] of parsed.escapeMap) {
        // JSON5 转义语义与格式化器的可选 UTF-8 解码器不同。
        // 仅解码已注册的源转义序列，不处理数据中的字面反斜杠文本。
        const decoded = decodeJson5EscapeSequence(escape);
        decodedEscapes.set(token, decoded);
        if (/^\\u[0-9a-fA-F]{4}$/.test(escape)) {
            outputEscapes.set(token, escape);
        }
    }
    const decodeString = (value: string): string => {
        // 已注册的转义占位符始终以 ESCAPE_PLACEHOLDER_START 开头；普通字符串无需重建。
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
        if (!value || typeof value !== 'object') return value;

        const root = createEmptyContainer(value);
        const stack: Array<{ source: unknown; target: unknown[] | Record<string, unknown> }> = [{ source: value, target: root }];
        while (stack.length > 0) {
            const frame = stack.pop()!;
            if (Array.isArray(frame.source)) {
                const targetArr = frame.target as unknown[];
                for (let i = 0; i < frame.source.length; i++) {
                    const item = frame.source[i];
                    if (typeof item === 'string') {
                        targetArr[i] = isMarkedNumberString(item) ? item : transform(item);
                    } else if (item && typeof item === 'object') {
                        const child = createEmptyContainer(item);
                        targetArr[i] = child;
                        stack.push({ source: item, target: child });
                    } else {
                        targetArr[i] = item;
                    }
                }
            } else {
                const record = frame.source as Record<string, unknown>;
                const targetObj = frame.target as Record<string, unknown>;
                for (const key of Object.keys(record)) {
                    const propVal = record[key];
                    const nextKey = transform(key);
                    if (typeof propVal === 'string') {
                        defineOwnJsonProperty(targetObj, nextKey, isMarkedNumberString(propVal) ? propVal : transform(propVal));
                    } else if (propVal && typeof propVal === 'object') {
                        const child = createEmptyContainer(propVal);
                        defineOwnJsonProperty(targetObj, nextKey, child);
                        stack.push({ source: propVal, target: child });
                    } else {
                        defineOwnJsonProperty(targetObj, nextKey, propVal);
                    }
                }
            }
        }
        return root;
    };
    const restoreSpellings = (value: unknown, original: unknown, arraySourceIndices?: ArraySourceIndexMap): unknown => {
        if (typeof value === 'string') return isMarkedNumberString(value) ? value : encodeString(value, original);
        if (!value || typeof value !== 'object') return value;

        const root = createEmptyContainer(value);
        const stack: Array<{ value: unknown; original: unknown; target: unknown[] | Record<string, unknown> }> = [
            { value, original, target: root },
        ];
        while (stack.length > 0) {
            const frame = stack.pop()!;
            if (Array.isArray(frame.value)) {
                const arr = frame.value as unknown[];
                const origArr = Array.isArray(frame.original) ? frame.original : null;
                const indexMap = origArr && arraySourceIndices ? arraySourceIndices.get(arr) : undefined;
                const targetArr = frame.target as unknown[];
                for (let i = 0; i < arr.length; i++) {
                    const item = arr[i];
                    const origIdx = indexMap ? indexMap[i] : i;
                    const origItem = origArr && origIdx !== undefined ? origArr[origIdx] : undefined;
                    if (typeof item === 'string') {
                        targetArr[i] = isMarkedNumberString(item) ? item : encodeString(item, origItem);
                    } else if (item && typeof item === 'object') {
                        const child = createEmptyContainer(item);
                        targetArr[i] = child;
                        stack.push({ value: item, original: origItem, target: child });
                    } else {
                        targetArr[i] = item;
                    }
                }
            } else {
                const record = frame.value as Record<string, unknown>;
                const originalRecord = frame.original && typeof frame.original === 'object' && !Array.isArray(frame.original)
                    ? (frame.original as Record<string, unknown>)
                    : null;
                const sourceKeys = new Map<string, string>();
                if (originalRecord) {
                    for (const key of Object.keys(originalRecord)) sourceKeys.set(decodeString(key), key);
                }
                const targetObj = frame.target as Record<string, unknown>;
                for (const key of Object.keys(record)) {
                    const propVal = record[key];
                    const sourceKey = sourceKeys.get(key);
                    const nextKey = encodeString(key, sourceKey);
                    const origChild = sourceKey === undefined || !originalRecord ? undefined : originalRecord[sourceKey];
                    if (typeof propVal === 'string') {
                        defineOwnJsonProperty(targetObj, nextKey, isMarkedNumberString(propVal) ? propVal : encodeString(propVal, origChild));
                    } else if (propVal && typeof propVal === 'object') {
                        const child = createEmptyContainer(propVal);
                        defineOwnJsonProperty(targetObj, nextKey, child);
                        stack.push({ value: propVal, original: origChild, target: child });
                    } else {
                        defineOwnJsonProperty(targetObj, nextKey, propVal);
                    }
                }
            }
        }
        return root;
    };
    return {
        data: mapStrings(parsed.data, decodeString),
        stringify: (value, arraySourceIndices) => stringifyJsonValue(
            outputEscapes.size === 0 ? value : restoreSpellings(value, parsed.data, arraySourceIndices),
            outputEscapes,
            options,
        ),
    };
};
