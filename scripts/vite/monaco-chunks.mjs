const EP_SHARED_PREFIXES = [
    '/node_modules/element-plus/es/hooks/',
    '/node_modules/element-plus/es/utils/',
    '/node_modules/element-plus/es/constants/',
    '/node_modules/element-plus/es/tokens/',
    '/node_modules/element-plus/es/locale/',
    '/node_modules/element-plus/es/components/focus-trap/',
    '/node_modules/element-plus/es/components/teleport/',
    '/node_modules/element-plus/es/components/roving-focus-group/',
    '/node_modules/element-plus/es/components/collection/',
    '/node_modules/@element-plus/icons-vue/',
    '/node_modules/lodash-es/',
];

const EP_DIALOG_CORE_COMPONENTS = [
    'base',
    'dialog',
    'overlay',
    'button',
    'checkbox',
    'radio',
    'radio-group',
    'switch',
    'collapse',
    'collapse-item',
    'icon',
];

const EP_DIALOG_CORE_CSS_FILES = [
    'base.css',
    'el-dialog.css',
    'el-overlay.css',
    'el-button.css',
    'el-checkbox.css',
    'el-radio.css',
    'el-radio-group.css',
    'el-switch.css',
    'el-collapse.css',
    'el-collapse-item.css',
    'el-icon.css',
    'el-popup.css',
];

const DIALOG_SHARED_SUFFIXES = [
    '/src/components/dialogs/DialogCloseButton.vue',
    '/src/components/styles/dialogs.css',
    '/src/components/styles/option-group.css',
];

const WORKBENCH_SHARED_SUFFIXES = [
    '/src/components/utils/i18n/types.ts',
    '/src/themes/metadata.ts',
    '/src/themes/actionTokens.ts',
    '/src/themes/ide/palette.ts',
    '/src/themes/glass/palette.ts',
    '/src/themes/brutal/palette.ts',
    '/src/themes/paper/palette.ts',
    '/src/components/utils/monaco/monacoRuntime.ts',
    '/src/components/utils/monaco/editorEdits.ts',
    '/src/components/utils/jsonEngine/numberLiteral.ts',
];

/**
 * 保持 Monaco 核心跨业务版本复用；语言模式和分词器仍由动态 import 加载。
 * Vite 的预加载辅助函数也独立存放，避免核心 chunk 引用变化。
 * 同层微型共享模块合并，减少请求并保留入口与懒加载边界。
 * @param {string} id
 * @returns {string | undefined}
 */
export const getJsonToolManualChunk = (id) => {
    const normalized = id.replaceAll('\\', '/');
    const cleanId = normalized.split('?', 1)[0];
    if (normalized.includes('vite/preload-helper') || normalized.includes('commonjsHelpers')) {
        return 'module-runtime';
    }
    if (cleanId.includes('/node_modules/@vue/') || cleanId.includes('/node_modules/vue/')) {
        return 'vue-runtime';
    }
    if (WORKBENCH_SHARED_SUFFIXES.some(suffix => cleanId.endsWith(suffix))) {
        return 'workbench-shared';
    }
    if (
        (!cleanId.endsWith('.css') && !cleanId.includes('/style/') && EP_SHARED_PREFIXES.some(prefix => cleanId.includes(prefix)))
        || EP_DIALOG_CORE_COMPONENTS.some(name => cleanId.includes(`/node_modules/element-plus/es/components/${name}/`))
        || (cleanId.includes('/node_modules/element-plus/theme-chalk/') && EP_DIALOG_CORE_CSS_FILES.some(file => cleanId.endsWith(`/${file}`)))
        || DIALOG_SHARED_SUFFIXES.some(suffix => cleanId.endsWith(suffix))
    ) {
        return 'ep-shared';
    }
    if (!normalized.includes('/monaco-editor/')) return undefined;
    if (normalized.includes('/vs/basic-languages/')) return undefined;
    if (normalized.includes('/vs/language/json/') && !normalized.includes('/monaco.contribution')) return undefined;
    return 'monaco-core';
};
