// JSON 规范排序工具：Diff 模式与右键数组排序共用同一套递归比较规则。
import { defineOwnJsonProperty } from '../common';
import { compareJsonNumberLiterals } from '../jsonEngine/compareNumberLiterals';
import { restoreDisplayEscapeText } from '../jsonEngine/formatter';
import { normalizeJsonNumberLiteral, tryParseHighPrecisionWrapper } from '../jsonEngine/numberLiteral';

export type JsonCanonicalSortOrder = 'asc' | 'desc';

interface DiffSortOptions {
    sortArrays: boolean;
    sortOrder: JsonCanonicalSortOrder;
    escapeMap?: ReadonlyMap<string, string>;
}

const compareText = (a: string, b: string, escapeMap?: ReadonlyMap<string, string>): number => {
    const resolvedA = escapeMap?.size ? restoreDisplayEscapeText(a, escapeMap) : a;
    const resolvedB = escapeMap?.size ? restoreDisplayEscapeText(b, escapeMap) : b;
    if (resolvedA === resolvedB) return 0;
    return resolvedA < resolvedB ? -1 : 1;
};

const applySortOrder = (result: number, order: DiffSortOptions['sortOrder']): number => {
    return order === 'asc' ? result : -result;
};

const getHighPrecisionNumberLiteral = (value: unknown): string | null => {
    const literal = typeof value === 'string' ? tryParseHighPrecisionWrapper(value) : null;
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

type ComparePairGuard = WeakMap<object, WeakSet<object>>;

const isPairActive = (guard: ComparePairGuard, a: object, b: object): boolean => Boolean(guard.get(a)?.has(b));

const enterPairGuard = (guard: ComparePairGuard, a: object, b: object): void => {
    let targets = guard.get(a);
    if (!targets) {
        targets = new WeakSet<object>();
        guard.set(a, targets);
    }
    targets.add(b);
};

const leavePairGuard = (guard: ComparePairGuard, a: object, b: object): void => {
    guard.get(a)?.delete(b);
};

const compareDiffSortValues = (a: unknown, b: unknown, escapeMap?: ReadonlyMap<string, string>, keyCache?: WeakMap<Record<string, unknown>, string[]>, pairGuard?: ComparePairGuard): number => {
    if (a === b) return 0;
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
            return compareDiffSortArrays(a as unknown[], b as unknown[], escapeMap, keyCache, pairGuard);
        case 5:
            return compareDiffSortObjects(a as Record<string, unknown>, b as Record<string, unknown>, escapeMap, keyCache, pairGuard);
        default:
            return 0;
    }
};

const compareDiffSortArrays = (a: unknown[], b: unknown[], escapeMap?: ReadonlyMap<string, string>, keyCache?: WeakMap<Record<string, unknown>, string[]>, pairGuard: ComparePairGuard = new WeakMap()): number => {
    if (a === b || isPairActive(pairGuard, a, b)) return 0;
    enterPairGuard(pairGuard, a, b);
    try {
        const maxLength = Math.min(a.length, b.length);
        for (let i = 0; i < maxLength; i++) {
            const result = compareDiffSortValues(a[i], b[i], escapeMap, keyCache, pairGuard);
            if (result !== 0) return result;
        }
        return a.length - b.length;
    } finally {
        leavePairGuard(pairGuard, a, b);
    }
};

const getSortedObjectKeys = (obj: Record<string, unknown>, escapeMap?: ReadonlyMap<string, string>, keyCache?: WeakMap<Record<string, unknown>, string[]>): string[] => {
    const cached = keyCache?.get(obj);
    if (cached) return cached;
    const keys = Object.keys(obj).sort((x, y) => compareText(x, y, escapeMap));
    keyCache?.set(obj, keys);
    return keys;
};

