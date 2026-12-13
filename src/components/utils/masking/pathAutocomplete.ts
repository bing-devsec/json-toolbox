import { parseCompatJson } from '../jsonEngine/parseCompatJson';

export interface PathSuggestion {
    value: string;
    type?: string;
    itemCount?: number;
    keyCount?: number;
}

export type PathToken = { type: 'key'; value: string } | { type: 'index'; value: '*' | number };

export interface SampledSchemaArray {
    __sampledSchemaArray: true;
    length: number;
    items: unknown[];
}

export interface SampledSchemaObject {
    __sampledSchemaObject: true;
    keyCount: number;
    props: Record<string, unknown>;
}

const isSampledSchemaArray = (value: unknown): value is SampledSchemaArray =>
    Boolean(value && typeof value === 'object' && (value as Partial<SampledSchemaArray>).__sampledSchemaArray === true);

const isSampledSchemaObject = (value: unknown): value is SampledSchemaObject =>
    Boolean(value && typeof value === 'object' && (value as Partial<SampledSchemaObject>).__sampledSchemaObject === true);

const unwrapObjectRecord = (value: unknown): Record<string, unknown> | null => {
    if (isSampledSchemaObject(value)) return value.props;
    if (value && typeof value === 'object' && !Array.isArray(value) && !isSampledSchemaArray(value)) {
        return value as Record<string, unknown>;
    }
    return null;
};

const unwrapArrayItems = (value: unknown): { items: unknown[]; totalLength: number } | null => {
    if (isSampledSchemaArray(value)) return { items: value.items, totalLength: value.length };
    if (Array.isArray(value)) return { items: value, totalLength: value.length };
    return null;
};

export const parsePathToTokens = (path: string): PathToken[] => {
    const tokens: PathToken[] = [];
    let i = 0;

    while (i < path.length) {
        const char = path[i];

        if (char === '.') {
            i++;
            continue;
        }

        if (char === '[') {
            const closeIndex = path.indexOf(']', i + 1);
            if (closeIndex === -1) {
                break;
            }
            const content = path.slice(i + 1, closeIndex).trim();
            if (content === '*') {
                tokens.push({ type: 'index', value: '*' });
            } else if (/^\d+$/.test(content)) {
                tokens.push({ type: 'index', value: parseInt(content, 10) });
            }
            i = closeIndex + 1;
            continue;
        }

        let j = i;
        while (j < path.length && path[j] !== '.' && path[j] !== '[') {
            j++;
        }
        const key = path.slice(i, j).trim();
        if (key) {
            tokens.push({ type: 'key', value: key });
        }
        i = j;
    }

    return tokens;
};

export const getCandidateValuesByTokens = (obj: unknown, tokens: PathToken[], limit: number = 20): unknown[] => {
    let candidates: unknown[] = [obj];

    for (const token of tokens) {
        const next: unknown[] = [];

        for (const candidate of candidates) {
            if (next.length >= limit) break;
            if (candidate === null || candidate === undefined) continue;

            if (token.type === 'key') {
                const record = unwrapObjectRecord(candidate);
                if (record && Object.hasOwn(record, token.value)) {
                    next.push(record[token.value]);
                }
            } else {
                const arrInfo = unwrapArrayItems(candidate);
                if (arrInfo) {
                    if (token.value === '*') {
                        for (let idx = 0; idx < arrInfo.items.length && next.length < limit; idx++) {
                            next.push(arrInfo.items[idx]);
                        }
                    } else {
                        const value = arrInfo.items[token.value];
                        if (value !== undefined) {
                            next.push(value);
                        }
                    }
                }
            }
        }

        candidates = next;
        if (candidates.length === 0) {
            return [];
        }
    }

    return candidates;
};

