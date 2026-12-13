import { defineOwnJsonProperty } from '../common';
import { extractMarkedNumber, isMarkedNumberString, parseMaskingInput, type ArraySourceIndexMap } from '../convert/jsonMaskingCodec';
import { createHighPrecisionNumberWrapper, normalizeJsonNumberLiteral } from '../jsonEngine/numberLiteral';

export const MAX_UNION_BRANCHES = 5;

const STRICT_MASKED_NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const INDENT_DETECT_MAX_CHARS = 65_536;
const INDENT_DETECT_MAX_LINES = 64;

export type MaskingStrategy = 'remove' | 'null' | 'partial' | 'fixed';

export interface FieldPathConfig {
    id?: string;
    fieldPath: string;
    strategy: MaskingStrategy;
    prefixLength?: number;
    suffixLength?: number;
    maskChar?: string;
    fixedValue?: string;
}

export interface MaskingRule {
    name: string;
    fieldPaths: FieldPathConfig[];
    isSaved?: boolean;
}

export interface SavedRule extends MaskingRule {
    saveTime: string;
}

export type RuleValidationErrorCode =
    | 'ruleNameEmpty'
    | 'ruleNameTooLong'
    | 'fieldPathRequired'
    | 'fieldPathEmpty'
    | 'fieldPathTooLong'
    | 'fieldPathTooManyBranches'
    | 'fieldPathInvalidArrayIndex'
    | 'fixedValueTooLong'
    | 'prefixRange'
    | 'suffixRange';

export interface RuleValidationError {
    code: RuleValidationErrorCode;
    pathIndex?: number;
}

export type RuleValidationResult =
    | { valid: true }
    | { valid: false; error: RuleValidationError };

export interface MaskingExecutionResult {
    maskedJson: string;
    originalJson: string;
    maskedCount: number;
    comparisonId?: string;
}

export class MaskingInvalidJsonError extends Error {
    constructor(message: string = 'Invalid JSON input') {
        super(message);
        this.name = 'MaskingInvalidJsonError';
    }
}

export const escapeRegExp = (str: string): string => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 轻量扫描前 64 行（最多 64 KiB）估算缩进宽度，避免对百万行文件全量 split('\n')。
 */
export const detectIndentSize = (text: string): number => {
    const limit = Math.min(text.length, INDENT_DETECT_MAX_CHARS);
    let minIndent = Infinity;
    let lineStart = 0;
    let linesChecked = 0;

    while (lineStart < limit && linesChecked < INDENT_DETECT_MAX_LINES) {
        const newlineIndex = text.indexOf('\n', lineStart);
        const lineEnd = newlineIndex === -1 || newlineIndex > limit ? limit : newlineIndex;
        let cursor = lineStart;
        let count = 0;
        while (cursor < lineEnd) {
            const ch = text[cursor];
            if (ch === ' ') count += 1;
            else if (ch === '\t') count += 4;
            else break;
            cursor++;
        }
        if (count > 0 && cursor < lineEnd && text[cursor] !== '\r') {
            minIndent = Math.min(minIndent, count);
            if (minIndent === 1) return 1;
            linesChecked++;
        }
        if (newlineIndex === -1 || newlineIndex >= limit) break;
        lineStart = newlineIndex + 1;
    }

    return Number.isFinite(minIndent) ? minIndent : 2;
};

const splitUnionBranches = (path: string): string[] =>
    path.includes('|')
        ? path.split('|').map((part) => part.trim()).filter(Boolean)
        : [path.trim()].filter(Boolean);

/**
 * 验证字段路径格式（拒绝数组索引前带点号的无效格式，如 items.[0]）。
 */
export const isValidFieldPath = (path: string): boolean => {
    const trimmed = path.trim();
    if (!trimmed) return false;
    if (/\.\[\d+\]/.test(trimmed)) return false;

    if (trimmed.includes('|')) {
        const branches = splitUnionBranches(trimmed);
        return branches.length > 0 && branches.every((branch) => !/\.\[\d+\]/.test(branch));
    }

    return true;
};

