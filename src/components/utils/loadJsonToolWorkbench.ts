import { normalizeInterfaceStyle } from '../../themes/ids';
import { loadThemeStyles } from '../../themes/styles';

import type { JsonToolLocale } from './i18n/types';
import { loadWorkbenchTxt } from './i18n/workbenchRuntime';
import { createRetryableModuleLoader } from './jsonToolLoadController';

type WorkbenchComponent = typeof import('../JsonToolWorkbench.vue')['default'];

let loadWorkbenchModule: (() => Promise<{ default: WorkbenchComponent }>) | undefined;
const pendingByLocale = new Map<JsonToolLocale, Promise<WorkbenchComponent>>();

const readStoredLocale = (): JsonToolLocale => {
    try {
        return typeof localStorage !== 'undefined' && localStorage.getItem('json-tool-locale') === 'en' ? 'en' : 'zh';
    } catch {
        return 'zh';
    }
};

const resolveRuntimeLocale = (locale?: JsonToolLocale): JsonToolLocale =>
    locale === undefined ? readStoredLocale() : locale === 'en' ? 'en' : 'zh';

/** 复用同一加载请求，并发等待工作台模块、已保存主题 CSS 与当前语言文案就绪。 */
export const loadJsonToolWorkbench = (locale?: JsonToolLocale): Promise<WorkbenchComponent> => {
    const resolvedLocale = resolveRuntimeLocale(locale);
    const existing = pendingByLocale.get(resolvedLocale);
    if (existing) return existing;

    loadWorkbenchModule ??= createRetryableModuleLoader(() => import('../JsonToolWorkbench.vue'));
    const style = normalizeInterfaceStyle(document.body.dataset.interfaceStyle);
    const task = Promise.all([
        loadWorkbenchModule(),
        loadThemeStyles(style),
        loadWorkbenchTxt(resolvedLocale),
    ]).then(([module]) => module.default).catch((error: unknown) => {
        pendingByLocale.delete(resolvedLocale);
        throw error;
    });

    pendingByLocale.set(resolvedLocale, task);
    return task;
};