export const getNextLevelKeys = (jsonObj: unknown, currentPath: string): PathSuggestion[] => {
    const suggestions: PathSuggestion[] = [];

    if (!currentPath || !currentPath.trim()) {
        const rootArray = unwrapArrayItems(jsonObj);
        if (rootArray) {
            suggestions.push({ value: '[*]', type: 'array-wildcard', itemCount: rootArray.totalLength });
            return suggestions;
        }

        const rootRecord = unwrapObjectRecord(jsonObj);
        if (rootRecord) {
            for (const [key, value] of Object.entries(rootRecord)) {
                const arrInfo = unwrapArrayItems(value);
                if (arrInfo) {
                    suggestions.push({ value: `${key}[*]`, type: 'array-wildcard', itemCount: arrInfo.totalLength });
                } else if (isSampledSchemaObject(value)) {
                    suggestions.push({ value: key, type: 'exact', keyCount: value.keyCount });
                } else if (value && typeof value === 'object') {
                    suggestions.push({ value: key, type: 'exact', keyCount: Object.keys(value).length });
                } else {
                    suggestions.push({ value: key, type: 'exact' });
                }
            }
        }
        return suggestions.sort((a, b) => a.value.localeCompare(b.value));
    }

    const trimmedPath = currentPath.trim();
    const pathToParse = trimmedPath.endsWith('.') ? trimmedPath.slice(0, -1) : trimmedPath;

    if (!pathToParse) {
        return getNextLevelKeys(jsonObj, '');
    }

    const tokens = parsePathToTokens(pathToParse);
    const candidates = getCandidateValuesByTokens(jsonObj, tokens);

    if (!candidates.length) {
        return [];
    }

    const endsWithArrayAccess = /\[(\*|\d+)\]\s*$/.test(pathToParse);

    if (trimmedPath.endsWith('.') && !endsWithArrayAccess) {
        const hasAnyObjectCandidate = candidates.some((v) => unwrapObjectRecord(v) !== null);
        const hasAnyArrayCandidate = candidates.some((v) => unwrapArrayItems(v) !== null);
        if (!hasAnyObjectCandidate && !hasAnyArrayCandidate) {
            return [];
        }
    }

    const keyMeta = new Map<string, { hasArray: boolean; itemCount?: number; keyCount?: number }>();
    let maxArrayLength: number | undefined;
    let hasArrayCandidate = false;

    for (const candidate of candidates) {
        const arrCandidate = unwrapArrayItems(candidate);
        if (arrCandidate) {
            hasArrayCandidate = true;
            maxArrayLength = maxArrayLength === undefined ? arrCandidate.totalLength : Math.max(maxArrayLength, arrCandidate.totalLength);
            continue;
        }

        const objCandidate = unwrapObjectRecord(candidate);
        if (objCandidate) {
            for (const [key, value] of Object.entries(objCandidate)) {
                const prev = keyMeta.get(key);
                const nextMeta = prev || { hasArray: false, itemCount: undefined, keyCount: undefined };
                const arrVal = unwrapArrayItems(value);
                if (arrVal) {
                    nextMeta.hasArray = true;
                    nextMeta.itemCount = nextMeta.itemCount === undefined ? arrVal.totalLength : Math.max(nextMeta.itemCount, arrVal.totalLength);
                } else if (isSampledSchemaObject(value)) {
                    nextMeta.keyCount = nextMeta.keyCount === undefined ? value.keyCount : Math.max(nextMeta.keyCount, value.keyCount);
                } else if (value && typeof value === 'object') {
                    const len = Object.keys(value).length;
                    nextMeta.keyCount = nextMeta.keyCount === undefined ? len : Math.max(nextMeta.keyCount, len);
                }
                keyMeta.set(key, nextMeta);
            }
        }
    }

    if (hasArrayCandidate) {
        suggestions.push({ value: '[*]', type: 'array-wildcard', itemCount: maxArrayLength });
    }

    for (const [key, meta] of keyMeta.entries()) {
        if (meta.hasArray) {
            suggestions.push({ value: `${key}[*]`, type: 'array-wildcard', itemCount: meta.itemCount });
        } else if (meta.keyCount !== undefined) {
            suggestions.push({ value: key, type: 'exact', keyCount: meta.keyCount });
        } else {
            suggestions.push({ value: key, type: 'exact' });
        }
    }

    return suggestions.sort((a, b) => a.value.localeCompare(b.value));
};

export const parseJsonForAutocomplete = (source: string): unknown => {
    if (!source || !source.trim()) return undefined;
    try {
        return JSON.parse(source);
    } catch {
        try {
            return parseCompatJson(source, { encodingMode: true, preserveNumberLiterals: false, allocateEscapePlaceholder: (seq) => seq });
        } catch {
            return undefined;
        }
    }
};

export interface SchemaSamplerLimits {
    maxArrayItems?: number;
    maxObjectKeys?: number;
    maxTotalNodes?: number;
    maxDepth?: number;
}

