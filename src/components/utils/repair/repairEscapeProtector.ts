import { flushUtf8HexByteRun, type HexEscapeToken } from '../convert/decode';
import { createCollisionFreeEscapePrefix, escapeJsonContent, formatEscapePlaceholder } from '../jsonEngine/formatter';
import { isLineTerminator } from '../jsonEngine/scanner';
import { ChunkedStringBuilder } from '../jsonEngine/stringBuilder';

const isHighSurrogateCode = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogateCode = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/** 修复阶段共享格式化引擎的转义保护规则，同时保留注释供 jsonrepair 修复结构。 */
export const prepareRepairInput = (input: string, encodingMode: boolean): { text: string; escapeMap: Map<string, string> } => {
    const escapeMap = new Map<string, string>();
    if (!/[\\#]/.test(input) && !(input.includes('//') && /[\r\u2028\u2029]/.test(input))) {
        return { text: input, escapeMap };
    }

    const prefix = createCollisionFreeEscapePrefix(input);
    let placeholderCounter = 0;
    const allocatePlaceholder = (escapeSeq: string): string => {
        const placeholder = formatEscapePlaceholder(prefix, placeholderCounter++);
        escapeMap.set(placeholder, escapeSeq);
        return placeholder;
    };

    const result = new ChunkedStringBuilder();
    let i = 0;

    while (i < input.length) {
        const char = input[i];
        const nextChar = input[i + 1] || '';

        if (char === '/' && nextChar === '/' && input[i - 1] !== ':') {
            const start = i;
            i += 2;
            while (i < input.length && !isLineTerminator(input[i])) i++;
            result.append(input.slice(start, i));
            if (i < input.length && input[i] !== '\n') {
                result.append('\n');
                if (input[i] === '\r' && input[i + 1] === '\n') i += 2;
                else i++;
            }
            continue;
        }
        if (char === '/' && nextChar === '*') {
            const start = i;
            i += 2;
            let closed = false;
            while (i < input.length - 1) {
                if (input[i] === '*' && input[i + 1] === '/') {
                    i += 2;
                    closed = true;
                    break;
                }
                i++;
            }
            result.append(closed ? input.slice(start, i) : input.slice(start));
            if (!closed) i = input.length;
            continue;
        }
        if (char === '#') {
            const start = i;
            i++;
            while (i < input.length && !isLineTerminator(input[i])) i++;
            result.append('//' + input.slice(start + 1, i));
            if (i < input.length && input[i] !== '\n') {
                result.append('\n');
                if (input[i] === '\r' && input[i + 1] === '\n') i += 2;
                else i++;
            }
            continue;
        }

        if (char === '"' || char === "'") {
            const quote = char;
            result.append(quote);
            i++;

            const pendingBytes: HexEscapeToken[] = [];
            const flushBytes = (): void => {
                flushUtf8HexByteRun(pendingBytes, (decoded) => {
                    const escaped = escapeJsonContent(decoded);
                    result.append(quote === "'" ? escaped.replace(/'/g, "\\'") : escaped);
                }, (escapeSeq) => result.append(allocatePlaceholder(escapeSeq)));
            };

            while (i < input.length && input[i] !== quote) {
                if (input[i] === '\\') {
                    if (i + 1 < input.length) {
                        const escaped = input[i + 1];
                        if (escaped === '\r' || escaped === '\n' || escaped === '\u2028' || escaped === '\u2029' || escaped === ' ' || escaped === '\t') {
                            let j = i + 1;
                            while (j < input.length && (input[j] === ' ' || input[j] === '\t')) j++;
                            const ch = input[j] || '';
                            if (ch === '\r' || ch === '\n' || ch === '\u2028' || ch === '\u2029') {
                                i = ch === '\r' && input[j + 1] === '\n' ? j + 2 : j + 1;
                                continue;
                            }
                        }

                        if (escaped === "'") {
                            flushBytes();
                            result.append(quote === "'" ? "\\'" : "'");
                            i += 2;
                            continue;
                        }

                        if (!['"', '\\', '/', 'b', 'f', 'n', 'r', 't'].includes(escaped)) {
                            if (escaped === 'u') {
                                flushBytes();
                                if (i + 5 < input.length && /^[0-9a-fA-F]{4}$/.test(input.slice(i + 2, i + 6))) {
                                    const unicodeSeq = input.slice(i, i + 6);
                                    result.append(encodingMode ? unicodeSeq : allocatePlaceholder(unicodeSeq));
                                    i += 6;
                                } else {
                                    let invalidUSeq = '\\u';
                                    let idx = i + 2;
                                    let count = 0;
                                    while (idx < input.length && input[idx] !== quote && count < 4 && /^[0-9a-fA-F]$/.test(input[idx])) {
                                        invalidUSeq += input[idx];
                                        count++;
                                        idx++;
                                    }
                                    result.append(allocatePlaceholder(invalidUSeq));
                                    i = idx;
                                }
                                continue;
                            }
                            if (escaped === 'x') {
                                if (i + 3 < input.length && /^[0-9a-fA-F]{2}$/.test(input.slice(i + 2, i + 4))) {
                                    const hexSeq = input.slice(i, i + 4);
                                    if (encodingMode) {
                                        pendingBytes.push({ value: parseInt(hexSeq.slice(2), 16), escape: hexSeq });
                                    } else {
                                        result.append(allocatePlaceholder(hexSeq));
                                    }
                                    i += 4;
                                } else {
                                    flushBytes();
                                    let invalidXSeq = '\\x';
                                    let idx = i + 2;
                                    while (idx < input.length && input[idx] !== quote && /^[0-9a-fA-F]$/.test(input[idx])) {
                                        invalidXSeq += input[idx];
                                        idx++;
                                    }
                                    result.append(allocatePlaceholder(invalidXSeq));
                                    i = idx;
                                }
                                continue;
                            }
                            flushBytes();
                            const hasSurrogatePair = isHighSurrogateCode(escaped.charCodeAt(0))
                                && i + 2 < input.length
                                && isLowSurrogateCode(input.charCodeAt(i + 2));
                            const escapedChar = hasSurrogatePair ? input.slice(i + 1, i + 3) : escaped;
                            result.append(allocatePlaceholder('\\' + escapedChar));
                            i += 1 + escapedChar.length;
                        } else {
                            flushBytes();
                            result.append('\\' + escaped);
                            i += 2;
                        }
                    } else {
                        flushBytes();
                        result.append('\\');
                        i++;
                    }
                } else {
                    flushBytes();
                    const start = i;
                    do {
                        i++;
                    } while (i < input.length && input[i] !== quote && input[i] !== '\\');
                    result.append(input.slice(start, i));
                }
            }

            flushBytes();
            if (i < input.length) result.append(quote);
        } else {
            const start = i;
            do {
                i++;
            } while (i < input.length && input[i] !== '"' && input[i] !== "'" && input[i] !== '/' && input[i] !== '#');
            result.append(input.slice(start, i));
            continue;
        }
        i++;
    }

    return { text: result.toString(), escapeMap };
};
