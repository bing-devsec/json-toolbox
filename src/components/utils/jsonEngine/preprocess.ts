import { getNextSignificantChar, isIdentifierChar, isLineTerminator } from './scanner';
import { ChunkedStringBuilder } from './stringBuilder';

type ReplacementScanner = (input: string, index: number, previousSignificantChar: string) => { replacement: string; nextIndex: number } | null;

export const scanOutsideStringsAndComments = (input: string, scanner: ReplacementScanner): string => {
    const result = new ChunkedStringBuilder();
    let unchangedStart = 0;
    let i = 0;
    let inString = false;
    let stringChar = '';
    let inLineComment = false;
    let inBlockComment = false;
    let previousSignificantChar = '';

    while (i < input.length) {
        const char = input[i];
        const next = input[i + 1] || '';

        if (inLineComment) {
            if (isLineTerminator(char)) inLineComment = false;
            i++;
            continue;
        }

        if (inBlockComment) {
            if (char === '*' && next === '/') {
                i += 2;
                inBlockComment = false;
                continue;
            }
            i++;
            continue;
        }

        if (inString) {
            if (char === '\\' && next) {
                i += 2;
                continue;
            }
            if (char === stringChar) {
                inString = false;
                stringChar = '';
                previousSignificantChar = char;
            }
            i++;
            continue;
        }

        if (char === '/' && next === '/') {
            i += 2;
            inLineComment = true;
            continue;
        }

        if (char === '/' && next === '*') {
            i += 2;
            inBlockComment = true;
            continue;
        }

        if (char === '#') {
            i++;
            inLineComment = true;
            continue;
        }

        if (char === '"' || char === "'") {
            inString = true;
            stringChar = char;
            i++;
            continue;
        }

        const replacement = scanner(input, i, previousSignificantChar);
        if (replacement) {
            result.append(input.slice(unchangedStart, i));
            result.append(replacement.replacement);
            i = replacement.nextIndex;
            unchangedStart = i;
            previousSignificantChar = replacement.replacement.at(-1) ?? previousSignificantChar;
            continue;
        }

        if (!/\s/.test(char)) previousSignificantChar = char;
        i++;
    }

    if (unchangedStart === 0) return input;
    result.append(input.slice(unchangedStart));
    return result.toString();
};

const EXTENDED_VALUE_KEYWORD_MAP: Readonly<Record<string, 'null' | 'true' | 'false'>> = {
    undefined: 'null',
    None: 'null',
    nil: 'null',
    NULL: 'null',
    nullptr: 'null',
    True: 'true',
    False: 'false',
    TRUE: 'true',
    FALSE: 'false',
};

const SPECIAL_JSON_VALUE_CANDIDATE_RE = /\b(?:undefined|None|nil|NULL|nullptr|True|False|TRUE|FALSE|[Ii]nf|nan)\b/;
const EXTENDED_VALUE_KEYWORD_TOKEN_RE = /(?:[+-]?(?:Inf|inf|nan)|undefined|None|nil|NULL|nullptr|True|False|TRUE|FALSE)/y;

export const replaceExtendedJsonValueKeywords = (input: string): string => {
    return scanOutsideStringsAndComments(input, (source, index, previousSignificantChar) => {
        if (previousSignificantChar !== '' && !':[,'.includes(previousSignificantChar)) return null;
        const first = source[index];
        if (!/[+\-uNnTFtiI]/.test(first)) return null;
        if (isIdentifierChar(source[index - 1] || '')) return null;

        EXTENDED_VALUE_KEYWORD_TOKEN_RE.lastIndex = index;
        const token = EXTENDED_VALUE_KEYWORD_TOKEN_RE.exec(source)?.[0];
        if (!token) return null;

        const end = index + token.length;
        if (isIdentifierChar(source[end] || '')) return null;

        // 仅允许在完整值位置替换，保护无引号 key（如 { None: 1 }）及非法前置符号（如 -None / +True）。
        if (source[index - 1] === '+' || source[index - 1] === '-') return null;
        const next = getNextSignificantChar(source, end);
        if (next === ':') return null;
        if (next !== '' && !',]}'.includes(next)) return null;

        const replacement = EXTENDED_VALUE_KEYWORD_MAP[token] ?? 'null';
        return { replacement, nextIndex: end };
    });
};

export const replaceUndefinedValuesWithNull = replaceExtendedJsonValueKeywords;

export const preprocessSpecialJsonValues = (input: string): string => {
    if (!SPECIAL_JSON_VALUE_CANDIDATE_RE.test(input)) return input;
    return replaceExtendedJsonValueKeywords(input);
};
