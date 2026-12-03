import { createRetryableModuleLoader } from './jsonToolLoadController';
import { loadThemeStyles } from '../../themes/styles';
import { normalizeInterfaceStyle } from '../../themes/ids';

type WorkbenchComponent = typeof import('../JsonToolWorkbench.vue')['default'];

/** Share the download and wait for the stored theme before rendering the editor. */
export const loadJsonToolWorkbench = createRetryableModuleLoader<WorkbenchComponent>(
    async () => {
        // Load the workbench's shared CSS before the theme-specific CSS. Running
        // both imports concurrently lets the shared chrome override retro's
        // toolbar/status rules when the stylesheets are inserted in the other order.
        const module = await import('../JsonToolWorkbench.vue');
        await loadThemeStyles(normalizeInterfaceStyle(document.body.dataset.interfaceStyle));
        return module.default;
    },
);
