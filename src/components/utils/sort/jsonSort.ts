// JSON 排序工具：包含字典序、长度、字段值比较与递归排序
import { defineOwnJsonProperty } from '../common';
import { compareJsonNumberLiterals } from '../jsonEngine/compareNumberLiterals';
import { restoreDisplayEscapeText } from '../jsonEngine/formatter';
import { normalizeJsonNumberLiteral, tryParseHighPrecisionWrapper } from '../jsonEngine/numberLiteral';

import { getValueByPathParts, isValidJsonPath, parsePathToParts } from './jsonPath';
import { isArrayOfArrays, resolveFieldSortTargets } from './jsonSortScope';

export type SortMethod = 'dictionary' | 'length' | 'field';
export type SortOrder = 'asc' | 'desc';
export type FieldSortErrorCode = 'field-sort-invalid-path' | 'field-sort-invalid-field' | 'field-sort-not-sortable';

export interface FieldSortErrorMessages {
    invalidPath: (path: string) => string;
    invalidField: (field: string) => string;
    notSortable: (path: string) => string;
}

// Constructing a collator for every comparison dominates large key/line sorts.
const dictionaryCollator = new Intl.Collator(undefined, { numeric: false, sensitivity: 'base' });
const fieldValueCollator = new Intl.Collator();
const MIXED_NUMERIC_LINE_RE = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

// Preserve JSON's own __proto__ key without invoking Object.prototype's setter.
const setOwnValue = (target: Record<string, unknown>, key: string, value: unknown): void => {
    defineOwnJsonProperty(target, key, value);
};

const resolveEscapeText = (text: string, escapeMap?: ReadonlyMap<string, string>): string =>
    escapeMap?.size ? restoreDisplayEscapeText(text, escapeMap) : text;

const projectScalarFieldValue = (value: unknown, escapeMap?: ReadonlyMap<string, string>): string => {
    if (value !== null && typeof value === 'object') return Object.prototype.toString.call(value);
    if (typeof value === 'string') {
        const literal = tryParseHighPrecisionWrapper(value);
        if (literal !== null) return normalizeJsonNumberLiteral(literal) ?? literal;
    }
    return resolveEscapeText(String(value), escapeMap);
};

const projectFieldValue = (value: unknown, escapeMap?: ReadonlyMap<string, string>): string => {
    if (!Array.isArray(value)) return projectScalarFieldValue(value, escapeMap);
    const active = new WeakSet<object>([value]);
    const stack: Array<{ array: unknown[]; index: number; parts: string[] }> = [{ array: value, index: 0, parts: [] }];
    while (stack.length > 0) {
        const frame = stack[stack.length - 1]!;
        if (frame.index >= frame.array.length) {
            stack.pop();
            active.delete(frame.array);
            const joined = frame.parts.join(',');
            if (stack.length === 0) return joined;
            stack[stack.length - 1]!.parts.push(joined);
            continue;
        }
        const item = frame.array[frame.index++];
        if (item == null) {
            frame.parts.push('');
        } else if (Array.isArray(item)) {
            if (active.has(item)) {
                frame.parts.push('[Circular]');
            } else {
                active.add(item);
                stack.push({ array: item, index: 0, parts: [] });
            }
        } else {
            frame.parts.push(projectScalarFieldValue(item, escapeMap));
        }
    }
    return '';
};

// 比较函数：字典序
export const compareDictionary = (a: string, b: string): number => {
    return dictionaryCollator.compare(a, b);
};

// 比较函数：按Key长度
export const compareLength = (a: string, b: string): number => {
    if (a.length !== b.length) {
        return a.length - b.length;
    }
    return compareDictionary(a, b);
};

