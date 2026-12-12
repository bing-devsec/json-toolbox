import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { onBeforeUnmount, type Ref } from 'vue';

import { showMessageError, showMessageSuccess, showMessageWarning } from '@/utils/jsonToolMessage';

import type { ReviewUsageKind } from '../../extension/reviewClient';
import { createLatestOperationGuard } from '../utils/asyncOperationGuard';
import { calculateHash } from '../utils/byteUtils';
import { getErrorMessage } from '../utils/common';
import type { JsonUnescapeMessageKind } from '../utils/convert/jsonUnescape';
import { formatJsonParseErrorMessage, JsonInputParseError, prepareHighPrecisionConversion } from '../utils/jsonEngine';
import type { JsonToolOutputType } from '../utils/jsonToolLocaleTransition';
import { loadJsonToolMessageBox } from '../utils/loadJsonToolMessageBox';
import { captureEditorSnapshot } from '../utils/monaco/editorSnapshot';
import { clearEditorContent, monacoApi } from '../utils/monaco/monacoRuntime';

import type { WorkbenchArchiveBridge, WorkbenchCoreRefs, WorkbenchDialogsState, WorkbenchDocumentState, WorkbenchEngineServices, WorkbenchSettingsState } from './context';
import { useWorkbenchArchiveActions } from './useWorkbenchArchiveActions';
import type { useWorkbenchEditors } from './useWorkbenchEditors';
import { useWorkbenchFileImport } from './useWorkbenchFileImport';

type EditorsApi = ReturnType<typeof useWorkbenchEditors>;

export interface DataMaskingApplyMeta {
    originalJson: string;
    maskedCount: number;
}

export interface UseWorkbenchActionsDeps {
    core: Pick<WorkbenchCoreRefs, 'props' | 'runtime' | 'settingsTxt' | 'isTabPageClosing'>;
    settings: Pick<
        WorkbenchSettingsState,
        'indentSize' | 'arrayNewLine' | 'repairOnFormat' | 'recursiveUnescape' | 'encodingMode'
    >;
    document: Pick<
        WorkbenchDocumentState,
        | 'outputType'
        | 'maxLevel'
        | 'maxFoldableLevel'
        | 'selectedLevel'
        | 'currentInputLineCount'
        | 'isInputDragActive'
        | 'inputDragEnterDepth'
    >;
    dialogs: Pick<
        WorkbenchDialogsState,
        | 'dataMaskingDialogVisible'
        | 'archiveNameDialogVisible'
        | 'archiveNameDialogTitle'
        | 'archiveNameDialogInputValue'
        | 'archiveNameDialogPlaceholder'
        | 'archiveNameDialogExcludeId'
        | 'archiveNameDialogCallback'
    >;
    engine: Pick<
        WorkbenchEngineServices,
        'jsonEngine' | 'preprocessJSON' | 'repair' | 'loadMonacoLanguageContribution' | 'MAX_FILE_SIZE'
    >;
    archives: WorkbenchArchiveBridge;
    editors: Pick<
        EditorsApi,
        | 'ensureProcessingFeatureAvailable'
        | 'setInputEditorValue'
        | 'setOutputEditorValue'
        | 'writeProcessingResultToOutput'
        | 'updateModelDisplayOptions'
        | 'updateEditorDisplayIndentOptions'
        | 'updateInputEditorConfig'
        | 'updateOutputEditorConfig'
        | 'layoutEditorToContainer'
        | 'refreshEditorStatus'
        | 'clearOutputFoldingInfo'
        | 'shouldPrecomputeFoldingInfo'
        | 'schedulePrecomputeFoldingInfo'
        | 'getFoldingInfoPrecomputeDelay'
        | 'resolveMaxFoldableLevel'
        | 'foldByIndentation'
        | 'precomputeFoldingInfo'
    > & {
        outputEditorStatus: Ref<string>;
        cancelPendingLevelAnalysis?: EditorsApi['cancelPendingLevelAnalysis'];
    };
    callbacks: {
        appendErrorDetail: (base: string, detail?: string) => string;
        openRepairComparisonById: (comparisonId: string) => boolean;
        openMaskingComparisonById: (comparisonId: string) => boolean;
        applySort: () => Promise<void>;
        reviewConversionBusy: Ref<number>;
        recordReviewUse: (kind: ReviewUsageKind) => void;
    };
}

