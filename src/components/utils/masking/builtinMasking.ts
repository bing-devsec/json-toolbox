import { defineOwnJsonProperty } from '../common';
import { extractMarkedNumber, isMarkedNumberString, parseMaskingInput, type ArraySourceIndexMap } from '../convert/jsonMaskingCodec';
import { JSON_MAX_FILE_SIZE } from '../jsonComplexity';

import { detectIndentSize, MaskingInvalidJsonError, type MaskingExecutionResult } from './maskingEngine';

export type BuiltinFieldType = 'phone' | 'email' | 'idCard' | 'bankCard' | 'ip' | 'secret' | 'token' | 'dsn' | 'licensePlate' | 'creditCode';

export const BUILTIN_FIELD_TYPES: readonly BuiltinFieldType[] = ['phone', 'email', 'idCard', 'bankCard', 'ip', 'secret', 'token', 'dsn', 'licensePlate', 'creditCode'];

export type BuiltinStringStrategy = 'smart' | 'fixed' | 'null' | 'remove';
export type BuiltinIntegerStrategy = 'maskString' | 'zero' | 'null' | 'remove';

export interface BuiltinMaskingConfig {
    fields: BuiltinFieldType[];
    stringStrategy: BuiltinStringStrategy;
    stringFixedValue?: string;
    integerStrategy: BuiltinIntegerStrategy;
}

export type BuiltinScanCounts = Record<BuiltinFieldType, number>;