export const validateMaskingRule = (rule: MaskingRule, options: { requireName: boolean }): RuleValidationResult => {
    if (options.requireName) {
        if (!rule.name || !rule.name.trim()) {
            return { valid: false, error: { code: 'ruleNameEmpty' } };
        }
        if (rule.name.length > 30) {
            return { valid: false, error: { code: 'ruleNameTooLong' } };
        }
    }

    if (!rule.fieldPaths || rule.fieldPaths.length === 0) {
        return { valid: false, error: { code: 'fieldPathRequired' } };
    }

    if (!options.requireName && !rule.fieldPaths.some((fp) => fp.fieldPath.trim().length > 0)) {
        return { valid: false, error: { code: 'fieldPathRequired' } };
    }

    for (let i = 0; i < rule.fieldPaths.length; i++) {
        const fieldPathConfig = rule.fieldPaths[i];
        const trimmedPath = fieldPathConfig.fieldPath?.trim() ?? '';

        if (!trimmedPath) {
            if (options.requireName) {
                return { valid: false, error: { code: 'fieldPathEmpty', pathIndex: i } };
            }
            continue;
        }

        if (fieldPathConfig.fieldPath.length > 300) {
            return { valid: false, error: { code: 'fieldPathTooLong', pathIndex: i } };
        }

        if (!isValidFieldPath(trimmedPath)) {
            return { valid: false, error: { code: 'fieldPathInvalidArrayIndex', pathIndex: i } };
        }

        if (splitUnionBranches(trimmedPath).length > MAX_UNION_BRANCHES) {
            return { valid: false, error: { code: 'fieldPathTooManyBranches', pathIndex: i } };
        }

        if (fieldPathConfig.strategy === 'fixed') {
            if (
                fieldPathConfig.fixedValue !== undefined &&
                fieldPathConfig.fixedValue !== null &&
                fieldPathConfig.fixedValue.length > 10
            ) {
                return { valid: false, error: { code: 'fixedValueTooLong', pathIndex: i } };
            }
        } else if (fieldPathConfig.strategy === 'partial') {
            if (fieldPathConfig.prefixLength !== undefined && fieldPathConfig.prefixLength !== null) {
                if (fieldPathConfig.prefixLength < 0 || fieldPathConfig.prefixLength > 10) {
                    return { valid: false, error: { code: 'prefixRange', pathIndex: i } };
                }
            }
            if (fieldPathConfig.suffixLength !== undefined && fieldPathConfig.suffixLength !== null) {
                if (fieldPathConfig.suffixLength < 0 || fieldPathConfig.suffixLength > 10) {
                    return { valid: false, error: { code: 'suffixRange', pathIndex: i } };
                }
            }
        }
    }

    return { valid: true };
};

export const compareFieldPathConfig = (config1: FieldPathConfig, config2: FieldPathConfig, defaultMaskedValue: string = '***'): boolean => {
    if (config1.fieldPath.trim() !== config2.fieldPath.trim()) {
        return false;
    }
    if (config1.strategy !== config2.strategy) {
        return false;
    }

    if (config1.strategy === 'partial') {
        return (
            config1.prefixLength === config2.prefixLength &&
            config1.suffixLength === config2.suffixLength &&
            (config1.maskChar || '*') === (config2.maskChar || '*')
        );
    }

    if (config1.strategy === 'fixed') {
        return (config1.fixedValue || defaultMaskedValue) === (config2.fixedValue || defaultMaskedValue);
    }

    return true;
};

export const compareRuleContent = (rule1: MaskingRule, rule2: MaskingRule, defaultMaskedValue: string = '***'): boolean => {
    const paths1 = rule1.fieldPaths.filter((fp) => fp.fieldPath.trim());
    const paths2 = rule2.fieldPaths.filter((fp) => fp.fieldPath.trim());

    if (paths1.length !== paths2.length) {
        return false;
    }

    for (let i = 0; i < paths1.length; i++) {
        if (!compareFieldPathConfig(paths1[i], paths2[i], defaultMaskedValue)) {
            return false;
        }
    }

    return true;
};

