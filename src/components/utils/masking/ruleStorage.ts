import type { FieldPathConfig, MaskingRule, MaskingStrategy, SavedRule } from './maskingEngine';

export const SAVED_RULES_STORAGE_KEY = 'json-tool-masking-rules';
export const LAST_RULE_STORAGE_KEY = 'json-tool-masking-last-rule';
export const MAX_SAVED_RULES = 5;
export const MAX_FIELD_PATHS = 5;

const VALID_STRATEGIES: ReadonlySet<MaskingStrategy> = new Set(['remove', 'null', 'partial', 'fixed']);

let fieldPathIdCounter = 0;
export const nextFieldPathId = (): string => `fp-${++fieldPathIdCounter}-${Date.now().toString(36)}`;

export const createBlankFieldPath = (withId: boolean = true): FieldPathConfig => ({
    ...(withId ? { id: nextFieldPathId() } : {}),
    fieldPath: '',
    strategy: 'fixed',
    fixedValue: '***',
});

export const createBlankMaskingRule = (): MaskingRule => ({
    name: '',
    fieldPaths: [createBlankFieldPath(true)],
    isSaved: false,
});

const sanitizeFieldPathConfig = (raw: any, assignId: boolean): FieldPathConfig => {
    const strategy: MaskingStrategy = VALID_STRATEGIES.has(raw?.strategy) ? raw.strategy : 'fixed';
    const result: FieldPathConfig = {
        ...(assignId ? { id: typeof raw?.id === 'string' && raw.id ? raw.id : nextFieldPathId() } : {}),
        fieldPath: typeof raw?.fieldPath === 'string' ? raw.fieldPath : '',
        strategy,
    };

    if (strategy === 'fixed') {
        result.fixedValue = typeof raw?.fixedValue === 'string' ? raw.fixedValue : '***';
    } else if (strategy === 'partial') {
        result.prefixLength = typeof raw?.prefixLength === 'number' && Number.isFinite(raw.prefixLength) ? raw.prefixLength : 3;
        result.suffixLength = typeof raw?.suffixLength === 'number' && Number.isFinite(raw.suffixLength) ? raw.suffixLength : 4;
        result.maskChar = typeof raw?.maskChar === 'string' && raw.maskChar ? raw.maskChar.slice(0, 1) : '*';
    }

    return result;
};

export const cloneRuleWithIds = (rule: MaskingRule, options?: { isSaved?: boolean }): MaskingRule => {
    const rawPaths = Array.isArray(rule.fieldPaths) && rule.fieldPaths.length > 0 ? rule.fieldPaths : [createBlankFieldPath(false)];
    return {
        name: typeof rule.name === 'string' ? rule.name : '',
        fieldPaths: rawPaths.slice(0, MAX_FIELD_PATHS).map((fp) => ({
            ...sanitizeFieldPathConfig(fp, false),
            id: nextFieldPathId(),
        })),
        isSaved: options?.isSaved ?? Boolean(rule.isSaved),
    };
};

export const stripRuleRuntimeFields = (rule: MaskingRule): MaskingRule => ({
    name: typeof rule.name === 'string' ? rule.name : '',
    fieldPaths: (Array.isArray(rule.fieldPaths) && rule.fieldPaths.length > 0
        ? rule.fieldPaths
        : [createBlankFieldPath(false)]
    )
        .slice(0, MAX_FIELD_PATHS)
        .map((fp) => sanitizeFieldPathConfig(fp, false)),
    ...(rule.isSaved ? { isSaved: true } : {}),
});

export const isBlankMaskingRule = (rule: MaskingRule): boolean => {
    if (rule.name && rule.name.trim()) return false;
    if (!Array.isArray(rule.fieldPaths) || rule.fieldPaths.length !== 1) return false;
    const only = rule.fieldPaths[0];
    return !only.fieldPath.trim() && only.strategy === 'fixed' && (only.fixedValue ?? '***') === '***';
};

const getSavedRulesStorage = (storage?: Storage): Storage | null => {
    if (storage) return storage;
    return typeof localStorage !== 'undefined' ? localStorage : null;
};

const getDraftStorage = (storage?: Storage): Storage | null => {
    if (storage) return storage;
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
};

