import { normalizeInterfaceStyle } from '../../themes/ids';
import { loadThemeStyles } from '../../themes/styles';

import { createRetryableModuleLoader } from './jsonToolLoadController';

type WorkbenchComponent = typeof import('../JsonToolWorkbench.vue')['default'];

const loadWorkbenchModule = createRetryableModuleLoader(() => import('../JsonToolWorkbench.vue'));

/** Share the download and wait for both the workbench module and stored theme CSS concurrently. */
export const loadJsonToolWorkbench = createRetryableModuleLoader<WorkbenchComponent>(
    async () => {
        const style = normalizeInterfaceStyle(document.body.dataset.interfaceStyle);
        const [module] = await Promise.all([loadWorkbenchModule(), loadThemeStyles(style)]);
        return module.default;
    },
);