/**
 * 按拖拽插入位置重新排列字段路径配置，返回新数组且不修改原数组。
 */
export const reorderFieldPaths = <T>(list: readonly T[], fromIndex: number, targetInsertIndex: number): T[] => {
    if (fromIndex < 0 || fromIndex >= list.length) {
        return [...list];
    }

    const clampedTarget = Math.max(0, Math.min(targetInsertIndex, list.length));
    const adjustedIndex = fromIndex < clampedTarget ? clampedTarget - 1 : clampedTarget;
    if (adjustedIndex === fromIndex) {
        return [...list];
    }

    const next = [...list];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(adjustedIndex, 0, moved);
    return next;
};

type CompiledBranchMatcher =
    | {
          kind: 'exact';
          pattern: string;
          rootOnly: boolean;
      }
    | {
          kind: 'wildcard';
          regex: RegExp;
      }
    | {
          kind: 'array-wildcard';
          fullRegex: RegExp;
          trailingArrayPrefixRegex: RegExp | null;
          lastPartRegex: RegExp | null;
          beforeLastRegex: RegExp | null;
      };

export interface CompiledMaskingEntry {
    config: FieldPathConfig;
    branches: CompiledBranchMatcher[];
}

const buildWildcardPattern = (pattern: string): string =>
    pattern.split('*').map(escapeRegExp).join('.*');

const buildArrayWildcardPattern = (pattern: string): string =>
    pattern.split('[*]').map(buildWildcardPattern).join('\\[\\d+\\]');

const compileSingleBranch = (rawPattern: string): CompiledBranchMatcher | null => {
    const pattern = rawPattern.trim();
    if (!pattern || /\.\[\d+\]/.test(pattern)) {
        return null;
    }

    if (pattern.includes('[*]')) {
        const normalizedPattern = buildArrayWildcardPattern(pattern);
        const fullRegex = new RegExp(`^${normalizedPattern}$`);

        let trailingArrayPrefixRegex: RegExp | null = null;
        if (pattern.endsWith('[*]')) {
            const prefixPattern = pattern.slice(0, -3);
            if (prefixPattern) {
                trailingArrayPrefixRegex = new RegExp(`^${buildArrayWildcardPattern(prefixPattern)}$`);
            }
        }

        let lastPartRegex: RegExp | null = null;
        let beforeLastRegex: RegExp | null = null;
        const patternParts = pattern.split(/\[.*?\]|\./).filter((part) => part);
        if (patternParts.length > 0) {
            const lastDotIndex = normalizedPattern.lastIndexOf('\\.');
            if (lastDotIndex !== -1) {
                const lastPart = patternParts[patternParts.length - 1];
                lastPartRegex = lastPart.includes('*')
                    ? new RegExp(`^${buildWildcardPattern(lastPart)}$`)
                    : new RegExp(`^${escapeRegExp(lastPart)}$`);
                beforeLastRegex = new RegExp(`^${normalizedPattern.substring(0, lastDotIndex)}$`);
            }
        }

        return {
            kind: 'array-wildcard',
            fullRegex,
            trailingArrayPrefixRegex,
            lastPartRegex,
            beforeLastRegex,
        };
    }

    if (pattern.includes('*')) {
        return {
            kind: 'wildcard',
            regex: new RegExp(`^${buildWildcardPattern(pattern)}$`),
        };
    }

    return {
        kind: 'exact',
        pattern,
        rootOnly: !/\[\d+\]/.test(pattern) && !pattern.includes('.'),
    };
};

/**
 * 按优先级从高到低（规则列表与路径列表均逆序）预编译脱敏规则，消除热路径重复解析。
 */