export function useWorkbenchActions(deps: UseWorkbenchActionsDeps) {
    const { props, runtime, settingsTxt, isTabPageClosing } = deps.core;
    const {
        indentSize,
        arrayNewLine,
        repairOnFormat,
        recursiveUnescape,
        encodingMode,
    } = deps.settings;
    const {
        outputType,
        maxLevel,
        maxFoldableLevel,
        selectedLevel,
        currentInputLineCount,
    } = deps.document;
    const { dataMaskingDialogVisible } = deps.dialogs;
    const { jsonEngine, preprocessJSON, repair, loadMonacoLanguageContribution } = deps.engine;
    const {
        ensureProcessingFeatureAvailable,
        setOutputEditorValue,
        writeProcessingResultToOutput,
        updateInputEditorConfig,
        updateOutputEditorConfig,
        clearOutputFoldingInfo,
        cancelPendingLevelAnalysis,
        shouldPrecomputeFoldingInfo,
        schedulePrecomputeFoldingInfo,
        getFoldingInfoPrecomputeDelay,
        resolveMaxFoldableLevel,
        foldByIndentation,
        precomputeFoldingInfo,
    } = deps.editors;
    const {
        appendErrorDetail,
        openRepairComparisonById,
        openMaskingComparisonById,
        applySort,
        reviewConversionBusy,
        recordReviewUse,
    } = deps.callbacks;

    type JsonConvertModule = typeof import('../utils/convert/jsonConvert');
    type JsonConvertErrorLike = Error & {
        code?: string;
        detail?: string;
    };

    let jsonConvertModulePromise: Promise<JsonConvertModule> | null = null;

    const loadJsonConvertModule = (): Promise<JsonConvertModule> => {
        if (!jsonConvertModulePromise) {
            jsonConvertModulePromise = import('../utils/convert/jsonConvert').catch(error => {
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
        reviewConversionBusy.value++;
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
                recordReviewUse('convert');
                showMessageSuccess(settingsTxt.value.msgConvertCookieSuccess);
                return;
            }

            let parsed;
            let numberConversion: ReturnType<typeof prepareHighPrecisionConversion> | undefined;
            try {
                // TypeScript only needs the number primitive. Go/Java/Python/C++ infer widths/precision from the exact literal.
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
                // 更新编辑器内容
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

                recordReviewUse('convert');
                showMessageSuccess(settingsTxt.value.msgConvertSuccess(convertSuccessLabelMap[command] || command.toUpperCase()));
            }
        } catch (error: unknown) {
            if (isCurrent()) showMessageError(settingsTxt.value.msgConvertFail(localizeConvertError(error)));
        } finally {
            reviewConversionBusy.value--;
        }
    };


    const FORMAT_PARSE_ERROR_MARKER_OWNER = 'json-tool-parse-error';
    let parseErrorMarkerModel: monaco.editor.ITextModel | null = null;
    let parseErrorMarkerContentListener: monaco.IDisposable | null = null;
    let parseErrorMarkerDisposeListener: monaco.IDisposable | null = null;

    const localizeFormatError = (error: unknown): string =>
        error instanceof JsonInputParseError ? formatJsonParseErrorMessage(error, props.locale === 'en' ? 'en' : 'zh') : getErrorMessage(error);

    const clearParseErrorMarker = (targetModel?: monaco.editor.ITextModel | null): void => {
        parseErrorMarkerContentListener?.dispose();
        parseErrorMarkerContentListener = null;
        parseErrorMarkerDisposeListener?.dispose();
        parseErrorMarkerDisposeListener = null;
        const previousModel = parseErrorMarkerModel;
        parseErrorMarkerModel = null;
        if (typeof monacoApi?.editor?.setModelMarkers !== 'function') return;
        if (previousModel && !previousModel.isDisposed?.()) {
            monacoApi.editor.setModelMarkers(previousModel, FORMAT_PARSE_ERROR_MARKER_OWNER, []);
        }
        if (targetModel && targetModel !== previousModel && !targetModel.isDisposed?.()) {
            monacoApi.editor.setModelMarkers(targetModel, FORMAT_PARSE_ERROR_MARKER_OWNER, []);
        }
    };

    // 解析出错时在输入编辑器中跳转定位并写入单点错误标记（大文件禁用 json.worker 时仍可见）。
    const revealParseErrorInInputEditor = (error: unknown, localizedMessage?: string): void => {
        if (!(error instanceof JsonInputParseError) || !error.lineNumber) return;
        const editor = runtime.inputEditor;
        const model = editor?.getModel();
        if (!editor || !model || model.isDisposed?.()) return;
        const lineCount = typeof model.getLineCount === 'function' ? model.getLineCount() : 1;
        const lineNumber = Math.max(1, Math.min(error.lineNumber, lineCount));
        const maxCol = typeof model.getLineMaxColumn === 'function' ? model.getLineMaxColumn(lineNumber) : (error.columnNumber ?? 1);
        const column = Math.max(1, Math.min(error.columnNumber ?? 1, maxCol));
        clearParseErrorMarker();
        if (typeof monacoApi?.editor?.setModelMarkers === 'function') {
            const startColumn = column === maxCol && column > 1 ? column - 1 : column;
            const endColumn = Math.min(maxCol, Math.max(column + 1, startColumn + 1));
            monacoApi.editor.setModelMarkers(model, FORMAT_PARSE_ERROR_MARKER_OWNER, [{
                severity: monacoApi.MarkerSeverity?.Error ?? 8,
                message: localizedMessage || localizeFormatError(error),
                startLineNumber: lineNumber,
                startColumn,
                endLineNumber: lineNumber,
                endColumn,
            }]);
            parseErrorMarkerModel = model;
            parseErrorMarkerContentListener = model.onDidChangeContent?.(() => clearParseErrorMarker(model)) ?? null;
            parseErrorMarkerDisposeListener = model.onWillDispose?.(() => clearParseErrorMarker(model)) ?? null;
        }
        editor.setPosition?.({ lineNumber, column });
        editor.revealPositionInCenterIfOutsideViewport?.({ lineNumber, column });
        editor.focus?.();
    };

    // 格式化 JSON
    const formatJSON = async () => {
        if (repair.busy.value || !ensureProcessingFeatureAvailable()) return;
        let value = runtime.inputEditor?.getValue() || '';
        if (!value.trim()) { showMessageError(settingsTxt.value.msgInputJsonRequired); return; }
        const model = runtime.inputEditor?.getModel();
        const version = model?.getVersionId();
        const startTime = performance.now();
        const LARGE_FORMAT_CHAR_THRESHOLD = 8 * 1024 * 1024;
        if (value.length >= LARGE_FORMAT_CHAR_THRESHOLD) {
            cancelPendingLevelAnalysis?.();
            clearOutputFoldingInfo();
        }
        let outputIsCurrent: (() => boolean) | undefined;
        try {
            const formatPromise = repair.format(value, {
                indentSize: indentSize.value, arrayNewLine: arrayNewLine.value,
                preserveNumberLiterals: true, encodingMode: encodingMode.value,
            }, repairOnFormat.value);
            value = '';
            const result = await formatPromise;
            if (!result || runtime.inputEditor?.getModel() !== model || model?.getVersionId() !== version || isTabPageClosing.value) return;
            clearParseErrorMarker(model);
            outputType.value = 'json';
            const formattedLength = result.formatted.length;
            runtime.applyingFormatResult = true;
            try {
                if (formattedLength >= LARGE_FORMAT_CHAR_THRESHOLD && (runtime.outputEditor?.getModel()?.getValueLength() ?? 0) >= LARGE_FORMAT_CHAR_THRESHOLD) {
                    runtime.outputEditor?.setValue('');
                }
                setOutputEditorValue(result.formatted, 'json', true);
            } finally {
                runtime.applyingFormatResult = false;
                result.formatted = '';
            }
            outputIsCurrent = captureEditorSnapshot(() => runtime.outputEditor);
            recordReviewUse('format');
            if (result.comparisonId) {
                const comparisonId = result.comparisonId;
                const messageBox = await loadJsonToolMessageBox();
                if (isTabPageClosing.value || runtime.inputEditor?.getModel() !== model || model?.getVersionId() !== version || !outputIsCurrent()) return;
                void messageBox.confirm(settingsTxt.value.repairSuccessPrompt, settingsTxt.value.repairSuccessTitle, {
                    confirmButtonText: settingsTxt.value.repairViewDiff,
                    cancelButtonText: settingsTxt.value.repairSkip,
                    closeOnClickModal: false,
                    customClass: 'json-repair-success-dialog',
                    modalClass: 'json-repair-success-overlay',
                    beforeClose: (action, _instance, done) => {
                        // Keep opening the comparison in the click's user gesture, before the exit animation.
                        // If pop-ups are blocked, retain this sole Diff entry so the user can retry.
                        if (action === 'confirm' && !openRepairComparisonById(comparisonId)) return;
                        done();
                    },
                }).catch(() => {});
            } else {
                const elapsed = performance.now() - startTime;
                showMessageSuccess(currentInputLineCount.value > 300000
                    ? settingsTxt.value.msgFormatSuccessWithTime(elapsed.toFixed(0)) : settingsTxt.value.msgFormatSuccess);
            }
            if (shouldPrecomputeFoldingInfo(formattedLength)) {
                schedulePrecomputeFoldingInfo(undefined, getFoldingInfoPrecomputeDelay(formattedLength)).catch(() => {});
            } else clearOutputFoldingInfo();
        } catch (error: unknown) {
            const isAbortError = (error instanceof Error && error.name === 'AbortError')
                || (typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError');
            if (isAbortError || isTabPageClosing.value
                || runtime.inputEditor?.getModel() !== model || model?.getVersionId() !== version || outputIsCurrent?.() === false) return;
            const errorText = localizeFormatError(error);
            revealParseErrorInInputEditor(error, errorText);
            showMessageError(settingsTxt.value.msgFormatFail(errorText));
        }
    };

    // 压缩 JSON（后台 Worker 执行，避免大文件阻塞主线程，并统一保留高精度数字字面量）
    const compressJSON = async () => {
        if (repair.busy.value || !ensureProcessingFeatureAvailable()) return;
        let value = runtime.inputEditor?.getValue() || '';
        if (!value.trim()) {
            showMessageError(settingsTxt.value.msgInputJsonRequired);
            return;
        }
        const LARGE_FORMAT_CHAR_THRESHOLD = 8 * 1024 * 1024;
        if (value.length >= LARGE_FORMAT_CHAR_THRESHOLD) {
            cancelPendingLevelAnalysis?.();
            clearOutputFoldingInfo();
        }
        const model = runtime.inputEditor?.getModel();
        const version = model?.getVersionId();
        try {
            const compressPromise = repair.compress(value, {
                indentSize: indentSize.value,
                arrayNewLine: true,
                preserveNumberLiterals: true,
                encodingMode: false,
            }, false);
            value = '';
            const result = await compressPromise;
            if (!result || runtime.inputEditor?.getModel() !== model || model?.getVersionId() !== version || isTabPageClosing.value) return;
            clearParseErrorMarker(model);
            clearOutputFoldingInfo();
            outputType.value = 'json';
            try {
                if (result.formatted.length >= LARGE_FORMAT_CHAR_THRESHOLD && (runtime.outputEditor?.getModel()?.getValueLength() ?? 0) >= LARGE_FORMAT_CHAR_THRESHOLD) {
                    runtime.outputEditor?.setValue('');
                }
                setOutputEditorValue(result.formatted, 'json', true);
            } finally {
                result.formatted = '';
            }
            recordReviewUse('compress');
            showMessageSuccess(settingsTxt.value.msgCompressSuccess);
        } catch (error: unknown) {
            const isAbortError = (error instanceof Error && error.name === 'AbortError')
                || (typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError');
            if (isAbortError || isTabPageClosing.value
                || runtime.inputEditor?.getModel() !== model || model?.getVersionId() !== version) return;
            const errorText = localizeFormatError(error);
            revealParseErrorInInputEditor(error, errorText);
            showMessageError(settingsTxt.value.msgCompressFail(errorText));
        }
    };

    // 去除 JSON 转义字符（后台 Worker 执行）
    const unescapeJSON = async (recursive: boolean = recursiveUnescape.value) => {
        if (repair.busy.value || !ensureProcessingFeatureAvailable()) return;
        let value = runtime.inputEditor?.getValue() || '';
        if (!value.trim()) {
            showMessageError(settingsTxt.value.msgInputContentRequired);
            return;
        }
        const LARGE_FORMAT_CHAR_THRESHOLD = 8 * 1024 * 1024;
        if (value.length >= LARGE_FORMAT_CHAR_THRESHOLD) {
            cancelPendingLevelAnalysis?.();
            clearOutputFoldingInfo();
        }
        const model = runtime.inputEditor?.getModel();
        const version = model?.getVersionId();
        try {
            const unescapePromise = repair.unescape(value, {
                indentSize: indentSize.value,
                arrayNewLine: true,
                preserveNumberLiterals: true,
                encodingMode: false,
            }, recursive);
            value = '';
            const result = await unescapePromise;
            if (!result || runtime.inputEditor?.getModel() !== model || model?.getVersionId() !== version || isTabPageClosing.value) return;
            clearParseErrorMarker(model);
            let wrote = false;
            try {
                if (result.text.length >= LARGE_FORMAT_CHAR_THRESHOLD && (runtime.outputEditor?.getModel()?.getValueLength() ?? 0) >= LARGE_FORMAT_CHAR_THRESHOLD) {
                    runtime.outputEditor?.setValue('');
                }
                wrote = writeProcessingResultToOutput(result.text, 'json');
            } finally {
                result.text = '';
            }
            if (!wrote) return;
            recordReviewUse('unescape');

            const successMessageMap: Record<JsonUnescapeMessageKind, string> = {
                success: settingsTxt.value.msgUnescapeSuccess,
                'shallow-success': settingsTxt.value.msgUnescapeShallowSuccess,
                'double-success': settingsTxt.value.msgUnescapeDoubleSuccess,
            };

            if (result.hasInconsistentEscape) {
                showMessageWarning(settingsTxt.value.msgUnescapeInconsistentEscape);
            } else {
                showMessageSuccess(successMessageMap[result.messageKind]);
            }
        } catch (error: unknown) {
            const isAbortError = (error instanceof Error && error.name === 'AbortError')
                || (typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError');
            if (isAbortError || isTabPageClosing.value
                || runtime.inputEditor?.getModel() !== model || model?.getVersionId() !== version) return;

            const code = (error as { code?: unknown })?.code;
            const hasInconsistentEscape = Boolean((error as { hasInconsistentEscape?: unknown })?.hasInconsistentEscape);
            if (code === 'illegal-escape' || code === 'invalid-json') {
                clearOutputFoldingInfo();
                outputType.value = 'json';
                setOutputEditorValue('', 'json', true);
                if (code === 'illegal-escape') {
                    showMessageError(settingsTxt.value.msgUnescapeIllegalRejected);
                } else {
                    revealParseErrorInInputEditor(error, localizeFormatError(error));
                    showMessageError(settingsTxt.value.msgUnescapeInvalidJsonRejected);
                }
                if (hasInconsistentEscape) {
                    showMessageWarning(settingsTxt.value.msgUnescapeInconsistentEscape);
                }
                return;
            }
            showMessageError(settingsTxt.value.msgUnescapeFail(getErrorMessage(error)));
        }
    };

    // 压缩并转义功能（后台 Worker 执行）
    const compressAndEscapeJSON = async () => {
        if (repair.busy.value || !ensureProcessingFeatureAvailable()) return;
        let value = runtime.inputEditor?.getValue() || '';
        if (!value.trim()) {
            showMessageError(settingsTxt.value.msgInputJsonRequired);
            return;
        }
        const LARGE_FORMAT_CHAR_THRESHOLD = 8 * 1024 * 1024;
        if (value.length >= LARGE_FORMAT_CHAR_THRESHOLD) {
            cancelPendingLevelAnalysis?.();
            clearOutputFoldingInfo();
        }
        const model = runtime.inputEditor?.getModel();
        const version = model?.getVersionId();
        try {
            const escapePromise = repair.compress(value, {
                indentSize: indentSize.value,
                arrayNewLine: true,
                preserveNumberLiterals: true,
                encodingMode: false,
            }, true);
            value = '';
            const result = await escapePromise;
            if (!result || runtime.inputEditor?.getModel() !== model || model?.getVersionId() !== version || isTabPageClosing.value) return;
            clearParseErrorMarker(model);
            clearOutputFoldingInfo();
            outputType.value = 'json';
            try {
                if (result.formatted.length >= LARGE_FORMAT_CHAR_THRESHOLD && (runtime.outputEditor?.getModel()?.getValueLength() ?? 0) >= LARGE_FORMAT_CHAR_THRESHOLD) {
                    runtime.outputEditor?.setValue('');
                }
                setOutputEditorValue(result.formatted, 'json', true);
            } finally {
                result.formatted = '';
            }
            recordReviewUse('escape');
            showMessageSuccess(settingsTxt.value.msgEscapeSuccess);
        } catch (error: unknown) {
            const isAbortError = (error instanceof Error && error.name === 'AbortError')
                || (typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError');
            if (isAbortError || isTabPageClosing.value
                || runtime.inputEditor?.getModel() !== model || model?.getVersionId() !== version) return;
            if ((error as { code?: unknown })?.code === 'illegal-escape') {
                showMessageError(settingsTxt.value.msgEscapeIllegalRejected);
                return;
            }
            const errorText = localizeFormatError(error);
            revealParseErrorInInputEditor(error, errorText);
            showMessageError(settingsTxt.value.msgEscapeFail(errorText));
        }
    };

    // 收缩只改变编辑器折叠状态；已有 JSON 预览时不重新格式化，避免改变简单数组单行等展示结构。
    const prepareJsonOutputForFolding = async (): Promise<boolean> => {
        if (!runtime.outputEditor) {
            showMessageError(settingsTxt.value.msgEditorNotInit);
            return false;
        }

        const outputModel = runtime.outputEditor.getModel();
        if (outputType.value === 'json' && outputModel && !outputModel.isDisposed()) {
            // Folding an unchanged preview must not flatten its full piece tree on every click.
            for (let line = 1; line <= outputModel.getLineCount(); line++) {
                if (!outputModel.getLineContent(line).trim()) continue;
                updateOutputEditorConfig('json', true, undefined, { skipTokenization: true, skipRefreshFoldableLevel: true });
                return true;
            }
        }

        let value = runtime.inputEditor?.getValue() || '';
        if (!value.trim()) {
            showMessageError(settingsTxt.value.msgInputJsonRequired);
            selectedLevel.value = 1;
            return false;
        }

        let formatted = '';
        if (typeof repair?.format === 'function') {
            if (repair.busy.value) return false;
            const LARGE_FORMAT_CHAR_THRESHOLD = 8 * 1024 * 1024;
            if (value.length >= LARGE_FORMAT_CHAR_THRESHOLD) {
                cancelPendingLevelAnalysis?.();
                clearOutputFoldingInfo();
            }
            const inputModel = runtime.inputEditor?.getModel();
            const inputVersion = inputModel?.getVersionId();
            try {
                const formatPromise = repair.format(value, {
                    indentSize: indentSize.value,
                    arrayNewLine: arrayNewLine.value,
                    preserveNumberLiterals: true,
                    encodingMode: encodingMode.value,
                }, false);
                value = '';
                const result = await formatPromise;
                if (!result || runtime.inputEditor?.getModel() !== inputModel || inputModel?.getVersionId() !== inputVersion || isTabPageClosing.value || !runtime.outputEditor) {
                    if (result) result.formatted = '';
                    return false;
                }
                formatted = result.formatted;
                result.formatted = '';
            } catch (error: unknown) {
                value = '';
                const isAbortError = (error instanceof Error && error.name === 'AbortError')
                    || (typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError');
                if (isAbortError || isTabPageClosing.value
                    || runtime.inputEditor?.getModel() !== inputModel || inputModel?.getVersionId() !== inputVersion) return false;
                showMessageError(settingsTxt.value.msgInvalidJson);
                return false;
            }
        } else {
            try {
                formatted = jsonEngine.formatText(value);
                value = '';
            } catch {
                value = '';
                showMessageError(settingsTxt.value.msgInvalidJson);
                return false;
            }
        }

        clearOutputFoldingInfo();
        outputType.value = 'json';
        try {
            setOutputEditorValue(formatted, 'json', true);
        } finally {
            formatted = '';
        }
        return true;
    };

    // Fold timers belong to this workbench; never keep disposed editors alive.
    const foldRequestGuard = createLatestOperationGuard();
    const foldTimers = new Set<ReturnType<typeof setTimeout>>();
    const scheduleFoldTask = (callback: () => void, delay: number) => {
        const timer = setTimeout(() => { foldTimers.delete(timer); callback(); }, delay);
        foldTimers.add(timer);
    };
    onBeforeUnmount(() => {
        clearParseErrorMarker();
        foldRequestGuard.cancel();
        runtime.isFoldOperationLocked = false;
        foldTimers.forEach(timer => clearTimeout(timer));
        foldTimers.clear();
    });

    // 处理层级收缩
    const handleLevelAction = () => {
        // 检查是否有正在进行的折叠操作，如果有则直接拒绝新请求
        if (runtime.isFoldOperationLocked) {
            showMessageWarning(settingsTxt.value.msgCollapseBusy);
            return;
        }

        runtime.isFoldOperationLocked = true;
        try {
            const targetLevel = selectedLevel.value;
            const isCurrentRequest = foldRequestGuard.begin(
                () => !isTabPageClosing.value && selectedLevel.value === targetLevel,
            );
            const activeSequence = foldRequestGuard.getSequence();

            const performFold = async () => {
                try {
                    if (!isCurrentRequest()) return;
                    const prepared = await prepareJsonOutputForFolding();
                    if (!prepared || !runtime.outputEditor || !isCurrentRequest()) return;
                    const targetEditor = runtime.outputEditor;
                    const outputIsCurrent = captureEditorSnapshot(() => runtime.outputEditor);
                    const isCurrent = () => isCurrentRequest() && outputIsCurrent();
                    const resolvedMaxFoldableLevel = await resolveMaxFoldableLevel(targetEditor);
                    if (!isCurrent()) return;
                    maxFoldableLevel.value = resolvedMaxFoldableLevel;
                    if (resolvedMaxFoldableLevel !== null && resolvedMaxFoldableLevel > 0 && selectedLevel.value > resolvedMaxFoldableLevel) {
                        showMessageWarning(settingsTxt.value.msgCollapseMaxLevel(resolvedMaxFoldableLevel));
                        return;
                    }

                    // 仅当“第一个目标层级区域”不在当前可视区时，自动滚动过去，
                    // 避免出现“收缩发生在很靠后位置但视图仍停留在顶部”的体验问题。
                    const getVisibleLineRange = (): { start: number; end: number } | null => {
                        try {
                            const visibleRanges = targetEditor.getVisibleRanges();
                            if (!visibleRanges || visibleRanges.length === 0) return null;
                            let minLine = Infinity;
                            let maxLine = 0;
                            visibleRanges.forEach((r) => {
                                minLine = Math.min(minLine, r.startLineNumber);
                                maxLine = Math.max(maxLine, r.endLineNumber);
                            });
                            if (minLine === Infinity || maxLine === 0) return null;
                            return { start: minLine, end: maxLine };
                        } catch {
                            return null;
                        }
                    };

                    const beforeFoldVisible = getVisibleLineRange();
                    const foldResult = await foldByIndentation();
                    if (!isCurrent()) return;
                    if (foldResult.targetRegionCount === 0) {
                        const fallbackMaxLevel = maxFoldableLevel.value && maxFoldableLevel.value > 0 ? maxFoldableLevel.value : null;
                        showMessageWarning(settingsTxt.value.msgCollapseNoRegion(selectedLevel.value, fallbackMaxLevel));
                        return;
                    }
                    showMessageSuccess(settingsTxt.value.msgCollapseSuccess(selectedLevel.value));

                    // 折叠完成后定位到首个目标层级并预计算摘要；precompute 完成后内部会自动触发一次展示刷新。
                    scheduleFoldTask(() => {
                        if (!isCurrent()) return;
                        try {
                            const revealLine = foldResult.firstTargetLevelLine ?? foldResult.firstCollapsedLine;
                            if (revealLine && beforeFoldVisible) {
                                const line = revealLine;
                                const isOutside = line < beforeFoldVisible.start || line > beforeFoldVisible.end;
                                if (isOutside) {
                                    // Monaco 新版本支持 revealLineInCenterIfOutsideViewport，这里做兼容兜底
                                    const editorWithOptionalReveal = targetEditor as typeof targetEditor & {
                                        revealLineInCenterIfOutsideViewport?: (lineNumber: number) => void;
                                    };
                                    if (typeof editorWithOptionalReveal.revealLineInCenterIfOutsideViewport === 'function') {
                                        editorWithOptionalReveal.revealLineInCenterIfOutsideViewport(line);
                                    } else {
                                        targetEditor.revealLineInCenter(line);
                                    }
                                }
                            }

                            // 先重新建立折叠范围缓存，再触发 n keys / n items 刷新，避免从非 JSON 输出收缩时无统计信息。
                            if (!shouldPrecomputeFoldingInfo(targetEditor.getModel()?.getValueLength() ?? 0)) {
                                clearOutputFoldingInfo();
                                return;
                            }

                            precomputeFoldingInfo().catch(() => {});
                        } catch (e) {}
                    }, 150);
                } catch (error: unknown) {
                    if (isCurrentRequest()) showMessageError(settingsTxt.value.msgCollapseFail(getErrorMessage(error)));
                } finally {
                    // A stale task must never unlock a newer operation.
                    if (activeSequence === foldRequestGuard.getSequence()) runtime.isFoldOperationLocked = false;
                }
            };

            scheduleFoldTask(() => {
                void performFold();
            }, 100);
        } catch (error: unknown) {
            runtime.isFoldOperationLocked = false;
            showMessageError(settingsTxt.value.msgCollapseFail(getErrorMessage(error)));
        }
    };


    // 打开数据脱敏对话框
    const openDataMaskingDialog = () => {
        if (!ensureProcessingFeatureAvailable()) return;
        // 检查输入编辑器是否有内容
        if (!runtime.inputEditor) {
            showMessageWarning(settingsTxt.value.msgEditorNotInit);
            return;
        }

        const jsonData = runtime.inputEditor.getValue();
        if (!jsonData || !jsonData.trim()) {
            showMessageError(settingsTxt.value.msgInputJsonRequired);
            return;
        }

        // 验证 JSON / JSON5 格式
        try {
            JSON.parse(jsonData);
        } catch {
            try {
                preprocessJSON(jsonData);
            } catch {
                showMessageError(settingsTxt.value.msgMaskingInvalidJson);
                return;
            }
        }

        dataMaskingDialogVisible.value = true;
    };

    // 处理数据脱敏应用：输出到预览区；脱敏字段大于 0 时提示是否查看脱敏前后 Diff
    const maskingApplyGuard = createLatestOperationGuard();
    const handleDataMaskingApply = async (maskedJson: string, meta?: DataMaskingApplyMeta) => {
        if (!ensureProcessingFeatureAvailable()) return;
        const inputIsCurrent = captureEditorSnapshot(() => runtime.inputEditor);
        const maskedCount = meta?.maskedCount ?? 0;
        const originalJson = meta?.originalJson ?? '';
        const isNotClosingCurrent = maskingApplyGuard.begin(() => !isTabPageClosing.value);
        try {
            if (!writeProcessingResultToOutput(maskedJson, 'json')) return;
            const outputIsCurrent = captureEditorSnapshot(() => runtime.outputEditor);

            if (maskedCount <= 0) {
                showMessageSuccess(settingsTxt.value.msgMaskingSuccess(0));
                return;
            }

            const isCurrent = () => isNotClosingCurrent() && inputIsCurrent() && outputIsCurrent();

            let comparisonId = '';
            let messageBox: Awaited<ReturnType<typeof loadJsonToolMessageBox>>;
            try {
                const [{ saveMaskingSnapshot }, loadedMessageBox] = await Promise.all([
                    import('../utils/masking/maskingSnapshots'),
                    loadJsonToolMessageBox(),
                ]);
                if (!isCurrent()) return;
                comparisonId = await saveMaskingSnapshot(originalJson, maskedJson);
                messageBox = loadedMessageBox;
            } catch {
                if (isCurrent()) showMessageSuccess(settingsTxt.value.msgMaskingSuccess(maskedCount));
                return;
            }

            if (!isCurrent()) return;
            void messageBox.confirm(
                settingsTxt.value.maskingSuccessPrompt(maskedCount),
                settingsTxt.value.maskingSuccessTitle,
                {
                    confirmButtonText: settingsTxt.value.maskingViewDiff,
                    cancelButtonText: settingsTxt.value.maskingSkip,
                    closeOnClickModal: false,
                    customClass: 'json-repair-success-dialog',
                    modalClass: 'json-repair-success-overlay',
                    beforeClose: (action, _instance, done) => {
                        // Keep opening the comparison in the click's user gesture, before the exit animation.
                        // If pop-ups are blocked, retain this sole Diff entry so the user can retry.
                        if (action === 'confirm' && !openMaskingComparisonById(comparisonId)) return;
                        done();
                    },
                },
            ).catch(() => {});
        } catch (error: unknown) {
            if (isNotClosingCurrent()) {
                showMessageError(settingsTxt.value.msgMaskingApplyFail(getErrorMessage(error, settingsTxt.value.msgUnknownError)));
            }
        }
    };

    // 获取输入编辑器内容
    const getInputEditorValue = (): string => {
        if (!runtime.inputEditor) return '';
        return runtime.inputEditor.getValue();
    };

    const {
        handleArchiveNameConfirm,
        handleArchiveNameCancel,
        handleSaveArchive,
        handleArchiveCommand,
        handleRenameActiveArchive,
        handleRefreshActiveArchive,
        handleDeleteActiveArchive,
    } = useWorkbenchArchiveActions({
        core: deps.core,
        document: deps.document,
        dialogs: deps.dialogs,
        engine: deps.engine,
        archives: deps.archives,
        editors: deps.editors,
    });


    // 处理高级功能命令
    const handleAdvancedCommand = async (command: string) => {
        if (command === 'sort' && !ensureProcessingFeatureAvailable()) return;
        switch (command) {
            case 'sort':
                await applySort();
                break;
            case 'collapse':
                if (maxLevel.value > 0) {
                    handleLevelAction();
                }
                break;
        }
    };

    const {
        inputFilePicker,
        openInputFilePicker,
        handleFileUpload,
        handleInputDragEnter,
        handleInputDragOver,
        handleInputDragLeave,
        handleInputFileDrop,
    } = useWorkbenchFileImport({
        core: deps.core,
        document: deps.document,
        engine: deps.engine,
        editors: deps.editors,
    });

    // 清空输入
    const clearInput = (showToast: boolean = true) => {
        try {
            clearParseErrorMarker();
            maxLevel.value = 0;
            selectedLevel.value = 0;

            if (runtime.inputEditor) {
                const model = runtime.inputEditor.getModel();
                if (model) {
                    clearEditorContent(runtime.inputEditor, 'clear-input');

                    // 延迟后再设置回JSON语言
                    scheduleFoldTask(() => {
                        if (model && !model.isDisposed()) {
                            updateInputEditorConfig('json');
                        }
                    }, 100);
                }
            }

            if (runtime.outputEditor) {
                clearOutputFoldingInfo();
                setOutputEditorValue('', 'json', true);
            }

            outputType.value = 'json';
            if (showToast) {
                showMessageSuccess(settingsTxt.value.msgClearedContent);
            }
        } catch {
            showMessageError(settingsTxt.value.msgClearFail);
        }
    };

    // 复制输出
    const copyOutput = async () => {
        try {
            const value = runtime.outputEditor?.getValue() || '';
            if (!value) {
                showMessageWarning(settingsTxt.value.msgNoCopyContent);
                return;
            }

            try {
                await navigator.clipboard.writeText(value);
                showMessageSuccess(settingsTxt.value.msgCopySuccess);
            } catch (err) {
                showMessageError(settingsTxt.value.msgCopyFailManual);

                // 自动选择内容以方便用户复制
                runtime.outputEditor?.focus();
                runtime.outputEditor?.getModel()?.getFullModelRange();
                runtime.outputEditor?.setSelection(runtime.outputEditor.getModel()?.getFullModelRange() || new monacoApi.Range(0, 0, 0, 0));
            }
        } catch {
            showMessageError(settingsTxt.value.msgCopyFailManual);
        }
    };

    // 计算字符串的 SHA-256 哈希值

    // 下载内容
    const downloadOutput = async () => {
        const downloadType = outputType.value;
        const content = runtime.outputEditor?.getValue();
        if (!content) {
            showMessageWarning(settingsTxt.value.msgNoDownloadContent);
            return;
        }

        try {
            // 计算内容的哈希值，使用前32个字符（128位，冲突概率极低）
            const fullHash = await calculateHash(content);
            const hash = fullHash.substring(0, 32);

            // 根据输出类型决定文件扩展名和 MIME 类型
            const fileExtensionMap: Record<JsonToolOutputType, string> = {
                json: '.json',
                yaml: '.yaml',
                toml: '.toml',
                xml: '.xml',
                go: '.go',
                typescript: '.ts',
                java: '.java',
                python: '.py',
                cpp: '.hpp',
                text: '.txt',
            };
            const fileExtension = fileExtensionMap[downloadType];

            const mimeTypeMap: Record<JsonToolOutputType, string> = {
                json: 'application/json',
                yaml: 'text/yaml',
                toml: 'text/plain',
                xml: 'application/xml',
                go: 'text/plain',
                typescript: 'text/typescript',
                java: 'text/x-java-source',
                python: 'text/x-python',
                cpp: 'text/x-c++hdr',
                text: 'text/plain',
            };
            const mimeType = mimeTypeMap[downloadType];

            // 创建 Blob 对象
            const blob = new Blob([content], { type: mimeType });
            const url = URL.createObjectURL(blob);

            // 创建下载链接
            const link = document.createElement('a');
            link.href = url;
            // 生成文件名：哈希值（32字符）.扩展名
            link.download = `${hash}${fileExtension}`;
            document.body.appendChild(link);
            link.click();

            // 清理
            document.body.removeChild(link);
            URL.revokeObjectURL(url);

            showMessageSuccess(settingsTxt.value.msgDownloadSuccess);
        } catch (error: unknown) {
            showMessageError(settingsTxt.value.msgDownloadFailWithErr(getErrorMessage(error, settingsTxt.value.msgUnknownError)));
        }
    };

    const cancelPendingFold = () => {
        foldRequestGuard.cancel();
        runtime.isFoldOperationLocked = false;
    };

    return {
        handleConvert,
        formatJSON,
        compressJSON,
        unescapeJSON,
        compressAndEscapeJSON,
        handleLevelAction,
        cancelPendingFold,
        openDataMaskingDialog,
        handleDataMaskingApply,
        getInputEditorValue,
        handleArchiveNameConfirm,
        handleArchiveNameCancel,
        handleSaveArchive,
        handleArchiveCommand,
        handleRenameActiveArchive,
        handleRefreshActiveArchive,
        handleDeleteActiveArchive,
        handleAdvancedCommand,
        inputFilePicker,
        openInputFilePicker,
        handleFileUpload,
        handleInputDragEnter,
        handleInputDragOver,
        handleInputDragLeave,
        handleInputFileDrop,
        clearInput,
        copyOutput,
        downloadOutput,
    };
}