export const sampleJsonSchemaForAutocomplete = (source: string, limits?: SchemaSamplerLimits): unknown => {
    if (!source || !source.trim()) return undefined;
    const maxArrayItems = limits?.maxArrayItems ?? 20;
    const maxObjectKeys = limits?.maxObjectKeys ?? 200;
    const maxTotalNodes = limits?.maxTotalNodes ?? 2000;
    const maxDepth = limits?.maxDepth ?? 64;
    const n = source.length;
    let i = 0;
    let totalNodes = 0;

    const skipWsAndComments = (): boolean => {
        while (i < n) {
            const ch = source.charCodeAt(i);
            if (ch === 32 || ch === 9 || ch === 10 || ch === 13) { i++; continue; }
            if (ch === 47 && i + 1 < n) {
                const next = source.charCodeAt(i + 1);
                if (next === 47) {
                    i += 2;
                    while (i < n && source.charCodeAt(i) !== 10 && source.charCodeAt(i) !== 13) i++;
                    continue;
                }
                if (next === 42) {
                    const close = source.indexOf('*/', i + 2);
                    if (close === -1) return false;
                    i = close + 2;
                    continue;
                }
            }
            break;
        }
        return true;
    };

    const skipString = (quoteCode: number): boolean => {
        i++;
        while (i < n) {
            const ch = source.charCodeAt(i);
            if (ch === 92) { i += 2; continue; }
            if (ch === quoteCode) { i++; return true; }
            i++;
        }
        return false;
    };

    const readKeyString = (): string | null => {
        const quote = source.charCodeAt(i);
        if (quote !== 34 && quote !== 39) return null;
        const start = ++i;
        let hasEscape = false;
        while (i < n) {
            const ch = source.charCodeAt(i);
            if (ch === 92) { hasEscape = true; i += 2; continue; }
            if (ch === quote) {
                const raw = source.slice(start, i);
                i++;
                if (!hasEscape || quote !== 34) return raw;
                try {
                    return JSON.parse(`"${raw}"`);
                } catch {
                    return raw;
                }
            }
            i++;
        }
        return null;
    };

    const skipValue = (): boolean => {
        if (!skipWsAndComments() || i >= n) return false;
        const ch = source.charCodeAt(i);
        if (ch === 34 || ch === 39) return skipString(ch);
        if (ch === 123 || ch === 91) {
            let depth = 0;
            while (i < n) {
                const cur = source.charCodeAt(i);
                if (cur === 34 || cur === 39) {
                    if (!skipString(cur)) return false;
                    continue;
                }
                if (cur === 47 && i + 1 < n) {
                    if (!skipWsAndComments()) return false;
                    if (source.charCodeAt(i) === 47) i++;
                    continue;
                }
                if (cur === 123 || cur === 91) {
                    depth++;
                    i++;
                } else if (cur === 125 || cur === 93) {
                    depth--;
                    i++;
                    if (depth === 0) return true;
                } else {
                    i++;
                }
            }
            return false;
        }
        while (i < n) {
            const cur = source.charCodeAt(i);
            if (cur === 44 || cur === 125 || cur === 93 || cur === 32 || cur === 9 || cur === 10 || cur === 13) break;
            i++;
        }
        return i > 0;
    };

    const parseSampleNode = (depth: number): { ok: true; value: unknown } | { ok: false } => {
        if (!skipWsAndComments() || i >= n) return { ok: false };
        const ch = source.charCodeAt(i);

        if (ch === 123) {
            i++;
            const props: Record<string, unknown> = {};
            let keyCount = 0;
            if (!skipWsAndComments()) return { ok: false };
            if (source.charCodeAt(i) === 125) {
                i++;
                return { ok: true, value: { __sampledSchemaObject: true, keyCount: 0, props } satisfies SampledSchemaObject };
            }
            while (i < n) {
                if (!skipWsAndComments()) return { ok: false };
                if (source.charCodeAt(i) === 125) {
                    i++;
                    return { ok: true, value: { __sampledSchemaObject: true, keyCount, props } satisfies SampledSchemaObject };
                }
                let key: string | null = null;
                if (source.charCodeAt(i) === 34 || source.charCodeAt(i) === 39) {
                    key = readKeyString();
                } else {
                    const keyStart = i;
                    while (i < n) {
                        const kc = source.charCodeAt(i);
                        if (kc === 58 || kc === 32 || kc === 9 || kc === 10 || kc === 13) break;
                        i++;
                    }
                    if (i > keyStart) key = source.slice(keyStart, i);
                }
                if (key === null || !skipWsAndComments() || source.charCodeAt(i) !== 58) return { ok: false };
                i++;

                let sampledVal: unknown = 0;
                if (keyCount < maxObjectKeys && depth < maxDepth && totalNodes < maxTotalNodes) {
                    totalNodes++;
                    const parsedChild = parseSampleNode(depth + 1);
                    if (!parsedChild.ok) return { ok: false };
                    sampledVal = parsedChild.value;
                    Object.defineProperty(props, key, { value: sampledVal, enumerable: true, writable: true, configurable: true });
                } else if (!skipValue()) {
                    return { ok: false };
                }
                keyCount++;

                if (!skipWsAndComments()) return { ok: false };
                const sep = source.charCodeAt(i);
                if (sep === 44) { i++; continue; }
                if (sep === 125) {
                    i++;
                    return { ok: true, value: { __sampledSchemaObject: true, keyCount, props } satisfies SampledSchemaObject };
                }
                return { ok: false };
            }
            return { ok: false };
        }

        if (ch === 91) {
            i++;
            const items: unknown[] = [];
            let length = 0;
            if (!skipWsAndComments()) return { ok: false };
            if (source.charCodeAt(i) === 93) {
                i++;
                return { ok: true, value: { __sampledSchemaArray: true, length: 0, items } satisfies SampledSchemaArray };
            }
            while (i < n) {
                if (!skipWsAndComments()) return { ok: false };
                if (source.charCodeAt(i) === 93) {
                    i++;
                    return { ok: true, value: { __sampledSchemaArray: true, length, items } satisfies SampledSchemaArray };
                }
                if (length < maxArrayItems && depth < maxDepth && totalNodes < maxTotalNodes) {
                    totalNodes++;
                    const parsedItem = parseSampleNode(depth + 1);
                    if (!parsedItem.ok) return { ok: false };
                    items.push(parsedItem.value);
                } else if (!skipValue()) {
                    return { ok: false };
                }
                length++;

                if (!skipWsAndComments()) return { ok: false };
                const sep = source.charCodeAt(i);
                if (sep === 44) { i++; continue; }
                if (sep === 93) {
                    i++;
                    return { ok: true, value: { __sampledSchemaArray: true, length, items } satisfies SampledSchemaArray };
                }
                return { ok: false };
            }
            return { ok: false };
        }

        if (!skipValue()) return { ok: false };
        return { ok: true, value: 0 };
    };

    const res = parseSampleNode(0);
    if (!res.ok) return undefined;
    if (!skipWsAndComments() || i < n) return undefined;
    return res.value;
};

