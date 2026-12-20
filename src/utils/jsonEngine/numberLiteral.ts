import { defineOwnJsonProperty } from '../common';

const HPN_WRAPPER_SECRET = createRuntimeSecret();
const HPN_WRAPPER_PREFIX = `\uE000HPN:${HPN_WRAPPER_SECRET}:`;
const HPN_WRAPPER_SUFFIX = '\uE000';

const PROTECTED_NUMBER_LITERAL_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const STRICT_JSON_NUMBER_LITERAL_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

function createRuntimeSecret(): string {
    const cryptoObj = globalThis.crypto;
    if (cryptoObj?.getRandomValues) {
        const bytes = new Uint32Array(4);
        cryptoObj.getRandomValues(bytes);
        return Array.from(bytes, (n) => n.toString(36)).join('-');
    }
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export const normalizeJsonNumberLiteral = (literal: string): string | null => {
    let normalized = literal.trim();
    if (!PROTECTED_NUMBER_LITERAL_RE.test(normalized)) return null;

    let sign = '';
    if (normalized[0] === '+') {
        normalized = normalized.slice(1);
    } else if (normalized[0] === '-') {
        sign = '-';
        normalized = normalized.slice(1);
    }

    const exponentMatch = normalized.match(/[eE][+-]?\d+$/);
    const exponent = exponentMatch?.[0] ?? '';
    let mantissa = exponent ? normalized.slice(0, -exponent.length) : normalized;

    if (mantissa.startsWith('.')) {
        mantissa = '0' + mantissa;
    }
    if (mantissa.endsWith('.')) {
        mantissa += '0';
    }

    const dotIndex = mantissa.indexOf('.');
    if (dotIndex === -1) {
        mantissa = mantissa.replace(/^0+(?=\d)/, '') || '0';
    } else {
        const integerPart = mantissa.slice(0, dotIndex).replace(/^0+(?=\d)/, '') || '0';
        mantissa = integerPart + mantissa.slice(dotIndex);
    }

    const jsonNumber = sign + mantissa + exponent;
    return STRICT_JSON_NUMBER_LITERAL_RE.test(jsonNumber) ? jsonNumber : null;
};

export const createHighPrecisionNumberWrapper = (literal: string): string => {
    return HPN_WRAPPER_PREFIX + literal + HPN_WRAPPER_SUFFIX;
};

export const tryParseHighPrecisionWrapper = (str: string): string | null => {
    // 使用私有区密封字符串替代 JSON.stringify/JSON.parse，避免高频分配。
    if (
        typeof str !== 'string' ||
        str.length <= HPN_WRAPPER_PREFIX.length + 1 ||
        str.charCodeAt(0) !== 0xe000 ||
        str.charCodeAt(str.length - 1) !== 0xe000 ||
        !str.startsWith(HPN_WRAPPER_PREFIX)
    ) {
        return null;
    }
    const literal = str.slice(HPN_WRAPPER_PREFIX.length, -1);
    return normalizeJsonNumberLiteral(literal) !== null ? literal : null;
};

const CONVERSION_NUMBER_TOKEN = /__JSON_TOOL_NUM@\d+_\d+__/g;
let conversionSequence = 0;

/** 每次转换独立记录真实数字占位，跳过原始键和值中已经存在的标记。 */
export const prepareHighPrecisionConversion = (data: unknown): { data: unknown; restoreOutput: (output: string) => string } => {
    const reservedTokens = new Set<string>();
    const collectStringTokens = (text: string) => {
        for (const match of text.matchAll(CONVERSION_NUMBER_TOKEN)) reservedTokens.add(match[0]);
    };
    const collect = (root: unknown): void => {
        const stack: unknown[] = [root];
        while (stack.length > 0) {
            const node = stack.pop();
            if (typeof node === 'string') {
                collectStringTokens(node);
            } else if (Array.isArray(node)) {
                for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
            } else if (node && typeof node === 'object') {
                const record = node as Record<string, unknown>;
                const keys = Object.keys(record);
                for (let i = keys.length - 1; i >= 0; i--) {
                    const key = keys[i]!;
                    collectStringTokens(key);
                    stack.push(record[key]);
                }
            }
        }
    };
    collect(data);

    const literals = new Map<string, string>();
    const sequence = conversionSequence++;
    let nextToken = 0;
    const protectLiteral = (literal: string): string => {
        let token: string;
        do {
            // @ 不会由 XML 标签或 TypeScript 名称清理规则生成，避免改写转换后的字段名。
            token = `__JSON_TOOL_NUM@${sequence}_${nextToken++}__`;
        } while (reservedTokens.has(token));
        literals.set(token, literal);
        return token;
    };
    const convertScalar = (node: unknown): unknown => {
        if (node === null || node === undefined) return node;
        if (typeof node === 'string') {
            const literal = tryParseHighPrecisionWrapper(node);
            if (literal !== null) {
                const normalizedLiteral = normalizeJsonNumberLiteral(literal);
                if (normalizedLiteral === null) return node;
                const num = Number(normalizedLiteral);
                if (Number.isFinite(num)) {
                    const isInteger = !/[.eE]/.test(normalizedLiteral);
                    if (isInteger && Number.isSafeInteger(num) && String(num) === normalizedLiteral) return num;
                    if (!isInteger && String(num) === normalizedLiteral) return num;
                }
                return protectLiteral(normalizedLiteral);
            }
        }
        return node;
    };
    const walk = (root: unknown): unknown => {
        if (root === null || typeof root !== 'object') return convertScalar(root);
        const rootCopy: unknown = Array.isArray(root) ? new Array<unknown>(root.length) : {};
        const stack: Array<{ source: unknown; target: unknown }> = [{ source: root, target: rootCopy }];
        while (stack.length > 0) {
            const { source, target } = stack.pop()!;
            const nextFrames: Array<{ source: unknown; target: unknown }> = [];
            if (Array.isArray(source)) {
                const targetArr = target as unknown[];
                for (let i = 0; i < source.length; i++) {
                    const child = source[i];
                    if (child !== null && typeof child === 'object') {
                        const childCopy: unknown = Array.isArray(child) ? new Array<unknown>(child.length) : {};
                        targetArr[i] = childCopy;
                        nextFrames.push({ source: child, target: childCopy });
                    } else {
                        targetArr[i] = convertScalar(child);
                    }
                }
            } else {
                const record = source as Record<string, unknown>;
                const targetRecord = target as Record<string, unknown>;
                for (const key of Object.keys(record)) {
                    const child = record[key];
                    if (child !== null && typeof child === 'object') {
                        const childCopy: unknown = Array.isArray(child) ? new Array<unknown>(child.length) : {};
                        defineOwnJsonProperty(targetRecord, key, childCopy);
                        nextFrames.push({ source: child, target: childCopy });
                    } else {
                        defineOwnJsonProperty(targetRecord, key, convertScalar(child));
                    }
                }
            }
            for (let i = nextFrames.length - 1; i >= 0; i--) stack.push(nextFrames[i]!);
        }
        return rootCopy;
    };
    return {
        data: walk(data),
        restoreOutput(output: string): string {
            if (literals.size === 0) return output;
            const quoted = output.replace(/(["'])(__JSON_TOOL_NUM@\d+_\d+__)\1/g,
                (match, _quote, token) => literals.get(token) ?? match);
            return quoted.replace(CONVERSION_NUMBER_TOKEN, token => literals.get(token) ?? token);
        },
    };
};
