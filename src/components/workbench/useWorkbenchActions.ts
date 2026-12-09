import type { ComputedRef, Ref } from 'vue';
import { ref, onBeforeUnmount } from 'vue';
import { showMessageError, showMessageSuccess, showMessageWarning } from '@/utils/jsonToolMessage';
import { loadJsonToolMessageBox } from '../utils/loadJsonToolMessageBox';
import { createRetryableModuleLoader } from '../utils/jsonToolLoadController';
import { monacoApi, clearEditorContent } from '../utils/monaco/monacoRuntime';
import { MAX_ARCHIVE_COUNT, type JsonArchive } from '../composables/useJsonArchives';
import { getDefaultFoldLevel } from '../composables/useJsonFoldingLevels';
import { calculateByteSize, calculateHash } from '../utils/byteUtils';
import { normalizeArchiveName } from '../utils/common';
import { MAX_SINGLE_ARCHIVE_SIZE } from '../utils/storage/idb';
import { prepareHighPrecisionConversion } from '../utils/jsonEngine';
import { calculateMaxLevel, detectIllegalEscapes } from '../utils/sort/jsonStructure';
import type { JsonUnescapeMessageKind } from '../utils/convert/jsonUnescape';
import { captureEditorSnapshot } from '../utils/monaco/editorSnapshot';
import { type JsonToolOutputType } from '../utils/jsonToolLocaleTransition';
import type { useJsonEngine } from '../composables/useJsonEngine';
import type { useJsonRepair } from '../composables/useJsonRepair';
import type { useMonacoLanguageRegistry } from '../composables/useMonacoLanguageRegistry';
import type { JsonParseResult } from '../utils/jsonEngine';
import type { SettingsTxt } from '../utils/i18n';
import type { ReviewUsageKind } from '../../extension/reviewClient';
import type { WorkbenchRuntimeState } from './context';
import type { useWorkbenchEditors } from './useWorkbenchEditors';

type EditorsApi = ReturnType<typeof useWorkbenchEditors>;

export interface DataMaskingApplyMeta {
    originalJson: string;
    maskedCount: number;
}

export interface UseWorkbenchActionsDeps {
    runtime: WorkbenchRuntimeState;
    settingsTxt: ComputedRef<SettingsTxt>;
    appendErrorDetail: (base: string, detail?: string) => string;
    isTabPageClosing: Ref<boolean>;
    jsonEngine: ReturnType<typeof useJsonEngine>;
    preprocessJSON: (input: string, options?: { preserveNumberLiterals?: boolean; encodingMode?: boolean }) => JsonParseResult;
    repair: ReturnType<typeof useJsonRepair>;
    outputType: Ref<JsonToolOutputType>;
    indentSize: Ref<number>;
    arrayNewLine: Ref<boolean>;
    repairOnFormat: Ref<boolean>;
    preserveNumberLiterals: { readonly value: boolean };
    recursiveUnescape: Ref<boolean>;
    encodingMode: Ref<boolean>;
    maxLevel: Ref<number>;
    maxFoldableLevel: Ref<number | null>;
    selectedLevel: Ref<number>;
    currentInputLineCount: Ref<number>;
    loadMonacoLanguageContribution: ReturnType<typeof useMonacoLanguageRegistry>['loadMonacoLanguageContribution'];
    MAX_FILE_SIZE: number;
    dataMaskingDialogVisible: Ref<boolean>;
    archiveNameDialogVisible: Ref<boolean>;
    archiveNameDialogTitle: Ref<string>;
    archiveNameDialogInputValue: Ref<string>;
    archiveNameDialogPlaceholder: Ref<string>;
    archiveNameDialogExcludeId: Ref<string | undefined>;
    archiveNameDialogCallback: Ref<((name: string) => Promise<void> | void) | null>;
    isInputDragActive: Ref<boolean>;
    inputDragEnterDepth: Ref<number>;
    archives: Ref<JsonArchive[]>;
    activeArchiveId: Ref<string | null>;
    dragEnabledArchiveId: Ref<string | null>;
    saveArchives: (onlyWhenLoaded?: boolean) => Promise<boolean>;
    getArchivesTotalSizeInfo: () => string;
    ensureProcessingFeatureAvailable: EditorsApi['ensureProcessingFeatureAvailable'];
    ensureCollapseFeatureAvailable: EditorsApi['ensureCollapseFeatureAvailable'];
    setInputEditorValue: EditorsApi['setInputEditorValue'];
    setOutputEditorValue: EditorsApi['setOutputEditorValue'];
    writeProcessingResultToOutput: EditorsApi['writeProcessingResultToOutput'];
    updateModelDisplayOptions: EditorsApi['updateModelDisplayOptions'];
    updateEditorDisplayIndentOptions: EditorsApi['updateEditorDisplayIndentOptions'];
    updateInputEditorConfig: EditorsApi['updateInputEditorConfig'];
    updateOutputEditorConfig: EditorsApi['updateOutputEditorConfig'];
    updateEditorHeight: EditorsApi['updateEditorHeight'];
    refreshEditorStatus: EditorsApi['refreshEditorStatus'];
    outputEditorStatus: Ref<string>;
    clearOutputFoldingInfo: EditorsApi['clearOutputFoldingInfo'];
    cancelPendingLevelAnalysis?: EditorsApi['cancelPendingLevelAnalysis'];
    shouldPrecomputeFoldingInfo: EditorsApi['shouldPrecomputeFoldingInfo'];
    schedulePrecomputeFoldingInfo: EditorsApi['schedulePrecomputeFoldingInfo'];
    getFoldingInfoPrecomputeDelay: EditorsApi['getFoldingInfoPrecomputeDelay'];
    resolveMaxFoldableLevel: EditorsApi['resolveMaxFoldableLevel'];
    foldByIndentation: EditorsApi['foldByIndentation'];
    precomputeFoldingInfo: EditorsApi['precomputeFoldingInfo'];
    openRepairComparisonById: (comparisonId: string) => boolean;
    openMaskingComparisonById: (comparisonId: string) => boolean;
    applySort: () => Promise<void>;
    reviewConversionBusy: Ref<number>;
    recordReviewUse: (kind: ReviewUsageKind) => void;
}

