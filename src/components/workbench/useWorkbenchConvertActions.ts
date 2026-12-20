import { showMessageError, showMessageSuccess } from '@/utils/jsonToolMessage';

import { createLatestOperationGuard } from '../../utils/asyncOperationGuard';
import { prepareHighPrecisionConversion } from '../../utils/jsonEngine';
import type { JsonToolOutputType } from '../../utils/jsonToolLocaleTransition';
import { captureEditorSnapshot } from '../../utils/monaco/editorSnapshot';

import type { WorkbenchCoreRefs, WorkbenchDocumentState, WorkbenchEngineServices } from './context';
import type { useWorkbenchEditors } from './editor/useWorkbenchEditors';

type EditorsApi = ReturnType<typeof useWorkbenchEditors>;

interface UseWorkbenchConvertActionsDeps {
    core: Pick<WorkbenchCoreRefs, 'runtime' | 'settingsTxt' | 'isTabPageClosing'>;
    document: Pick<WorkbenchDocumentState, 'outputType'>;
    engine: Pick<WorkbenchEngineServices, 'preprocessJSON' | 'repair' | 'loadMonacoLanguageContribution'>;
    editors: Pick<EditorsApi, 'ensureProcessingFeatureAvailable' | 'setOutputEditorValue'>;
    appendErrorDetail: (base: string, detail?: string) => string;
}