export const loadSavedRules = (storage?: Storage): SavedRule[] => {
    const target = getSavedRulesStorage(storage);
    if (!target) return [];

    try {
        const stored = target.getItem(SAVED_RULES_STORAGE_KEY);
        if (!stored) return [];

        const parsed = JSON.parse(stored);
        if (!Array.isArray(parsed) || parsed.length === 0) return [];

        // 兼容旧的规则集格式（包含 rules 数组）
        if (parsed[0] && typeof parsed[0] === 'object' && 'rules' in parsed[0]) {
            const migratedRules: SavedRule[] = [];
            for (const ruleSet of parsed) {
                if (ruleSet && Array.isArray(ruleSet.rules)) {
                    for (const rule of ruleSet.rules) {
                        if (!rule || typeof rule !== 'object') continue;
                        const fieldPaths = Array.isArray(rule.fieldPaths)
                            ? rule.fieldPaths
                            : [sanitizeFieldPathConfig(rule, false)];
                        migratedRules.push({
                            name: typeof rule.name === 'string' ? rule.name : '',
                            fieldPaths: fieldPaths.slice(0, MAX_FIELD_PATHS).map((fp: any) => sanitizeFieldPathConfig(fp, false)),
                            saveTime: typeof ruleSet.saveTime === 'string' ? ruleSet.saveTime : new Date().toISOString(),
                        });
                    }
                }
            }
            const trimmed = migratedRules.slice(-MAX_SAVED_RULES);
            saveSavedRules(trimmed, target);
            return trimmed;
        }

        let needsMigration = false;
        const migratedRules: SavedRule[] = parsed
            .filter((rule: any) => rule && typeof rule === 'object')
            .map((rule: any) => {
                if (rule.fieldPath && !rule.fieldPaths) {
                    needsMigration = true;
                    return {
                        name: typeof rule.name === 'string' ? rule.name : '',
                        fieldPaths: [sanitizeFieldPathConfig(rule, false)],
                        saveTime: typeof rule.saveTime === 'string' ? rule.saveTime : '',
                    };
                }
                return {
                    name: typeof rule.name === 'string' ? rule.name : '',
                    fieldPaths: Array.isArray(rule.fieldPaths) && rule.fieldPaths.length > 0
                        ? rule.fieldPaths.slice(0, MAX_FIELD_PATHS).map((fp: any) => sanitizeFieldPathConfig(fp, false))
                        : [createBlankFieldPath(false)],
                    saveTime: typeof rule.saveTime === 'string' ? rule.saveTime : '',
                };
            })
            .slice(-MAX_SAVED_RULES);

        if (needsMigration) {
            saveSavedRules(migratedRules, target);
        }

        return migratedRules;
    } catch {
        return [];
    }
};

export const saveSavedRules = (rules: SavedRule[], storage?: Storage): boolean => {
    const target = getSavedRulesStorage(storage);
    if (!target) return false;
    try {
        target.setItem(SAVED_RULES_STORAGE_KEY, JSON.stringify(rules));
        return true;
    } catch {
        return false;
    }
};

export const loadLastMaskingRule = (storage?: Storage): MaskingRule => {
    const target = getDraftStorage(storage);
    if (!target) return createBlankMaskingRule();

    try {
        const stored = target.getItem(LAST_RULE_STORAGE_KEY);
        if (!stored) return createBlankMaskingRule();

        const parsed = JSON.parse(stored);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return createBlankMaskingRule();
        }

        return cloneRuleWithIds(
            {
                name: typeof parsed.name === 'string' ? parsed.name : '',
                fieldPaths: Array.isArray(parsed.fieldPaths) ? parsed.fieldPaths : [],
                isSaved: Boolean(parsed.isSaved),
            },
            { isSaved: Boolean(parsed.isSaved) },
        );
    } catch {
        return createBlankMaskingRule();
    }
};

export const saveLastMaskingRule = (rule: MaskingRule, storage?: Storage): void => {
    const target = getDraftStorage(storage);
    if (!target) return;
    try {
        target.setItem(LAST_RULE_STORAGE_KEY, JSON.stringify(stripRuleRuntimeFields(rule)));
    } catch {
        // 忽略存储配额等异常，不影响核心脱敏流程
    }
};

export const clearLastMaskingRule = (storage?: Storage): void => {
    const target = getDraftStorage(storage);
    if (!target) return;
    try {
        target.removeItem(LAST_RULE_STORAGE_KEY);
    } catch {
        // 忽略
    }
};