export const compileMaskingRules = (rules: MaskingRule[]): CompiledMaskingEntry[] => {
    const compiled: CompiledMaskingEntry[] = [];

    for (let ruleIndex = rules.length - 1; ruleIndex >= 0; ruleIndex--) {
        const rule = rules[ruleIndex];
        for (let pathIndex = rule.fieldPaths.length - 1; pathIndex >= 0; pathIndex--) {
            const fieldPathConfig = rule.fieldPaths[pathIndex];
            const raw = fieldPathConfig.fieldPath?.trim();
            if (!raw || !isValidFieldPath(raw)) continue;

            const rawBranches = splitUnionBranches(raw);
            const branches: CompiledBranchMatcher[] = [];
            for (const rawBranch of rawBranches) {
                const branch = compileSingleBranch(rawBranch);
                if (branch) branches.push(branch);
            }

            if (branches.length > 0) {
                compiled.push({ config: fieldPathConfig, branches });
            }
        }
    }

    return compiled;
};

interface ExactLookupMaps {
    rootExact: Map<string, FieldPathConfig>;
    nestedExact: Map<string, FieldPathConfig>;
}

const buildExactLookupMaps = (compiledEntries: CompiledMaskingEntry[]): ExactLookupMaps | null => {
    const rootExact = new Map<string, FieldPathConfig>();
    const nestedExact = new Map<string, FieldPathConfig>();
    for (let i = 0; i < compiledEntries.length; i++) {
        const entry = compiledEntries[i];
        for (let b = 0; b < entry.branches.length; b++) {
            const branch = entry.branches[b];
            if (branch.kind !== 'exact') return null;
            if (branch.rootOnly) {
                if (!rootExact.has(branch.pattern)) rootExact.set(branch.pattern, entry.config);
            } else if (!nestedExact.has(branch.pattern)) {
                nestedExact.set(branch.pattern, entry.config);
            }
        }
    }
    return { rootExact, nestedExact };
};

const matchObjectBranch = (branch: CompiledBranchMatcher, fullPath: string, parentPath: string, fieldName: string, isRootLevel: boolean): { matched: boolean; isTrailingArrayWildcard: boolean } => {
    switch (branch.kind) {
        case 'exact':
            if (branch.rootOnly) {
                return { matched: isRootLevel && fieldName === branch.pattern, isTrailingArrayWildcard: false };
            }
            return { matched: fullPath === branch.pattern, isTrailingArrayWildcard: false };

        case 'wildcard':
            return {
                matched: branch.regex.test(fieldName) || branch.regex.test(fullPath),
                isTrailingArrayWildcard: false,
            };

        case 'array-wildcard':
            if (branch.fullRegex.test(fullPath)) {
                return {
                    matched: true,
                    isTrailingArrayWildcard: branch.trailingArrayPrefixRegex !== null,
                };
            }
            if (branch.trailingArrayPrefixRegex && branch.trailingArrayPrefixRegex.test(fullPath)) {
                return { matched: true, isTrailingArrayWildcard: true };
            }
            if (
                branch.lastPartRegex &&
                branch.beforeLastRegex &&
                branch.lastPartRegex.test(fieldName) &&
                branch.beforeLastRegex.test(parentPath)
            ) {
                return { matched: true, isTrailingArrayWildcard: false };
            }
            return { matched: false, isTrailingArrayWildcard: false };
    }
};

const matchArrayItemBranch = (branch: CompiledBranchMatcher, itemPath: string): boolean => {
    switch (branch.kind) {
        case 'exact':
            return !branch.rootOnly && itemPath === branch.pattern;
        case 'wildcard':
            return branch.regex.test(itemPath);
        case 'array-wildcard':
            return branch.fullRegex.test(itemPath);
    }
};

