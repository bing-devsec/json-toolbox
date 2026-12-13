import { createRetryableModuleLoader } from '../components/utils/jsonToolLoadController';

import type { InterfaceStyle } from './ids';

const loadThemeDefinitionIfPresent = async (style: InterfaceStyle) => {
    const mod = await import('./lazyRegistry');
    if (typeof mod?.loadThemeDefinition === 'function') {
        await mod.loadThemeDefinition(style);
    }
};

// 已保存的主题在工作台挂载前已准备就绪。设置对话框在提供切换前
// 会预先准备好其余样式，避免切换时闪烁未应用样式的界面。
const loaders: Record<InterfaceStyle, () => Promise<unknown>> = {
    default: async () => {},
    ide: createRetryableModuleLoader(() => Promise.all([import('./ide/styles'), loadThemeDefinitionIfPresent('ide')])),
    glass: createRetryableModuleLoader(() => Promise.all([import('./glass/styles'), loadThemeDefinitionIfPresent('glass')])),
    brutal: createRetryableModuleLoader(() => Promise.all([import('./brutal/styles'), loadThemeDefinitionIfPresent('brutal')])),
    paper: createRetryableModuleLoader(() => Promise.all([import('./paper/styles'), loadThemeDefinitionIfPresent('paper')])),
};
export const loadThemeStyles = async (style: InterfaceStyle): Promise<void> => { await loaders[style](); };
export const preloadThemeStyles = async (): Promise<void> => { await Promise.all(Object.values(loaders).map(load => load())); };