// 比较两个值（用于字段排序）
export const compareFieldValues = (a: unknown, b: unknown, escapeMap?: ReadonlyMap<string, string>): number => {
    // JSON5 non-finite numbers are serialized as null, matching Diff sorting.
    const nullA = a == null || (typeof a === 'number' && !Number.isFinite(a));
    const nullB = b == null || (typeof b === 'number' && !Number.isFinite(b));
    if (nullA && nullB) return 0;
    if (nullA) return -1;
    if (nullB) return 1;

    const literalA = typeof a === 'string' ? tryParseHighPrecisionWrapper(a) : null;
    const literalB = typeof b === 'string' ? tryParseHighPrecisionWrapper(b) : null;
    // A fixed type order avoids cycles such as 2 < 10 < "15" < 2.
    // Only authenticated engine wrappers count as numbers; numeric strings do not.
    const rankA = typeof a === 'boolean' ? 1 : typeof a === 'number' || literalA !== null ? 2 : typeof a === 'string' ? 3 : Array.isArray(a) ? 4 : 5;
    const rankB = typeof b === 'boolean' ? 1 : typeof b === 'number' || literalB !== null ? 2 : typeof b === 'string' ? 3 : Array.isArray(b) ? 4 : 5;
    if (rankA !== rankB) return rankA - rankB;

    if (rankA === 1) return a === b ? 0 : a ? 1 : -1;
    if (rankA === 2) {
        if (typeof a === 'number' && typeof b === 'number') return a - b;
        return compareJsonNumberLiterals(
            literalA === null ? String(a) : normalizeJsonNumberLiteral(literalA)!,
            literalB === null ? String(b) : normalizeJsonNumberLiteral(literalB)!,
        );
    }

    // Preserve array comma projection without calling JSON data named toString.
    // Equal object projections stay stable; this does not recursively sort fields.
    return fieldValueCollator.compare(projectFieldValue(a, escapeMap), projectFieldValue(b, escapeMap));
};

// A field path is constant during a sort. Keep getValueByPathParts's empty-path and
// falsy-root behavior while reusing the existing own-property traversal.
const createFieldReader = (fieldPath: string): ((value: unknown) => unknown) => {
    if (!fieldPath) return (value: unknown) => value;
    const parts = parsePathToParts(fieldPath);
    return (value: unknown) => (value ? getValueByPathParts(value, parts) : value);
};

// 获取比较函数
export const getCompareFunction = (method: SortMethod, fieldPath?: string, escapeMap?: ReadonlyMap<string, string>): ((a: unknown, b: unknown) => number) => {
    switch (method) {
        case 'dictionary':
            return (a: unknown, b: unknown) => compareDictionary(resolveEscapeText(String(a), escapeMap), resolveEscapeText(String(b), escapeMap));
        case 'length':
            return (a: unknown, b: unknown) => compareLength(resolveEscapeText(String(a), escapeMap), resolveEscapeText(String(b), escapeMap));
        case 'field': {
            if (!fieldPath) return () => 0;
            const readField = createFieldReader(fieldPath);
            return (a: unknown, b: unknown) => {
                // 对于字段排序，a和b应该是对象或数组元素
                return compareFieldValues(readField(a), readField(b), escapeMap);
            };
        }
        default:
            return (a: unknown, b: unknown) => compareDictionary(resolveEscapeText(String(a), escapeMap), resolveEscapeText(String(b), escapeMap));
    }
};

const sortByExtractedKey = <T>(items: readonly T[], extractKey: (item: T) => unknown, order: SortOrder, escapeMap?: ReadonlyMap<string, string>): T[] => {
    const decorated = items.map((item) => ({ item, key: extractKey(item) }));
    decorated.sort((a, b) => {
        const result = compareFieldValues(a.key, b.key, escapeMap);
        return order === 'asc' ? result : -result;
    });
    return decorated.map((entry) => entry.item);
};

const sortArrayByFieldWithReader = (items: unknown[], readField: (value: unknown) => unknown, order: SortOrder, escapeMap?: ReadonlyMap<string, string>): unknown[] =>
    sortByExtractedKey(items, readField, order, escapeMap);

