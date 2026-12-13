import { isLineTerminator } from '../jsonEngine/scanner';

import { isKeyValueSeparatorAt } from './repairLexicon';

// Only rewrite complete value tokens, outside strings/comments. Never coerce keys or string contents.
export function normalizeRepairValues(input: string): string {
    if (!/(?:\b(?:NaN|nan|Infinity|Inf|inf|undefined|None|nil|NULL|nullptr|True|False|TRUE|FALSE)\b|0[xX][\da-fA-F]|\+(?:\d|\.\d)|[+-]?0\d)/.test(input)) return input;
    const parts: string[] = [];
    let start = 0, i = 0;
    let previousTokenStart = 0, previousTokenEnd = 0;
    const valueToken = /(?:[+-]?(?:Infinity|Inf|inf|NaN|nan)|undefined|None|nil|NULL|nullptr|True|False|TRUE|FALSE|[+-]?0[xX][\da-fA-F]+|\+(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|-?0\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/y;
    const normalizeUnsignedNumberToken = (raw: string): string => {
        const unsigned = raw[0] === '+' || raw[0] === '-' ? raw.slice(1) : raw;
        if (unsigned[0] !== '0') return unsigned;
        const dotOrExp = unsigned.search(/[.eE]/);
        const intPart = dotOrExp === -1 ? unsigned : unsigned.slice(0, dotOrExp);
        const rest = dotOrExp === -1 ? '' : unsigned.slice(dotOrExp);
        return (intPart.replace(/^0+(?=\d)/, '') || '0') + rest;
    };
    const keywordValues: Record<string, 'true' | 'false' | 'null'> = {
        True: 'true',
        TRUE: 'true',
        False: 'false',
        FALSE: 'false',
    };
    const skipTrivia = (from: number): number => {
        let pos = from;
        while (pos < input.length) {
            const ch = input[pos];
            if (/\s/.test(ch)) { pos++; continue; }
            if (ch === '#' || (ch === '/' && input[pos + 1] === '/' && input[pos - 1] !== ':')) {
                while (pos < input.length && !isLineTerminator(input[pos])) pos++;
                continue;
            }
            if (ch === '/' && input[pos + 1] === '*') {
                const close = input.indexOf('*/', pos + 2);
                pos = close < 0 ? input.length : close + 2;
                continue;
            }
            break;
        }
        return pos;
    };
    const canStartPositiveNumber = (): boolean => {
        if (!previousTokenEnd) return true;
        const previousChar = input[previousTokenEnd - 1];
        if (/[:\[,\]}"'”’]/.test(previousChar)) return true;
        // A preceding complete value may be an array item whose comma is missing.
        // Do not remove '+' from the middle of an unquoted phrase such as `hello +99`.
        return /^(?:true|false|null|undefined|None|nil|NULL|nullptr|True|False|TRUE|FALSE|[+-]?(?:NaN|nan|Infinity|Inf|inf|0[xX][\da-fA-F]+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?))$/.test(input.slice(previousTokenStart, previousTokenEnd));
    };
    while (i < input.length) {
        const ch = input[i];
        if (ch === '"' || ch === "'" || ch === '“' || ch === '‘') {
            const endQuote = ch === '“' ? '”' : ch === '‘' ? '’' : ch;
            previousTokenStart = i;
            i++;
            while (i < input.length) {
                if (input[i] === '\\') { i += 2; continue; }
                if (input[i++] === endQuote) break;
            }
            previousTokenEnd = i;
            continue;
        }
        if (ch === '#' || (ch === '/' && input[i + 1] === '/' && input[i - 1] !== ':')) {
            while (i < input.length && !isLineTerminator(input[i])) i++;
            continue;
        }
        if (ch === '/' && input[i + 1] === '*') {
            const end = input.indexOf('*/', i + 2); i = end < 0 ? input.length : end + 2; continue;
        }
        if (!/[\w$.]/.test(input[i - 1] || '') && /[+\-NIu0nTFi]/.test(ch)) {
            valueToken.lastIndex = i;
            const token = valueToken.exec(input)?.[0];
            const isPositiveNumber = token !== undefined && /^\+(?:\d|\.)/.test(token);
            const isLeadingZeroNumber = token !== undefined && /^-?0\d/.test(token);
            const isPlainNumber = isPositiveNumber || isLeadingZeroNumber;
            const hasAllowedSign = token !== undefined && (token[0] === '+' || token[0] === '-' || (input[i - 1] !== '+' && input[i - 1] !== '-'));
            if (token && hasAllowedSign && !/[\w$.]/.test(input[i + token.length] || '') && (!isLeadingZeroNumber || !/[-/]/.test(input[i + token.length] || '')) && (!isPlainNumber || canStartPositiveNumber())) {
                const end = skipTrivia(i + token.length);
                const isKey = isKeyValueSeparatorAt(input, end);
                if (isKey) {
                    // jsonrepair rewrites unquoted `undefined:` keys into unquoted `null:`; quote them early.
                    if (token === 'undefined') {
                        parts.push(input.slice(start, i), '"undefined"');
                        previousTokenStart = i; i += token.length; previousTokenEnd = i;
                        start = i; continue;
                    }
                } else {
                    // Strip a JSON5 leading plus and leading zeros without passing through Number, which loses precision.
                    const value = token.includes('0x') || token.includes('0X')
                        ? BigInt(token.replace(/^\+/, '').replace(/^-/, '')).toString()
                        : isPlainNumber ? normalizeUnsignedNumberToken(token) : (keywordValues[token] ?? 'null');
                    const replacement = token.startsWith('-') && value !== 'null' ? '-' + value : value;
                    parts.push(input.slice(start, i), replacement);
                    previousTokenStart = i; i += token.length; previousTokenEnd = i;
                    start = i; continue;
                }
            }
        }
        if (!/\s/.test(ch)) {
            if (previousTokenEnd !== i || /[{}\[\]:,]/.test(ch) || /[{}\[\]:,]/.test(input[i - 1] || '')) previousTokenStart = i;
            previousTokenEnd = i + 1;
        }
        i++;
    }
    parts.push(input.slice(start));
    return parts.join('');
}
