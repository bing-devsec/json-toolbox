import type { JsonToolLocale } from '../components/utils/i18n/types';

export const EXTENSION_LOCALE_STORAGE_KEY = 'json-tool-locale';

type ChromeI18nGlobal = {
    chrome?: {
        i18n?: {
            getUILanguage?: () => string;
        };
    };
};

/** 检测浏览器或扩展界面语言：仅中文环境默认进入中文，其余语言统一回退英文。 */
export function detectBrowserLocale(): JsonToolLocale {
    let raw = '';
    try {
        const uiLanguage = (globalThis as ChromeI18nGlobal).chrome?.i18n?.getUILanguage?.();
        if (typeof uiLanguage === 'string' && uiLanguage.trim()) raw = uiLanguage;
    } catch {
    }
    if (!raw && typeof navigator !== 'undefined') {
        raw = navigator.language || navigator.languages?.[0] || '';
    }
    return String(raw || '').trim().toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

/** 优先读取用户显式保存的语言偏好，未设置时跟随浏览器当前语言。 */
export function readExtensionLocale(): JsonToolLocale {
    try {
        if (typeof localStorage !== 'undefined') {
            const stored = localStorage.getItem(EXTENSION_LOCALE_STORAGE_KEY);
            if (stored === 'zh' || stored === 'en') return stored;
        }
    } catch {
    }
    return detectBrowserLocale();
}

/** 保存用户主动选择的界面语言偏好。 */
export function saveExtensionLocale(locale: JsonToolLocale): void {
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(EXTENSION_LOCALE_STORAGE_KEY, locale);
        }
    } catch {
        // 存储不可用时仅跳过持久化，不影响当前会话切换语言。
    }
}
