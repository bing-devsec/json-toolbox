// 通用工具：语言识别、文本宽度测量、防抖、延时、存档名清理

export type EditorContentLanguage = 'json' | 'yaml' | 'toml' | 'xml' | 'html' | 'css' | 'typescript' | 'plaintext';

// 异步延时
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// 统一从未知异常值中提取可读错误信息
export const getErrorMessage = (error: unknown, fallback: string = ''): string => {
    if (error instanceof Error) {
        return error.message || fallback;
    }
    if (typeof error === 'string') {
        return error || fallback;
    }
    if (error && typeof error === 'object' && 'message' in error) {
        const message = (error as { message?: unknown }).message;
        if (typeof message === 'string' && message) {
            return message;
        }
    }
    return fallback;
};

// 从异常值中提取错误名称（兼容跨 realm Error 与轻量模拟异常对象）
export const getErrorName = (error: unknown): string | undefined => {
    if (error instanceof Error) {
        return error.name || undefined;
    }
    if (error && typeof error === 'object' && 'name' in error) {
        const name = (error as { name?: unknown }).name;
        if (typeof name === 'string' && name) {
            return name;
        }
    }
    return undefined;
};

// 统一设置 JSON 自有属性，避免 key 为 __proto__ 时误触原型链 setter
export const defineOwnJsonProperty = (target: object, key: PropertyKey, value: unknown): void => {
    Object.defineProperty(target, key, {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
    });
};

// 防抖函数：在 delay 毫秒内多次触发只执行最后一次
export const debounce = <T extends (...args: never[]) => unknown>(fn: T, delay: number) => {
    let timer: number | null = null;
    return function (this: unknown, ...args: Parameters<T>) {
        if (timer) {
            clearTimeout(timer);
        }
        timer = window.setTimeout(() => {
            fn.apply(this, args);
            timer = null;
        }, delay);
    };
};

// 只在语言采样内跳过前导注释，不解析全文，也不改写编辑器内容。
const skipLeadingLanguageComments = (sample: string): number => {
    let index = 0;
    while (index < sample.length) {
        if (/\s/.test(sample[index]!)) {
            index++;
        } else if (sample.startsWith('//', index) || sample[index] === '#') {
            const end = sample.indexOf('\n', index);
            index = end < 0 ? sample.length : end + 1;
        } else if (sample.startsWith('/*', index)) {
            const end = sample.indexOf('*/', index + 2);
            index = end < 0 ? sample.length : end + 2;
        } else {
            break;
        }
    }
    return index;
};

