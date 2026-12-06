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
    if (!cleanId.endsWith('.css') && !cleanId.includes('/style/') && EP_SHARED_PREFIXES.some(prefix => cleanId.includes(prefix))) {
        return 'ep-shared';
    }
    if (!normalized.includes('/monaco-editor/')) return undefined;
    if (normalized.includes('/vs/basic-languages/')) return undefined;
    if (normalized.includes('/vs/language/json/') && !normalized.includes('/monaco.contribution')) return undefined;
    return 'monaco-core';
};
