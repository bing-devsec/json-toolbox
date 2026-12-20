import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { onBeforeUnmount, type Ref } from 'vue';

import { showMessageError, showMessageSuccess, showMessageWarning } from '@/utils/jsonToolMessage';

import { createLatestOperationGuard } from '../../utils/asyncOperationGuard';
import { getErrorMessage, getErrorName } from '../../utils/common';
import type { JsonUnescapeMessageKind } from '../../utils/convert/jsonUnescape';
import { getEffectiveLargeCharThreshold } from '../../utils/jsonComplexity';
import { formatJsonParseErrorMessage, JsonInputParseError } from '../../utils/jsonEngine';
import { loadJsonToolMessageBox } from '../../utils/loadJsonToolMessageBox';
import { captureEditorSnapshot } from '../../utils/monaco/editorSnapshot';
import { clearEditorContent, monacoApi } from '../../utils/monaco/monacoRuntime';

import type { WorkbenchArchiveBridge, WorkbenchCoreRefs, WorkbenchDialogsState, WorkbenchDocumentState, WorkbenchEngineServices, WorkbenchSettingsState } from './context';
import type { useWorkbenchEditors } from './editor/useWorkbenchEditors';
import { useWorkbenchArchiveActions } from './useWorkbenchArchiveActions';
import { useWorkbenchConvertActions } from './useWorkbenchConvertActions';
import { useWorkbenchFileImport } from './useWorkbenchFileImport';
import { useWorkbenchMaskingAndExport } from './useWorkbenchMaskingAndExport';

type EditorsApi = ReturnType<typeof useWorkbenchEditors>;