export function useWorkbenchConvertActions(deps: UseWorkbenchConvertActionsDeps) {
    const { runtime, settingsTxt, isTabPageClosing } = deps.core;
    const { outputType } = deps.document;
    const { preprocessJSON, repair, loadMonacoLanguageContribution } = deps.engine;
    const { ensureProcessingFeatureAvailable, setOutputEditorValue } = deps.editors;
    const { appendErrorDetail } = deps;

    type JsonConvertModule = typeof import('../../utils/convert/jsonConvert');
    type JsonConvertErrorLike = Error & {
        code?: string;
        detail?: string;
    };

    let jsonConvertModulePromise: Promise<JsonConvertModule> | null = null;

    const loadJsonConvertModule = (): Promise<JsonConvertModule> => {
        if (!jsonConvertModulePromise) {
            jsonConvertModulePromise = import('../../utils/convert/jsonConvert').catch(error => {
                jsonConvertModulePromise = null;
                throw error;
            });
        }
        return jsonConvertModulePromise;
    };

    const isJsonConvertErrorLike = (error: unknown): error is JsonConvertErrorLike => {
        return error instanceof Error && error.name === 'JsonConvertError' && typeof (error as JsonConvertErrorLike).code === 'string';
    };

    const localizeConvertError = (error: unknown): string => {
        if (isJsonConvertErrorLike(error)) {
            switch (error.code) {
                case 'CONVERT_YAML_FAILED':
                    return appendErrorDetail(settingsTxt.value.msgConvertYamlFail, error.detail);
                case 'CONVERT_TOML_FAILED':
                    return appendErrorDetail(settingsTxt.value.msgConvertTomlFail, error.detail);
                case 'CONVERT_XML_FAILED':
                    return appendErrorDetail(settingsTxt.value.msgConvertXmlFail, error.detail);
                case 'CONVERT_GO_FAILED':
                    return appendErrorDetail(settingsTxt.value.msgConvertGoFail, error.detail);
                case 'CONVERT_TYPESCRIPT_FAILED':
                    return appendErrorDetail(settingsTxt.value.msgConvertTypeScriptFail, error.detail);
                case 'CONVERT_JAVA_FAILED':
                    return appendErrorDetail(settingsTxt.value.msgConvertJavaFail, error.detail);
                case 'CONVERT_PYTHON_FAILED':
                    return appendErrorDetail(settingsTxt.value.msgConvertPythonFail, error.detail);
                case 'CONVERT_CPP_FAILED':
                    return appendErrorDetail(settingsTxt.value.msgConvertCppFail, error.detail);
                case 'COOKIE_INPUT_EMPTY':
                    return settingsTxt.value.msgConvertCookieInputEmpty;
                case 'COOKIE_INPUT_IS_JSON':
                    return settingsTxt.value.msgConvertCookieInputIsJson;
                case 'COOKIE_NO_VALID_PAIRS':
                    return settingsTxt.value.msgConvertCookieNoValidPairs;
                case 'COOKIE_INVALID_FORMAT':
                    return appendErrorDetail(settingsTxt.value.msgConvertCookieInvalidFormat, error.detail);
            }
        }
        if (error instanceof Error && error.message) {
            return error.message;
        }
        return settingsTxt.value.msgUnknownError;
    };

    const conversionGuard = createLatestOperationGuard();
    const handleConvert = async (command: string) => {
        if (!ensureProcessingFeatureAvailable()) return;
        const inputIsCurrent = captureEditorSnapshot(() => runtime.inputEditor);
        const outputIsCurrent = captureEditorSnapshot(() => runtime.outputEditor);
        const isCurrent = conversionGuard.begin(
            () => !isTabPageClosing.value && !repair.busy.value && inputIsCurrent() && outputIsCurrent(),
        );
        try {
            const value = runtime.inputEditor?.getValue() || '';
            if (!value.trim()) {
                showMessageError(settingsTxt.value.msgInputContentRequired);
                return;
            }

            // 处理 Cookie 转换
            if (command === 'cookie') {
                const { cookieToJSON } = await loadJsonConvertModule();
                if (!isCurrent()) return;
                const jsonStr = cookieToJSON(value);
                outputType.value = 'json';
                setOutputEditorValue(jsonStr, 'json', true);
                showMessageSuccess(settingsTxt.value.msgConvertCookieSuccess);
                return;
            }

            let parsed;
            let numberConversion: ReturnType<typeof prepareHighPrecisionConversion> | undefined;
            try {
                // TypeScript 只需 number 基础类型；Go/Java/Python/C++ 会依据精确字面量推断位宽与精度。
                const result = preprocessJSON(value, { preserveNumberLiterals: command !== 'typescript', encodingMode: true });
                if (command !== 'go' && command !== 'typescript' && command !== 'java' && command !== 'python' && command !== 'cpp') {
                    numberConversion = prepareHighPrecisionConversion(result.data);
                }
                parsed = numberConversion?.data ?? result.data;
            } catch (error) {
                if (error instanceof SyntaxError) {
                    showMessageError(settingsTxt.value.msgInvalidJson);
                    return;
                }
                throw error;
            }

            let result = '';
            let editorLanguage = 'json';
            const convertSuccessLabelMap: Record<string, string> = {
                yaml: 'YAML',
                toml: 'TOML',
                xml: 'XML',
                go: 'Go',
                typescript: 'TypeScript',
                java: 'Java',
                python: 'Python',
                cpp: 'C++',
            };
            const jsonConvert = await loadJsonConvertModule();
            if (!isCurrent()) return;
            switch (command) {
                case 'yaml':
                    editorLanguage = 'yaml';
                    result = await jsonConvert.convertToYAML(parsed);
                    break;
                case 'toml':
                    editorLanguage = 'toml';
                    result = await jsonConvert.convertToTOML(parsed);
                    break;
                case 'xml':
                    editorLanguage = 'xml';
                    result = await jsonConvert.convertToXML(parsed);
                    break;
                case 'go':
                    editorLanguage = 'go';
                    result = jsonConvert.convertToGo(parsed);
                    break;
                case 'typescript':
                    editorLanguage = 'typescript';
                    result = jsonConvert.convertToTypeScript(parsed);
                    break;
                case 'java':
                    editorLanguage = 'java';
                    result = jsonConvert.convertToJava(parsed);
                    break;
                case 'python':
                    editorLanguage = 'python';
                    result = jsonConvert.convertToPython(parsed);
                    break;
                case 'cpp':
                    editorLanguage = 'cpp';
                    result = jsonConvert.convertToCpp(parsed);
                    break;
                default:
                    throw new Error(settingsTxt.value.msgConvertUnsupported);
            }

            // 只还原本次转换生成的数字标记；用户原始字符串和其他转换的标记保持原样。
            if (numberConversion) result = numberConversion.restoreOutput(result);

            if (runtime.outputEditor) {
                // Go/Java/Python/C++ 保持 4 空格；TypeScript 使用 2 空格，更贴近前端常见输出。
                const customIndentSize =
                    command === 'go' || command === 'java' || command === 'python' || command === 'cpp'
                        ? 4
                        : command === 'typescript'
                            ? 2
                            : undefined;
                const enableLargeFile = editorLanguage === 'json';
                await loadMonacoLanguageContribution(editorLanguage);
                if (!isCurrent()) return;
                outputType.value = command as JsonToolOutputType;
                setOutputEditorValue(result, editorLanguage, enableLargeFile, customIndentSize);

                showMessageSuccess(settingsTxt.value.msgConvertSuccess(convertSuccessLabelMap[command] || command.toUpperCase()));
            }
        } catch (error: unknown) {
            if (isCurrent()) showMessageError(settingsTxt.value.msgConvertFail(localizeConvertError(error)));
        }
    };

    // handleConvert 结束

    return {
        handleConvert,
    };
}