// 迭代式递归排序 JSON 对象（避免深层嵌套栈溢出）
export const sortJsonObject = (obj: unknown, method: SortMethod, order: SortOrder, fieldPath?: string, escapeMap?: ReadonlyMap<string, string>): unknown => {
    if (obj === null || typeof obj !== 'object') {
        return obj;
    }

    const isFieldSort = method === 'field' && Boolean(fieldPath);
    const readField = isFieldSort ? createFieldReader(fieldPath!) : null;
    const keyCompareFn = isFieldSort ? null : getCompareFunction(method, fieldPath, escapeMap);
    const createShell = (value: unknown): unknown => (Array.isArray(value) ? new Array<unknown>(value.length) : {});
    const root = createShell(obj);
    const stack: Array<{ source: unknown; target: unknown }> = [{ source: obj, target: root }];

    while (stack.length > 0) {
        const { source, target } = stack.pop()!;
        if (Array.isArray(source)) {
            const ordered = readField ? sortArrayByFieldWithReader(source, readField, order, escapeMap) : source;
            const targetArr = target as unknown[];
            for (let i = 0; i < ordered.length; i++) {
                const item = ordered[i];
                if (item !== null && typeof item === 'object') {
                    const child = createShell(item);
                    targetArr[i] = child;
                    stack.push({ source: item, target: child });
                } else {
                    targetArr[i] = item;
                }
            }
            continue;
        }

        const record = source as Record<string, unknown>;
        const targetRecord = target as Record<string, unknown>;
        if (readField) {
            const keys = Object.keys(record);
            let hasArrayValues = false;
            for (let i = 0; i < keys.length; i++) {
                if (Array.isArray(record[keys[i]!])) {
                    hasArrayValues = true;
                    break;
                }
            }
            const orderedKeys = hasArrayValues
                ? keys
                : sortByExtractedKey(keys, (key) => readField(record[key]), order, escapeMap);
            for (let i = 0; i < orderedKeys.length; i++) {
                const key = orderedKeys[i]!;
                const value = record[key];
                if (value !== null && typeof value === 'object') {
                    const child = createShell(value);
                    setOwnValue(targetRecord, key, child);
                    stack.push({ source: value, target: child });
                } else {
                    setOwnValue(targetRecord, key, value);
                }
            }
        } else {
            const compareFn = keyCompareFn!;
            const sortedKeys = Object.keys(record).sort((a, b) => {
                const result = compareFn(a, b);
                return order === 'asc' ? result : -result;
            });
            for (let i = 0; i < sortedKeys.length; i++) {
                const key = sortedKeys[i]!;
                const value = record[key];
                if (value !== null && typeof value === 'object') {
                    const child = createShell(value);
                    setOwnValue(targetRecord, key, child);
                    stack.push({ source: value, target: child });
                } else {
                    setOwnValue(targetRecord, key, value);
                }
            }
        }
    }

    return root;
};

// 按字段值排序数据
export const sortJsonByField = (data: unknown, fieldPath: string, order: SortOrder = 'asc', escapeMap?: ReadonlyMap<string, string>): unknown => {
    if (!data) return data;

    // 如果是数组，检查数组元素是否也是数组（处理[*].path的情况）
    if (Array.isArray(data)) {
        const readField = createFieldReader(fieldPath);
        if (isArrayOfArrays(data)) {
            return data.map((subArray) => (Array.isArray(subArray) ? sortArrayByFieldWithReader(subArray, readField, order, escapeMap) : subArray));
        }
        return sortArrayByFieldWithReader(data, readField, order, escapeMap);
    }

    // 如果是对象，检查对象的值是否是数组
    if (typeof data === 'object' && data !== null) {
        const record = data as Record<string, unknown>;
        const keys = Object.keys(record);
        if (keys.length === 0) return {};
        // 如果顶层是对象且其值不是数组（比如 map），支持按 value 的子字段对键进行排序
        const values = Object.values(record);
        const allValuesAreObjects = values.every((v) => typeof v === 'object' && v !== null && !Array.isArray(v));
        const allValuesArePrimitive = values.every((v) => (typeof v !== 'object' || v === null) && !Array.isArray(v));

        // 情况A：每个 value 是对象（例如 { id: 1 }），且用户填写了 fieldPath 或者可以自动回退到 value.<field>
        if (allValuesAreObjects && fieldPath) {
            // 支持直接写 value.id，也支持简写 id（尝试回退）。
            const readField = createFieldReader(fieldPath);
            const readFallback = fieldPath.startsWith('value.') ? null : createFieldReader(fieldPath.startsWith('[') ? 'value' + fieldPath : 'value.' + fieldPath);
            const sortedKeys = sortByExtractedKey(
                keys,
                (key) => {
                    const obj = record[key];
                    const value = readField(obj);
                    return value == null && readFallback ? readFallback(obj) : value;
                },
                order,
                escapeMap,
            );
            const sortedObj: Record<string, unknown> = {};
            for (const k of sortedKeys) {
                setOwnValue(sortedObj, k, record[k]);
            }
            return sortedObj;
        }
        // 情况B：每个 value 是原始类型（number/string/boolean/null），用户无需填写字段，直接按 value 排序
        if (allValuesArePrimitive) {
            const sortedKeys = sortByExtractedKey(keys, (key) => record[key], order, escapeMap);
            const sortedObj: Record<string, unknown> = {};
            for (const k of sortedKeys) {
                setOwnValue(sortedObj, k, record[k]);
            }
            return sortedObj;
        }
        // Only the mixed/array branch needs this reconstruction. Map sorts above
        // already build their own ordered object, so do not copy it twice.
        const readField = createFieldReader(fieldPath);
        const result: Record<string, unknown> = {};
        for (const key of keys) {
            const value = record[key];
            setOwnValue(result, key, Array.isArray(value) ? sortArrayByFieldWithReader(value, readField, order, escapeMap) : value);
        }
        return result;
    }

    return data;
};