interface UseWorkbenchActionsDeps {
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
        deleteRepairComparisonById?: (comparisonId: string) => Promise<void> | void;
        deleteMaskingComparisonById?: (comparisonId: string) => Promise<void> | void;
        applySort: () => Promise<void>;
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
    } = deps.document;
    const { jsonEngine, repair } = deps.engine;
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
        deleteRepairComparisonById,
        deleteMaskingComparisonById,
        applySort,
    } = deps.callbacks;

    const { handleConvert } = useWorkbenchConvertActions({
        core: deps.core,
        document: deps.document,
        engine: deps.engine,
        editors: deps.editors,
        appendErrorDetail,
    });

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
        const largeFormatThreshold = getEffectiveLargeCharThreshold();
        if (value.length >= largeFormatThreshold) {
            cancelPendingLevelAnalysis?.();
            clearOutputFoldingInfo();
        }
        let outputIsCurrent: (() => boolean) | undefined;
        try {
            const formatPromise = repair.format(value, {
                indentSize: indentSize.value,
                arrayNewLine: arrayNewLine.value,
                preserveNumberLiterals: true,
                encodingMode: encodingMode.value,
            }, repairOnFormat.value);
            value = '';
            const result = await formatPromise;
            if (!result || runtime.inputEditor?.getModel() !== model || model?.getVersionId() !== version || isTabPageClosing.value) return;
            clearParseErrorMarker(model);
            outputType.value = 'json';
            const formattedLength = result.formatted.length;
            runtime.applyingFormatResult = true;
            try {
                if (formattedLength >= largeFormatThreshold && (runtime.outputEditor?.getModel()?.getValueLength() ?? 0) >= largeFormatThreshold) {
                    runtime.outputEditor?.setValue('');
                }
                setOutputEditorValue(result.formatted, 'json', true);
            } finally {
                runtime.applyingFormatResult = false;
                result.formatted = '';
            }
            outputIsCurrent = captureEditorSnapshot(() => runtime.outputEditor);
            if (result.comparisonId) {
                const comparisonId = result.comparisonId;
                const messageBox = await loadJsonToolMessageBox();
                if (isTabPageClosing.value || runtime.inputEditor?.getModel() !== model || model?.getVersionId() !== version || !outputIsCurrent()) {
                    if (typeof deleteRepairComparisonById === 'function') void deleteRepairComparisonById(comparisonId);
                    return;
                }
                void messageBox.confirm(settingsTxt.value.repairSuccessPrompt, settingsTxt.value.repairSuccessTitle, {
                    confirmButtonText: settingsTxt.value.repairViewDiff,
                    cancelButtonText: settingsTxt.value.repairSkip,
                    closeOnClickModal: false,
                    customClass: 'json-repair-success-dialog',
                    modalClass: 'json-repair-success-overlay',
                    beforeClose: (action, _instance, done) => {
                        // 在退出动画开始前，于点击的用户手势同步上下文中打开对比标签页。
                        // 若弹窗被拦截，则保留这条唯一的 Diff 记录以便用户重试。
                        if (action === 'confirm' && !openRepairComparisonById(comparisonId)) return;
                        if (action !== 'confirm' && typeof deleteRepairComparisonById === 'function') void deleteRepairComparisonById(comparisonId);
                        done();
                    },
                }).catch(() => {});
            } else {
                showMessageSuccess(settingsTxt.value.msgFormatSuccess);
            }
            if (shouldPrecomputeFoldingInfo(formattedLength)) {
                schedulePrecomputeFoldingInfo(undefined, getFoldingInfoPrecomputeDelay(formattedLength)).catch(() => {});
            } else clearOutputFoldingInfo();
        } catch (error: unknown) {
            if (getErrorName(error) === 'AbortError' || isTabPageClosing.value
                || runtime.inputEditor?.getModel() !== model || model?.getVersionId() !== version || outputIsCurrent?.() === false) return;
            const errorText = localizeFormatError(error);
            revealParseErrorInInputEditor(error, errorText);
            showMessageError(settingsTxt.value.msgFormatFail(errorText));
        }
    };

    // 压缩 JSON（后台 Worker 执行，避免大文件阻塞主线程，并统一保留高精度数字字面量）
    const runCompressAction = async (escapeOutput: boolean): Promise<void> => {
        if (repair.busy.value || !ensureProcessingFeatureAvailable()) return;
        let value = runtime.inputEditor?.getValue() || '';
        if (!value.trim()) {
            showMessageError(settingsTxt.value.msgInputJsonRequired);
            return;
        }
        const largeFormatThreshold = getEffectiveLargeCharThreshold();
        if (value.length >= largeFormatThreshold) {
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
            }, escapeOutput);
            value = '';
            const result = await compressPromise;
            if (!result || runtime.inputEditor?.getModel() !== model || model?.getVersionId() !== version || isTabPageClosing.value) return;
            if (!runtime.outputEditor) {
                result.formatted = '';
                showMessageError(settingsTxt.value.msgNoAvailableEditor);
                return;
            }
            clearParseErrorMarker(model);
            clearOutputFoldingInfo();
            outputType.value = 'json';
            let wrote = false;
            try {
                if (result.formatted.length >= largeFormatThreshold && (runtime.outputEditor.getModel()?.getValueLength() ?? 0) >= largeFormatThreshold) {
                    runtime.outputEditor.setValue('');
                }
                wrote = setOutputEditorValue(result.formatted, 'json', false);
            } finally {
                result.formatted = '';
            }
            if (!wrote) {
                showMessageError(settingsTxt.value.msgNoAvailableEditor);
                return;
            }
            showMessageSuccess(escapeOutput ? settingsTxt.value.msgEscapeSuccess : settingsTxt.value.msgCompressSuccess);
        } catch (error: unknown) {
            if (getErrorName(error) === 'AbortError' || isTabPageClosing.value
                || runtime.inputEditor?.getModel() !== model || model?.getVersionId() !== version) return;
            if (escapeOutput && (error as { code?: unknown })?.code === 'illegal-escape') {
                clearOutputFoldingInfo();
                outputType.value = 'json';
                setOutputEditorValue('', 'json', false);
                showMessageError(settingsTxt.value.msgEscapeIllegalRejected);
                return;
            }
            const errorText = localizeFormatError(error);
            revealParseErrorInInputEditor(error, errorText);
            showMessageError(escapeOutput ? settingsTxt.value.msgEscapeFail(errorText) : settingsTxt.value.msgCompressFail(errorText));
        }
    };

    const compressJSON = () => runCompressAction(false);

    // 去除 JSON 转义字符（后台 Worker 执行）
    const unescapeJSON = async (recursive: boolean = recursiveUnescape.value) => {
        if (repair.busy.value || !ensureProcessingFeatureAvailable()) return;
        let value = runtime.inputEditor?.getValue() || '';
        if (!value.trim()) {
            showMessageError(settingsTxt.value.msgInputContentRequired);
            return;
        }
        const largeFormatThreshold = getEffectiveLargeCharThreshold();
        if (value.length >= largeFormatThreshold) {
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
                if (result.text.length >= largeFormatThreshold && (runtime.outputEditor?.getModel()?.getValueLength() ?? 0) >= largeFormatThreshold) {
                    runtime.outputEditor?.setValue('');
                }
                wrote = writeProcessingResultToOutput(result.text, 'json');
            } finally {
                result.text = '';
            }
            if (!wrote) return;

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
            if (getErrorName(error) === 'AbortError' || isTabPageClosing.value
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
    const compressAndEscapeJSON = () => runCompressAction(true);

    // 收缩只改变编辑器折叠状态；已有 JSON 预览时不重新格式化，避免改变简单数组单行等展示结构。
    const prepareJsonOutputForFolding = async (): Promise<boolean> => {
        if (!runtime.outputEditor) {
            showMessageError(settingsTxt.value.msgEditorNotInit);
            return false;
        }

        const outputModel = runtime.outputEditor.getModel();
        if (outputType.value === 'json' && outputModel && !outputModel.isDisposed()) {
            // 折叠未改动预览时，避免每次点击都把整棵 piece tree 展平。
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
            const largeFormatThreshold = getEffectiveLargeCharThreshold();
            if (value.length >= largeFormatThreshold) {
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

    // 折叠定时器归属于当前工作台；绝不让已销毁的编辑器实例继续存活。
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

                            if (!shouldPrecomputeFoldingInfo(targetEditor.getModel()?.getValueLength() ?? 0)) {
                                clearOutputFoldingInfo();
                                return;
                            }

                            precomputeFoldingInfo().catch(() => {});
                        } catch {
                            // 忽略异步延迟刷新异常
                        }
                    }, 150);
                } catch (error: unknown) {
                    if (isCurrentRequest()) showMessageError(settingsTxt.value.msgCollapseFail(getErrorMessage(error)));
                } finally {
                    // 过期任务绝不能解锁更新的折叠操作。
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

    // handleLevelAction 结束

    const {
        maskingDialogInputSnapshot,
        openDataMaskingDialog,
        handleDataMaskingApply,
        copyOutput,
        downloadOutput,
    } = useWorkbenchMaskingAndExport({
        core: deps.core,
        document: deps.document,
        dialogs: deps.dialogs,
        engine: deps.engine,
        editors: deps.editors,
        callbacks: {
            openMaskingComparisonById,
            deleteMaskingComparisonById,
        },
    });

    // 获取输入编辑器内容
    const getInputEditorValue = (): string => {
        if (!runtime.inputEditor) return '';
        return runtime.inputEditor.getValue();
    };

    const {
        handleArchiveNameConfirm,
        handleArchiveNameCancel,
        handleCreateArchiveTab,
        handleDuplicateArchive,
        handleArchiveCommand,
        handleRenameArchive,
        handleDeleteArchive,
        scheduleActiveArchiveAutoSave,
        flushActiveArchive,
        markEditorSyncedWithActiveArchive,
        restorePendingArchiveIfNeeded,
        disposeArchiveAutoSave,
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
        onAfterImport: () => { void flushActiveArchive({ silent: true }); },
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

                    // 延迟后再设置回 JSON 语言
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

    // 复制输出（具体实现见 useWorkbenchMaskingAndExport）

    return {
        handleConvert,
        formatJSON,
        compressJSON,
        unescapeJSON,
        compressAndEscapeJSON,
        handleLevelAction,
        maskingDialogInputSnapshot,
        openDataMaskingDialog,
        handleDataMaskingApply,
        getInputEditorValue,
        handleArchiveNameConfirm,
        handleArchiveNameCancel,
        handleCreateArchiveTab,
        handleDuplicateArchive,
        handleArchiveCommand,
        handleRenameArchive,
        handleDeleteArchive,
        scheduleActiveArchiveAutoSave,
        flushActiveArchive,
        markEditorSyncedWithActiveArchive,
        restorePendingArchiveIfNeeded,
        disposeArchiveAutoSave,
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
