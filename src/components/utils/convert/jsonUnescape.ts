import { defineOwnJsonProperty } from '../common';
import { ESCAPE_PLACEHOLDER_LENGTH, ESCAPE_PLACEHOLDER_START, getNextSignificantChar, JsonInputParseError, parseJsonInput, stringifyJsonValue, tryParseHighPrecisionWrapper, type JsonFormatterOptions, type JsonParseErrorDetail, type JsonParseErrorLocation } from '../jsonEngine/index';
import { ChunkedStringBuilder } from '../jsonEngine/stringBuilder';
import { detectIllegalEscapes, detectInconsistentEscapeLevels } from '../sort/jsonStructure';

const DEFAULT_MAX_PARSE_ITERATIONS = 30;
const DEFAULT_MAX_DEPTH = 4096;

export type JsonUnescapeMessageKind = 'success' | 'shallow-success' | 'double-success';

export type JsonUnescapeErrorCode = 'illegal-escape' | 'invalid-json';

export interface JsonUnescapeOptions {
    recursive: boolean;
    indentSize: number;
    preserveNumberLiterals?: boolean;
    maxParseIterations?: number;
    maxDepth?: number;
}

export interface JsonUnescapeFailureDetail {
    message: string;
    location?: JsonParseErrorLocation;
    parseDetail?: JsonParseErrorDetail;
}

export type JsonUnescapeResult =
    | {
          ok: true;
          text: string;
          messageKind: JsonUnescapeMessageKind;
          hasInconsistentEscape: boolean;
      }
    | {
          ok: false;
          code: JsonUnescapeErrorCode;
          hasInconsistentEscape: boolean;
          error?: JsonUnescapeFailureDetail;
      };

type ParseFailureReason = JsonUnescapeErrorCode;

type RawParseLayerResult =
    | {
          ok: true;
          value: unknown;
          escapeMap: Map<string, string>;
      }
    | {
          ok: false;
          reason: ParseFailureReason;
          error?: JsonUnescapeFailureDetail;
      };

type StringExpandResult =
    | {
          expanded: true;
          value: unknown;
          layers: number;
      }
    | {
          expanded: false;
      };

interface JsonUnescapeContext {
    formatterOptions: JsonFormatterOptions;
    escapeMap: Map<string, string>;
    nextEscapePlaceholderId: number;
    literalEscapePlaceholders?: Set<string>;
    maxParseIterations: number;
    maxDepth: number;
    maxExpandedLayers: number;
}

const createFormatterOptions = (options: JsonUnescapeOptions): JsonFormatterOptions => ({
    indentSize: options.indentSize,
    arrayNewLine: true,
    preserveNumberLiterals: options.preserveNumberLiterals ?? true,
    encodingMode: false,
});

const createContext = (options: JsonUnescapeOptions, input: string): JsonUnescapeContext => ({
    formatterOptions: createFormatterOptions(options),
    escapeMap: new Map<string, string>(),
    nextEscapePlaceholderId: 0,
    literalEscapePlaceholders: collectLiteralEscapePlaceholders(input),
    maxParseIterations: options.maxParseIterations ?? DEFAULT_MAX_PARSE_ITERATIONS,
    maxDepth: options.maxDepth ?? DEFAULT_MAX_DEPTH,
    maxExpandedLayers: 0,
});

// 生成与 formatter 兼容的 14 字符 escape placeholder，仅用于跨层 key 冲突兜底。
const createContextEscapePlaceholder = (state: { nextEscapePlaceholderId: number }): string => {
    let value = state.nextEscapePlaceholderId++;
    let placeholder = ESCAPE_PLACEHOLDER_START;
    for (let i = 1; i < ESCAPE_PLACEHOLDER_LENGTH; i++) {
        placeholder += String.fromCharCode(0xe001 + (value & 0x7ff));
        value = value >>> 11;
    }
    return placeholder;
};

const allocateEscapePlaceholder = (targetMap: Map<string, string>, baseMap: Map<string, string> | undefined, state: { nextEscapePlaceholderId: number }, originalEscape: string, occupiedPlaceholders: Set<string>): string => {
    let placeholder = createContextEscapePlaceholder(state);
    while (targetMap.has(placeholder) || baseMap?.has(placeholder) || occupiedPlaceholders.has(placeholder)) {
        placeholder = createContextEscapePlaceholder(state);
    }
    targetMap.set(placeholder, originalEscape);
    return placeholder;
};

