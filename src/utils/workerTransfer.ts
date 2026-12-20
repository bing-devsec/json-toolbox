import { BASE_JSON_COMPLEXITY_THRESHOLDS } from './jsonComplexity';

export type FormatWorkerMode = 'format' | 'compress' | 'compress-escape' | 'unescape' | 'sort' | 'field-sort' | 'diff-sort' | 'schema-sample';

export const FORMAT_WORKER_TRANSFERABLE_MIN_CHARS = BASE_JSON_COMPLEXITY_THRESHOLDS.largeChars;

const SURROGATE_CHAR_RE = /[\uD800-\uDFFF]/;

/** 检测未配对的 UTF-16 代理项，避免 Transferable UTF-8 编码将其损坏为 U+FFFD。 */
export const hasLoneSurrogate = (text: string): boolean => {
    if (!SURROGATE_CHAR_RE.test(text)) return false;
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
            if (i + 1 >= text.length) return true;
            const low = text.charCodeAt(i + 1);
            if (low < 0xdc00 || low > 0xdfff) return true;
            i++;
        } else if (code >= 0xdc00 && code <= 0xdfff) {
            return true;
        }
    }
    return false;
};
