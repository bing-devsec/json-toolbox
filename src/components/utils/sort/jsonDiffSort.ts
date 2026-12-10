// JSON 规范排序工具：Diff 模式与右键数组排序共用同一套递归比较规则。
import { defineOwnJsonProperty } from '../common';
import { compareJsonNumberLiterals } from '../jsonEngine/compareNumberLiterals';
import { restoreDisplayEscapeText } from '../jsonEngine/formatter';
import { normalizeJsonNumberLiteral, tryParseHighPrecisionWrapper, tryReadHighPrecisionWrapperObject } from '../jsonEngine/numberLiteral';

export type JsonCanonicalSortOrder = 'asc' | 'desc';

interface DiffSortOptions {
    sortArrays: boolean;
    sortOrder: JsonCanonicalSortOrder;
    escapeMap?: ReadonlyMap<string, string>;
}

const compareText = (a: string, b: string, escapeMap?: ReadonlyMap<string, string>): number => {
    const resolvedA = restoreDisplayEscapeText(a, escapeMap);
    const resolvedB = restoreDisplayEscapeText(b, escapeMap);
    if (resolvedA === resolvedB) return 0;
    return resolvedA < resolvedB ? -1 : 1;
};

const applySortOrder = (result: number, order: DiffSortOptions['sortOrder']): number => {
    return order === 'asc' ? result : -result;
};

const getHighPrecisionNumberLiteral = (value: unknown): string | null => {
    const literal = typeof value === 'string' ? tryParseHighPrecisionWrapper(value) : tryReadHighPrecisionWrapperObject(value);
    return literal === null ? null : normalizeJsonNumberLiteral(literal);
};

const getDiffSortRank = (value: unknown): 0 | 1 | 2 | 3 | 4 | 5 => {
    if (value === null || value === undefined || typeof value === 'function' || typeof value === 'symbol') {
        return 0;
    }

    if (getHighPrecisionNumberLiteral(value) !== null) return 2;
    if (typeof value === 'boolean') return 1;
    if (typeof value === 'number') return Number.isFinite(value) ? 2 : 0;
    if (typeof value === 'string') return 3;
    if (Array.isArray(value)) return 4;
    if (typeof value === 'object') return 5;

    return 0;
};

const getNumberLiteralForDiffSort = (value: unknown): string => {
    return getHighPrecisionNumberLiteral(value) ?? (typeof value === 'number' && Number.isFinite(value) ? String(value) : '0');
};

const compareDiffSortValues = (a: unknown, b: unknown, escapeMap?: ReadonlyMap<string, string>): number => {
    const rankA = getDiffSortRank(a);
    const rankB = getDiffSortRank(b);
    if (rankA !== rankB) return rankA - rankB;

    switch (rankA) {
        case 0:
            return 0;
        case 1:
            return a === b ? 0 : a ? 1 : -1;
        case 2:
            // Native finite numbers already have their represented numeric value.
            if (typeof a === 'number' && typeof b === 'number') return a - b;
            return compareJsonNumberLiterals(getNumberLiteralForDiffSort(a), getNumberLiteralForDiffSort(b));
        case 3:
            return compareText(String(a), String(b), escapeMap);
        case 4:
            return compareDiffSortArrays(a as unknown[], b as unknown[], escapeMap);
        case 5:
            return compareDiffSortObjects(a as Record<string, unknown>, b as Record<string, unknown>, escapeMap);
        default:
            return 0;
    }
};

const compareDiffSortArrays = (a: unknown[], b: unknown[], escapeMap?: ReadonlyMap<string, string>): number => {
    const maxLength = Math.min(a.length, b.length);
    for (let i = 0; i < maxLength; i++) {
        const result = compareDiffSortValues(a[i], b[i], escapeMap);
        if (result !== 0) return result;
    }
    return a.length - b.length;
};

const compareDiffSortObjects = (a: Record<string, unknown>, b: Record<string, unknown>, escapeMap?: ReadonlyMap<string, string>): number => {
    const keysA = Object.keys(a).sort((x, y) => compareText(x, y, escapeMap));
    const keysB = Object.keys(b).sort((x, y) => compareText(x, y, escapeMap));
    const maxLength = Math.min(keysA.length, keysB.length);

    for (let i = 0; i < maxLength; i++) {
        const keyResult = compareText(keysA[i], keysB[i], escapeMap);
        if (keyResult !== 0) return keyResult;

        const valueResult = compareDiffSortValues(a[keysA[i]], b[keysB[i]], escapeMap);
        if (valueResult !== 0) return valueResult;
    }

    return keysA.length - keysB.length;
};

const normalizeNodeForDiffSort = (value: unknown, options: DiffSortOptions, seen: WeakMap<object, unknown>): unknown => {
    if (value === null || value === undefined || typeof value !== 'object') {
        return value;
    }

    if (tryReadHighPrecisionWrapperObject(value) !== null) {
        return value;
    }

    const cached = seen.get(value);
    if (cached) return cached;

    if (Array.isArray(value)) {
        const normalizedItems: unknown[] = [];
        seen.set(value, normalizedItems);

        for (const item of value) {
            normalizedItems.push(normalizeNodeForDiffSort(item, options, seen));
        }

        if (!options.sortArrays) {
            return normalizedItems;
        }

        const sortedItems = normalizedItems
            .map((item, index) => ({
                item,
                index,
            }))
            .sort((a, b) => {
                const result = compareDiffSortValues(a.item, b.item, options.escapeMap);
                return result === 0 ? a.index - b.index : applySortOrder(result, options.sortOrder);
            })
            .map(({ item }) => item);
        seen.set(value, sortedItems);
        return sortedItems;
    }

    const result: Record<string, unknown> = {};
    const record = value as Record<string, unknown>;
    seen.set(value, result);

    for (const key of Object.keys(record).sort((a, b) => applySortOrder(compareText(a, b, options.escapeMap), options.sortOrder))) {
        // JSON keys are data, including __proto__; never invoke inherited setters.
        defineOwnJsonProperty(result, key, normalizeNodeForDiffSort(record[key], options, seen));
    }

    return result;
};

export const sortJsonForDiff = (data: unknown, options: DiffSortOptions): unknown => {
    return normalizeNodeForDiffSort(data, options, new WeakMap<object, unknown>());
};

export const sortJsonArrayByCanonicalKey = (array: unknown[], sortOrder: JsonCanonicalSortOrder): unknown[] => {
    return normalizeNodeForDiffSort(array, { sortArrays: true, sortOrder }, new WeakMap<object, unknown>()) as unknown[];
};