// 根据输入内容识别语言类型
export const detectInputLanguage = (value: string): EditorContentLanguage => {
    const trimmed = value.trim();
    if (!trimmed) return 'json';

    // JSON 必须最先判断
    if (/^[\[{"]/.test(trimmed) || /^(true|false|null|-?\d)/.test(trimmed)) {
        return 'json';
    }

    const sample = trimmed.slice(0, 20000);
    const contentStart = skipLeadingLanguageComments(sample);
    if (contentStart > 0 && contentStart < sample.length) {
        const body = sample.slice(contentStart);
        // 注释后的 TOML 表头、带引号的 YAML/TOML 键仍交给原有格式识别。
        const tableHeader = /^\[\[?([^\]\r\n]+)\]?\][ \t]*(?:#[^\r\n]*)?(?:\r?\n|$)/.exec(body);
        const tableName = tableHeader?.[1]?.trim() ?? '';
        const bareTableName = /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(tableName)
            && !/^(true|false|null|NaN|nan|Infinity|Inf|inf|undefined|None|nil|NULL|nullptr|True|False|TRUE|FALSE)$/.test(tableName);
        const tomlTable = tableHeader && (bareTableName
            || body.split('\n').slice(1, 80).some((line) => /^\s*(?:[A-Za-z0-9_-]+|"(?:[^"\\]|\\.)*"|'[^']*')(?:\s*\.\s*(?:[A-Za-z0-9_-]+|"(?:[^"\\]|\\.)*"|'[^']*'))*\s*=/.test(line)));
        const quotedKey = /^"(?:[^"\\]|\\.)*"\s*[:=]/.test(body);
        const jsonPrimitive = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)(?=\s|$|\/|#)(?!\s*[:=])/.test(body);
        if (body[0] === '{' || (body[0] === '[' && !tomlTable)
            || (body[0] === '"' && !quotedKey) || jsonPrimitive) {
            return 'json';
        }
    }
    const sampleLines = sample.split('\n').slice(0, 80);
    const joinedSample = sampleLines.join('\n');

    if (sample.startsWith('<?xml') || (/^<[^!][^>]*>/.test(sample) && /<\/[\w:-]+>/.test(sample) && !/<html[\s>]/i.test(sample))) {
        return 'xml';
    }

    if (/<!doctype\s+html/i.test(sample) || /<(html|head|body|div|span|script|style|main|section|article|template)[\s>]/i.test(sample)) {
        return 'html';
    }

    if (sampleLines.some((line) => /^\s*(?:export\s+)?(?:interface|type)\s+[A-Za-z_$][\w$]*(?:\s*<[^>\n]+>)?\s*(?:extends\s+[^{}\n]+)?(?:\{|=)/.test(line))) {
        return 'typescript';
    }

    if ((/@[a-z-]+\b/i.test(sample) || /[.#]?[a-zA-Z][^{\n]*\{/.test(sample)) && /[a-z-]+\s*:\s*[^;\n{}]+;/.test(sample)) {
        return 'css';
    }

    if (sampleLines.some((line) => /^\s*(\[\[?[^\]\n]+\]?\]|[A-Za-z0-9_.-]+\s*=\s*.+)$/.test(line.trim()))) {
        return 'toml';
    }

    if (sampleLines.some((line) => /^\s*-\s+/.test(line)) || sampleLines.some((line) => /^\s*['"]?[A-Za-z0-9_.-]+['"]?\s*:\s*/.test(line))) {
        return 'yaml';
    }

    if (joinedSample.includes('<') && joinedSample.includes('>')) {
        return 'xml';
    }

    return 'plaintext';
};

export const ARCHIVE_NAME_MAX_LENGTH = 20;
export const ARCHIVE_NAME_ALLOWED_CHAR_RE = /^[A-Za-z0-9\u4e00-\u9fa5\-_+*/=.:@#]$/;
export const ARCHIVE_NAME_PATTERN = /^[A-Za-z0-9\u4e00-\u9fa5\-_+*/=.:@#]{1,20}$/;

// 清理存档名称：保留英文/数字/中文及部分常见符号，最长 20 字符（与弹窗校验一致）
export const normalizeArchiveName = (rawName: string): string => {
    let normalized = '';
    for (let i = 0; i < rawName.length && normalized.length < ARCHIVE_NAME_MAX_LENGTH; i++) {
        const char = rawName[i];
        if (ARCHIVE_NAME_ALLOWED_CHAR_RE.test(char)) normalized += char;
    }
    return normalized;
};

const MEASURE_TEXT_FONT = "12px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
const MAX_MEASURE_TEXT_CACHE_SIZE = 512;
const measureTextWidthCache = new Map<string, number>();
let measureTextContext: CanvasRenderingContext2D | null | undefined;

const getMeasureTextContext = (): CanvasRenderingContext2D | null => {
    if (measureTextContext !== undefined) return measureTextContext;
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
        measureTextContext = null;
        return null;
    }
    try {
        const canvas = document.createElement('canvas');
        const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
        if (ctx) ctx.font = MEASURE_TEXT_FONT;
        measureTextContext = ctx;
        return ctx;
    } catch {
        measureTextContext = null;
        return null;
    }
};

const estimateTextWidthFallback = (text: string): number => {
    let width = 0;
    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        width += /[\u4e00-\u9fa5\u3000-\u303f\uff00-\uffef]/.test(char) ? 12 * 1.2 : 12 * 0.6;
    }
    return width;
};

// 使用单例离屏 Canvas 2D measureText 测量宽度（零 DOM 插入重排，带缓存与 SSR 降级）
export const measureTextWidth = (text: string): number => {
    if (!text) return 0;
    const cached = measureTextWidthCache.get(text);
    if (cached !== undefined) return cached;

    const ctx = getMeasureTextContext();
    const width = ctx ? ctx.measureText(text).width : estimateTextWidthFallback(text);

    if (measureTextWidthCache.size >= MAX_MEASURE_TEXT_CACHE_SIZE) {
        const oldestKey = measureTextWidthCache.keys().next().value;
        if (oldestKey !== undefined) measureTextWidthCache.delete(oldestKey);
    }
    measureTextWidthCache.set(text, width);
    return width;
};
