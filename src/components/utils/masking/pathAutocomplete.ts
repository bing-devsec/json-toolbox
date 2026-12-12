import { parseCompatJson } from '../jsonEngine/parseCompatJson';

export interface PathSuggestion {
    value: string;
    type?: string;
    itemCount?: number;
    keyCount?: number;
}

export type PathToken = { type: 'key'; value: string } | { type: 'index'; value: '*' | number };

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
                if (typeof candidate === 'object' && !Array.isArray(candidate) && Object.hasOwn(candidate, token.value)) {
                    next.push((candidate as Record<string, unknown>)[token.value]);
                }
            } else if (Array.isArray(candidate)) {
                if (token.value === '*') {
                    for (let idx = 0; idx < candidate.length && next.length < limit; idx++) {
                        next.push(candidate[idx]);
                    }
                } else {
                    const value = candidate[token.value];
                    if (value !== undefined) {
                        next.push(value);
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
        if (Array.isArray(jsonObj)) {
            suggestions.push({ value: '[*]', type: 'array-wildcard', itemCount: jsonObj.length });
            return suggestions;
        }

        if (jsonObj && typeof jsonObj === 'object' && !Array.isArray(jsonObj)) {
            for (const [key, value] of Object.entries(jsonObj)) {
                if (Array.isArray(value)) {
                    suggestions.push({ value: `${key}[*]`, type: 'array-wildcard', itemCount: value.length });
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
        const hasAnyObjectCandidate = candidates.some((v) => v && typeof v === 'object' && !Array.isArray(v));
        const hasAnyArrayCandidate = candidates.some((v) => Array.isArray(v));
        if (!hasAnyObjectCandidate && !hasAnyArrayCandidate) {
            return [];
        }
    }

    const keyMeta = new Map<string, { hasArray: boolean; itemCount?: number; keyCount?: number }>();
    let maxArrayLength: number | undefined;
    let hasArrayCandidate = false;

    for (const candidate of candidates) {
        if (Array.isArray(candidate)) {
            hasArrayCandidate = true;
            maxArrayLength = maxArrayLength === undefined ? candidate.length : Math.max(maxArrayLength, candidate.length);
            continue;
        }

        if (candidate && typeof candidate === 'object') {
            for (const [key, value] of Object.entries(candidate)) {
                const prev = keyMeta.get(key);
                const nextMeta = prev || { hasArray: false, itemCount: undefined, keyCount: undefined };
                if (Array.isArray(value)) {
                    nextMeta.hasArray = true;
                    nextMeta.itemCount = nextMeta.itemCount === undefined ? value.length : Math.max(nextMeta.itemCount, value.length);
                } else if (value && typeof value === 'object') {
                    nextMeta.keyCount =
                        nextMeta.keyCount === undefined ? Object.keys(value).length : Math.max(nextMeta.keyCount, Object.keys(value).length);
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
        if (currentPath.endsWith('.')) {
            return getNextLevelKeys(jsonObj, completedPath);
        }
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