const maskTextPartially = (text: string, prefixLen: number, suffixLen: number, maskChar: string): string => {
    if (text.length <= prefixLen + suffixLen) {
        return maskChar.repeat(text.length);
    }
    const prefix = text.substring(0, prefixLen);
    const suffix = text.substring(text.length - suffixLen);
    const mask = maskChar.repeat(Math.max(0, text.length - prefixLen - suffixLen));
    return prefix + mask + suffix;
};

export const applyMaskingStrategy = (value: unknown, fieldPathConfig: FieldPathConfig, defaultMaskedValue: string): unknown => {
    if (value === undefined) {
        return value;
    }

    const isMarkedNumber = isMarkedNumberString(value);
    const valueType = value === null ? 'null' : isMarkedNumber ? 'number' : typeof value;
    const isArray = Array.isArray(value);
    const isObject = valueType === 'object' && !isArray && value !== null;

    switch (fieldPathConfig.strategy) {
        case 'remove':
            return undefined;

        case 'null':
            return null;

        case 'partial': {
            const prefixLen = fieldPathConfig.prefixLength || 0;
            const suffixLen = fieldPathConfig.suffixLength || 0;
            const maskChar = fieldPathConfig.maskChar || '*';

            if (valueType === 'string' && typeof value === 'string') {
                return maskTextPartially(value, prefixLen, suffixLen, maskChar);
            }

            if (valueType === 'number') {
                const rawNumStr = isMarkedNumber && typeof value === 'string' ? extractMarkedNumber(value) : String(value);
                const isNegative = rawNumStr.startsWith('-');
                const numStr = isNegative ? rawNumStr.slice(1) : rawNumStr;
                const sign = isNegative ? '-' : '';
                const maskedNumStr = sign + maskTextPartially(numStr, prefixLen, suffixLen, maskChar);

                const normalizedMasked = normalizeJsonNumberLiteral(maskedNumStr);
                if (normalizedMasked !== null) {
                    const parsedNum = Number(normalizedMasked);
                    if (Number.isFinite(parsedNum)) {
                        if (isMarkedNumber || !Number.isSafeInteger(parsedNum)) {
                            return createHighPrecisionNumberWrapper(normalizedMasked);
                        }
                        return parsedNum;
                    }
                }
                return maskedNumStr;
            }

            if (valueType === 'null' || valueType === 'boolean' || isArray || isObject) {
                return fieldPathConfig.fixedValue || defaultMaskedValue;
            }

            return maskTextPartially(String(value), prefixLen, suffixLen, maskChar);
        }

        case 'fixed': {
            const fixedValue = fieldPathConfig.fixedValue || defaultMaskedValue;

            if (valueType === 'number') {
                const trimmedFixed = fixedValue.trim();
                if (STRICT_MASKED_NUMBER_RE.test(trimmedFixed)) {
                    const numValue = Number(trimmedFixed);
                    if (Number.isFinite(numValue)) return numValue;
                }
                return fixedValue;
            }

            if (valueType === 'boolean') {
                const lowerFixed = fixedValue.toLowerCase().trim();
                if (lowerFixed === 'true' || lowerFixed === '1') return true;
                if (lowerFixed === 'false' || lowerFixed === '0') return false;
                return fixedValue;
            }

            return fixedValue;
        }

        default:
            return value;
    }
};

const isPrimitiveJsonValue = (value: unknown): boolean => {
    if (isMarkedNumberString(value)) return true;
    const t = typeof value;
    return t === 'string' || t === 'number' || t === 'boolean';
};

const isPrimitiveOrNull = (value: unknown): boolean => value === null || isPrimitiveJsonValue(value);

const createMaskedContainer = (source: unknown): unknown[] | Record<string, unknown> =>
    Array.isArray(source) ? [] : Object.create(null);