export function useWorkbenchActions(deps: UseWorkbenchActionsDeps) {
    const {
        runtime,
        settingsTxt,
        appendErrorDetail,
        isTabPageClosing,
        jsonEngine,
        preprocessJSON,
        repair,
        outputType,
        indentSize,
        arrayNewLine,
        repairOnFormat,
        preserveNumberLiterals,
        recursiveUnescape,
        encodingMode,
        maxLevel,
        maxFoldableLevel,
        selectedLevel,
        currentInputLineCount,
        loadMonacoLanguageContribution,
        MAX_FILE_SIZE,
        dataMaskingDialogVisible,
        archiveNameDialogVisible,
        archiveNameDialogTitle,
        archiveNameDialogInputValue,
        archiveNameDialogPlaceholder,
        archiveNameDialogExcludeId,
        archiveNameDialogCallback,
        isInputDragActive,
        inputDragEnterDepth,
        archives,
        activeArchiveId,
        dragEnabledArchiveId,
        saveArchives,
        getArchivesTotalSizeInfo,
        ensureProcessingFeatureAvailable,
        ensureCollapseFeatureAvailable,
        setInputEditorValue,
        setOutputEditorValue,
        writeProcessingResultToOutput,
        updateModelDisplayOptions,
        updateEditorDisplayIndentOptions,
        updateInputEditorConfig,
        updateOutputEditorConfig,
        updateEditorHeight,
        refreshEditorStatus,
        outputEditorStatus,
        clearOutputFoldingInfo,
        cancelPendingLevelAnalysis,
        shouldPrecomputeFoldingInfo,
        schedulePrecomputeFoldingInfo,
        getFoldingInfoPrecomputeDelay,
        resolveMaxFoldableLevel,
        foldByIndentation,
        precomputeFoldingInfo,
        openRepairComparisonById,
        openMaskingComparisonById,
        applySort,
        reviewConversionBusy,
        recordReviewUse,
    } = deps;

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

let conversionSequence = 0;
const handleConvert = async (command: string) => {
    if (!ensureProcessingFeatureAvailable()) return;
    const sequence = ++conversionSequence;
    const inputIsCurrent = captureEditorSnapshot(() => runtime.inputEditor);
    const outputIsCurrent = captureEditorSnapshot(() => runtime.outputEditor);
    const isCurrent = () => !isTabPageClosing.value && sequence === conversionSequence && !repair.busy.value && inputIsCurrent() && outputIsCurrent();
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
    } catch (error: any) {
        if (isCurrent()) showMessageError(settingsTxt.value.msgConvertFail(localizeConvertError(error)));
    } finally {
        reviewConversionBusy.value--;
    }
};


// 兼容性函数
const stringifyJsonValueForCurrentSettings = (
    data: any,
    indentSize: number,
    options?: { preserveNumberLiterals?: boolean; encodingMode?: boolean },
): string => {
    return jsonEngine.stringify(data, new Map<string, string>(), {
        indentSize,
        ...options,
    });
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
        outputType.value = 'json';
        runtime.applyingFormatResult = true;
        try {
            if (result.formatted.length >= LARGE_FORMAT_CHAR_THRESHOLD && (runtime.outputEditor?.getModel()?.getValueLength() ?? 0) >= LARGE_FORMAT_CHAR_THRESHOLD) {
                runtime.outputEditor?.setValue('');
            }
            setOutputEditorValue(result.formatted, 'json', true);
        } finally { runtime.applyingFormatResult = false; }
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
        if (shouldPrecomputeFoldingInfo(result.formatted.length)) {
            schedulePrecomputeFoldingInfo(undefined, getFoldingInfoPrecomputeDelay(result.formatted.length)).catch(() => {});
        } else clearOutputFoldingInfo();
    } catch (error: any) {
        if (error?.name === 'AbortError' || isTabPageClosing.value
            || runtime.inputEditor?.getModel() !== model || model?.getVersionId() !== version || outputIsCurrent?.() === false) return;
        showMessageError(settingsTxt.value.msgFormatFail(error.message));
    }
};

