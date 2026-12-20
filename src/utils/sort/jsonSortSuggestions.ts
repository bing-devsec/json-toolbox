import { defineOwnJsonProperty } from '../common';
import { ESCAPE_PLACEHOLDER_LENGTH, ESCAPE_PLACEHOLDER_START } from '../jsonEngine/formatter';
import type { SampledSchemaArray, SampledSchemaObject } from '../masking/pathAutocomplete';

import { getValueByPathParts, isValidJsonPath, parsePathToParts } from './jsonPath';
import { getFieldSortComparisonValues, resolveFieldSortTargets } from './jsonSortScope';

export interface PathSuggestion {
    value: string;
    type?: string;
}

export const MAX_SUGGESTION_SCAN_ITEMS = 2000;

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const isPathKey = (key: string): boolean => key.length > 0 && !/[.\[\]]/.test(key);
const isSampledArray = (value: unknown): value is SampledSchemaArray => Boolean(value && typeof value === 'object' && (value as Partial<SampledSchemaArray>).__sampledSchemaArray === true);
const isSampledObject = (value: unknown): value is SampledSchemaObject => Boolean(value && typeof value === 'object' && (value as Partial<SampledSchemaObject>).__sampledSchemaObject === true);

/** 以 O(1) 单次占位符开销检测内部格式化器的转义占位符。 */
export const containsEscapeToken = (text: string, escapeMap?: ReadonlyMap<string, string>): boolean => {
    if (!escapeMap?.size || !text.includes(ESCAPE_PLACEHOLDER_START)) return false;
    let index = text.indexOf(ESCAPE_PLACEHOLDER_START);
    while (index !== -1 && index + ESCAPE_PLACEHOLDER_LENGTH <= text.length) {
        if (escapeMap.has(text.slice(index, index + ESCAPE_PLACEHOLDER_LENGTH))) return true;
        index = text.indexOf(ESCAPE_PLACEHOLDER_START, index + 1);
    }
    return false;
};

/** 将 Worker 的 SampledSchemaArray / SampledSchemaObject 树转换为普通对象与数组，供排序建议遍历使用。 */
export const unwrapSampledSchemaForSort = (node: unknown): unknown => {
    if (node === null || typeof node !== 'object') return node;
    const createShell = (src: unknown): unknown => {
        if (isSampledArray(src) || Array.isArray(src)) {
            const items = isSampledArray(src) ? src.items : src;
            return new Array<unknown>(items.length);
        }
        return {};
    };
    const root = createShell(node);
    const seen = new WeakMap<object, unknown>([[node as object, root]]);
    const stack: Array<{ source: unknown; target: unknown }> = [{ source: node, target: root }];

    while (stack.length > 0) {
        const { source, target } = stack.pop()!;
        if (isSampledArray(source) || Array.isArray(source)) {
            const items = isSampledArray(source) ? source.items : source;
            const targetArr = target as unknown[];
            for (let i = 0; i < items.length; i++) {
                const childSource = items[i];
                if (childSource !== null && typeof childSource === 'object') {
                    const cached = seen.get(childSource);
                    if (cached) {
                        targetArr[i] = cached;
                    } else {
                        const childShell = createShell(childSource);
                        seen.set(childSource, childShell);
                        targetArr[i] = childShell;
                        stack.push({ source: childSource, target: childShell });
                    }
                } else {
                    targetArr[i] = childSource;
                }
            }
            continue;
        }
        const props = isSampledObject(source) ? source.props : (source as Record<string, unknown>);
        const targetRecord = target as Record<string, unknown>;
        for (const key of Object.keys(props)) {
            const childSource = props[key];
            if (childSource !== null && typeof childSource === 'object') {
                const cached = seen.get(childSource);
                if (cached) {
                    defineOwnJsonProperty(targetRecord, key, cached);
                } else {
                    const childShell = createShell(childSource);
                    seen.set(childSource, childShell);
                    defineOwnJsonProperty(targetRecord, key, childShell);
                    stack.push({ source: childSource, target: childShell });
                }
            } else {
                defineOwnJsonProperty(targetRecord, key, childSource);
            }
        }
    }
    return root;
};

interface CollectSuggestionsState {
    remaining: number;
    suggestions: Map<string, PathSuggestion>;
}

