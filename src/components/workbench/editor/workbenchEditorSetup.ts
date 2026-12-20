import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { nextTick, watch, type Ref } from 'vue';

import { showMessageError, showMessageSuccess, showMessageWarning } from '@/utils/jsonToolMessage';

import { debounce, getErrorMessage, type EditorContentLanguage } from '../../../utils/common';
import { isWholeDocumentContentReplacement } from '../../../utils/monaco/editorEdits';
import { attachEditorHttpLinks, pickEditorHttpLinkLabels } from '../../../utils/monaco/editorHttpLinkController';
import type { JsonFoldingSummaryIndex } from '../../../utils/monaco/foldingInfo';
import { attachMonacoContextMenuTheme } from '../../../utils/monaco/monacoContextMenuTheme';
import { monacoApi, optimizeLargeEditorLineMapping } from '../../../utils/monaco/monacoRuntime';
import { ensureMonacoTextareaAttrs, type MonacoTextareaAttrObserver } from '../../../utils/monaco/monacoTextareaAttrs';
import type { WorkbenchCoreRefs, WorkbenchDialogsState, WorkbenchDocumentState, WorkbenchEngineServices, WorkbenchLayoutDomState, WorkbenchSettingsState } from '../context';
import { buildArrayFromTextLines, dedupeSimpleArray, extractValuesByKey, findStringRange, getJsonPathAtPosition, transformLines } from '../contextMenu/editorTextTransforms';
import { HIDDEN_CONTEXT_MENU_COMMAND_IDS, useEditorContextMenu } from '../contextMenu/useEditorContextMenu';
import { setupJsonFoldingInfoDisplay } from '../folding/useJsonFoldingInfoDisplay';

import { initializeWorkbenchEditorLayout, syncEditorGuideFocus, updateLineNumberWidth } from './editorOptions';
import { copyTextToClipboard, setupEditorSelectionListener, updateEditorStatus as applyEditorStatusUpdate } from './editorStatus';

