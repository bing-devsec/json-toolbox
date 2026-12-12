// JSON 排序工具：包含字典序、长度、字段值比较与递归排序
import { defineOwnJsonProperty } from '../common';
import { compareJsonNumberLiterals } from '../jsonEngine/compareNumberLiterals';
import { restoreDisplayEscapeText } from '../jsonEngine/formatter';
import { normalizeJsonNumberLiteral, tryParseHighPrecisionWrapper } from '../jsonEngine/numberLiteral';

import { getValueByPathParts, parsePathToParts } from './jsonPath';

export type SortMethod = 'dictionary' | 'length' | 'field';
export type SortOrder = 'asc' | 'desc';

// Constructing a collator for every comparison dominates large key/line sorts.
const dictionaryCollator = new Intl.Collator(undefined, { numeric: false, sensitivity: 'base' });

// Preserve JSON's own __proto__ key without invoking Object.prototype's setter.
const setOwnValue = (target: Record<string, unknown>, key: string, value: unknown): void => {
    defineOwnJsonProperty(target, key, value);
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
    const project = (value: unknown): string => {
        if (Array.isArray(value)) return value.map(item => item == null ? '' : project(item)).join(',');
        if (value !== null && typeof value === 'object') return Object.prototype.toString.call(value);
        return restoreDisplayEscapeText(String(value), escapeMap);
    };
    return project(a).localeCompare(project(b));
};

// A field path is constant during a sort. Keep getValueByPath's empty-path and
// falsy-root behavior while reusing the existing own-property traversal.
const createFieldReader = (fieldPath: string): ((value: unknown) => unknown) => {
    if (!fieldPath) return (value: unknown) => value;
    const parts = parsePathToParts(fieldPath);
    return (value: unknown) => value ? getValueByPathParts(value, parts) : value;
};

// 获取比较函数
export const getCompareFunction = (method: SortMethod, fieldPath?: string, escapeMap?: ReadonlyMap<string, string>): ((a: unknown, b: unknown) => number) => {
    switch (method) {
        case 'dictionary':
            return (a: unknown, b: unknown) => compareDictionary(restoreDisplayEscapeText(String(a), escapeMap), restoreDisplayEscapeText(String(b), escapeMap));
        case 'length':
            return (a: unknown, b: unknown) => compareLength(restoreDisplayEscapeText(String(a), escapeMap), restoreDisplayEscapeText(String(b), escapeMap));
        case 'field': {
            if (!fieldPath) return () => 0;
            const readField = createFieldReader(fieldPath);
            return (a: unknown, b: unknown) => {
                // 对于字段排序，a和b应该是对象或数组元素
                const valueA = readField(a);
                const valueB = readField(b);

                return compareFieldValues(valueA, valueB, escapeMap);
            };
        }
        default:
            return (a: unknown, b: unknown) => compareDictionary(restoreDisplayEscapeText(String(a), escapeMap), restoreDisplayEscapeText(String(b), escapeMap));
    }
};

const sortArrayByField = (items: unknown[], fieldPath: string, order: SortOrder, escapeMap?: ReadonlyMap<string, string>): unknown[] => {
    const readField = createFieldReader(fieldPath);
    return [...items].sort((a, b) => {
        const result = compareFieldValues(readField(a), readField(b), escapeMap);
        return order === 'asc' ? result : -result;
    });
};