const resolveObjectConfig = (compiledEntries: CompiledMaskingEntry[], exactMaps: ExactLookupMaps | null, fullPath: string, parentPath: string, key: string, isRootLevel: boolean): { config: FieldPathConfig | null; isTrailingArrayWildcard: boolean } => {
    if (exactMaps) {
        const hit = (isRootLevel ? exactMaps.rootExact.get(key) : undefined) ?? exactMaps.nestedExact.get(fullPath) ?? null;
        return { config: hit, isTrailingArrayWildcard: false };
    }
    for (let i = 0; i < compiledEntries.length; i++) {
        const entry = compiledEntries[i];
        for (let b = 0; b < entry.branches.length; b++) {
            const hit = matchObjectBranch(entry.branches[b], fullPath, parentPath, key, isRootLevel);
            if (hit.matched) return { config: entry.config, isTrailingArrayWildcard: hit.isTrailingArrayWildcard };
        }
    }
    return { config: null, isTrailingArrayWildcard: false };
};

const resolveArrayItemConfig = (compiledEntries: CompiledMaskingEntry[], exactMaps: ExactLookupMaps | null, itemPath: string): FieldPathConfig | null => {
    if (exactMaps) return exactMaps.nestedExact.get(itemPath) ?? null;
    for (let i = 0; i < compiledEntries.length; i++) {
        const entry = compiledEntries[i];
        for (let b = 0; b < entry.branches.length; b++) {
            if (matchArrayItemBranch(entry.branches[b], itemPath)) return entry.config;
        }
    }
    return null;
};

interface MaskNodeInternalResult {
    result: unknown;
    count: number;
    arraySourceIndices: ArraySourceIndexMap;
}

const maskNodeInternal = (rootNode: unknown, compiledEntries: CompiledMaskingEntry[], defaultMaskedValue: string): MaskNodeInternalResult => {
    const arraySourceIndices: ArraySourceIndexMap = new WeakMap<readonly unknown[], readonly number[]>();
    if (rootNode === null || rootNode === undefined || typeof rootNode !== 'object') {
        return { result: rootNode, count: 0, arraySourceIndices };
    }

    const exactMaps = buildExactLookupMaps(compiledEntries);
    const rootResult = createMaskedContainer(rootNode);
    const stack: Array<{ source: unknown; target: unknown[] | Record<string, unknown>; parentPath: string }> = [
        { source: rootNode, target: rootResult, parentPath: '' },
    ];
    let maskedCount = 0;

    while (stack.length > 0) {
        const frame = stack.pop()!;
        const { source, target, parentPath } = frame;

        if (Array.isArray(source)) {
            const maskedArray = target as unknown[];
            const sourceIndices: number[] = [];
            let hasRemoved = false;

            for (let index = 0; index < source.length; index++) {
                const item = source[index];
                const itemPath = parentPath ? `${parentPath}[${index}]` : `[${index}]`;
                const matchedConfig = resolveArrayItemConfig(compiledEntries, exactMaps, itemPath);

                if (matchedConfig) {
                    const maskedValue = applyMaskingStrategy(item, matchedConfig, defaultMaskedValue);
                    if (typeof maskedValue === 'object' && maskedValue !== null) {
                        const child = createMaskedContainer(maskedValue);
                        maskedArray.push(child);
                        sourceIndices.push(index);
                        stack.push({ source: maskedValue, target: child, parentPath: itemPath });
                    } else {
                        maskedCount++;
                        if (maskedValue !== undefined) {
                            maskedArray.push(maskedValue);
                            sourceIndices.push(index);
                        } else {
                            hasRemoved = true;
                        }
                    }
                } else if (item && typeof item === 'object') {
                    const child = createMaskedContainer(item);
                    maskedArray.push(child);
                    sourceIndices.push(index);
                    stack.push({ source: item, target: child, parentPath: itemPath });
                } else {
                    maskedArray.push(item);
                    sourceIndices.push(index);
                }
            }

            if (hasRemoved) {
                arraySourceIndices.set(maskedArray, sourceIndices);
            }
            continue;
        }

        const record = source as Record<string, unknown>;
        const maskedObj = target as Record<string, unknown>;
        const isRootLevel = parentPath === '';

        for (const [key, value] of Object.entries(record)) {
            const fullPath = parentPath ? `${parentPath}.${key}` : key;
            const { config: matchedConfig, isTrailingArrayWildcard: matchedTrailingArrayWildcard } = resolveObjectConfig(
                compiledEntries,
                exactMaps,
                fullPath,
                parentPath,
                key,
                isRootLevel,
            );

            if (matchedConfig) {
                if (matchedTrailingArrayWildcard && Array.isArray(value)) {
                    const maskedArray: unknown[] = [];
                    const sourceIndices: number[] = [];
                    let hasRemoved = false;

                    for (let idx = 0; idx < value.length; idx++) {
                        const item = value[idx];
                        if (isPrimitiveOrNull(item)) {
                            const maskedItem = applyMaskingStrategy(item, matchedConfig, defaultMaskedValue);
                            maskedCount++;
                            if (maskedItem !== undefined) {
                                maskedArray.push(maskedItem);
                                sourceIndices.push(idx);
                            } else {
                                hasRemoved = true;
                            }
                        } else if (item && typeof item === 'object') {
                            const child = createMaskedContainer(item);
                            maskedArray.push(child);
                            sourceIndices.push(idx);
                            stack.push({ source: item, target: child, parentPath: `${fullPath}[${idx}]` });
                        }
                    }

                    if (hasRemoved) {
                        arraySourceIndices.set(maskedArray, sourceIndices);
                    }
                    defineOwnJsonProperty(maskedObj, key, maskedArray);
                } else {
                    const maskedValue = applyMaskingStrategy(value, matchedConfig, defaultMaskedValue);
                    if (maskedValue !== undefined) {
                        if (typeof maskedValue === 'object' && maskedValue !== null) {
                            const child = createMaskedContainer(maskedValue);
                            defineOwnJsonProperty(maskedObj, key, child);
                            stack.push({ source: maskedValue, target: child, parentPath: fullPath });
                        } else {
                            maskedCount++;
                            defineOwnJsonProperty(maskedObj, key, maskedValue);
                        }
                    } else {
                        maskedCount++;
                    }
                }
            } else if (typeof value === 'object' && value !== null) {
                const child = createMaskedContainer(value);
                defineOwnJsonProperty(maskedObj, key, child);
                stack.push({ source: value, target: child, parentPath: fullPath });
            } else {
                defineOwnJsonProperty(maskedObj, key, value);
            }
        }
    }

    return { result: rootResult, count: maskedCount, arraySourceIndices };
};

