import { resolveJsonToolLocale, type JsonToolLocale } from './types';
import type { SettingsTxt } from './workbenchZh';

const resolvedByLocale = new Map<JsonToolLocale, SettingsTxt>();
const pendingByLocale = new Map<JsonToolLocale, Promise<SettingsTxt>>();

/** 读取已按需加载并缓存的工作台文案对象（未加载时返回 undefined）。 */
export const getLoadedWorkbenchTxt = (locale?: JsonToolLocale): SettingsTxt | undefined => resolvedByLocale.get(resolveJsonToolLocale(locale));

/** 按当前语言按需加载工作台文案模块，并缓存成功结果（失败允许重试）。 */
export const loadWorkbenchTxt = (locale?: JsonToolLocale): Promise<SettingsTxt> => {
    const resolved = resolveJsonToolLocale(locale);
    const cached = resolvedByLocale.get(resolved);
    if (cached) return Promise.resolve(cached);
    const existing = pendingByLocale.get(resolved);
    if (existing) return existing;

    const loader = (resolved === 'en'
        ? import('./workbenchEn').then((mod) => mod.SETTINGS_TXT_EN)
        : import('./workbenchZh').then((mod) => mod.SETTINGS_TXT_ZH)
    ).then((txt) => {
        resolvedByLocale.set(resolved, txt);
        return txt;
    }).catch((error: unknown) => {
        pendingByLocale.delete(resolved);
        throw error;
    });

    pendingByLocale.set(resolved, loader);
    return loader;
};