// 迭代式递归排序 JSON 对象（避免深层嵌套栈溢出）
export const sortJsonObject = (obj: unknown, method: SortMethod, order: SortOrder, fieldPath?: string, escapeMap?: ReadonlyMap<string, string>): unknown => {
    if (obj === null || typeof obj !== 'object') {
        return obj;
    }

    const createShell = (value: unknown): unknown => (Array.isArray(value) ? new Array<unknown>(value.length) : {});
    const root = createShell(obj);
    const stack: Array<{ source: unknown; target: unknown }> = [{ source: obj, target: root }];

    while (stack.length > 0) {
        const { source, target } = stack.pop()!;
        if (Array.isArray(source)) {
            const ordered = method === 'field' && fieldPath ? sortArrayByField(source, fieldPath, order, escapeMap) : source;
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
        let orderedEntries: Array<[string, unknown]>;
        if (method === 'field' && fieldPath) {
            const entries = Object.entries(record);
            const hasArrayValues = entries.some(([, val]) => Array.isArray(val));
            if (hasArrayValues) {
                orderedEntries = entries;
            } else {
                const compareFn = getCompareFunction(method, fieldPath, escapeMap);
                orderedEntries = entries.sort(([, valA], [, valB]) => {
                    const result = compareFn(valA, valB);
                    return order === 'asc' ? result : -result;
                });
            }
        } else {
            const compareFn = getCompareFunction(method, fieldPath, escapeMap);
            const sortedKeys = Object.keys(record).sort((a, b) => {
                const result = compareFn(a, b);
                return order === 'asc' ? result : -result;
            });
            orderedEntries = sortedKeys.map((key) => [key, record[key]]);
        }

        for (const [key, value] of orderedEntries) {
            if (value !== null && typeof value === 'object') {
                const child = createShell(value);
                setOwnValue(targetRecord, key, child);
                stack.push({ source: value, target: child });
            } else {
                setOwnValue(targetRecord, key, value);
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
        // 检查第一个元素是否是数组
        if (data.length > 0 && Array.isArray(data[0])) {
            // 这是一个数组的数组，对每个子数组进行排序
            return data.map((subArray) => Array.isArray(subArray) ? sortArrayByField(subArray, fieldPath, order, escapeMap) : subArray);
        }
        return sortArrayByField(data, fieldPath, order, escapeMap);
    }

    // 如果是对象，检查对象的值是否是数组
    if (typeof data === 'object' && data !== null) {
        const record = data as Record<string, unknown>;
        // 如果顶层是对象且其值不是数组（比如 map），支持按 value 的子字段对键进行排序
        const values = Object.values(record);
        const allValuesAreObjects = values.every((v) => typeof v === 'object' && v !== null && !Array.isArray(v));
        const allValuesArePrimitive = values.every((v) => (typeof v !== 'object' || v === null) && !Array.isArray(v));

        // 情况A：每个 value 是对象（例如 { id: 1 }），且用户填写了 fieldPath 或者可以自动回退到 value.<field>
        if (allValuesAreObjects && fieldPath) {
            const entries = Object.entries(record);
            // 支持直接写 value.id，也支持简写 id（尝试回退）。
            const readField = createFieldReader(fieldPath);
            const readFallback = fieldPath.startsWith('value.') ? null : createFieldReader(fieldPath.startsWith('[') ? 'value' + fieldPath : 'value.' + fieldPath);
            const extractValue = (obj: unknown) => {
                const value = readField(obj);
                return value == null && readFallback ? readFallback(obj) : value;
            };
            entries.sort((a, b) => {
                const valueA = extractValue(a[1]);
                const valueB = extractValue(b[1]);
                const cmp = compareFieldValues(valueA, valueB, escapeMap);
                return order === 'asc' ? cmp : -cmp;
            });
            const sortedObj: Record<string, unknown> = {};
            for (const [k, v] of entries) {
                setOwnValue(sortedObj, k, v);
            }
            return sortedObj;
        }
        // 情况B：每个 value 是原始类型（number/string/boolean/null），用户无需填写字段，直接按 value 排序
        if (allValuesArePrimitive) {
            const entries = Object.entries(record);
            entries.sort((a, b) => {
                const valueA = a[1];
                const valueB = b[1];
                const cmp = compareFieldValues(valueA, valueB, escapeMap);
                return order === 'asc' ? cmp : -cmp;
            });
            const sortedObj: Record<string, unknown> = {};
            for (const [k, v] of entries) {
                setOwnValue(sortedObj, k, v);
            }
            return sortedObj;
        }
        // Only the mixed/array branch needs this reconstruction. Map sorts above
        // already build their own ordered object, so do not copy it twice.
        const result: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(record)) {
            setOwnValue(result, key, Array.isArray(value) ? sortArrayByField(value, fieldPath, order, escapeMap) : value);
        }
        return result;
    }

    return data;
};

// 排序字符串行（每行一个字符串，保持原始文本）
// method:
//   - 'dictionary' / 'length' 同名 JSON 排序逻辑；
//   - 'mixed'（用于"按字段排序"场景的文本行降级）：纯数字行作为数值比较，非数字行按字典序比较；
//     升序时"数字组在前 + 字符串组在后"，降序时整体反过来。
export const sortStringLines = (input: string, method: 'dictionary' | 'length' | 'mixed', order: SortOrder): string => {
    const lines = input
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0);

    if (method === 'mixed') {
        const isNumeric = (line: string) => /^-?\d+(\.\d+)?$/.test(line);
        const numericLines = lines.filter(isNumeric);
        const otherLines = lines.filter((line) => !isNumeric(line));

        numericLines.sort((a, b) => {
            const diff = parseFloat(a) - parseFloat(b);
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
