import { createRetryableModuleLoader } from './jsonToolLoadController';

/** 将确认框 UI 及其样式移出常规编辑器启动路径。 */
export const loadJsonToolMessageBox = createRetryableModuleLoader(async () => {
    const [module] = await Promise.all([
        import('element-plus/es/components/message-box/index.mjs'),
        import('./jsonToolMessageBoxStyles'),
    ]);
    return module.ElMessageBox;
});