// 压缩 JSON
const compressJSON = () => {
    if (!ensureProcessingFeatureAvailable()) return;
    try {
        outputType.value = 'json';
        const value = runtime.inputEditor?.getValue() || '';
        if (!value.trim()) {
            showMessageError(settingsTxt.value.msgInputJsonRequired);
            return;
        }

        let compressed = '';
        try {
            compressed = jsonEngine.compressInput(value, {
                preserveNumberLiterals: preserveNumberLiterals.value,
                encodingMode: false,
            }).formatted;
        } catch (error) {
            showMessageError(settingsTxt.value.msgInvalidJson);
            return;
        }
        setOutputEditorValue(compressed, 'json', true);

        recordReviewUse('compress');
        showMessageSuccess(settingsTxt.value.msgCompressSuccess);
    } catch (error: any) {
        showMessageError(settingsTxt.value.msgCompressFail(error.message));
    }
};

const loadJsonUnescapeModule = createRetryableModuleLoader(() => import('../utils/convert/jsonUnescape'));

// 去除JSON转义字符
let unescapeSequence = 0;
const unescapeJSON = async (recursive: boolean = true) => {
    if (!ensureProcessingFeatureAvailable()) return;
    const sequence = ++unescapeSequence;
    const isInputCurrent = captureEditorSnapshot(() => runtime.inputEditor);
    const isOutputCurrent = captureEditorSnapshot(() => runtime.outputEditor);

    try {
        const value = runtime.inputEditor?.getValue() || '';
        if (!value.trim()) {
            showMessageError(settingsTxt.value.msgInputContentRequired);
            return;
        }

        const { unescapeJsonText } = await loadJsonUnescapeModule();
        if (isTabPageClosing.value || sequence !== unescapeSequence || !isInputCurrent() || !isOutputCurrent() || !ensureProcessingFeatureAvailable()) {
            return;
        }

        outputType.value = 'json';

        const result = unescapeJsonText(value, {
            recursive,
            indentSize: indentSize.value,
            arrayNewLine: arrayNewLine.value,
            preserveNumberLiterals: true,
        });

        if (!result.ok) {
            setOutputEditorValue('', 'json', true);
            if (result.code === 'illegal-escape') {
                showMessageError(settingsTxt.value.msgUnescapeIllegalRejected);
            } else {
                showMessageError(settingsTxt.value.msgUnescapeInvalidJsonRejected);
            }
            if (result.hasInconsistentEscape) {
                showMessageWarning(settingsTxt.value.msgUnescapeInconsistentEscape);
            }
            return;
        }

        if (!writeProcessingResultToOutput(result.text, 'json')) return;
        if (result.messageKind !== 'not-detected') recordReviewUse('unescape');

        const successMessageMap: Record<JsonUnescapeMessageKind, string> = {
            success: settingsTxt.value.msgUnescapeSuccess,
            'shallow-success': settingsTxt.value.msgUnescapeShallowSuccess,
            'double-success': settingsTxt.value.msgUnescapeDoubleSuccess,
            'not-detected': settingsTxt.value.msgUnescapeNotDetected,
        };

        if (result.hasInconsistentEscape) {
            showMessageWarning(settingsTxt.value.msgUnescapeInconsistentEscape);
        } else if (result.messageKind === 'not-detected') {
            showMessageWarning(successMessageMap[result.messageKind]);
        } else {
            showMessageSuccess(successMessageMap[result.messageKind]);
        }
    } catch (error: any) {
        showMessageError(settingsTxt.value.msgUnescapeFail(error.message));
    }
};

// 压缩并转义功能
const compressAndEscapeJSON = () => {
    if (!ensureProcessingFeatureAvailable()) return;
    try {
        const value = runtime.inputEditor?.getValue() || '';
        if (!value.trim()) {
            showMessageError(settingsTxt.value.msgInputJsonRequired);
            return;
        }
        outputType.value = 'json';

        // 检测非法转义序列
        const illegalCheck = detectIllegalEscapes(value);
        if (illegalCheck.hasIllegal) {
            // 对于包含非法编码的情况，直接拒绝处理
            showMessageError(settingsTxt.value.msgEscapeIllegalRejected);
            return;
        }

        let compressed = '';
        try {
            compressed = jsonEngine.compressInput(value, {
                preserveNumberLiterals: true,
                encodingMode: false,
            }).formatted;
        } catch (error) {
            showMessageError(settingsTxt.value.msgInvalidJson);
            return;
        }

        // 直接用 JSON.stringify 包裹成字符串
        const escapedString = JSON.stringify(compressed);
        setOutputEditorValue(escapedString, 'json', true);

        recordReviewUse('escape');
        showMessageSuccess(settingsTxt.value.msgEscapeSuccess);
    } catch (error: any) {
        showMessageError(settingsTxt.value.msgEscapeFail(error.message));
    }
};

