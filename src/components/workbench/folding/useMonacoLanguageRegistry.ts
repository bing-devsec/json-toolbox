import { onBeforeUnmount, type Ref } from 'vue';

import { createJsonLanguageActivation } from '../../../utils/monaco/jsonLanguageActivation';
import { createMonacoWorker, monacoApi } from '../../../utils/monaco/monacoRuntime';
import { defineJsonToolMonacoThemes, getJsonToolThemeForLanguage, type JsonToolThemeMode } from '../../../utils/monaco/monacoThemes';
import { createOptionalLanguageLoader } from '../../../utils/monaco/optionalLanguageLoader';

/**
 * 集中管理 JSON 工具的 Monaco Worker、主题与可选语言贡献。
 * themeMode 是当前明暗主题；返回值提供环境初始化、语言注册与按需加载能力。
 */
export const useMonacoLanguageRegistry = (themeMode: Ref<JsonToolThemeMode>, initialDiagnosticsEnabled?: Ref<boolean> | boolean) => {
    let jsonLanguageActivation: ReturnType<typeof createJsonLanguageActivation> | undefined;
    let diagnosticsEnabled = typeof initialDiagnosticsEnabled === 'boolean' ? initialDiagnosticsEnabled : (initialDiagnosticsEnabled?.value ?? true);
    /** 同步 JSON 诊断开关；语言折叠/补全等能力仍保持启用。 */
    const configureJsonLanguageFeatures = (enabled: boolean) => {
        diagnosticsEnabled = enabled;
        jsonLanguageActivation?.setDiagnosticsEnabled(enabled);
    };
    onBeforeUnmount(() => jsonLanguageActivation?.dispose());
    const languageLoader = createOptionalLanguageLoader(() => monacoApi, {
        yaml: () => import('../../../utils/monaco/languages/yaml'),
        xml: () => import('../../../utils/monaco/languages/xml'),
        html: () => import('../../../utils/monaco/languages/html'),
        css: () => import('../../../utils/monaco/languages/css'),
        toml: () => import('../../../utils/monaco/languages/toml'),
        go: () => import('monaco-editor/esm/vs/basic-languages/go/go.contribution').then(() => ({ register() {} })),
        typescript: () => import('monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution').then(() => ({ register() {} })),
        java: () => import('monaco-editor/esm/vs/basic-languages/java/java.contribution').then(() => ({ register() {} })),
        python: () => import('monaco-editor/esm/vs/basic-languages/python/python.contribution').then(() => ({ register() {} })),
        cpp: () => import('monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution').then(() => ({ register() {} })),
    });
    onBeforeUnmount(() => languageLoader.dispose());
    const ensureMonacoLanguageRegistered = languageLoader.load;
    const loadMonacoLanguageContribution = languageLoader.load;

    /** 初始化 Worker 路由、JSON 语言激活器与 Monaco 主题；可安全重复调用。 */
    const initializeMonacoEnvironment = (): void => {
        if (typeof window === 'undefined') return;
        jsonLanguageActivation ??= createJsonLanguageActivation(
            monacoApi.editor,
            configuration => monacoApi.languages.json.jsonDefaults.setModeConfiguration(configuration),
            diagnosticsEnabled,
        );
        jsonLanguageActivation.setDiagnosticsEnabled(diagnosticsEnabled);
        window.MonacoEnvironment = {
            getWorker(_, label): Worker {
                return createMonacoWorker(label);
            },
        };

        defineJsonToolMonacoThemes(monacoApi);
        monacoApi.editor.setTheme(getJsonToolThemeForLanguage('json', themeMode.value));
    };

    return {
        isMonacoLanguageRegistered: languageLoader.isReady,
        ensureMonacoLanguageRegistered,
        loadMonacoLanguageContribution,
        initializeMonacoEnvironment,
        configureJsonLanguageFeatures,
    };
};