const collectStringEscapePlaceholders = (text: string, occupied: Set<string>, start: number): void => {
    let index = start;
    while (index !== -1 && index + ESCAPE_PLACEHOLDER_LENGTH <= text.length) {
        occupied.add(text.slice(index, index + ESCAPE_PLACEHOLDER_LENGTH));
        index = text.indexOf(ESCAPE_PLACEHOLDER_START, index + 1);
    }
};

// Later parsers only see their own layer. Keep raw user tokens from the original
// document reserved across every layer so they can never become registered escapes.
const collectLiteralEscapePlaceholders = (input: string): Set<string> | undefined => {
    const first = input.indexOf(ESCAPE_PLACEHOLDER_START);
    if (first === -1) return undefined;
    const occupied = new Set<string>();
    collectStringEscapePlaceholders(input, occupied, first);
    return occupied;
};

// Only collision handling needs the occupied tree tokens. Avoid serializing the
// whole tree, and make candidate allocation a Set lookup rather than a text scan.
const collectOccupiedEscapePlaceholders = (value: unknown, sourceEscapeMap: Map<string, string>, literals?: Set<string>): Set<string> => {
    const occupied = new Set(sourceEscapeMap.keys());
    if (literals) for (const token of literals) occupied.add(token);
    const collectString = (text: string): void => collectStringEscapePlaceholders(text, occupied, text.indexOf(ESCAPE_PLACEHOLDER_START));
    const pending: unknown[] = [value];
    while (pending.length > 0) {
        const current = pending.pop();
        if (typeof current === 'string') {
            collectString(current);
        } else if (Array.isArray(current)) {
            for (const item of current) pending.push(item);
        } else if (current && typeof current === 'object') {
            const record = current as Record<string, unknown>;
            for (const key of Object.keys(record)) {
                collectString(key);
                pending.push(record[key]);
            }
        }
    }
    return occupied;
};

const replaceEscapePlaceholdersInString = (value: string, placeholderMap: Map<string, string>): string => {
    const output = new ChunkedStringBuilder();
    let unchangedStart = 0;
    let index = value.indexOf(ESCAPE_PLACEHOLDER_START);
    while (index !== -1 && index + ESCAPE_PLACEHOLDER_LENGTH <= value.length) {
        const replacement = placeholderMap.get(value.slice(index, index + ESCAPE_PLACEHOLDER_LENGTH));
        if (replacement !== undefined) {
            output.append(value.slice(unchangedStart, index));
            output.append(replacement);
            unchangedStart = index + ESCAPE_PLACEHOLDER_LENGTH;
            index = value.indexOf(ESCAPE_PLACEHOLDER_START, unchangedStart);
        } else {
            index = value.indexOf(ESCAPE_PLACEHOLDER_START, index + 1);
        }
    }
    if (unchangedStart === 0) return value;
    output.append(value.slice(unchangedStart));
    return output.toString();
};

const replaceEscapePlaceholdersInValue = (value: unknown, placeholderMap: Map<string, string>): unknown => {
    if (typeof value === 'string') return replaceEscapePlaceholdersInString(value, placeholderMap);
    if (!value || typeof value !== 'object') return value;

    const root: unknown = Array.isArray(value) ? new Array<unknown>(value.length) : {};
    const stack: Array<{ source: unknown; target: unknown }> = [{ source: value, target: root }];
    while (stack.length > 0) {
        const { source, target } = stack.pop()!;
        if (Array.isArray(source)) {
            const targetArr = target as unknown[];
            for (let i = 0; i < source.length; i++) {
                const item = source[i];
                if (typeof item === 'string') {
                    targetArr[i] = replaceEscapePlaceholdersInString(item, placeholderMap);
                } else if (item && typeof item === 'object') {
                    const child: unknown = Array.isArray(item) ? new Array<unknown>(item.length) : {};
                    targetArr[i] = child;
                    stack.push({ source: item, target: child });
                } else {
                    targetArr[i] = item;
                }
            }
        } else {
            const record = source as Record<string, unknown>;
            const targetRecord = target as Record<string, unknown>;
            for (const key of Object.keys(record)) {
                const nextKey = replaceEscapePlaceholdersInString(key, placeholderMap);
                const childVal = record[key];
                if (typeof childVal === 'string') {
                    defineOwnJsonProperty(targetRecord, nextKey, replaceEscapePlaceholdersInString(childVal, placeholderMap));
                } else if (childVal && typeof childVal === 'object') {
                    const child: unknown = Array.isArray(childVal) ? new Array<unknown>(childVal.length) : {};
                    defineOwnJsonProperty(targetRecord, nextKey, child);
                    stack.push({ source: childVal, target: child });
                } else {
                    defineOwnJsonProperty(targetRecord, nextKey, childVal);
                }
            }
        }
    }
    return root;
};