// 收缩只改变编辑器折叠状态；已有 JSON 预览时不重新格式化，避免改变简单数组单行等展示结构。
const prepareJsonOutputForFolding = (): boolean => {
    if (!runtime.outputEditor) {
        showMessageError(settingsTxt.value.msgEditorNotInit);
        return false;
    }

    const outputModel = runtime.outputEditor.getModel();
    if (outputType.value === 'json' && outputModel && !outputModel.isDisposed()) {
        // Folding an unchanged preview must not flatten its full piece tree on every click.
        for (let line = 1; line <= outputModel.getLineCount(); line++) {
            if (!outputModel.getLineContent(line).trim()) continue;
            updateOutputEditorConfig('json', true);
            return true;
        }
    }

    const value = runtime.inputEditor?.getValue() || '';
    if (!value.trim()) {
        showMessageError(settingsTxt.value.msgInputJsonRequired);
        selectedLevel.value = 1;
        return false;
    }

    let formatted = '';
    try {
        formatted = jsonEngine.formatInput(value).formatted;
    } catch {
        showMessageError(settingsTxt.value.msgInvalidJson);
        return false;
    }

    clearOutputFoldingInfo();
    outputType.value = 'json';
    setOutputEditorValue(formatted, 'json', true);
    return true;
};

// Fold timers belong to this workbench; never keep disposed editors alive.
let foldRequestSequence = 0;
const foldTimers = new Set<ReturnType<typeof setTimeout>>();
const scheduleFoldTask = (callback: () => void, delay: number) => {
    const timer = setTimeout(() => { foldTimers.delete(timer); callback(); }, delay);
    foldTimers.add(timer);
};
onBeforeUnmount(() => {
    foldRequestSequence++;
    runtime.isFoldOperationLocked = false;
    foldTimers.forEach(timer => clearTimeout(timer));
    foldTimers.clear();
});

