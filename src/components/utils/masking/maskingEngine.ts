import { extractMarkedNumber, isMarkedNumberString, parseMaskingInput } from '../convert/jsonMaskingCodec';
import { createHighPrecisionNumberWrapper, normalizeJsonNumberLiteral } from '../jsonEngine/numberLiteral';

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
}

export class MaskingInvalidJsonError extends Error {
    constructor(message: string = 'Invalid JSON input') {
        super(message);
        this.name = 'MaskingInvalidJsonError';
    }
}

export const escapeRegExp = (str: string): string => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const detectIndentSize = (text: string): number => {
    const lines = text.split(/\r?\n/);
    let minIndent = Infinity;

    for (const line of lines) {
        const match = line.match(/^([ \t]+)\S/);
        if (!match) continue;
        const indent = match[1];
        let count = 0;
        for (const ch of indent) {
            count += ch === '\t' ? 4 : 1;
        }
        if (count > 0 && count < minIndent) minIndent = count;
    }

    return Number.isFinite(minIndent) ? minIndent : 2;
};

/**
 * 验证字段路径格式（拒绝数组索引前带点号的无效格式，如 items.[0]）。
 */
export const isValidFieldPath = (path: string): boolean => {
    const trimmed = path.trim();
    if (!trimmed) return false;
    if (/\.\[\d+\]/.test(trimmed)) return false;

    if (trimmed.includes('|')) {
        const branches = trimmed
            .split('|')
            .map((part) => part.trim())
            .filter(Boolean);
        return branches.length > 0 && branches.every((branch) => !/\.\[\d+\]/.test(branch));
    }

    return true;
};

export const validateMaskingRule = (
    rule: MaskingRule,
    options: { requireName: boolean },
): RuleValidationResult => {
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

export const compareFieldPathConfig = (config1: FieldPathConfig, config2: FieldPathConfig): boolean => {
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
        return (config1.fixedValue || '***') === (config2.fixedValue || '***');
    }

    return true;
};

export const compareRuleContent = (rule1: MaskingRule, rule2: MaskingRule): boolean => {
    const paths1 = rule1.fieldPaths.filter((fp) => fp.fieldPath.trim());
    const paths2 = rule2.fieldPaths.filter((fp) => fp.fieldPath.trim());

    if (paths1.length !== paths2.length) {
        return false;
    }

    for (let i = 0; i < paths1.length; i++) {
        if (!compareFieldPathConfig(paths1[i], paths2[i])) {
            return false;
        }
    }

    return true;
};

/**
 * 按拖拽插入位置重新排列字段路径配置，返回新数组且不修改原数组。
 */