const collectSuggestionsInto = (values: Iterable<unknown>, query: string, fields: boolean, valueFallback: boolean, state: CollectSuggestionsState): boolean => {
    const input = (query || '').trim();
    const openBracket = input.lastIndexOf('[');
    const hasOpenBracket = openBracket > input.lastIndexOf(']');
    const lastDot = input.lastIndexOf('.');
    const path = hasOpenBracket ? input.slice(0, openBracket)
        : input.endsWith(']') ? input
        : lastDot >= 0 ? input.slice(0, lastDot) : '';
    const partial = hasOpenBracket ? input.slice(openBracket + 1)
        : input.endsWith(']') ? '' : input.slice(lastDot + 1);
    if (!isValidJsonPath(path) || (hasOpenBracket && !/^(?:\d*|\*)$/.test(partial))) return false;

    const parts = parsePathToParts(path);
    const fallbackParts = valueFallback && path !== 'value' && !path.startsWith('value.')
        ? parsePathToParts(path ? `value${path.startsWith('[') ? '' : '.'}${path}` : 'value') : null;
    const { suggestions } = state;
    const add = (value: string, type: string) => {
        // 执行阶段会对完整路径做 trim，此处不应建议不同的键名。
        if (value === value.trim()) suggestions.set(value, { value, type });
    };
    const prefix = path ? `${path}.` : '';
    const search = partial.toLowerCase();

    const collect = (target: unknown) => {
        if (hasOpenBracket) {
            if (!Array.isArray(target)) return;
            if (/^\d+$/.test(partial) && Object.hasOwn(target, Number(partial))) {
                add(`${path}[${partial}]`, 'array-index');
            }
            add(`${path}[*]`, 'array-wildcard');
            return;
        }
        if (Array.isArray(target)) {
            if (!path && !partial) add('[*]', 'array-wildcard');
            return;
        }
        if (!isObject(target)) return;
        for (const key of Object.keys(target)) {
            if (!isPathKey(key)) continue;
            const matches = fields ? key.toLowerCase().includes(search) : key.toLowerCase().startsWith(search);
            if (!matches) continue;
            const value = target[key];
            if (!fields && (value === null || typeof value !== 'object')) continue;
            const fullPath = prefix + key;
            add(fullPath, fields ? 'key' : 'exact');
            if (Array.isArray(value)) add(`${fullPath}[*]`, 'array-wildcard');
        }
    };

    for (const value of values) {
        if (state.remaining <= 0) break;
        state.remaining--;
        collect(getValueByPathParts(value, parts));
        if (fallbackParts) collect(getValueByPathParts(value, fallbackParts));
    }
    return true;
};

const rankSuggestions = (suggestions: PathSuggestion[], query: string): PathSuggestion[] => {
    const input = query.trim();
    const sorted = suggestions.sort((a, b) => a.value.localeCompare(b.value));
    // 原生自动补全按回车会选中首个候选项；将完全匹配项排在子串匹配项之前，
    // 同时保留 JSON 键名的实际大小写。
    const exactIndex = sorted.findIndex(({ value }) => value === input);
    const matchIndex = exactIndex >= 0 ? exactIndex
        : sorted.findIndex(({ value }) => value.toLowerCase() === input.toLowerCase());
    if (matchIndex > 0) sorted.unshift(...sorted.splice(matchIndex, 1));
    return sorted;
};

/** 根路径导航按设计遵循通配符的首个元素。 */
export const getRootPathSuggestions = (data: unknown, query: string): PathSuggestion[] => {
    const state: CollectSuggestionsState = { remaining: MAX_SUGGESTION_SCAN_ITEMS, suggestions: new Map() };
    if (!collectSuggestionsInto([data], query, false, false, state)) return [];
    return rankSuggestions([...state.suggestions.values()], query);
};

/** 字段建议与排序执行解析完全一致的目标容器。 */
export const getFieldPathSuggestions = (data: unknown, scopePath: string, query: string): PathSuggestion[] => {
    const state: CollectSuggestionsState = { remaining: MAX_SUGGESTION_SCAN_ITEMS, suggestions: new Map() };
    for (const target of resolveFieldSortTargets(data, scopePath || '')) {
        if (state.remaining <= 0) break;
        const { values, valueFallback } = getFieldSortComparisonValues(target.value);
        collectSuggestionsInto(values, query, true, valueFallback, state);
    }
    return rankSuggestions([...state.suggestions.values()], query);
};