// 处理层级收缩
const handleLevelAction = () => {
    if (!ensureCollapseFeatureAvailable()) return;
    // 检查是否有正在进行的折叠操作，如果有则直接拒绝新请求
    if (runtime.isFoldOperationLocked) {
        showMessageWarning(settingsTxt.value.msgCollapseBusy);
        return;
    }

    runtime.isFoldOperationLocked = true;
    try {
        if (!prepareJsonOutputForFolding() || !runtime.outputEditor) { runtime.isFoldOperationLocked = false; return; }
        const sequence = ++foldRequestSequence;
        const targetEditor = runtime.outputEditor;
        const targetLevel = selectedLevel.value;
        const outputIsCurrent = captureEditorSnapshot(() => runtime.outputEditor);
        const isCurrent = () => !isTabPageClosing.value && sequence === foldRequestSequence
            && selectedLevel.value === targetLevel && outputIsCurrent();

        const performFold = async () => {
            try {
                if (!isCurrent()) return;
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

                // 折叠完成后，启用折叠信息更新并立即刷新，然后重新计算
                scheduleFoldTask(() => {
                    if (!isCurrent()) return;
                    try {
                        const revealLine = foldResult.firstTargetLevelLine ?? foldResult.firstCollapsedLine;
                        if (revealLine && beforeFoldVisible) {
                            const line = revealLine;
                            const isOutside = line < beforeFoldVisible.start || line > beforeFoldVisible.end;
                            if (isOutside) {
                                // Monaco 新版本支持 revealLineInCenterIfOutsideViewport，这里做兼容兜底
                                const editorAny = targetEditor as any;
                                if (typeof editorAny.revealLineInCenterIfOutsideViewport === 'function') {
                                    editorAny.revealLineInCenterIfOutsideViewport(line);
                                } else {
                                    targetEditor.revealLineInCenter(line);
                                }
                            }
                        }

                        // 先重新建立折叠范围缓存，再刷新 n keys / n items，避免从非 JSON 输出收缩时无统计信息。
                        if (!shouldPrecomputeFoldingInfo(targetEditor.getModel()?.getValueLength() ?? 0)) {
                            clearOutputFoldingInfo();
                            return;
                        }

                        precomputeFoldingInfo()
                            .then((hasFoldingInfo) => {
                                if (!hasFoldingInfo || !isCurrent()) return;
                                const refreshFunc = (targetEditor as any).__enableFoldingInfoUpdateAndRefresh;
                                if (refreshFunc) {
                                    refreshFunc();
                                    scheduleFoldTask(() => { if (isCurrent()) refreshFunc(); }, 200);
                                }
                            })
                            .catch(() => {});
                    } catch (e) {}
                }, 300); // 等待折叠动画完成
            } catch (error: any) {
                if (isCurrent()) showMessageError(settingsTxt.value.msgCollapseFail(error.message));
            } finally {
                // A stale task must never unlock a newer operation.
                if (sequence === foldRequestSequence) runtime.isFoldOperationLocked = false;
            }
        };

        scheduleFoldTask(() => {
            void performFold();
        }, 100);
    } catch (error: any) {
        runtime.isFoldOperationLocked = false;
        showMessageError(settingsTxt.value.msgCollapseFail(error.message));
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
let maskingApplySequence = 0;
const handleDataMaskingApply = async (maskedJson: string, meta?: DataMaskingApplyMeta) => {
    if (!ensureProcessingFeatureAvailable()) return;
    const sequence = ++maskingApplySequence;
    const inputIsCurrent = captureEditorSnapshot(() => runtime.inputEditor);
    const maskedCount = meta?.maskedCount ?? 0;
    const originalJson = meta?.originalJson ?? '';
    try {
        if (!writeProcessingResultToOutput(maskedJson, 'json')) return;
        const outputIsCurrent = captureEditorSnapshot(() => runtime.outputEditor);

        if (maskedCount <= 0) {
            showMessageSuccess(settingsTxt.value.msgMaskingSuccess(0));
            return;
        }

        const isCurrent = () =>
            !isTabPageClosing.value
            && sequence === maskingApplySequence
            && inputIsCurrent()
            && outputIsCurrent();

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
    } catch (error: any) {
        if (!isTabPageClosing.value && sequence === maskingApplySequence) {
            showMessageError(settingsTxt.value.msgMaskingApplyFail(error.message || settingsTxt.value.msgUnknownError));
        }
    }
};

// 获取输入编辑器内容
const getInputEditorValue = (): string => {
    if (!runtime.inputEditor) return '';
    return runtime.inputEditor.getValue();
};

// ==================== 存档相关逻辑 ====================

// 归一化存档名称：只保留允许字符，并限制为最多 30 个字符

// 找到最小的未使用的数字（用于自动命名）
const findNextAvailableNumber = (): number => {
    // 获取所有已使用的数字
    const usedNumbers = new Set<number>();
    archives.value.forEach((archive) => {
        const name = archive.name.trim();
        // 检查是否是纯数字
        if (/^\d+$/.test(name)) {
            const num = parseInt(name, 10);
            if (!isNaN(num)) {
                usedNumbers.add(num);
            }
        }
    });

    // 从1开始找到第一个未使用的数字
    let nextNum = 1;
    while (usedNumbers.has(nextNum) && nextNum <= MAX_ARCHIVE_COUNT) {
        nextNum++;
    }

    return nextNum;
};

// 处理存档名称确认
const handleArchiveNameConfirm = (name: string) => {
    if (archiveNameDialogCallback.value) {
        archiveNameDialogCallback.value(name);
        archiveNameDialogCallback.value = null;
    }
};

// 处理存档名称取消
const handleArchiveNameCancel = () => {
    archiveNameDialogCallback.value = null;
};

const calculateArchiveSize = (content: string): number => {
    return calculateByteSize(content);
};

const getActiveArchive = (): JsonArchive | null => {
    if (!activeArchiveId.value) return null;
    return archives.value.find((item) => item.id === activeArchiveId.value) || null;
};

const handleSaveArchive = () => {
    if (!ensureProcessingFeatureAvailable()) return;
    if (!runtime.inputEditor) {
        showMessageError(settingsTxt.value.msgEditorNotInit);
        return;
    }

    const content = runtime.inputEditor.getValue() || '';
    if (!content.trim()) {
        showMessageError(settingsTxt.value.msgArchiveNoContent);
        return;
    }

    // 检查存档数量上限
    if (archives.value.length >= MAX_ARCHIVE_COUNT) {
        showMessageError(settingsTxt.value.msgArchiveCountReached(MAX_ARCHIVE_COUNT));
        return;
    }

    const size = calculateArchiveSize(content);
    if (size > MAX_SINGLE_ARCHIVE_SIZE) {
        showMessageError(settingsTxt.value.msgArchiveTooLarge(Math.round(size / (1024 * 1024))));
        return;
    }

    // Saving is direct: use the next number, then let the existing rename action edit it.
    const nextNum = findNextAvailableNumber();
    let name = normalizeArchiveName(`${nextNum}`);
    if (!name) name = '1';

    const id = `${Date.now()}-${archives.value.length + 1}`;
    const archive: JsonArchive = {
        id,
        name,
        size,
        content,
    };

    archives.value.unshift(archive);
    activeArchiveId.value = archive.id;
    void (async () => {
        const saveSuccess = await saveArchives();
        if (saveSuccess) {
            showMessageSuccess(settingsTxt.value.msgArchiveSavedWithSize(getArchivesTotalSizeInfo()));
        } else {
            const failedIndex = archives.value.indexOf(archive);
            if (failedIndex >= 0) archives.value.splice(failedIndex, 1);
            if (activeArchiveId.value === archive.id) {
                activeArchiveId.value = null;
            }
        }
    })();
};

const handleArchiveCommand = async (command: string) => {
    dragEnabledArchiveId.value = null;
    const archive = archives.value.find((item) => item.id === command);
    if (!archive) {
        showMessageError(settingsTxt.value.msgArchiveNotFound);
        return;
    }

    if (!runtime.inputEditor) {
        showMessageError(settingsTxt.value.msgEditorNotInit);
        return;
    }

    // 直接加载存档内容，保持原有格式（不重新格式化以避免缩进不一致）
    setInputEditorValue(archive.content, 'json');

    // 检测存档内容的缩进设置，并更新编辑器以匹配
    const detectIndentSize = (text: string): { size: number; insertSpaces: boolean } => {
        const lines = text.split('\n');
        for (const line of lines) {
            const match = line.match(/^[ \t]+(?=\S)/);
            if (match) {
                const indentStr = match[0];
                if (indentStr.includes('\t')) {
                    return { size: 4, insertSpaces: false }; // Tab键缩进
                }
                return { size: indentStr.length || 2, insertSpaces: true }; // 空格缩进
            }
        }
        return { size: 2, insertSpaces: true }; // 默认2格空格
    };

    const detectedIndent = detectIndentSize(archive.content);
    const model = runtime.inputEditor.getModel();
    if (model) {
        updateModelDisplayOptions(model, detectedIndent.size, detectedIndent.insertSpaces);
    }
    updateEditorDisplayIndentOptions(runtime.inputEditor, detectedIndent.size);

    // 清空outputEditor的内容
    if (runtime.outputEditor) {
        clearOutputFoldingInfo();
        setOutputEditorValue('', 'json', true);
    }

    // 重置层级选择状态
    selectedLevel.value = 0;

    // 更新层级信息
    try {
        const parsed = JSON.parse(archive.content);
        maxLevel.value = calculateMaxLevel(parsed);
        selectedLevel.value = getDefaultFoldLevel(maxLevel.value);
    } catch (e) {
        // 解析失败，重置为0
        maxLevel.value = 0;
    }

    activeArchiveId.value = archive.id;
    showMessageSuccess(settingsTxt.value.msgArchiveLoaded(archive.name));
};

const handleRenameActiveArchive = () => {
    const archive = getActiveArchive();
    if (!archive) return;
    handleRenameArchive(archive);
};

const handleRefreshActiveArchive = async () => {
    const archive = getActiveArchive();
    if (!archive) return;
    await handleRefreshArchive(archive);
};

const handleDeleteActiveArchive = async () => {
    const archive = getActiveArchive();
    if (!archive) return;
    await handleDeleteArchive(archive);
};

// 更新存档内容（将当前编辑区域的内容保存到指定存档）
const handleRefreshArchive = async (item: JsonArchive) => {
    if (!runtime.inputEditor) {
        showMessageError(settingsTxt.value.msgEditorNotInit);
        return;
    }

    const newContent = runtime.inputEditor.getValue() || '';
    if (!newContent.trim()) {
        showMessageError(settingsTxt.value.msgArchiveRefreshNoContent);
        return;
    }

    const newSize = calculateArchiveSize(newContent);
    if (newSize > MAX_SINGLE_ARCHIVE_SIZE) {
        showMessageError(settingsTxt.value.msgArchiveRefreshTooLarge(Math.round(newSize / (1024 * 1024))));
        return;
    }

    try {
        // 更新存档内容
        const index = archives.value.findIndex((a) => a.id === item.id);
        if (index !== -1) {
            // 保存旧的存档数据，用于回滚
            const oldContent = archives.value[index].content;
            const oldSize = archives.value[index].size;

            archives.value[index].content = newContent;
            archives.value[index].size = newSize;

            const saveSuccess = await saveArchives();
            if (saveSuccess) {
                showMessageSuccess(settingsTxt.value.msgArchiveRefreshSuccess(getArchivesTotalSizeInfo()));
            } else {
                // 保存失败时，回滚内存中的更改
                const currentIndex = archives.value.findIndex((a) => a.id === item.id);
                if (currentIndex !== -1) {
                    archives.value[currentIndex].content = oldContent;
                    archives.value[currentIndex].size = oldSize;
                }
            }
        } else {
            showMessageError(settingsTxt.value.msgArchiveNotFound);
        }
    } catch (error: any) {
        showMessageError(settingsTxt.value.msgArchiveUpdateFail(error.message));
    }
};

// 删除单个存档
const handleDeleteArchive = async (item: JsonArchive) => {
    let messageBox: Awaited<ReturnType<typeof loadJsonToolMessageBox>>;
    try {
        messageBox = await loadJsonToolMessageBox();
    } catch (error: unknown) {
        if (!isTabPageClosing.value) {
            showMessageError(settingsTxt.value.msgArchiveUpdateFail(error instanceof Error ? error.message : settingsTxt.value.msgUnknownError));
        }
        return;
    }
    if (isTabPageClosing.value || !archives.value.some(archive => archive.id === item.id)) return;
    try {
        await messageBox.confirm(settingsTxt.value.confirmDeleteArchiveContent(item.name), settingsTxt.value.confirmDeleteArchiveTitle, {
            confirmButtonText: settingsTxt.value.confirmDeleteArchiveBtn,
            cancelButtonText: settingsTxt.value.confirmDeleteArchiveCancelBtn,
            customClass: 'delete-archive-message-box',
            dangerouslyUseHTMLString: false,
        });
    } catch {
        // 用户取消
        return;
    }

    if (isTabPageClosing.value) return;
    const index = archives.value.findIndex((a) => a.id === item.id);
    if (index !== -1) {
        const deletedArchive = archives.value.splice(index, 1)[0];
        const saveSuccess = await saveArchives();
        if (saveSuccess) {
            if (activeArchiveId.value === item.id) {
                activeArchiveId.value = null;
            }
            showMessageSuccess(settingsTxt.value.msgArchiveDeletedWithSize(getArchivesTotalSizeInfo()));
        } else {
            // 保存失败时，将删除的存档重新添加回去
            archives.value.splice(index, 0, deletedArchive);
        }
    }
};

// 重命名单个存档
const handleRenameArchive = (item: JsonArchive) => {
    archiveNameDialogTitle.value = settingsTxt.value.dialogRenameArchive;
    archiveNameDialogInputValue.value = item.name;
    archiveNameDialogPlaceholder.value = settingsTxt.value.placeholderArchiveName;
    archiveNameDialogExcludeId.value = item.id; // 编辑时排除当前存档
    archiveNameDialogCallback.value = (name: string) => {
        void (async () => {
            const normalizedName = normalizeArchiveName(name);
            if (!normalizedName) {
                showMessageError(settingsTxt.value.msgArchiveNameEmpty);
                return;
            }

            // 名称重复检查已在弹窗组件内完成，这里不再检查

            const oldName = item.name;
            item.name = normalizedName;
            const saveSuccess = await saveArchives();
            if (saveSuccess) {
                showMessageSuccess(settingsTxt.value.msgArchiveRenameSuccess);
            } else {
                // 保存失败时，回滚名称更改
                item.name = oldName;
            }
        })();
    };
    archiveNameDialogVisible.value = true;
};

// 处理转义相关命令
const handleEscapeCommand = async (command: string) => {
    if (!ensureProcessingFeatureAvailable()) return;
    switch (command) {
        case 'unescape':
            await unescapeJSON(recursiveUnescape.value);
            break;
    }
};

// 处理高级功能命令
const handleAdvancedCommand = async (command: string) => {
    if (command === 'sort' && !ensureProcessingFeatureAvailable()) return;
    if (command === 'collapse' && !ensureCollapseFeatureAvailable()) return;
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

const resetInputDragState = () => {
    inputDragEnterDepth.value = 0;
    isInputDragActive.value = false;
};

const isFileDragEvent = (event: DragEvent): boolean => {
    const types = event.dataTransfer?.types;
    if (!types) return false;
    return Array.from(types).includes('Files');
};

let inputFileSequence = 0;
const processInputFileUpload = async (file: File | null | undefined) => {
    const sequence = ++inputFileSequence;
    const inputIsCurrent = captureEditorSnapshot(() => runtime.inputEditor);
    const outputIsCurrent = captureEditorSnapshot(() => runtime.outputEditor);
    const isCurrent = () => !isTabPageClosing.value && sequence === inputFileSequence && inputIsCurrent() && outputIsCurrent();
    if (!file) {
        showMessageError(settingsTxt.value.msgFileGetFail);
        return;
    }

    try {
        // 检查文件名长度
        if (file.name.length > 255) {
            showMessageError(settingsTxt.value.msgFileNameTooLong);
            return;
        }

        // 检查文件扩展名
        if (!file.name.toLowerCase().endsWith('.json')) {
            showMessageError(settingsTxt.value.msgFileOnlyJson);
            return;
        }

        // 检查文件大小
        if (file.size > MAX_FILE_SIZE) {
            showMessageError(settingsTxt.value.msgFileTooLarge);
            return;
        }

        // 检查 MIME 类型
        if (file.type && !['application/json', 'text/plain'].includes(file.type)) {
            showMessageError(settingsTxt.value.msgFileWrongType);
            return;
        }

        // 读取文件内容（优先 Blob/File.text，兼容 Safari 锁定模式禁掉 FileReader 的环境）
        let content: string;
        if (typeof file.text === 'function') {
            try {
                content = await file.text();
            } catch {
                throw new Error(settingsTxt.value.msgFileReadError);
            }
        } else if (typeof FileReader !== 'undefined') {
            content = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = (e) => {
                    if (e.target?.result) {
                        // 直接使用读取的文本，不再检查替换字符
                        // 因为某些二进制数据可能被序列化为 \uFFFD，但这不影响 JSON 处理
                        resolve(e.target.result as string);
                    } else {
                        reject(new Error(settingsTxt.value.msgFileReadFail));
                    }
                };
                reader.onerror = () => reject(new Error(settingsTxt.value.msgFileReadError));
                reader.readAsText(file, 'utf-8');
            });
        } else if (typeof Response !== 'undefined') {
            try {
                content = await new Response(file).text();
            } catch {
                throw new Error(settingsTxt.value.msgFileReadError);
            }
        } else {
            throw new Error(settingsTxt.value.msgFileReadError);
        }
        if (!content) {
            throw new Error(settingsTxt.value.msgFileReadFail);
        }

        if (!isCurrent()) return;
        // 切换为新上传文件时先重置旧文件的层级状态，待新文件层级分析完成后再应用默认层级
        maxLevel.value = 0;
        selectedLevel.value = 0;
        maxFoldableLevel.value = null;

        // 保留上传文件的原始内容，不强制重新缩进
        const formattedContent = content;

        // 更新编辑器 - 将格式化后的内容展示到编辑区域
        if (runtime.inputEditor) {
            setInputEditorValue(formattedContent, 'json');
        }

        // 清空outputEditor的内容
        if (runtime.outputEditor) {
            clearOutputFoldingInfo();
            setOutputEditorValue('', 'json', true);
        }

        showMessageSuccess(settingsTxt.value.msgFileUploadSuccessLoaded);
    } catch (error: any) {
        if (isCurrent()) showMessageError(settingsTxt.value.msgFileProcessFail(error.message));
    }
};

// 文件上传
const inputFilePicker = ref<HTMLInputElement | null>(null);
const openInputFilePicker = () => {
    const input = inputFilePicker.value;
    if (!input || repair.repairing.value || isTabPageClosing.value) return;
    // Keep the browser picker in the original click/keyboard activation gesture.
    input.value = '';
    input.click();
};
const handleFileUpload = async (event: Event) => {
    const input = event.currentTarget as HTMLInputElement | null;
    const file = input?.files?.[0];
    // Release the FileList and allow choosing the same file after success or failure.
    if (input) input.value = '';
    if (!file || repair.repairing.value || isTabPageClosing.value) return;
    await processInputFileUpload(file);
};

const handleInputDragEnter = (event: DragEvent) => {
    if (!isFileDragEvent(event)) return;
    inputDragEnterDepth.value += 1;
    isInputDragActive.value = true;
    if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'copy';
    }
};