interface CreateWorkbenchEditorSetupDeps {
    core: Pick<WorkbenchCoreRefs, 'runtime' | 'settingsTxt' | 'diffMode'>;
    settings: Pick<
        WorkbenchSettingsState,
        'indentSize' | 'doubleClickSelectString' | 'enableDiagnostics' | 'sortMethod' | 'sortOrder'
    >;
    document: Pick<
        WorkbenchDocumentState,
        | 'outputType'
        | 'maxLevel'
        | 'selectedLevel'
        | 'inputContentLanguage'
        | 'editorsInitialized'
        | 'inputEditorErrors'
        | 'currentErrorIndex'
        | 'currentInputLineCount'
    >;
    layoutDom: Pick<WorkbenchLayoutDomState, 'inputEditorContainer' | 'outputEditorContainer'> & Partial<Pick<WorkbenchLayoutDomState, 'isResizing'>>;
    dialogs: Pick<
        WorkbenchDialogsState,
        'affixDialogVisible' | 'affixPrefixMode' | 'affixSuffixMode' | 'affixPrefixValue' | 'affixSuffixValue'
    >;
    engine: Pick<WorkbenchEngineServices, 'jsonEngine' | 'preprocessJSON' | 'repair' | 'configureJsonLanguageFeatures'>;
    state: {
        inputHasContent: { value: boolean };
        inputEditorStatus: Ref<string>;
        outputEditorStatus: Ref<string>;
        outputHasContent: Ref<boolean>;
        inputEffectiveSingleLine: Ref<boolean>;
        outputEffectiveSingleLine: Ref<boolean>;
        inputEditorDisposables: monaco.IDisposable[];
        outputEditorDisposables: monaco.IDisposable[];
    };
    observers: {
        getInputResizeObserver: () => ResizeObserver | null;
        setInputResizeObserver: (next: ResizeObserver | null) => void;
        getInputTextareaObserver: () => MonacoTextareaAttrObserver | null;
        setInputTextareaObserver: (next: MonacoTextareaAttrObserver | null) => void;
        getOutputResizeObserver: () => ResizeObserver | null;
        setOutputResizeObserver: (next: ResizeObserver | null) => void;
        getOutputTextareaObserver: () => MonacoTextareaAttrObserver | null;
        setOutputTextareaObserver: (next: MonacoTextareaAttrObserver | null) => void;
    };
    suppression: {
        isSuppressingContentLevelAnalysis: () => boolean;
        isSuppressingFoldingReset: () => boolean;
    };
    helpers: {
        getEditorOptions: (size: number, isReadOnly?: boolean, language?: string, enableLargeFileFolding?: boolean, lineCount?: number, contentLength?: number, isFocused?: boolean, singleLineDisplay?: boolean) => monaco.editor.IStandaloneEditorConstructionOptions;
        getEditorLineCount: (editor: monaco.editor.IStandaloneCodeEditor | null) => number;
        getEditorValueLength: (editor: monaco.editor.IStandaloneCodeEditor | null) => number;
        getDepthDegradationBand: (depth: number) => 0 | 1 | 2;
        syncEditorDisplayOptions: (editor: monaco.editor.IStandaloneCodeEditor, language?: string, fallbackIndentSize?: number, content?: string) => number;
        syncEditorLargeFileOptions: (editor: monaco.editor.IStandaloneCodeEditor | null, enableLargeFileFolding?: boolean, singleLineDisplay?: boolean) => void;
        syncInputEditorIndentFromContent: () => void;
        syncOutputEditorIndentFromContent: () => void;
        updateInputEditorConfig: (language?: EditorContentLanguage) => void;
        setOutputEditorValue: (content: string, language?: string, enableLargeFileFolding?: boolean, customIndentSize?: number) => boolean;
        updateEditorLayout: () => void;
        pushDisposables: (target: monaco.IDisposable[], items: monaco.IDisposable | monaco.IDisposable[] | void) => void;
        trackEditorFocus: (editor: monaco.editor.IStandaloneCodeEditor) => monaco.IDisposable;
        setupSyncScroll: () => void;
        scheduleUnsafeLongLineDetection: (side: 'input' | 'output', editor: monaco.editor.IStandaloneCodeEditor | null, event?: monaco.editor.IModelContentChangedEvent) => void;
        refreshInputMarkersListener: () => void;
        cancelPendingLevelAnalysis: () => void;
        scheduleInputLevelAnalysis: (hasContent: boolean) => void;
        getFoldingSummaryIndex: () => JsonFoldingSummaryIndex;
        clearOutputFoldingInfo: () => void;
        shouldPrecomputeFoldingInfo: (contentLength: number) => boolean;
        schedulePrecomputeFoldingInfo: (text?: string, delay?: number) => Promise<boolean>;
        getFoldingInfoPrecomputeDelay: (contentLength: number) => number;
        isUsableLayoutSize: (value: number | undefined) => value is number;
        scheduleStartupGc: () => void;
        onAfterEditorsInitialized: () => Promise<void> | void;
        onInputModelOrContentChanged?: () => void;
        onInputContentChanged?: () => void;
    };
}

