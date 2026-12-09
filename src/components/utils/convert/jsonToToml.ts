const TOML_BARE_KEY_RE = /^[A-Za-z0-9_-]+$/;

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
    return Object.prototype.toString.call(value) === '[object Object]';
};

const escapeTomlString = (value: string): string => {
    return value
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\u0008/g, '\\b')
        .replace(/\t/g, '\\t')
        .replace(/\n/g, '\\n')
        .replace(/\f/g, '\\f')
        .replace(/\r/g, '\\r');
};

const formatTomlKey = (key: string): string => {
    return TOML_BARE_KEY_RE.test(key) ? key : `"${escapeTomlString(key)}"`;
};

const formatTomlPath = (path: string[]): string => {
    return path.map(formatTomlKey).join('.');
};

const stringifyTomlFallback = (value: unknown): string => {
    const json = JSON.stringify(value);
    return json === undefined ? String(value) : json;
};

const formatTomlInlineValue = (value: unknown): string | null => {
    if (value === null || value === undefined) return '""';

    if (typeof value === 'string') return `"${escapeTomlString(value)}"`;
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    if (typeof value === 'number') return Number.isFinite(value) ? String(value) : `"${String(value)}"`;
    if (typeof value === 'bigint') return String(value);

    if (Array.isArray(value)) {
        const items = value.map(formatTomlInlineValue);
        if (items.some((item) => item === null)) return `"${escapeTomlString(stringifyTomlFallback(value))}"`;
        return `[${items.join(', ')}]`;
    }

    if (isPlainObject(value)) {
        const entries = Object.entries(value);
        const parts: string[] = [];
        for (const [key, childValue] of entries) {
            const formatted = formatTomlInlineValue(childValue);
            if (formatted === null) return null;
            parts.push(`${formatTomlKey(key)} = ${formatted}`);
        }
        return `{ ${parts.join(', ')} }`;
    }

    return `"${escapeTomlString(String(value))}"`;
};

const writeTomlTable = (value: Record<string, unknown>, path: string[], lines: string[]) => {
    const nestedTables: Array<[string, Record<string, unknown>]> = [];
    const arrayTables: Array<[string, Record<string, unknown>[]]> = [];

    for (const [key, childValue] of Object.entries(value)) {
        if (isPlainObject(childValue)) {
            nestedTables.push([key, childValue]);
            continue;
        }

        if (Array.isArray(childValue) && childValue.length > 0 && childValue.every(isPlainObject)) {
            arrayTables.push([key, childValue]);
            continue;
        }

        const formatted = formatTomlInlineValue(childValue);
        lines.push(`${formatTomlKey(key)} = ${formatted ?? `"${escapeTomlString(stringifyTomlFallback(childValue))}"`}`);
    }

    for (const [key, childObject] of nestedTables) {
        if (lines.length > 0 && lines[lines.length - 1] !== '') lines.push('');
        const childPath = [...path, key];
        lines.push(`[${formatTomlPath(childPath)}]`);
        writeTomlTable(childObject, childPath, lines);
    }

    for (const [key, childArray] of arrayTables) {
        const childPath = [...path, key];
        for (const item of childArray) {
            if (lines.length > 0 && lines[lines.length - 1] !== '') lines.push('');
            lines.push(`[[${formatTomlPath(childPath)}]]`);
            writeTomlTable(item, childPath, lines);
        }
    }
};

export const convertJsonToToml = (value: unknown): string => {
    const root = Array.isArray(value) ? { items: value } : value;
    if (!isPlainObject(root)) {
        return `value = ${formatTomlInlineValue(root) ?? `"${escapeTomlString(stringifyTomlFallback(root))}"`}`;
    }

    const lines: string[] = [];
    writeTomlTable(root, [], lines);
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd();
};
