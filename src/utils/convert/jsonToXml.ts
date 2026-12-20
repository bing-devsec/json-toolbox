const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>';

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
    return Object.prototype.toString.call(value) === '[object Object]';
};

const isValidXmlCharCode = (code: number): boolean => {
    return (
        code === 0x09 ||
        code === 0x0a ||
        code === 0x0d ||
        (code >= 0x20 && code <= 0xd7ff) ||
        (code >= 0xe000 && code <= 0xfffd) ||
        (code >= 0x10000 && code <= 0x10ffff)
    );
};

const sanitizeXmlText = (value: string): string => {
    let result = '';
    for (const char of value) {
        const code = char.codePointAt(0);
        if (code !== undefined && isValidXmlCharCode(code)) {
            result += char;
        }
    }
    return result;
};

const escapeXmlText = (value: string): string => {
    return sanitizeXmlText(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
};

const sanitizeXmlTagName = (name: string): string => {
    let sanitized = String(name).replace(/[^A-Za-z0-9_-]/g, '_');
    if (!sanitized) return 'item';
    if (!/^[A-Za-z_]/.test(sanitized)) {
        sanitized = `item${sanitized}`;
    }
    return sanitized;
};

const formatXmlPrimitiveValue = (value: unknown): string => {
    if (typeof value === 'string') {
        // XML 按用户选择显示 JSON 字符串转义；读取 XML 得到的是这些可见转义文本。
        return JSON.stringify(value).slice(1, -1)
            .replace(/\u2028/g, '\\u2028')
            .replace(/\u2029/g, '\\u2029');
    }
    if (typeof value === 'bigint') return String(value);
    return String(value);
};

const writeXmlElement = (key: string, value: unknown, lines: string[], depth: number): void => {
    const tagName = sanitizeXmlTagName(key);
    const indent = '  '.repeat(depth);

    if (value === null || value === undefined) {
        lines.push(`${indent}<${tagName}/>`);
        return;
    }

    if (Array.isArray(value)) {
        if (value.length === 0) {
            lines.push(`${indent}<${tagName}/>`);
            return;
        }

        lines.push(`${indent}<${tagName}>`);
        for (const item of value) {
            writeXmlElement('item', item, lines, depth + 1);
        }
        lines.push(`${indent}</${tagName}>`);
        return;
    }

    if (isPlainObject(value)) {
        const entries = Object.entries(value);
        if (entries.length === 0) {
            lines.push(`${indent}<${tagName}/>`);
            return;
        }

        lines.push(`${indent}<${tagName}>`);
        for (const [childKey, childValue] of entries) {
            writeXmlElement(childKey, childValue, lines, depth + 1);
        }
        lines.push(`${indent}</${tagName}>`);
        return;
    }

    lines.push(`${indent}<${tagName}>${escapeXmlText(formatXmlPrimitiveValue(value))}</${tagName}>`);
};

export const convertJsonToXml = (value: unknown, rootName: string = 'root'): string => {
    const lines = [XML_DECLARATION];
    writeXmlElement(rootName, value, lines, 0);
    return lines.join('\n');
};