export const maskObject = (obj: unknown, rulesOrCompiled: MaskingRule[] | CompiledMaskingEntry[], defaultMaskedValue: string = '[MASKED]'): { result: unknown; count: number } => {
    const compiled =
        Array.isArray(rulesOrCompiled) && rulesOrCompiled.length > 0 && 'branches' in rulesOrCompiled[0]
            ? (rulesOrCompiled as CompiledMaskingEntry[])
            : compileMaskingRules(rulesOrCompiled as MaskingRule[]);

    const { result, count } = maskNodeInternal(obj, compiled, defaultMaskedValue);
    return { result, count };
};

export const executeJsonMasking = (input: string, rules: MaskingRule[], options: { defaultMaskedValue: string; indentSize?: number }): MaskingExecutionResult => {
    const indentSize = options.indentSize ?? detectIndentSize(input);
    let codec: ReturnType<typeof parseMaskingInput>;
    try {
        codec = parseMaskingInput(input, indentSize);
    } catch (error) {
        throw new MaskingInvalidJsonError(error instanceof Error ? error.message : String(error));
    }

    const compiled = compileMaskingRules(rules);
    const { result, count, arraySourceIndices } = maskNodeInternal(codec.data, compiled, options.defaultMaskedValue);
    const maskedJson = codec.stringify(result, arraySourceIndices);
    const originalJson = count > 0 ? codec.stringify(codec.data) : input;

    return { maskedJson, originalJson, maskedCount: count };
};