export const reorderFieldPaths = <T>(
    list: readonly T[],
    fromIndex: number,
    targetInsertIndex: number,
): T[] => {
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

const ARRAY_WILDCARD_PLACEHOLDER = '___ARRAY_WILDCARD___';
const STAR_WILDCARD_PLACEHOLDER = '___STAR_WILDCARD___';

const buildWildcardPattern = (pattern: string): string =>
    escapeRegExp(pattern.replace(/\*/g, STAR_WILDCARD_PLACEHOLDER)).replace(
        new RegExp(STAR_WILDCARD_PLACEHOLDER, 'g'),
        '.*',
    );

const buildArrayWildcardPattern = (pattern: string): string =>
    escapeRegExp(
        pattern
            .replace(/\[\*\]/g, ARRAY_WILDCARD_PLACEHOLDER)
            .replace(/\*/g, STAR_WILDCARD_PLACEHOLDER),
    )
        .replace(new RegExp(ARRAY_WILDCARD_PLACEHOLDER, 'g'), '\\[\\d+\\]')
        .replace(new RegExp(STAR_WILDCARD_PLACEHOLDER, 'g'), '.*');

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
            const prefixPattern = pattern.replace(/\[\*\]$/, '');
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
 * 按优先级从高到低（规则列表与路径列表均逆序）预编译脱敏规则，消除递归热路径重复解析。
 */
export const compileMaskingRules = (rules: MaskingRule[]): CompiledMaskingEntry[] => {
    const compiled: CompiledMaskingEntry[] = [];

    for (let ruleIndex = rules.length - 1; ruleIndex >= 0; ruleIndex--) {
        const rule = rules[ruleIndex];
        for (let pathIndex = rule.fieldPaths.length - 1; pathIndex >= 0; pathIndex--) {
            const fieldPathConfig = rule.fieldPaths[pathIndex];
            const raw = fieldPathConfig.fieldPath?.trim();
            if (!raw || !isValidFieldPath(raw)) continue;

            const rawBranches = raw.includes('|')
                ? raw
                      .split('|')
                      .map((part) => part.trim())
                      .filter(Boolean)
                : [raw];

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

const matchObjectBranch = (
    branch: CompiledBranchMatcher,
    fullPath: string,
    parentPath: string,
    fieldName: string,
    isRootLevel: boolean,
): { matched: boolean; isTrailingArrayWildcard: boolean } => {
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

export const applyMaskingStrategy = (
    value: any,
    fieldPathConfig: FieldPathConfig,
    defaultMaskedValue: string,
): any => {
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

            if (valueType === 'string') {
                return maskTextPartially(value, prefixLen, suffixLen, maskChar);
            }

            if (valueType === 'number') {
                const rawNumStr = isMarkedNumber ? extractMarkedNumber(value) : String(value);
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

            if (valueType === 'boolean' || isArray || isObject) {
                return fieldPathConfig.fixedValue || defaultMaskedValue;
            }

            return maskTextPartially(String(value), prefixLen, suffixLen, maskChar);
        }

        case 'fixed': {
            const fixedValue = fieldPathConfig.fixedValue || defaultMaskedValue;

            if (valueType === 'number') {
                const numValue = Number(fixedValue);
                return !isNaN(numValue) && isFinite(numValue) ? numValue : fixedValue;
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

const maskNode = (
    node: any,
    compiledEntries: CompiledMaskingEntry[],
    parentPath: string,
    defaultMaskedValue: string,
): { result: any; count: number } => {
    if (node === null || node === undefined || typeof node !== 'object') {
        return { result: node, count: 0 };
    }

    let maskedCount = 0;

    if (Array.isArray(node)) {
        const maskedArray: any[] = [];

        for (let index = 0; index < node.length; index++) {
            const item = node[index];
            const itemPath = parentPath ? `${parentPath}[${index}]` : `[${index}]`;

            let matchedConfig: FieldPathConfig | null = null;
            for (let i = 0; i < compiledEntries.length; i++) {
                const entry = compiledEntries[i];
                for (let b = 0; b < entry.branches.length; b++) {
                    if (matchArrayItemBranch(entry.branches[b], itemPath)) {
                        matchedConfig = entry.config;
                        break;
                    }
                }
                if (matchedConfig) break;
            }

            if (matchedConfig) {
                if (isPrimitiveJsonValue(item)) {
                    const maskedItem = applyMaskingStrategy(item, matchedConfig, defaultMaskedValue);
                    maskedCount++;
                    if (maskedItem !== undefined) {
                        maskedArray.push(maskedItem);
                    }
                } else if (typeof item === 'object' && item !== null) {
                    const maskedValue = applyMaskingStrategy(item, matchedConfig, defaultMaskedValue);
                    if (maskedValue === undefined) {
                        maskedCount++;
                    } else if (typeof maskedValue === 'object' && maskedValue !== null) {
                        const child = maskNode(maskedValue, compiledEntries, itemPath, defaultMaskedValue);
                        maskedCount += child.count;
                        maskedArray.push(child.result);
                    } else {
                        maskedCount++;
                        maskedArray.push(maskedValue);
                    }
                } else {
                    const maskedItem = applyMaskingStrategy(item, matchedConfig, defaultMaskedValue);
                    maskedCount++;
                    if (maskedItem !== undefined) {
                        maskedArray.push(maskedItem);
                    }
                }
            } else {
                const child = maskNode(item, compiledEntries, itemPath, defaultMaskedValue);
                maskedCount += child.count;
                maskedArray.push(child.result);
            }
        }

        return { result: maskedArray, count: maskedCount };
    }

    const maskedObj: any = Object.create(null);
    const isRootLevel = parentPath === '';

    for (const [key, value] of Object.entries(node)) {
        const fullPath = parentPath ? `${parentPath}.${key}` : key;

        let matchedConfig: FieldPathConfig | null = null;
        let matchedTrailingArrayWildcard = false;

        for (let i = 0; i < compiledEntries.length; i++) {
            const entry = compiledEntries[i];
            for (let b = 0; b < entry.branches.length; b++) {
                const hit = matchObjectBranch(entry.branches[b], fullPath, parentPath, key, isRootLevel);
                if (hit.matched) {
                    matchedConfig = entry.config;
                    matchedTrailingArrayWildcard = hit.isTrailingArrayWildcard;
                    break;
                }
            }
            if (matchedConfig) break;
        }

        if (matchedConfig) {
            if (matchedTrailingArrayWildcard && Array.isArray(value)) {
                const maskedArray: any[] = [];
                for (let idx = 0; idx < value.length; idx++) {
                    const item = value[idx];
                    if (isPrimitiveJsonValue(item)) {
                        const maskedItem = applyMaskingStrategy(item, matchedConfig, defaultMaskedValue);
                        maskedCount++;
                        if (maskedItem !== undefined) {
                            maskedArray.push(maskedItem);
                        }
                    } else {
                        maskedArray.push(item);
                    }
                }
                Object.defineProperty(maskedObj, key, {
                    value: maskedArray,
                    enumerable: true,
                    writable: true,
                    configurable: true,
                });
            } else {
                const maskedValue = applyMaskingStrategy(value, matchedConfig, defaultMaskedValue);
                if (maskedValue !== undefined) {
                    let finalValue = maskedValue;
                    if (typeof maskedValue === 'object' && maskedValue !== null) {
                        const child = maskNode(maskedValue, compiledEntries, fullPath, defaultMaskedValue);
                        finalValue = child.result;
                        maskedCount += child.count;
                    } else {
                        maskedCount++;
                    }
                    Object.defineProperty(maskedObj, key, {
                        value: finalValue,
                        enumerable: true,
                        writable: true,
                        configurable: true,
                    });
                } else {
                    maskedCount++;
                }
            }
        } else if (typeof value === 'object' && value !== null) {
            const child = maskNode(value, compiledEntries, fullPath, defaultMaskedValue);
            maskedCount += child.count;
            Object.defineProperty(maskedObj, key, {
                value: child.result,
                enumerable: true,
                writable: true,
                configurable: true,
            });
        } else {
            Object.defineProperty(maskedObj, key, {
                value,
                enumerable: true,
                writable: true,
                configurable: true,
            });
        }
    }

    return { result: maskedObj, count: maskedCount };
};

export const maskObject = (
    obj: any,
    rulesOrCompiled: MaskingRule[] | CompiledMaskingEntry[],
    defaultMaskedValue: string = '[MASKED]',
): { result: any; count: number } => {
    const compiled =
        Array.isArray(rulesOrCompiled) && rulesOrCompiled.length > 0 && 'branches' in rulesOrCompiled[0]
            ? (rulesOrCompiled as CompiledMaskingEntry[])
            : compileMaskingRules(rulesOrCompiled as MaskingRule[]);

    return maskNode(obj, compiled, '', defaultMaskedValue);
};

export const executeJsonMasking = (
    input: string,
    rules: MaskingRule[],
    options: { defaultMaskedValue: string; indentSize?: number },
): MaskingExecutionResult => {
    const indentSize = options.indentSize ?? detectIndentSize(input);
    let codec: ReturnType<typeof parseMaskingInput>;
    try {
        codec = parseMaskingInput(input, indentSize);
    } catch (error) {
        throw new MaskingInvalidJsonError(error instanceof Error ? error.message : String(error));
    }

    const compiled = compileMaskingRules(rules);
    const { result, count } = maskNode(codec.data, compiled, '', options.defaultMaskedValue);
    const maskedJson = codec.stringify(result);
    const originalJson = count > 0 ? codec.stringify(codec.data) : input;

    return { maskedJson, originalJson, maskedCount: count };
};
