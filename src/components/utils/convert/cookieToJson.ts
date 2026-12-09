import { JsonConvertError } from './convertError';

const SET_COOKIE_ATTRIBUTE_KEYS = new Set([
    'path',
    'domain',
    'expires',
    'max-age',
    'samesite',
    'priority',
    'secure',
    'httponly',
    'partitioned',
]);

const parseCookieValue = (rawValue: string): string => {
    const value = rawValue.trim();
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
};

const appendCookiePair = (acc: Record<string, unknown>, rawKey: string, rawValue: string) => {
    const key = rawKey.trim();
    if (!key) return;
    if (SET_COOKIE_ATTRIBUTE_KEYS.has(key.toLowerCase())) return;
    acc[key] = parseCookieValue(rawValue);
};

export const convertCookieToJson = (cookieStr: string, indentSize: number = 2): string => {
    const trimmed = cookieStr.trim();
    if (!trimmed) {
        throw new JsonConvertError('COOKIE_INPUT_EMPTY');
    }

    // 如果整段输入本身就是合法 JSON，直接报错，避免把误贴内容静默转换成 {}。
    try {
        JSON.parse(trimmed);
        throw new JsonConvertError('COOKIE_INPUT_IS_JSON');
    } catch (jsonError) {
        if (jsonError instanceof JsonConvertError && jsonError.code === 'COOKIE_INPUT_IS_JSON') {
            throw jsonError;
        }
    }

    const cookies = trimmed
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .reduce((acc: Record<string, unknown>, line) => {
            const normalizedLine = line.replace(/^(?:Cookie|Set-Cookie)\s*:\s*/i, '');
            if (!normalizedLine) return acc;

            const segments = normalizedLine
                .split(';')
                .map((segment) => segment.trim())
                .filter(Boolean);

            if (segments.length === 0) return acc;

            const isSetCookieLine = /^set-cookie\s*:/i.test(line);
            if (isSetCookieLine) {
                const firstPair = segments[0];
                const separatorIndex = firstPair.indexOf('=');
                if (separatorIndex <= 0) return acc;
                appendCookiePair(acc, firstPair.slice(0, separatorIndex), firstPair.slice(separatorIndex + 1));
                return acc;
            }

            for (const segment of segments) {
                const separatorIndex = segment.indexOf('=');
                if (separatorIndex <= 0) continue;
                appendCookiePair(acc, segment.slice(0, separatorIndex), segment.slice(separatorIndex + 1));
            }
            return acc;
        }, Object.create(null));

    if (Object.keys(cookies).length === 0) {
        throw new JsonConvertError('COOKIE_NO_VALID_PAIRS');
    }

    return JSON.stringify(cookies, null, indentSize);
};