const CN_MOBILE_STRING_RE = /^(?:\+?86[-\s]?)?(1[3-9]\d{9})$/;
const CN_MOBILE_DIGITS_RE = /^1[3-9]\d{9}$/;
const KEYED_PHONE_RE = /^\+?[\d\s()-]{7,20}$/;
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const ID_CARD_RE = /^[1-9]\d{5}(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[\dXx]$/;
const BANK_CARD_FORMAT_RE = /^\d(?:[\d -]*\d)$/;
const MASTERCARD_BIN_RE = /^(?:5[1-5]|222[1-9]|22[3-9]\d|2[3-6]\d{2}|27[01]\d|2720)/;
const JWT_TOKEN_RE = /^(Bearer\s+)?eyJ[A-Za-z0-9_-]{4,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*$/i;
const IPV4_PART_RE = /^(?:0|[1-9]\d{0,2})$/;
const IPV6_GROUP_RE = /^[0-9a-fA-F]{1,4}$/;
const INTEGER_LITERAL_RE = /^-?\d+$/;
const URI_DSN_RE = /^((?:jdbc:)?(?:mysql|mariadb|postgres|postgresql|mongodb(?:\+srv)?|redis|rediss|amqp|amqps|mssql|sqlserver|clickhouse|oracle|cockroachdb):\/\/)([^\s]+)$/i;
const GO_MYSQL_DSN_RE = /^([^:\s/@]+):([^@\s]*)@((?:tcp|unix)\([^)\s]+\)\/[^\s]*)$/i;
const KV_DSN_HOST_RE = /(?:^|[;\s])(?:host|server|data\s+source)\s*=\s*[^;\s]+/i;
const KV_DSN_SECRET_RE = /(?:^|[;\s])(?:password|pwd)\s*=\s*[^;\s]+/i;
const DSN_QUERY_SECRET_RE = /([?&](?:password|pwd|pass)=)([^&#\s]+)/gi;
const CN_PLATE_FUEL_RE = /^[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼][A-HJ-NP-Z][A-HJ-NP-Z0-9]{4}[A-HJ-NP-Z0-9挂学警港澳]$/;
const CN_PLATE_EV_RE = /^[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼][A-HJ-NP-Z](?:[DF][A-HJ-NP-Z0-9]\d{4}|\d{5}[DF])$/;
const USCC_RE = /^[1-9A-GY][1239]\d{6}[0-9A-HJ-NPQRTUWXY]{10}$/;
const USCC_CHARSET = '0123456789ABCDEFGHJKLMNPQRTUWXY';
const USCC_WEIGHTS = [1, 3, 9, 27, 19, 26, 16, 17, 20, 29, 25, 13, 8, 24, 10, 30, 28] as const;

const ID_CARD_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2] as const;
const ID_CARD_CHECK_CODES = '10X98765432';

const METADATA_SUFFIX_TOKENS = new Set([
    'count', 'type', 'expire', 'expires', 'expired', 'ttl', 'len', 'length', 'status',
    'valid', 'enabled', 'flag', 'hint', 'format', 'policy', 'strength', 'changed',
    'updated', 'time', 'at', 'date', 'scheme', 'header', 'name', 'required',
    'limit', 'max', 'min', 'num', 'size', 'budget', 'usage', 'cost', 'price',
    'rate', 'quota', 'bucket', 'version', 'level', 'mode', 'index', 'score',
    'weight', 'ratio', 'threshold', 'window', 'timeout', 'interval',
]);
const BOOLEAN_PREFIX_TOKENS = new Set(['has', 'is', 'can', 'allow', 'enable', 'disable', 'require', 'check']);
const PHONE_HINT_TOKENS = new Set(['phone', 'mobile', 'cellphone', 'tel', 'telephone']);
const BANK_CARD_HINT_TOKENS = new Set(['card', 'bank', 'pan', 'account', 'cardno', 'bankcard', 'accountno']);
const NON_BANK_CARD_ID_TOKENS = new Set([
    'uid', 'uids', 'userid', 'orderid', 'traceid', 'spanid', 'requestid', 'reqid',
    'itemid', 'taskid', 'jobid', 'msgid', 'logid', 'eventid', 'deviceid', 'clientid',
    'bizid', 'flowid', 'snowflake',
]);
const NON_CREDENTIAL_TOKEN_MODIFIERS = new Set([
    'max', 'min', 'total', 'prompt', 'completion', 'input', 'output', 'cached',
    'used', 'remaining', 'avg', 'mean', 'sum', 'limit', 'budget', 'usage', 'cost',
    'price', 'rate', 'quota', 'bucket', 'num', 'size', 'count', 'len', 'length',
    'llm', 'slm', 'nlp', 'embed', 'embedding', 'context', 'window', 'chunk',
    'batch', 'seq', 'sequence', 'vocab', 'pad', 'bos', 'eos', 'cls', 'sep',
    'unk', 'mask',
]);
const CREDENTIAL_TOKEN_PREFIXES = new Set([
    'access', 'refresh', 'auth', 'bearer', 'oauth', 'csrf', 'xsrf', 'jwt',
    'session', 'api', 'id', 'client', 'user', 'app', 'verify', 'reset',
    'invite', 'login', 'sign',
]);
const NON_CREDENTIAL_PLACEHOLDER_VALUES = new Set([
    'true', 'false', 'null', 'none', 'nil', 'na', 'n/a', 'empty', 'unknown',
    'default', 'normal', 'active', 'inactive', 'enabled', 'disabled', 'pending',
    'success', 'failed', 'error', 'ok', 'yes', 'no', 'on', 'off', 'auto',
    'manual', 'bearer', 'basic', 'digest', 'jwt', 'oauth', 'oauth2',
]);
const SECRET_TOKENS = new Set([
    'password', 'passwd', 'pwd', 'secret', 'appsecret', 'clientsecret',
    'apikey', 'accesskey', 'privatekey', 'secretkey', 'passphrase',
]);
const TOKEN_TOKENS = new Set([
    'token', 'accesstoken', 'refreshtoken', 'idtoken', 'authtoken',
    'authorization', 'cookie', 'setcookie', 'sessionid', 'jwt',
]);

const splitKeyTokens = (key: string): string[] => {
    const separated = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
    return separated.split(/[^a-z0-9]+/).filter(Boolean);
};

const hasHarmlessKeyMetadata = (tokens: string[]): boolean => {
    if (tokens.length === 0) return false;
    if (BOOLEAN_PREFIX_TOKENS.has(tokens[0]!)) return true;
    return tokens.length > 1 && METADATA_SUFFIX_TOKENS.has(tokens[tokens.length - 1]!);
};

const matchesKeySet = (key: string, tokenSet: ReadonlySet<string>): boolean => {
    const tokens = splitKeyTokens(key);
    if (tokens.length === 0 || hasHarmlessKeyMetadata(tokens)) return false;
    if (tokenSet.has(tokens.join(''))) return true;
    return tokens.some((token) => tokenSet.has(token));
};

const isPhoneHintKey = (key: string): boolean => matchesKeySet(key, PHONE_HINT_TOKENS);
const isBankCardHintKey = (key: string): boolean => matchesKeySet(key, BANK_CARD_HINT_TOKENS);
const isNonBankCardIdKey = (key: string): boolean => !isBankCardHintKey(key) && matchesKeySet(key, NON_BANK_CARD_ID_TOKENS);
const isSecretKey = (key: string): boolean => matchesKeySet(key, SECRET_TOKENS);
const isTokenKey = (key: string): boolean => {
    if (!matchesKeySet(key, TOKEN_TOKENS)) return false;
    const tokens = splitKeyTokens(key);
    const hasNonCredentialModifier = tokens.some((token) => NON_CREDENTIAL_TOKEN_MODIFIERS.has(token));
    if (!hasNonCredentialModifier) return true;
    return tokens.some((token) => CREDENTIAL_TOKEN_PREFIXES.has(token));
};
const isPlausibleTokenString = (value: string): boolean => value.length >= 3 && !NON_CREDENTIAL_PLACEHOLDER_VALUES.has(value.toLowerCase());
const isPlausibleSecretString = (value: string): boolean => value.length >= 3 && !NON_CREDENTIAL_PLACEHOLDER_VALUES.has(value.toLowerCase());

export const isValidChineseIdCard = (value: string): boolean => {
    if (!ID_CARD_RE.test(value)) return false;
    const year = Number(value.slice(6, 10));
    const month = Number(value.slice(10, 12));
    const day = Number(value.slice(12, 14));
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
        return false;
    }
    let sum = 0;
    for (let i = 0; i < 17; i++) {
        sum += Number(value[i]) * ID_CARD_WEIGHTS[i]!;
    }
    return value[17]!.toUpperCase() === ID_CARD_CHECK_CODES[sum % 11];
};

export const isValidLuhn = (digits: string): boolean => {
    if (!/^\d{16,19}$/.test(digits) || /^0+$/.test(digits)) return false;
    let sum = 0;
    let doubleNext = false;
    for (let i = digits.length - 1; i >= 0; i--) {
        let digit = Number(digits[i]);
        if (doubleNext) {
            digit *= 2;
            if (digit > 9) digit -= 9;
        }
        sum += digit;
        doubleNext = !doubleNext;
    }
    return sum % 10 === 0;
};

export const isValidIpv4 = (value: string): boolean => {
    const parts = value.split('.');
    if (parts.length !== 4) return false;
    for (let i = 0; i < 4; i++) {
        const part = parts[i]!;
        if (!IPV4_PART_RE.test(part) || Number(part) > 255) return false;
    }
    return true;
};

export const isValidIpv6 = (value: string): boolean => {
    if (!value.includes(':') || /\s/.test(value)) return false;
    const zoneIndex = value.indexOf('%');
    const addr = zoneIndex === -1 ? value : value.slice(0, zoneIndex);
    if (zoneIndex !== -1 && value.length - zoneIndex <= 1) return false;

    const doubleColonParts = addr.split('::');
    if (doubleColonParts.length > 2) return false;

    const parseGroups = (segment: string, allowTrailingIpv4: boolean): number => {
        if (!segment) return 0;
        const parts = segment.split(':');
        let count = 0;
        for (let i = 0; i < parts.length; i++) {
            const part = parts[i]!;
            if (allowTrailingIpv4 && i === parts.length - 1 && part.includes('.')) {
                if (!isValidIpv4(part)) return -1;
                count += 2;
            } else if (IPV6_GROUP_RE.test(part)) {
                count += 1;
            } else {
                return -1;
            }
        }
        return count;
    };

    if (doubleColonParts.length === 2) {
        const leftCount = parseGroups(doubleColonParts[0]!, false);
        const rightCount = parseGroups(doubleColonParts[1]!, true);
        if (leftCount < 0 || rightCount < 0) return false;
        return leftCount + rightCount < 8;
    }

    return parseGroups(addr, true) === 8;
};

const isJwtLikeString = (value: string): boolean => JWT_TOKEN_RE.test(value);

export const isDatabaseDsn = (value: string): boolean => {
    if (URI_DSN_RE.test(value) || GO_MYSQL_DSN_RE.test(value)) return true;
    return !/\n/.test(value) && KV_DSN_HOST_RE.test(value) && KV_DSN_SECRET_RE.test(value);
};

export const isValidChineseLicensePlate = (value: string): boolean => {
    const normalized = value.replace(/[·\s]+/g, '');
    return CN_PLATE_FUEL_RE.test(normalized) || CN_PLATE_EV_RE.test(normalized);
};

export const isValidChineseCreditCode = (value: string): boolean => {
    if (!USCC_RE.test(value)) return false;
    let sum = 0;
    for (let i = 0; i < 17; i++) {
        const idx = USCC_CHARSET.indexOf(value[i]!);
        if (idx === -1) return false;
        sum += idx * USCC_WEIGHTS[i]!;
    }
    const checkIndex = (31 - (sum % 31)) % 31;
    return value[17] === USCC_CHARSET[checkIndex];
};

const matchesStandardBankCardBin = (digits: string): boolean => {
    if (digits.startsWith('62')) return digits.length >= 16 && digits.length <= 19;
    if (digits.startsWith('4')) return digits.length === 16 || digits.length === 19;
    if (MASTERCARD_BIN_RE.test(digits)) return digits.length === 16;
    return false;
};

const isBankCardMatch = (key: string | null, raw: string, isStringValue: boolean): boolean => {
    if (!isStringValue) {
        return key !== null && isBankCardHintKey(key) && isValidLuhn(raw);
    }
    if (!BANK_CARD_FORMAT_RE.test(raw)) return false;
    const digits = raw.replace(/[ -]/g, '');
    if (!isValidLuhn(digits)) return false;
    if (key !== null && isBankCardHintKey(key)) return true;
    if (key !== null && isNonBankCardIdKey(key)) return false;
    return matchesStandardBankCardBin(digits);
};

const isPhoneMatch = (key: string | null, raw: string, isStringValue: boolean): boolean => {
    if (!isStringValue) {
        return key !== null && isPhoneHintKey(key) && CN_MOBILE_DIGITS_RE.test(raw);
    }
    if (CN_MOBILE_STRING_RE.test(raw)) return true;
    if (key === null || !isPhoneHintKey(key) || !KEYED_PHONE_RE.test(raw)) return false;
    const digits = raw.replace(/\D/g, '');
    return digits.length >= 7 && digits.length <= 15;
};

const extractIntegerLiteral = (value: unknown): string | null => {
    if (typeof value === 'number') {
        if (!Number.isInteger(value)) return null;
        return Object.is(value, -0) ? '-0' : String(value);
    }
    if (isMarkedNumberString(value)) {
        const raw = extractMarkedNumber(value);
        return INTEGER_LITERAL_RE.test(raw) ? raw : null;
    }
    return null;
};

export const BUILTIN_SCAN_SYNC_MAX_CHARS = 10 * 1024 * 1024;

const detectBuiltinIntegerLiteral = (key: string | null, intLiteral: string, enabledSet: ReadonlySet<BuiltinFieldType>): BuiltinFieldType | null => {
    if (!intLiteral.startsWith('-')) {
        if (enabledSet.has('idCard') && intLiteral.length === 18 && isValidChineseIdCard(intLiteral)) return 'idCard';
        if (enabledSet.has('creditCode') && intLiteral.length === 18 && isValidChineseCreditCode(intLiteral)) return 'creditCode';
        if (enabledSet.has('bankCard') && isBankCardMatch(key, intLiteral, false)) return 'bankCard';
        if (enabledSet.has('phone') && isPhoneMatch(key, intLiteral, false)) return 'phone';
    }
    const digitLen = intLiteral.startsWith('-') ? intLiteral.length - 1 : intLiteral.length;
    if (enabledSet.has('secret') && key !== null && isSecretKey(key) && digitLen >= 4) return 'secret';
    if (enabledSet.has('token') && key !== null && isTokenKey(key) && digitLen >= 8) return 'token';
    return null;
};

const detectBuiltinStringValue = (key: string | null, value: string, enabledSet: ReadonlySet<BuiltinFieldType>): BuiltinFieldType | null => {
    const trimmed = value.trim();
    if (!trimmed) return null;

    if (enabledSet.has('dsn') && isDatabaseDsn(trimmed)) return 'dsn';
    if (enabledSet.has('token') && isJwtLikeString(trimmed)) return 'token';
    if (enabledSet.has('idCard') && isValidChineseIdCard(trimmed)) return 'idCard';
    if (enabledSet.has('creditCode') && isValidChineseCreditCode(trimmed)) return 'creditCode';
    if (enabledSet.has('bankCard') && isBankCardMatch(key, trimmed, true)) return 'bankCard';
    if (enabledSet.has('email') && EMAIL_RE.test(trimmed)) return 'email';
    if (enabledSet.has('ip') && (isValidIpv4(trimmed) || isValidIpv6(trimmed))) return 'ip';
    if (enabledSet.has('licensePlate') && isValidChineseLicensePlate(trimmed)) return 'licensePlate';
    if (enabledSet.has('phone') && isPhoneMatch(key, trimmed, true)) return 'phone';
    if (enabledSet.has('secret') && key !== null && isSecretKey(key) && isPlausibleSecretString(trimmed)) return 'secret';
    if (enabledSet.has('token') && key !== null && isTokenKey(key) && isPlausibleTokenString(trimmed)) return 'token';
    return null;
};

export const detectBuiltinFieldType = (key: string | null, value: unknown, enabledSet: ReadonlySet<BuiltinFieldType>): BuiltinFieldType | null => {
    const intLiteral = extractIntegerLiteral(value);
    if (intLiteral !== null) {
        return detectBuiltinIntegerLiteral(key, intLiteral, enabledSet);
    }

    if (typeof value !== 'string') return null;
    if (isMarkedNumberString(value)) return null;
    return detectBuiltinStringValue(key, value, enabledSet);
};

const maskMiddle = (text: string, prefixLen: number, suffixLen: number, maskChar: string = '*'): string => {
    if (text.length <= prefixLen + suffixLen) {
        return maskChar.repeat(Math.max(1, text.length));
    }
    return text.slice(0, prefixLen) + maskChar.repeat(text.length - prefixLen - suffixLen) + text.slice(text.length - suffixLen);
};

const formatSmartStringMask = (rawValue: string, kind: BuiltinFieldType): string => {
    const trimmed = rawValue.trim();
    switch (kind) {
        case 'phone': {
            const cnMatch = trimmed.match(/^(\+?86[-\s]?)(1[3-9]\d{9})$/);
            if (cnMatch) {
                return cnMatch[1]! + maskMiddle(cnMatch[2]!, 3, 4);
            }
            const digits = trimmed.replace(/\D/g, '');
            if (digits.length >= 11) return maskMiddle(digits, 3, 4);
            if (digits.length >= 7) return maskMiddle(digits, 3, 2);
            return maskMiddle(trimmed, 1, 1);
        }
        case 'email': {
            const atIndex = trimmed.indexOf('@');
            if (atIndex <= 0) return '***';
            const local = trimmed.slice(0, atIndex);
            const domain = trimmed.slice(atIndex);
            if (local.length === 1) return `*${domain}`;
            if (local.length === 2) return `${local[0]}*${domain}`;
            return `${local[0]}***${domain}`;
        }
        case 'idCard':
            return maskMiddle(trimmed, 6, 4);
        case 'bankCard': {
            const digits = trimmed.replace(/[ -]/g, '');
            return maskMiddle(digits, 4, 4);
        }
        case 'ip': {
            if (isValidIpv4(trimmed)) {
                const parts = trimmed.split('.');
                return `${parts[0]}.${parts[1]}.*.*`;
            }
            const zoneIndex = trimmed.indexOf('%');
            const addr = zoneIndex === -1 ? trimmed : trimmed.slice(0, zoneIndex);
            const nonEmptyGroups = addr.split(':').filter(Boolean);
            return nonEmptyGroups.length >= 2
                ? `${nonEmptyGroups[0]}:${nonEmptyGroups[1]}:*:*`
                : ':*:*';
        }
        case 'secret':
            return '******';
        case 'token':
            return /^Bearer\s+/i.test(trimmed) ? 'Bearer ******' : '******';
        case 'dsn': {
            const uriMatch = trimmed.match(URI_DSN_RE);
            if (uriMatch) {
                const scheme = uriMatch[1]!;
                const rest = uriMatch[2]!;
                const boundary = rest.search(/[/?#]/);
                const authEnd = boundary === -1 ? rest.length : boundary;
                const atIndex = rest.lastIndexOf('@', authEnd);
                if (atIndex !== -1) {
                    const userInfo = rest.slice(0, atIndex);
                    const colon = userInfo.indexOf(':');
                    const maskedAuth = colon === -1
                        ? '******'
                        : `${userInfo.slice(0, colon) ? '***' : ''}:******`;
                    const afterAt = rest.slice(atIndex + 1).replace(DSN_QUERY_SECRET_RE, '$1******');
                    return `${scheme}${maskedAuth}@${afterAt}`;
                }
                const authority = rest.slice(0, authEnd);
                const portMatch = authority.match(/:\d+$/);
                const maskedHost = portMatch ? `***${portMatch[0]}` : '***';
                const suffix = rest.slice(authEnd).replace(DSN_QUERY_SECRET_RE, '$1******');
                return `${scheme}${maskedHost}${suffix}`;
            }
            const goMatch = trimmed.match(GO_MYSQL_DSN_RE);
            if (goMatch) {
                const afterAt = goMatch[3]!.replace(DSN_QUERY_SECRET_RE, '$1******');
                return `***:******@${afterAt}`;
            }
            return trimmed
                .replace(/(\b(?:password|pwd)\s*=\s*)[^;\s]+/gi, '$1******')
                .replace(/(\b(?:user(?:\s+id|name)?|uid)\s*=\s*)[^;\s]+/gi, '$1***');
        }
        case 'licensePlate': {
            const compact = trimmed.replace(/[·\s]+/g, '');
            return maskMiddle(compact, 2, 2);
        }
        case 'creditCode':
            return maskMiddle(trimmed, 4, 4);
    }
};

export const maskBuiltinValue = (value: unknown, kind: BuiltinFieldType, config: BuiltinMaskingConfig, defaultMaskedValue: string): unknown => {
    const intLiteral = extractIntegerLiteral(value);
    if (intLiteral === null) {
        const strValue = typeof value === 'string' ? value : String(value);
        switch (config.stringStrategy) {
            case 'remove':
                return undefined;
            case 'null':
                return null;
            case 'fixed':
                return config.stringFixedValue || defaultMaskedValue;
            case 'smart':
                return formatSmartStringMask(strValue, kind);
        }
    }

    switch (config.integerStrategy) {
        case 'remove':
            return undefined;
        case 'null':
            return null;
        case 'zero':
            return 0;
        case 'maskString':
            if (config.stringStrategy === 'fixed') {
                return config.stringFixedValue || defaultMaskedValue;
            }
            return formatSmartStringMask(intLiteral, kind);
    }
};

const createEmptyBuiltinScanCounts = (): BuiltinScanCounts => ({
    phone: 0,
    email: 0,
    idCard: 0,
    bankCard: 0,
    ip: 0,
    secret: 0,
    token: 0,
    dsn: 0,
    licensePlate: 0,
    creditCode: 0,
});

const ALL_BUILTIN_TYPES_SET: ReadonlySet<BuiltinFieldType> = new Set(BUILTIN_FIELD_TYPES);

const scanBuiltinCountsFallback = (input: string): BuiltinScanCounts | null => {
    let data: unknown;
    try {
        data = parseMaskingInput(input, 2).data;
    } catch {
        return null;
    }

    const counts = createEmptyBuiltinScanCounts();
    if (data === null || data === undefined) return counts;
    if (typeof data !== 'object') {
        const hit = detectBuiltinFieldType(null, data, ALL_BUILTIN_TYPES_SET);
        if (hit) counts[hit]++;
        return counts;
    }

    const stack: Array<{ node: unknown; arrayKey: string | null }> = [{ node: data, arrayKey: null }];
    while (stack.length > 0) {
        const { node, arrayKey } = stack.pop()!;
        if (Array.isArray(node)) {
            for (let i = 0; i < node.length; i++) {
                const item = node[i];
                if (item && typeof item === 'object') {
                    stack.push({ node: item, arrayKey: null });
                } else {
                    const hit = detectBuiltinFieldType(arrayKey, item, ALL_BUILTIN_TYPES_SET);
                    if (hit) counts[hit]++;
                }
            }
            continue;
        }
        const record = node as Record<string, unknown>;
        for (const [key, value] of Object.entries(record)) {
            if (Array.isArray(value)) {
                stack.push({ node: value, arrayKey: key });
            } else if (value && typeof value === 'object') {
                stack.push({ node: value, arrayKey: null });
            } else {
                const hit = detectBuiltinFieldType(key, value, ALL_BUILTIN_TYPES_SET);
                if (hit) counts[hit]++;
            }
        }
    }

    return counts;
};

type BuiltinScanFrame = { type: 'obj'; key: string | null; expectKey: boolean; hasValue: boolean } | { type: 'arr'; arrayKey: string | null; hasValue: boolean };

const readStreamJsonString = (input: string, startQuoteIdx: number): { value: string; nextIdx: number } | null => {
    const n = input.length;
    let i = startQuoteIdx + 1;
    let hasEscape = false;
    while (i < n) {
        const ch = input.charCodeAt(i);
        if (ch === 92) {
            hasEscape = true;
            i += 2;
            continue;
        }
        if (ch === 34) {
            const raw = input.slice(startQuoteIdx + 1, i);
            if (!hasEscape) return { value: raw, nextIdx: i + 1 };
            try {
                return { value: JSON.parse(input.slice(startQuoteIdx, i + 1)), nextIdx: i + 1 };
            } catch {
                return null;
            }
        }
        if (ch < 0x20) return null;
        i++;
    }
    return null;
};

const scanBuiltinMaskingCountsStreaming = (input: string): { ok: true; counts: BuiltinScanCounts } | { ok: false; needsFallback: boolean } => {
    const n = input.length;
    const counts = createEmptyBuiltinScanCounts();
    const stack: BuiltinScanFrame[] = [];
    let i = 0;
    let rootCompleted = false;

    const skipWsAndComments = (): boolean => {
        while (i < n) {
            const ch = input.charCodeAt(i);
            if (ch === 32 || ch === 9 || ch === 10 || ch === 13) { i++; continue; }
            if (ch === 47 && i + 1 < n) {
                const next = input.charCodeAt(i + 1);
                if (next === 47) {
                    i += 2;
                    while (i < n && input.charCodeAt(i) !== 10 && input.charCodeAt(i) !== 13) i++;
                    continue;
                }
                if (next === 42) {
                    const close = input.indexOf('*/', i + 2);
                    if (close === -1) return false;
                    i = close + 2;
                    continue;
                }
            }
            break;
        }
        return true;
    };

    const getActiveKey = (): string | null => {
        const top = stack[stack.length - 1];
        if (!top) return null;
        return top.type === 'obj' ? top.key : top.arrayKey;
    };

    const markValueConsumed = (): boolean => {
        if (stack.length === 0) {
            if (rootCompleted) return false;
            rootCompleted = true;
            return true;
        }
        const top = stack[stack.length - 1]!;
        if (top.type === 'obj') {
            if (top.expectKey || top.hasValue) return false;
            top.hasValue = true;
            return true;
        }
        if (top.hasValue) return false;
        top.hasValue = true;
        return true;
    };

    while (i < n) {
        if (!skipWsAndComments()) return { ok: false, needsFallback: false };
        if (i >= n) break;

        const ch = input.charCodeAt(i);
        const top = stack[stack.length - 1];

        if (ch === 123) {
            if (!markValueConsumed()) return { ok: false, needsFallback: false };
            stack.push({ type: 'obj', key: null, expectKey: true, hasValue: false });
            i++;
            continue;
        }
        if (ch === 91) {
            const arrayKey = top && top.type === 'obj' && !top.expectKey ? top.key : null;
            if (!markValueConsumed()) return { ok: false, needsFallback: false };
            stack.push({ type: 'arr', arrayKey, hasValue: false });
            i++;
            continue;
        }
        if (ch === 125) {
            if (!top || top.type !== 'obj' || (!top.expectKey && !top.hasValue)) return { ok: false, needsFallback: false };
            stack.pop();
            i++;
            continue;
        }
        if (ch === 93) {
            if (!top || top.type !== 'arr') return { ok: false, needsFallback: false };
            stack.pop();
            i++;
            continue;
        }
        if (ch === 44) {
            if (!top || !top.hasValue) return { ok: false, needsFallback: false };
            if (top.type === 'obj') {
                top.key = null;
                top.expectKey = true;
                top.hasValue = false;
            } else {
                top.hasValue = false;
            }
            i++;
            continue;
        }
        if (ch === 58) {
            if (!top || top.type !== 'obj' || !top.expectKey || top.key === null) return { ok: false, needsFallback: false };
            top.expectKey = false;
            i++;
            continue;
        }
        if (ch === 34) {
            const parsedStr = readStreamJsonString(input, i);
            if (!parsedStr) return { ok: false, needsFallback: true };
            i = parsedStr.nextIdx;
            if (top && top.type === 'obj' && top.expectKey) {
                if (top.key !== null) return { ok: false, needsFallback: false };
                top.key = parsedStr.value;
            } else {
                const key = getActiveKey();
                if (!markValueConsumed()) return { ok: false, needsFallback: false };
                const hit = detectBuiltinStringValue(key, parsedStr.value, ALL_BUILTIN_TYPES_SET);
                if (hit) counts[hit]++;
            }
            continue;
        }

        if (ch === 39) return { ok: false, needsFallback: true };

        if (top && top.type === 'obj' && top.expectKey) {
            return { ok: false, needsFallback: true };
        }

        if (ch === 45 || (ch >= 48 && ch <= 57)) {
            const start = i;
            if (ch === 45) i++;
            while (i < n) {
                const d = input.charCodeAt(i);
                if ((d >= 48 && d <= 57) || d === 46 || d === 101 || d === 69 || d === 43 || d === 45) {
                    i++;
                } else {
                    break;
                }
            }
            const rawNum = input.slice(start, i);
            const nextCh = input.charCodeAt(i);
            if (nextCh === 120 || nextCh === 88) return { ok: false, needsFallback: true };
            const key = getActiveKey();
            if (!markValueConsumed()) return { ok: false, needsFallback: false };
            if (INTEGER_LITERAL_RE.test(rawNum)) {
                const hit = detectBuiltinIntegerLiteral(key, rawNum, ALL_BUILTIN_TYPES_SET);
                if (hit) counts[hit]++;
            }
            continue;
        }

        if (input.startsWith('true', i)) {
            if (!markValueConsumed()) return { ok: false, needsFallback: false };
            i += 4;
            continue;
        }
        if (input.startsWith('false', i)) {
            if (!markValueConsumed()) return { ok: false, needsFallback: false };
            i += 5;
            continue;
        }
        if (input.startsWith('null', i)) {
            if (!markValueConsumed()) return { ok: false, needsFallback: false };
            i += 4;
            continue;
        }

        return { ok: false, needsFallback: true };
    }

    if (stack.length > 0 || !rootCompleted) return { ok: false, needsFallback: false };
    return { ok: true, counts };
};

/**
 * 扫描文档内各类内置高敏感字段命中数；默认支持至 100 MiB（零对象树流式扫描）。
 */
export const scanBuiltinMaskingCounts = (input: string, maxChars: number = JSON_MAX_FILE_SIZE): BuiltinScanCounts | null => {
    if (!input || !input.trim() || input.length > maxChars) return null;
    const streamed = scanBuiltinMaskingCountsStreaming(input);
    if (streamed.ok) return streamed.counts;
    if (!streamed.needsFallback || input.length > BUILTIN_SCAN_SYNC_MAX_CHARS) return null;
    return scanBuiltinCountsFallback(input);
};

const createMaskedContainer = (source: unknown): unknown[] | Record<string, unknown> =>
    Array.isArray(source) ? [] : Object.create(null);

export const executeBuiltinJsonMasking = (input: string, config: BuiltinMaskingConfig, options: { defaultMaskedValue: string; indentSize?: number }): MaskingExecutionResult => {
    const indentSize = options.indentSize ?? detectIndentSize(input);
    let codec: ReturnType<typeof parseMaskingInput>;
    try {
        codec = parseMaskingInput(input, indentSize);
    } catch (error) {
        throw new MaskingInvalidJsonError(error instanceof Error ? error.message : String(error));
    }

    const enabledSet = new Set<BuiltinFieldType>(config.fields);
    const arraySourceIndices: ArraySourceIndexMap = new WeakMap<readonly unknown[], readonly number[]>();
    const rootNode = codec.data;
    let maskedCount = 0;
    let result: unknown;

    if (rootNode === null || rootNode === undefined || typeof rootNode !== 'object') {
        const hit = detectBuiltinFieldType(null, rootNode, enabledSet);
        if (hit) {
            maskedCount = 1;
            const maskedRoot = maskBuiltinValue(rootNode, hit, config, options.defaultMaskedValue);
            result = maskedRoot === undefined ? null : maskedRoot;
        } else {
            result = rootNode;
        }
    } else {
        const rootTarget = createMaskedContainer(rootNode);
        const stack: Array<{ source: unknown; target: unknown[] | Record<string, unknown>; arrayKey: string | null }> = [
            { source: rootNode, target: rootTarget, arrayKey: null },
        ];

        while (stack.length > 0) {
            const { source, target, arrayKey } = stack.pop()!;
            if (Array.isArray(source)) {
                const maskedArray = target as unknown[];
                const sourceIndices: number[] = [];
                let hasRemoved = false;

                for (let idx = 0; idx < source.length; idx++) {
                    const item = source[idx];
                    if (item && typeof item === 'object') {
                        const child = createMaskedContainer(item);
                        maskedArray.push(child);
                        sourceIndices.push(idx);
                        stack.push({ source: item, target: child, arrayKey: null });
                    } else {
                        const hit = detectBuiltinFieldType(arrayKey, item, enabledSet);
                        if (hit) {
                            maskedCount++;
                            const maskedItem = maskBuiltinValue(item, hit, config, options.defaultMaskedValue);
                            if (maskedItem !== undefined) {
                                maskedArray.push(maskedItem);
                                sourceIndices.push(idx);
                            } else {
                                hasRemoved = true;
                            }
                        } else {
                            maskedArray.push(item);
                            sourceIndices.push(idx);
                        }
                    }
                }

                if (hasRemoved) {
                    arraySourceIndices.set(maskedArray, sourceIndices);
                }
                continue;
            }

            const record = source as Record<string, unknown>;
            const maskedObj = target as Record<string, unknown>;
            for (const [key, value] of Object.entries(record)) {
                if (Array.isArray(value)) {
                    const child = createMaskedContainer(value);
                    defineOwnJsonProperty(maskedObj, key, child);
                    stack.push({ source: value, target: child, arrayKey: key });
                } else if (value && typeof value === 'object') {
                    const child = createMaskedContainer(value);
                    defineOwnJsonProperty(maskedObj, key, child);
                    stack.push({ source: value, target: child, arrayKey: null });
                } else {
                    const hit = detectBuiltinFieldType(key, value, enabledSet);
                    if (hit) {
                        maskedCount++;
                        const maskedVal = maskBuiltinValue(value, hit, config, options.defaultMaskedValue);
                        if (maskedVal !== undefined) {
                            defineOwnJsonProperty(maskedObj, key, maskedVal);
                        }
                    } else {
                        defineOwnJsonProperty(maskedObj, key, value);
                    }
                }
            }
        }
        result = rootTarget;
    }

    const maskedJson = codec.stringify(result, arraySourceIndices);
    const originalJson = maskedCount > 0 ? codec.stringify(codec.data) : input;

    return { maskedJson, originalJson, maskedCount };
};