const handleInputDragOver = (event: DragEvent) => {
    if (!isFileDragEvent(event)) return;
    isInputDragActive.value = true;
    if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'copy';
    }
};

const handleInputDragLeave = (event: DragEvent) => {
    if (!isFileDragEvent(event)) return;
    const currentTarget = event.currentTarget as HTMLElement | null;
    const relatedTarget = event.relatedTarget as Node | null;
    if (currentTarget && relatedTarget && currentTarget.contains(relatedTarget)) {
        return;
    }
    inputDragEnterDepth.value = Math.max(0, inputDragEnterDepth.value - 1);
    if (inputDragEnterDepth.value === 0) {
        isInputDragActive.value = false;
    }
};

const handleInputFileDrop = async (event: DragEvent) => {
    if (!isFileDragEvent(event)) return;
    const files = event.dataTransfer?.files;
    resetInputDragState();
    if (!files || files.length === 0) {
        showMessageError(settingsTxt.value.msgFileGetFail);
        return;
    }
    await processInputFileUpload(files[0] ?? null);
};

// 清空输入
const clearInput = (showToast: boolean = true) => {
    try {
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
            clearEditorContent(runtime.outputEditor, 'clear-output');
            updateEditorHeight(runtime.outputEditor);
        }

        outputType.value = 'json';
        if (showToast) {
            showMessageSuccess(settingsTxt.value.msgClearedContent);
        }
    } catch (error: any) {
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
    } catch (error: any) {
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
    } catch (error: any) {
        showMessageError(settingsTxt.value.msgDownloadFailWithErr(error?.message || settingsTxt.value.msgUnknownError));
    }
};

    const cancelPendingFold = () => {
        foldRequestSequence++;
        runtime.isFoldOperationLocked = false;
    };

    return {
        handleConvert,
        stringifyJsonValueForCurrentSettings,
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
        handleEscapeCommand,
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
