import { isValidJsonPath, parsePathToParts } from './jsonPath';

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

const isObjectMap = (value: Record<string, unknown>): boolean => {
    const values = Object.values(value);
    return values.length > 0 && values.every(isRecord);
};

export const isArrayOfArrays = (array: readonly unknown[]): boolean => {
    if (array.length === 0) return false;
    if (Array.isArray(array[0])) return true;
    let hasArray = false;
    for (let i = 0; i < array.length; i++) {
        const item = array[i];
        if (Array.isArray(item)) hasArray = true;
        else if (item !== null && item !== undefined) return false;
    }
    return hasArray;
};

export interface FieldSortTarget {
    value: Record<string, unknown> | unknown[];
    parent: Record<string, unknown> | unknown[] | null;
    key: string | number | null;
}

/** 为排序执行与字段建议枚举同一批目标容器。 */
export function* resolveFieldSortTargets(data: unknown, scope: string): Generator<FieldSortTarget> {
    const path = scope.trim();
    if (!isValidJsonPath(path)) return;
    const parts = parsePathToParts(path);
    const endsInTraversal = path.endsWith('[*]');
    function* walk(value: unknown, parent: FieldSortTarget['parent'], key: FieldSortTarget['key'], index: number): Generator<FieldSortTarget> {
        if (index === parts.length) {
            if (!Array.isArray(value) && !isRecord(value)) return;
            // 末尾通配符用于遍历元素；普通记录对象不应退化为
            // 基本类型 Map 或触发其子数组排序。
            if (endsInTraversal && isRecord(value) && !isObjectMap(value)) return;
            yield { value, parent, key };
            return;
        }
        const part = parts[index];
        if (part.key) {
            if (!isRecord(value) || !Object.hasOwn(value, part.key)) return;
            parent = value;
            key = part.key;
            value = value[part.key];
        }
        if (!part.isArray) {
            yield* walk(value, parent, key, index + 1);
            return;
        }
        if (!Array.isArray(value)) return;
        if (part.arrayIndex === '*') {
            for (let i = 0; i < value.length; i++) {
                if (Object.hasOwn(value, i)) yield* walk(value[i], value, i, index + 1);
            }
        } else if (typeof part.arrayIndex === 'number' && Object.hasOwn(value, part.arrayIndex)) {
            yield* walk(value[part.arrayIndex], value, part.arrayIndex, index + 1);
        }
    }
    yield* walk(data, null, null, 0);
}

function* arrayComparisonValues(array: unknown[]): Generator<unknown> {
    // 保留既有的二维数组排序分支逻辑。
    if (isArrayOfArrays(array)) {
        for (const item of array) if (Array.isArray(item)) yield* item;
    } else yield* array;
}

/** 供现有 Array / Map / 混合对象排序分支进行比较的值集合。 */
export const getFieldSortComparisonValues = (target: FieldSortTarget['value']): { values: Iterable<unknown>; valueFallback: boolean } => {
    if (Array.isArray(target)) return { values: arrayComparisonValues(target), valueFallback: false };
    if (isObjectMap(target)) return { values: Object.values(target), valueFallback: true };
    function* mixedArrayValues(): Generator<unknown> {
        for (const value of Object.values(target)) if (Array.isArray(value)) yield* value;
    }
    return { values: mixedArrayValues(), valueFallback: false };
};