// 复用 parser 返回的完整 placeholder，避免去除转义阶段泄漏内部私有区字符。
const registerParsedEscapesInto = (targetMap: Map<string, string>, baseMap: Map<string, string> | undefined, state: { nextEscapePlaceholderId: number }, literalPlaceholders: Set<string> | undefined, value: unknown, sourceEscapeMap: Map<string, string>): unknown => {
    if (sourceEscapeMap.size === 0) return value;

    let occupiedPlaceholders: Set<string> | undefined;
    let placeholderMap: Map<string, string> | undefined;
    for (const [sourcePlaceholder, originalEscape] of sourceEscapeMap) {
        const existingEscape = targetMap.get(sourcePlaceholder) ?? baseMap?.get(sourcePlaceholder);
        if ((existingEscape === undefined || existingEscape === originalEscape) && !literalPlaceholders?.has(sourcePlaceholder)) {
            targetMap.set(sourcePlaceholder, originalEscape);
        } else {
            occupiedPlaceholders ??= collectOccupiedEscapePlaceholders(value, sourceEscapeMap, literalPlaceholders);
            placeholderMap ??= new Map<string, string>();
            placeholderMap.set(sourcePlaceholder, allocateEscapePlaceholder(targetMap, baseMap, state, originalEscape, occupiedPlaceholders));
        }
    }

    return placeholderMap ? replaceEscapePlaceholdersInValue(value, placeholderMap) : value;
};

const registerParsedEscapes = (ctx: JsonUnescapeContext, value: unknown, sourceEscapeMap: Map<string, string>): unknown =>
    registerParsedEscapesInto(ctx.escapeMap, undefined, ctx, ctx.literalEscapePlaceholders, value, sourceEscapeMap);

const parseJsonLayerRaw = (ctx: JsonUnescapeContext, source: string, rejectIllegalEscapes: boolean): RawParseLayerResult => {
    if (rejectIllegalEscapes && detectIllegalEscapes(source, 'json', true).hasIllegal) {
        return { ok: false, reason: 'illegal-escape' };
    }

    try {
        const parsed = parseJsonInput(source, ctx.formatterOptions);
        return {
            ok: true,
            value: parsed.data,
            escapeMap: parsed.escapeMap,
        };
    } catch (error) {
        const detail = error instanceof JsonInputParseError
            ? {
                message: error.message,
                location: error.lineNumber !== undefined ? { lineNumber: error.lineNumber, columnNumber: error.columnNumber ?? 1, offset: error.offset ?? 0 } : undefined,
                parseDetail: error.parseCode ? { code: error.parseCode, token: error.parseToken } : undefined,
            }
            : undefined;
        return { ok: false, reason: 'invalid-json', error: detail };
    }
};

const decodeJsonStringLiteralRaw = (ctx: JsonUnescapeContext, source: string): RawParseLayerResult => {
    if (detectIllegalEscapes(source, 'text', true).hasIllegal) {
        return { ok: false, reason: 'illegal-escape' };
    }

    const parsed = parseJsonLayerRaw(ctx, `"${source}"`, false);
    if (!parsed.ok || typeof parsed.value !== 'string') {
        return parsed.ok ? { ok: false, reason: 'invalid-json' } : parsed;
    }
    return parsed;
};

// Match the compatibility parser's comment handling without rewriting input.
// Bare scalar text such as "123", "true" and "null" must remain text.
const isExpandableJsonDocument = (value: string): boolean => {
    const first = getNextSignificantChar(value, 0);
    return first === '{' || first === '[' || first === '"';
};

const looksLikeEscapedJsonContainer = (value: string): boolean => value.includes('\\"');

