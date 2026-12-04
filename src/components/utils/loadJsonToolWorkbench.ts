import { createRetryableModuleLoader } from './jsonToolLoadController';
import { loadThemeStyles } from '../../themes/styles';
import { normalizeInterfaceStyle } from '../../themes/ids';

type WorkbenchComponent = typeof import('../JsonToolWorkbench.vue')['default'];

/** Share the download and wait for the stored theme before rendering the editor. */
export const loadJsonToolWorkbench = createRetryableModuleLoader<WorkbenchComponent>(
    async () => {
        // Load the workbench's shared CSS before the theme-specific CSS so lazy
        // theme stylesheets win cleanly when styles insert in parallel.
        const module = await import('../JsonToolWorkbench.vue');
        await loadThemeStyles(normalizeInterfaceStyle(document.body.dataset.interfaceStyle));
        return module.default;
    },
);
