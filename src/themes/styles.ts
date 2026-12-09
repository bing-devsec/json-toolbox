import { createRetryableModuleLoader } from '../components/utils/jsonToolLoadController';

import type { InterfaceStyle } from './ids';

const loadThemeDefinitionIfPresent = async (style: InterfaceStyle) => {
    const mod = await import('./lazyRegistry');
    if (typeof mod?.loadThemeDefinition === 'function') {
        await mod.loadThemeDefinition(style);
    }
};

// The saved theme is ready before the workbench mounts. The settings dialog prepares
// the remaining styles before it offers a switch, so switching never flashes unstyled UI.
const loaders: Record<InterfaceStyle, () => Promise<unknown>> = {
    default: async () => {},
    ide: createRetryableModuleLoader(() => Promise.all([import('./ide/styles'), loadThemeDefinitionIfPresent('ide')])),
    glass: createRetryableModuleLoader(() => Promise.all([import('./glass/styles'), loadThemeDefinitionIfPresent('glass')])),
    brutal: createRetryableModuleLoader(() => Promise.all([import('./brutal/styles'), loadThemeDefinitionIfPresent('brutal')])),
    paper: createRetryableModuleLoader(() => Promise.all([import('./paper/styles'), loadThemeDefinitionIfPresent('paper')])),
};
export const loadThemeStyles = async (style: InterfaceStyle): Promise<void> => { await loaders[style](); };
export const preloadThemeStyles = async (): Promise<void> => { await Promise.all(Object.values(loaders).map(load => load())); };