const isHighPrecisionValue = (value: unknown): boolean => typeof value === 'string' && tryParseHighPrecisionWrapper(value) !== null;

const isTrimWhitespaceChar = (str: string, index: number): boolean => {
    const code = str.charCodeAt(index);
    return code === 32 || code === 9 || code === 10 || code === 13 || code === 0x0b || code === 0x0c || code === 0xa0 || code === 0xfeff || (code > 127 && /\s/.test(str[index]!));
};

const tryExpandStringOnce = (ctx: JsonUnescapeContext, source: string, maxTransportDecodes: number): StringExpandResult => {
    let start = 0;
    const len = source.length;
    while (start < len && isTrimWhitespaceChar(source, start)) start++;
    if (start >= len || isHighPrecisionValue(source)) {
        return { expanded: false };
    }

    const firstCode = source.charCodeAt(start);
    const mayBeDirectJson = firstCode === 123 || firstCode === 91 || firstCode === 34 || firstCode === 47 || firstCode === 35;
    if (!mayBeDirectJson && !looksLikeEscapedJsonContainer(source)) {
        return { expanded: false };
    }

    let end = len;
    while (end > start && isTrimWhitespaceChar(source, end - 1)) end--;
    const trimmed = start === 0 && end === len ? source : source.slice(start, end);

    if (isExpandableJsonDocument(trimmed)) {
        const direct = parseJsonLayerRaw(ctx, trimmed, true);
        if (direct.ok) {
            return {
                expanded: true,
                value: registerParsedEscapes(ctx, direct.value, direct.escapeMap),
                layers: 1,
            };
        }
        if (direct.reason === 'illegal-escape') {
            return { expanded: false };
        }
    }

    // Transport text can remain escaped after one pass. Stage speculative
    // escape registrations locally and commit to ctx only once a complete JSON value parses.
    let candidate = trimmed;
    const stagedEscapeMap = new Map<string, string>();
    const stagedState = { nextEscapePlaceholderId: ctx.nextEscapePlaceholderId };
    for (let decodedLayers = 1; decodedLayers <= maxTransportDecodes; decodedLayers++) {
        if (!looksLikeEscapedJsonContainer(candidate)) break;

        const decoded = decodeJsonStringLiteralRaw(ctx, candidate);
        if (!decoded.ok || typeof decoded.value !== 'string' || decoded.value === candidate) break;
        const stagedDecoded = registerParsedEscapesInto(stagedEscapeMap, ctx.escapeMap, stagedState, ctx.literalEscapePlaceholders, decoded.value, decoded.escapeMap) as string;
        candidate = stagedDecoded.trim();
        if (!isExpandableJsonDocument(candidate)) continue;

        const parsedDecoded = parseJsonLayerRaw(ctx, candidate, true);
        if (parsedDecoded.ok) {
            const committedValue = registerParsedEscapesInto(stagedEscapeMap, ctx.escapeMap, stagedState, ctx.literalEscapePlaceholders, parsedDecoded.value, parsedDecoded.escapeMap);
            for (const [placeholder, originalEscape] of stagedEscapeMap) {
                ctx.escapeMap.set(placeholder, originalEscape);
            }
            ctx.nextEscapePlaceholderId = stagedState.nextEscapePlaceholderId;
            return { expanded: true, value: committedValue, layers: decodedLayers + 1 };
        }
        if (parsedDecoded.reason === 'illegal-escape') break;
    }

    return { expanded: false };
};

const expandStringValue = (ctx: JsonUnescapeContext, source: string, recursive: boolean): { value: unknown; layers: number } => {
    let current: unknown = source;
    let layers = 0;
    let remainingIterations = recursive ? ctx.maxParseIterations : 1;

    while (remainingIterations > 0 && typeof current === 'string') {
        const expanded = tryExpandStringOnce(ctx, current, remainingIterations);
        if (!expanded.expanded || expanded.value === current) break;
        current = expanded.value;
        layers += expanded.layers;
        if (!recursive) break;
        // Charge speculative transport passes to this same per-string budget.
        remainingIterations -= Math.max(1, expanded.layers - 1);
    }

    return { value: current, layers };
};