const compareDiffSortObjects = (a: Record<string, unknown>, b: Record<string, unknown>, escapeMap?: ReadonlyMap<string, string>, keyCache?: WeakMap<Record<string, unknown>, string[]>, pairGuard: ComparePairGuard = new WeakMap()): number => {
    if (a === b || isPairActive(pairGuard, a, b)) return 0;
    enterPairGuard(pairGuard, a, b);
    try {
        const keysA = getSortedObjectKeys(a, escapeMap, keyCache);
        const keysB = getSortedObjectKeys(b, escapeMap, keyCache);
        const maxLength = Math.min(keysA.length, keysB.length);

        for (let i = 0; i < maxLength; i++) {
            const keyResult = compareText(keysA[i], keysB[i], escapeMap);
            if (keyResult !== 0) return keyResult;

            const valueResult = compareDiffSortValues(a[keysA[i]], b[keysB[i]], escapeMap, keyCache, pairGuard);
            if (valueResult !== 0) return valueResult;
        }

        return keysA.length - keysB.length;
    } finally {
        leavePairGuard(pairGuard, a, b);
    }
};

const normalizeNodeForDiffSort = (value: unknown, options: DiffSortOptions, seen: WeakMap<object, unknown>): unknown => {
    if (value === null || value === undefined || typeof value !== 'object') {
        return value;
    }
    const existingRoot = seen.get(value);
    if (existingRoot) return existingRoot;

    const sortedKeysCache = new WeakMap<Record<string, unknown>, string[]>();
    const pairGuard: ComparePairGuard = new WeakMap();
    const createNormalizedShell = (node: unknown): { resolved: unknown; expand: boolean } => {
        if (node === null || node === undefined || typeof node !== 'object') return { resolved: node, expand: false };
        const cached = seen.get(node);
        if (cached) return { resolved: cached, expand: false };
        const shell: unknown = Array.isArray(node) ? new Array<unknown>(node.length) : {};
        seen.set(node, shell);
        return { resolved: shell, expand: true };
    };

    const rootInfo = createNormalizedShell(value);
    if (!rootInfo.expand) return rootInfo.resolved;

    type DiffSortTask = { kind: 'visit'; source: object; target: unknown } | { kind: 'sortArray'; target: unknown[] };
    const stack: DiffSortTask[] = [{ kind: 'visit', source: value, target: rootInfo.resolved }];

    while (stack.length > 0) {
        const task = stack.pop()!;
        if (task.kind === 'sortArray') {
            task.target.sort((a, b) => applySortOrder(compareDiffSortValues(a, b, options.escapeMap, sortedKeysCache, pairGuard), options.sortOrder));
            continue;
        }

        if (Array.isArray(task.source)) {
            const targetArr = task.target as unknown[];
            if (options.sortArrays) stack.push({ kind: 'sortArray', target: targetArr });
            const childVisits: DiffSortTask[] = [];
            for (let i = 0; i < task.source.length; i++) {
                const info = createNormalizedShell(task.source[i]);
                targetArr[i] = info.resolved;
                if (info.expand) childVisits.push({ kind: 'visit', source: task.source[i] as object, target: info.resolved });
            }
            for (let i = childVisits.length - 1; i >= 0; i--) stack.push(childVisits[i]!);
        } else {
            const record = task.source as Record<string, unknown>;
            const targetRecord = task.target as Record<string, unknown>;
            const sortedKeys = Object.keys(record).sort((a, b) => applySortOrder(compareText(a, b, options.escapeMap), options.sortOrder));
            const childVisits: DiffSortTask[] = [];
            for (const key of sortedKeys) {
                const info = createNormalizedShell(record[key]);
                // JSON keys are data, including __proto__; never invoke inherited setters.
                defineOwnJsonProperty(targetRecord, key, info.resolved);
                if (info.expand) childVisits.push({ kind: 'visit', source: record[key] as object, target: info.resolved });
            }
            for (let i = childVisits.length - 1; i >= 0; i--) stack.push(childVisits[i]!);
        }
    }

    return rootInfo.resolved;
};

export const sortJsonForDiff = (data: unknown, options: DiffSortOptions): unknown => {
    return normalizeNodeForDiffSort(data, options, new WeakMap<object, unknown>());
};

export const sortJsonArrayByCanonicalKey = (array: unknown[], sortOrder: JsonCanonicalSortOrder, escapeMap?: ReadonlyMap<string, string>): unknown[] => {
    return normalizeNodeForDiffSort(array, { sortArrays: true, sortOrder, escapeMap }, new WeakMap<object, unknown>()) as unknown[];
};
