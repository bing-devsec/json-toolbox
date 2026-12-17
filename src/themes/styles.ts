import { createRetryableModuleLoader } from '../components/utils/jsonToolLoadController';

import type { InterfaceStyle } from './ids';

const loadThemeDefinitionIfPresent = async (style: InterfaceStyle) => {
    const mod = await import('./lazyRegistry');
    if (typeof mod?.loadThemeDefinition === 'function') {
        await mod.loadThemeDefinition(style);
    }
};

// 已保存的主题会在工作台挂载前准备就绪；设置弹窗在提供切换选项前
// 会预加载其余样式，确保切换主题时不会闪烁未样式化界面。
const loaders: Record<InterfaceStyle, () => Promise<unknown>> = {
    default: async () => {},
    ide: createRetryableModuleLoader(() => Promise.all([import('./ide/styles'), loadThemeDefinitionIfPresent('ide')])),
    glass: createRetryableModuleLoader(() => Promise.all([import('./glass/styles'), loadThemeDefinitionIfPresent('glass')])),
    brutal: createRetryableModuleLoader(() => Promise.all([import('./brutal/styles'), loadThemeDefinitionIfPresent('brutal')])),
    paper: createRetryableModuleLoader(() => Promise.all([import('./paper/styles'), loadThemeDefinitionIfPresent('paper')])),
};
export const loadThemeStyles = async (style: InterfaceStyle): Promise<void> => { await loaders[style](); };
export const preloadThemeStyles = async (): Promise<void> => { await Promise.all(Object.values(loaders).map(load => load())); };