export function createWorkbenchEditorSetup(deps: CreateWorkbenchEditorSetupDeps) {
    const { runtime, settingsTxt, diffMode } = deps.core;
    const { indentSize, doubleClickSelectString, enableDiagnostics, sortMethod, sortOrder } = deps.settings;
    const {
        outputType,
        maxLevel,
        selectedLevel,
        inputContentLanguage,
        editorsInitialized,
        inputEditorErrors,
        currentErrorIndex,
        currentInputLineCount,
    } = deps.document;
    const { inputEditorContainer, outputEditorContainer, isResizing } = deps.layoutDom;
    const {
        affixDialogVisible,
        affixPrefixMode,
        affixSuffixMode,
        affixPrefixValue,
        affixSuffixValue,
    } = deps.dialogs;
    const { jsonEngine, preprocessJSON, repair, configureJsonLanguageFeatures } = deps.engine;
    const {
        inputHasContent,
        inputEditorStatus,
        outputEditorStatus,
        outputHasContent,
        inputEffectiveSingleLine,
        outputEffectiveSingleLine,
        inputEditorDisposables,
        outputEditorDisposables,
    } = deps.state;
    const { observers, suppression } = deps;
    const {
        getEditorOptions,
        getEditorLineCount,
        getEditorValueLength,
        getDepthDegradationBand,
        syncEditorDisplayOptions,
        syncEditorLargeFileOptions,
        syncInputEditorIndentFromContent,
        syncOutputEditorIndentFromContent,
        updateInputEditorConfig,
        setOutputEditorValue,
        updateEditorLayout,
        pushDisposables,
        trackEditorFocus,
        setupSyncScroll,
        scheduleUnsafeLongLineDetection,
        refreshInputMarkersListener,
        cancelPendingLevelAnalysis,
        scheduleInputLevelAnalysis,
        getFoldingSummaryIndex,
        clearOutputFoldingInfo,
        shouldPrecomputeFoldingInfo,
        schedulePrecomputeFoldingInfo,
        getFoldingInfoPrecomputeDelay,
        isUsableLayoutSize,
        scheduleStartupGc,
        onAfterEditorsInitialized,
        onInputModelOrContentChanged,
        onInputContentChanged,
    } = deps.helpers;

    // 设置折叠信息显示（在折叠区域显示 n keys 或 n items）
    const setupFoldingInfoDisplay = (editor: monaco.editor.IStandaloneCodeEditor) => {
        setupJsonFoldingInfoDisplay(editor, {
            getSummaryIndex: getFoldingSummaryIndex,
            getOutputType: () => outputType.value,
        });
    };

    const copyToClipboard = copyTextToClipboard;

    // 更新编辑器状态栏信息
    const updateEditorStatus = (editor: monaco.editor.IStandaloneCodeEditor | null, statusRef: { value: string }) =>
        applyEditorStatusUpdate(editor, statusRef, settingsTxt.value);

    // 设置编辑器状态监听
    const setupSelectionListener = (editor: monaco.editor.IStandaloneCodeEditor | null, statusRef: { value: string }) =>
        setupEditorSelectionListener({
            editor,
            statusRef,
            onSyncGuideFocus: syncEditorGuideFocus,
            onUpdateStatus: updateEditorStatus,
        });

    watch(settingsTxt, () => {
        updateEditorStatus(runtime.inputEditor, inputEditorStatus);
        updateEditorStatus(runtime.outputEditor, outputEditorStatus);
        updateEditorStatus(diffMode.getDiffLeftEditor(), diffMode.diffLeftEditorStatus);
        updateEditorStatus(diffMode.getDiffRightEditor(), diffMode.diffRightEditorStatus);
    });

    // 设置双击选中整个字符串并复制功能
    const setupDoubleClickSelectString = (editor: monaco.editor.IStandaloneCodeEditor, enableCopy: boolean = true) => {
        return editor.onMouseDown((e: monaco.editor.IEditorMouseEvent) => {
            if (!doubleClickSelectString.value) return;
            const currentPosition = e.target.position;
            if (!currentPosition || e.event.detail !== 2 || e.event.leftButton === false) {
                return;
            }

            const model = editor.getModel();
            if (!model || model.isDisposed()) return;

            const clickPosition = new monacoApi.Position(currentPosition.lineNumber, currentPosition.column);
            const stringRange = findStringRange(model, clickPosition);
            if (!stringRange) return;

            const stringValueRange = new monacoApi.Range(
                stringRange.startLineNumber,
                stringRange.startColumn + 1,
                stringRange.endLineNumber,
                stringRange.endColumn - 1,
            );

            editor.setSelection(stringValueRange);

            if (enableCopy) {
                const stringValueText = model.getValueInRange(stringValueRange);
                copyToClipboard(stringValueText);
                showMessageSuccess(settingsTxt.value.msgStringCopied);
            }
        });
    };

    const getEditorSelectedOrFullSource = (editor: monaco.editor.IStandaloneCodeEditor) => {
        const model = editor.getModel();
        if (!model) return null;
        const selection = editor.getSelection();
        if (selection && !selection.isEmpty()) {
            return {
                text: model.getValueInRange(selection),
                replaceRange: selection,
                isSelection: true,
            };
        }
        return {
            text: model.getValue(),
            replaceRange: null as monaco.Range | null,
            isSelection: false,
        };
    };

    const formatJsonValueForContextAction = (data: unknown, escapeMap: Map<string, string> = new Map(), compressed: boolean = false): string => {
        return jsonEngine.stringify(data, escapeMap, { arrayNewLine: true, encodingMode: false }, compressed);
    };

    /**
     * 文本处理 / 数组处理菜单的统一写出口：写到预览区（outputEditor），
     * 不覆盖编辑区原内容。当输出为 JSON 时触发折叠统计预计算，纯文本则清理残留折叠统计。
     */
    const writeProcessingResultToOutput = (text: string, outputKind: 'json' | 'text') => {
        if (!runtime.outputEditor) {
            showMessageError(settingsTxt.value.msgNoAvailableEditor);
            return false;
        }
        outputType.value = outputKind;
        setOutputEditorValue(text, outputKind === 'json' ? 'json' : 'plaintext', outputKind === 'json');
        if (outputKind === 'json') {
            if (shouldPrecomputeFoldingInfo(text.length)) {
                schedulePrecomputeFoldingInfo(undefined, getFoldingInfoPrecomputeDelay(text.length)).catch(() => {});
            } else {
                clearOutputFoldingInfo();
            }
        } else {
            clearOutputFoldingInfo();
        }
        return true;
    };

    const {
        registerProcessingActions,
        registerInputDiffTransferActions,
        registerOutputDiffTransferActions,
        registerClipboardActions,
        registerReadonlyClipboardActions,
        registerEncodingActions,
        filterBuiltinContextMenuActions,
        applyBatchAffix,
    } = useEditorContextMenu({
        settingsTxt,
        getInputEditor: () => runtime.inputEditor,
        getOutputEditor: () => runtime.outputEditor,
        sortMethod,
        sortOrder,
        affix: {
            dialogVisible: affixDialogVisible,
            prefixMode: affixPrefixMode,
            suffixMode: affixSuffixMode,
            prefixValue: affixPrefixValue,
            suffixValue: affixSuffixValue,
        },
        showMessageSuccess,
        showMessageWarning,
        showMessageError,
        writeProcessingResultToOutput: (text, kind) => writeProcessingResultToOutput(text, kind),
        getEditorSelectedOrFullSource: (editor) => getEditorSelectedOrFullSource(editor),
        transformLines: (raw, transform) => transformLines(raw, transform, settingsTxt.value.msgContextNoContent),
        buildArrayFromTextLines: (raw) => buildArrayFromTextLines(raw, indentSize.value, settingsTxt.value.msgContextNoContent),
        preprocessJSON: (input, options) => preprocessJSON(input, options),
        formatJsonValueForContextAction: (data, escapeMap, compressed) => formatJsonValueForContextAction(data, escapeMap, compressed),
        dedupeSimpleArray: (arr, escapeMap) => dedupeSimpleArray(arr, escapeMap),
        extractValuesByKey: (data, key) => extractValuesByKey(data, key),
        sendInputContentToDiff: (side) => { diffMode.sendInputContentToDiff(side); },
        sendContentToDiff: (side, content, emptyMessage) => { diffMode.sendContentToDiff(side, content, emptyMessage); },
        setInputSendToDiffContextKeys: (left, right) => {
            diffMode.setInputSendToDiffContextKeys(left, right);
        },
        getJsonPathAtPosition: (model, position) => getJsonPathAtPosition(model, position),
        copyToClipboard: (text) => copyToClipboard(text),
    });

    const handleResize = () => {
        updateEditorLayout();
        diffMode.scheduleDiffEditorLayout();
    };

    // 输入区和预览区各自维护防抖任务，防止连续恢复与清空互相取消行号栏更新
    const debouncedUpdateInputLineNumberWidth = debounce(() => updateLineNumberWidth(runtime.inputEditor), 150);
    const debouncedUpdateOutputLineNumberWidth = debounce(() => updateLineNumberWidth(runtime.outputEditor), 150);

    const pendingAnimationFrames = new Set<number>();

    const requestTrackedAnimationFrame = (callback: FrameRequestCallback): number => {
        const frameId = requestAnimationFrame((time) => {
            pendingAnimationFrames.delete(frameId);
            callback(time);
        });
        pendingAnimationFrames.add(frameId);
        return frameId;
    };

    const cancelPendingAnimationFrames = () => {
        pendingAnimationFrames.forEach((frameId) => cancelAnimationFrame(frameId));
        pendingAnimationFrames.clear();
    };

    const waitForNextFrame = (): Promise<void> =>
        new Promise((resolve) => {
            requestTrackedAnimationFrame(() => resolve());
        });

    // 创建输入编辑器
    const createInputEditor = () => {
        if (!inputEditorContainer.value) return;

        const inputOptions = getEditorOptions(indentSize.value, false, inputContentLanguage.value, true, 1, 0, false, inputEffectiveSingleLine.value);
        // 显式持有 model 所有权，使引导演示可以安全分离它而不被 Monaco 连带销毁撤销历史
        const initialModel = monacoApi.editor.createModel('', inputContentLanguage.value);
        try {
            runtime.inputEditor = monacoApi.editor.create(inputEditorContainer.value, { ...inputOptions, model: initialModel });
        } catch (error) {
            initialModel.dispose();
            throw error;
        }
        optimizeLargeEditorLineMapping(runtime.inputEditor);
        currentInputLineCount.value = getEditorLineCount(runtime.inputEditor);

        observers.getInputTextareaObserver()?.disconnect();
        const nextTextareaObserver = ensureMonacoTextareaAttrs(inputEditorContainer.value, 'monaco-input-editor');
        observers.setInputTextareaObserver(nextTextareaObserver);
        pushDisposables(inputEditorDisposables, attachMonacoContextMenuTheme(runtime.inputEditor));

        nextTick(() => {
            observers.getInputTextareaObserver()?.syncNow();

            if (runtime.inputEditor) {
                const editor = runtime.inputEditor;
                pushDisposables(inputEditorDisposables, editor.onDidPaste(() => {
                    const model = editor.getModel();
                    if (!model) return;
                    syncEditorDisplayOptions(editor, model.getLanguageId(), indentSize.value);
                }));
            }
        });

        refreshInputMarkersListener();
    };

    // 创建输出编辑器
    const createOutputEditor = () => {
        if (!outputEditorContainer.value) return;

        const options = getEditorOptions(indentSize.value, true, 'json', true, 1, 0, false, outputEffectiveSingleLine.value);
        const initialModel = monacoApi.editor.createModel('', 'json');
        try {
            runtime.outputEditor = monacoApi.editor.create(outputEditorContainer.value, { ...options, model: initialModel });
        } catch (error) {
            initialModel.dispose();
            throw error;
        }
        optimizeLargeEditorLineMapping(runtime.outputEditor);
        observers.getOutputTextareaObserver()?.disconnect();
        const nextTextareaObserver = ensureMonacoTextareaAttrs(outputEditorContainer.value, 'monaco-output-editor');
        observers.setOutputTextareaObserver(nextTextareaObserver);
        pushDisposables(outputEditorDisposables, attachMonacoContextMenuTheme(runtime.outputEditor));
        nextTick(() => {
            observers.getOutputTextareaObserver()?.syncNow();
        });
    };

    // 配置 JSON Schema 支持
    const configureJsonSchemaSupport = () => {
        const model = runtime.inputEditor?.getModel();
        const isJsonModel = model?.getLanguageId() === 'json';

        if ((!enableDiagnostics.value || !isJsonModel) && model) {
            monacoApi.editor.setModelMarkers(model, 'json', []);
            inputEditorErrors.value = [];
            currentErrorIndex.value = -1;
        }
        if (!enableDiagnostics.value) {
            for (const diffModel of [diffMode.getDiffLeftEditor()?.getModel(), diffMode.getDiffRightEditor()?.getModel()]) {
                if (diffModel && !diffModel.isDisposed()) {
                    monacoApi.editor.setModelMarkers(diffModel, 'json', []);
                }
            }
        }

        configureJsonLanguageFeatures(enableDiagnostics.value);
    };

    // 配置输入编辑器
    const configureInputEditor = () => {
        if (!runtime.inputEditor) return;

        configureJsonSchemaSupport();
        syncEditorDisplayOptions(runtime.inputEditor, 'json', indentSize.value, '');

        runtime.inputEditor.setValue('');
        inputHasContent.value = false;
        updateInputEditorConfig('json');
        maxLevel.value = 0;
        selectedLevel.value = 0;

        pushDisposables(inputEditorDisposables, setupDoubleClickSelectString(runtime.inputEditor, false));
        pushDisposables(inputEditorDisposables, attachEditorHttpLinks(runtime.inputEditor, { getLabels: () => pickEditorHttpLinkLabels(settingsTxt.value) }));
        pushDisposables(inputEditorDisposables, trackEditorFocus(runtime.inputEditor));

        pushDisposables(inputEditorDisposables, registerEncodingActions(runtime.inputEditor, { includeJwtDecode: true }));
        pushDisposables(inputEditorDisposables, registerInputDiffTransferActions(runtime.inputEditor));
        pushDisposables(inputEditorDisposables, registerClipboardActions(runtime.inputEditor));
        pushDisposables(inputEditorDisposables, registerProcessingActions(runtime.inputEditor));
        filterBuiltinContextMenuActions(runtime.inputEditor, HIDDEN_CONTEXT_MENU_COMMAND_IDS);

        pushDisposables(inputEditorDisposables, setupSelectionListener(runtime.inputEditor, inputEditorStatus));

        let prevInputLineCount = getEditorLineCount(runtime.inputEditor);
        let prevInputLength = getEditorValueLength(runtime.inputEditor);
        pushDisposables(inputEditorDisposables, runtime.inputEditor.onDidChangeModel(() => {
            onInputModelOrContentChanged?.();
            cancelPendingLevelAnalysis();
            if (repair.busy.value) {
                const wasRepairing = repair.repairing.value;
                repair.cancel();
                if (wasRepairing) showMessageWarning(settingsTxt.value.repairInputChanged);
            }
            scheduleUnsafeLongLineDetection('input', runtime.inputEditor);
            prevInputLineCount = getEditorLineCount(runtime.inputEditor);
            prevInputLength = getEditorValueLength(runtime.inputEditor);
            currentInputLineCount.value = prevInputLineCount;
            refreshInputMarkersListener();
            syncInputEditorIndentFromContent();
            syncEditorLargeFileOptions(runtime.inputEditor, true, inputEffectiveSingleLine.value);
            debouncedUpdateInputLineNumberWidth();
        }));
        pushDisposables(inputEditorDisposables, runtime.inputEditor.onDidChangeModelContent((e) => {
            onInputModelOrContentChanged?.();
            if (repair.busy.value) {
                const wasRepairing = repair.repairing.value;
                repair.cancel();
                if (wasRepairing) showMessageWarning(settingsTxt.value.repairInputChanged);
            }
            scheduleUnsafeLongLineDetection('input', runtime.inputEditor, e);
            const model = runtime.inputEditor?.getModel();
            const lineCount = getEditorLineCount(runtime.inputEditor);
            const currentInputLength = getEditorValueLength(runtime.inputEditor);
            const isWholeDocReplaced = isWholeDocumentContentReplacement(e, prevInputLength);
            currentInputLineCount.value = lineCount;

            const isFullReplace = e.changes.some((change) => {
                const replacedLines = change.range.endLineNumber - change.range.startLineNumber + 1;
                return replacedLines >= prevInputLineCount && change.text.includes('\n');
            });
            const FOLDING_RESET_MAX_LINES = 300000;
            if (!suppression.isSuppressingFoldingReset() && (isFullReplace || isWholeDocReplaced) && lineCount < FOLDING_RESET_MAX_LINES) {
                const resettingEditor = runtime.inputEditor;
                resettingEditor?.updateOptions({ folding: false });
                nextTick(() => {
                    if (resettingEditor && runtime.inputEditor === resettingEditor && resettingEditor.getModel() === model && !model?.isDisposed()) {
                        resettingEditor.updateOptions({ folding: true });
                    }
                });
            }
            if (e.isUndoing || e.isRedoing || isFullReplace || isWholeDocReplaced) {
                syncInputEditorIndentFromContent();
            }
            prevInputLineCount = lineCount;
            prevInputLength = currentInputLength;
            syncEditorLargeFileOptions(runtime.inputEditor, true, inputEffectiveSingleLine.value);

            debouncedUpdateInputLineNumberWidth();
            const hasModelContent = Boolean(currentInputLength > 0);
            inputHasContent.value = hasModelContent;
            const suppressAnalysis = suppression.isSuppressingContentLevelAnalysis();
            if (!suppressAnalysis) scheduleInputLevelAnalysis(hasModelContent);
            if (typeof onInputContentChanged === 'function') onInputContentChanged();
            if (isWholeDocReplaced && !suppressAnalysis && runtime.outputEditor) {
                if (getEditorValueLength(runtime.outputEditor) > 0 || outputType.value !== 'json') {
                    clearOutputFoldingInfo();
                    outputType.value = 'json';
                    setOutputEditorValue('', 'json', true);
                }
            }
        }));
    };

    // 配置输出编辑器
    const configureOutputEditor = () => {
        if (!runtime.outputEditor) return;

        syncEditorDisplayOptions(runtime.outputEditor, 'json');
        pushDisposables(outputEditorDisposables, setupDoubleClickSelectString(runtime.outputEditor));
        pushDisposables(outputEditorDisposables, attachEditorHttpLinks(runtime.outputEditor, { getLabels: () => pickEditorHttpLinkLabels(settingsTxt.value) }));
        pushDisposables(outputEditorDisposables, setupSelectionListener(runtime.outputEditor, outputEditorStatus));
        setupFoldingInfoDisplay(runtime.outputEditor);
        pushDisposables(outputEditorDisposables, trackEditorFocus(runtime.outputEditor));
        pushDisposables(outputEditorDisposables, registerOutputDiffTransferActions(runtime.outputEditor));
        pushDisposables(outputEditorDisposables, registerReadonlyClipboardActions(runtime.outputEditor));
        filterBuiltinContextMenuActions(runtime.outputEditor, HIDDEN_CONTEXT_MENU_COMMAND_IDS);
        outputHasContent.value = getEditorValueLength(runtime.outputEditor) > 0;

        let prevOutputLineCount = getEditorLineCount(runtime.outputEditor);
        pushDisposables(outputEditorDisposables, runtime.outputEditor.onDidChangeModel(() => {
            clearOutputFoldingInfo();
            outputHasContent.value = getEditorValueLength(runtime.outputEditor) > 0;
            scheduleUnsafeLongLineDetection('output', runtime.outputEditor);
            prevOutputLineCount = getEditorLineCount(runtime.outputEditor);
            syncOutputEditorIndentFromContent();
            syncEditorLargeFileOptions(runtime.outputEditor, outputType.value === 'json', outputEffectiveSingleLine.value);
            debouncedUpdateOutputLineNumberWidth();
        }));
        pushDisposables(outputEditorDisposables, runtime.outputEditor.onDidChangeModelContent((e) => {
            clearOutputFoldingInfo();
            outputHasContent.value = getEditorValueLength(runtime.outputEditor) > 0;
            if (!runtime.applyingFormatResult) { repair.cancel(); repair.comparisonId.value = ''; }
            scheduleUnsafeLongLineDetection('output', runtime.outputEditor, e);
            const lineCount = getEditorLineCount(runtime.outputEditor);
            const isFullReplace = e.changes.some((change) => {
                const replacedLines = change.range.endLineNumber - change.range.startLineNumber + 1;
                return replacedLines >= prevOutputLineCount && change.text.includes('\n');
            });

            if (e.isUndoing || e.isRedoing || isFullReplace) {
                syncOutputEditorIndentFromContent();
            }

            prevOutputLineCount = lineCount;
            syncEditorLargeFileOptions(runtime.outputEditor, outputType.value === 'json', outputEffectiveSingleLine.value);
            debouncedUpdateOutputLineNumberWidth();
        }));
    };

    let lastDepthDegradationBand = getDepthDegradationBand(maxLevel.value);
    watch(maxLevel, (nextDepth) => {
        const nextBand = getDepthDegradationBand(nextDepth);
        if (nextBand === lastDepthDegradationBand) return;
        lastDepthDegradationBand = nextBand;
        if (runtime.inputEditor?.getModel()?.getLanguageId() === 'json') {
            syncEditorLargeFileOptions(runtime.inputEditor, true, inputEffectiveSingleLine.value);
        }
        if (runtime.outputEditor && outputType.value === 'json') {
            syncEditorLargeFileOptions(runtime.outputEditor, true, outputEffectiveSingleLine.value);
        }
    });

    const initializeEditorLayout = () =>
        initializeWorkbenchEditorLayout({
            inputEditor: runtime.inputEditor,
            outputEditor: runtime.outputEditor,
            isUsableLayoutSize,
            setupSyncScroll,
            editorsInitialized,
            scheduleStartupGc,
        });

    const setupResizeObservers = () => {
        if (typeof ResizeObserver === 'undefined') return;

        const onContainerResize = () => {
            if (isResizing?.value) return;
            handleResize();
        };

        const inputContainer = inputEditorContainer.value?.parentElement;
        if (inputContainer && !observers.getInputResizeObserver()) {
            const resizeObserver = new ResizeObserver(onContainerResize);
            resizeObserver.observe(inputContainer);
            observers.setInputResizeObserver(resizeObserver);
        }

        const outputContainer = outputEditorContainer.value?.parentElement;
        if (outputContainer && !observers.getOutputResizeObserver()) {
            const resizeObserver = new ResizeObserver(onContainerResize);
            resizeObserver.observe(outputContainer);
            observers.setOutputResizeObserver(resizeObserver);
        }
    };

    const initializeNormalEditors = async () => {
        try {
            if (!inputEditorContainer.value || !outputEditorContainer.value) {
                return;
            }

            createInputEditor();
            configureInputEditor();

            await waitForNextFrame();

            if (!outputEditorContainer.value) {
                return;
            }

            createOutputEditor();
            configureOutputEditor();

            // 模型与容器均已就绪；按恢复路径完成收尾，避免已创建的编辑器多空等一帧
            initializeEditorLayout();
            setupResizeObservers();
            await onAfterEditorsInitialized();
        } catch (error: unknown) {
            showMessageError(settingsTxt.value.msgEditorInitFail(getErrorMessage(error)));
        }
    };

    return {
        updateEditorStatus,
        setupSelectionListener,
        setupDoubleClickSelectString,
        writeProcessingResultToOutput,
        registerProcessingActions,
        registerInputDiffTransferActions,
        registerOutputDiffTransferActions,
        registerClipboardActions,
        registerReadonlyClipboardActions,
        registerEncodingActions,
        filterBuiltinContextMenuActions,
        applyBatchAffix,
        handleResize,
        createInputEditor,
        createOutputEditor,
        configureJsonSchemaSupport,
        configureInputEditor,
        configureOutputEditor,
        initializeEditorLayout,
        setupResizeObservers,
        requestTrackedAnimationFrame,
        cancelPendingAnimationFrames,
        initializeNormalEditors,
    };
}