export const resolvePathSuggestions = (jsonObj: unknown, queryString: string): PathSuggestion[] => {
    if (jsonObj === undefined) return [];

    let currentPath = queryString || '';
    if (!currentPath.trim()) {
        return getNextLevelKeys(jsonObj, '');
    }

    if (currentPath.includes('|')) {
        const orOperatorMatch = currentPath.match(/(.+?)(\s*\|\s*)$/);
        if (orOperatorMatch) {
            return getNextLevelKeys(jsonObj, '');
        }

        const orOperatorRegex = /(\s*\|\s*)/g;
        let lastOrIndex = -1;
        let lastOrMatchResult: RegExpMatchArray | null = null;
        let match: RegExpMatchArray | null;

        while ((match = orOperatorRegex.exec(currentPath)) !== null) {
            if (match.index !== undefined) {
                lastOrIndex = match.index;
                lastOrMatchResult = match;
            }
        }

        if (lastOrIndex !== -1 && lastOrMatchResult) {
            currentPath = currentPath.substring(lastOrIndex + lastOrMatchResult[1].length);
        }
    }

    if (currentPath.endsWith('.')) {
        return getNextLevelKeys(jsonObj, currentPath);
    }

    const lastDotIndex = currentPath.lastIndexOf('.');
    const lastBracketIndex = currentPath.lastIndexOf(']');
    const pathEndIndex = Math.max(lastDotIndex, lastBracketIndex);

    if (pathEndIndex === -1) {
        const allFirstLevelKeys = getNextLevelKeys(jsonObj, '');
        const currentInput = currentPath.toLowerCase();
        if (allFirstLevelKeys.some((item) => item.value.toLowerCase() === currentInput)) {
            return [];
        }
        return allFirstLevelKeys.filter((item) => item.value.toLowerCase().includes(currentInput));
    }

    const completedPath = currentPath.substring(0, pathEndIndex + 1);
    const currentKeyInput = currentPath.substring(pathEndIndex + 1);

    if (!currentKeyInput.trim()) {
        if (currentPath.endsWith(']')) {
            const pathWithoutBracket = currentPath.slice(0, -1);
            const bracketStart = pathWithoutBracket.lastIndexOf('[');
            if (bracketStart !== -1) {
                const keyBeforeBracket = pathWithoutBracket.substring(0, bracketStart);
                const allKeys = getNextLevelKeys(jsonObj, keyBeforeBracket ? `${keyBeforeBracket}.` : '');
                return allKeys.filter((item) => item.value === currentPath);
            }
        }
        return [];
    }

    if (completedPath.endsWith('.')) {
        const nextLevelKeys = getNextLevelKeys(jsonObj, completedPath);
        const currentInputLower = currentKeyInput.toLowerCase();
        return nextLevelKeys.filter((item) => item.value.toLowerCase().includes(currentInputLower));
    }

    const pathWithoutBracket = completedPath.slice(0, -1);
    const bracketStart = pathWithoutBracket.lastIndexOf('[');
    if (bracketStart !== -1) {
        const keyBeforeBracket = pathWithoutBracket.substring(0, bracketStart);
        const allKeys = getNextLevelKeys(jsonObj, keyBeforeBracket ? `${keyBeforeBracket}.` : '');
        const fullPathLower = (completedPath + currentKeyInput).toLowerCase();
        return allKeys.filter((item) => item.value.toLowerCase().includes(fullPathLower));
    }

    return [];
};
