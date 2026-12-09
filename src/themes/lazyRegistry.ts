import { shallowReactive } from 'vue';

import { createRetryableModuleLoader } from '../components/utils/jsonToolLoadController';

import type { ThemeDefinition } from './contract';
import defaultTheme from './default';
import type { AppearanceMode, InterfaceStyle } from './ids';

const loadedThemes = shallowReactive<Partial<Record<InterfaceStyle, ThemeDefinition>>>({
    default: defaultTheme,
});

const definitionLoaders: Record<Exclude<InterfaceStyle, 'default'>, () => Promise<ThemeDefinition>> = {
    ide: createRetryableModuleLoader(async () => {
        const mod = await import('./ide');
        loadedThemes.ide = mod.default;
        return mod.default;
    }),
    glass: createRetryableModuleLoader(async () => {
        const mod = await import('./glass');
        loadedThemes.glass = mod.default;
        return mod.default;
    }),
    brutal: createRetryableModuleLoader(async () => {
        const mod = await import('./brutal');
        loadedThemes.brutal = mod.default;
        return mod.default;
    }),
    paper: createRetryableModuleLoader(async () => {
        const mod = await import('./paper');
        loadedThemes.paper = mod.default;
        return mod.default;
    }),
};

export const loadThemeDefinition = async (style: InterfaceStyle): Promise<ThemeDefinition> => {
    if (style === 'default') return defaultTheme;
    return definitionLoaders[style]();
};

export const preloadThemeDefinitions = async (): Promise<void> => {
    await Promise.all(Object.values(definitionLoaders).map(load => load()));
};

export const getLoadedInterfaceVariables = (style: InterfaceStyle, mode: AppearanceMode): Record<string, string> =>
    (loadedThemes[style] ?? defaultTheme).getVariables(mode);