const createFieldSortError = (code: FieldSortErrorCode, path: string, message: string): Error & { code: FieldSortErrorCode; path: string } => {
    const error = new Error(message) as Error & { code: FieldSortErrorCode; path: string };
    error.code = code;
    error.path = path;
    return error;
};

/** Reorders matching containers under rootPath by fieldName; clones only when preserving shared demo fixtures. */
export const applyFieldSortToData = (data: unknown, rootPath: string, fieldName: string, order: SortOrder, escapeMap?: ReadonlyMap<string, string>, options?: { clone?: boolean; messages?: FieldSortErrorMessages }): unknown => {
    const path = rootPath.trim();
    const field = fieldName.trim();
    if (!isValidJsonPath(path)) {
        throw createFieldSortError('field-sort-invalid-path', path, options?.messages?.invalidPath(path) ?? `Invalid JSON path: ${path}`);
    }
    if (!isValidJsonPath(field)) {
        throw createFieldSortError('field-sort-invalid-field', field, options?.messages?.invalidField(field) ?? `Invalid JSON path: ${field}`);
    }
    let result = options?.clone ? JSON.parse(JSON.stringify(data)) : data;
    const targets = [...resolveFieldSortTargets(result, path)];
    if (path && !path.includes('[*]') && targets.length === 0) {
        throw createFieldSortError('field-sort-not-sortable', path, options?.messages?.notSortable(path) ?? `Path is not sortable: ${path}`);
    }
    for (const target of targets) {
        const sorted = sortJsonByField(target.value, field, order, escapeMap);
        if (target.parent === null) result = sorted;
        else defineOwnJsonProperty(target.parent, target.key!, sorted);
    }
    return result;
};

// 排序字符串行（每行一个字符串，保持原始文本）
// method:
//   - 'dictionary' / 'length' 同名 JSON 排序逻辑；
//   - 'mixed'（用于"按字段排序"场景的文本行降级）：纯数字行作为数值比较，非数字行按字典序比较；
//     升序时"数字组在前 + 字符串组在后"，降序时整体反过来。
export const sortStringLines = (input: string, method: 'dictionary' | 'length' | 'mixed', order: SortOrder): string => {
    const lines = input
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);

    if (method === 'mixed') {
        const isNumeric = (line: string) => MIXED_NUMERIC_LINE_RE.test(line);
        const numericLines = lines.filter(isNumeric);
        const otherLines = lines.filter((line) => !isNumeric(line));

        numericLines.sort((a, b) => {
            const diff = compareJsonNumberLiterals(a, b);
            return order === 'asc' ? diff : -diff;
        });
        otherLines.sort((a, b) => {
            const diff = dictionaryCollator.compare(a, b);
            return order === 'asc' ? diff : -diff;
        });

        const ordered = order === 'asc' ? [...numericLines, ...otherLines] : [...otherLines, ...numericLines];
        return ordered.join('\n');
    }

    const sortedLines = lines.sort((a, b) => {
        let result: number;

        if (method === 'dictionary') {
            result = dictionaryCollator.compare(a, b);
        } else if (method === 'length') {
            if (a.length !== b.length) {
                result = a.length - b.length;
            } else {
                result = dictionaryCollator.compare(a, b);
            }
        } else {
            result = 0;
        }

        return order === 'asc' ? result : -result;
    });

    return sortedLines.join('\n');
};