// Iteratively expand and replace container entries in-place without deep JS call stacks or full AST cloning.
const processContainer = (ctx: JsonUnescapeContext, root: unknown[] | Record<string, unknown>, recursive: boolean, startDepth: number): void => {
    const stack: Array<{ container: unknown[] | Record<string, unknown>; depth: number }> = [{ container: root, depth: startDepth }];

    while (stack.length > 0) {
        const { container, depth } = stack.pop()!;
        if (depth + 1 > ctx.maxDepth) continue;
        const childDepth = depth + 1;
        const childContainers: Array<{ container: unknown[] | Record<string, unknown>; depth: number }> = [];

        if (Array.isArray(container)) {
            for (let i = 0; i < container.length; i++) {
                const item = container[i];
                if (typeof item === 'string') {
                    if (isHighPrecisionValue(item)) continue;
                    const expanded = expandStringValue(ctx, item, recursive);
                    if (expanded.layers > 0 && expanded.value !== item) {
                        container[i] = expanded.value;
                        ctx.maxExpandedLayers = Math.max(ctx.maxExpandedLayers, expanded.layers);
                        if (recursive && expanded.value && typeof expanded.value === 'object') {
                            childContainers.push({ container: expanded.value as unknown[] | Record<string, unknown>, depth: childDepth });
                        }
                    }
                } else if (item && typeof item === 'object') {
                    childContainers.push({ container: item as unknown[] | Record<string, unknown>, depth: childDepth });
                }
            }
        } else {
            for (const key of Object.keys(container)) {
                const propVal = container[key];
                if (typeof propVal === 'string') {
                    if (isHighPrecisionValue(propVal)) continue;
                    const expanded = expandStringValue(ctx, propVal, recursive);
                    if (expanded.layers > 0 && expanded.value !== propVal) {
                        defineOwnJsonProperty(container, key, expanded.value);
                        ctx.maxExpandedLayers = Math.max(ctx.maxExpandedLayers, expanded.layers);
                        if (recursive && expanded.value && typeof expanded.value === 'object') {
                            childContainers.push({ container: expanded.value as unknown[] | Record<string, unknown>, depth: childDepth });
                        }
                    }
                } else if (propVal && typeof propVal === 'object') {
                    childContainers.push({ container: propVal as unknown[] | Record<string, unknown>, depth: childDepth });
                }
            }
        }

        for (let i = childContainers.length - 1; i >= 0; i--) {
            stack.push(childContainers[i]!);
        }
    }
};

const resolveMessageKind = (recursive: boolean, maxExpandedLayers: number): JsonUnescapeMessageKind => {
    if (!recursive) return 'shallow-success';
    if (maxExpandedLayers >= 2) return 'double-success';
    return 'success';
};

export const unescapeJsonText = (input: string, options: JsonUnescapeOptions): JsonUnescapeResult => {
    const hasInconsistentEscape = detectInconsistentEscapeLevels(input);

    if (detectIllegalEscapes(input, 'json', true).hasIllegal) {
        return {
            ok: false,
            code: 'illegal-escape',
            hasInconsistentEscape,
        };
    }

    const ctx = createContext(options, input);
    const parsedInput = parseJsonLayerRaw(ctx, input, false);
    if (!parsedInput.ok) {
        return {
            ok: false,
            code: 'invalid-json',
            hasInconsistentEscape,
            error: parsedInput.error,
        };
    }

    let processed = registerParsedEscapes(ctx, parsedInput.value, parsedInput.escapeMap);

    if (typeof processed === 'string') {
        if (!isHighPrecisionValue(processed)) {
            const expanded = expandStringValue(ctx, processed, options.recursive);
            processed = expanded.value;
            if (expanded.layers > 0) {
                ctx.maxExpandedLayers = Math.max(ctx.maxExpandedLayers, expanded.layers);
            }
            if (options.recursive && processed && typeof processed === 'object') {
                processContainer(ctx, processed as unknown[] | Record<string, unknown>, true, 0);
            }
        }
    } else if (processed && typeof processed === 'object') {
        processContainer(ctx, processed as unknown[] | Record<string, unknown>, options.recursive, 0);
    }

    return {
        ok: true,
        text: stringifyJsonValue(processed, ctx.escapeMap, ctx.formatterOptions),
        messageKind: resolveMessageKind(options.recursive, ctx.maxExpandedLayers),
        hasInconsistentEscape,
    };
};
