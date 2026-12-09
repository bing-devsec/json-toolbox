import type { ComputedRef, Ref } from 'vue';
import { ref, computed, watch, onBeforeUnmount, nextTick } from 'vue';
import { parseTree, findNodeAtOffset, getNodePath, getLocation, type Node as JsonAstNode } from 'jsonc-parser';
import { countSelectionMatches } from '../utils/monaco/selectionMatchCount';
import { getModelUtf8ByteLength } from '../utils/monaco/modelUtf8ByteLength';
import { findJsonStringRangeByPrefix } from '../utils/monaco/jsonStringHitTest';
import { showMessageError, showMessageSuccess, showMessageWarning } from '@/utils/jsonToolMessage';
import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { monacoApi, optimizeLargeEditorLineMapping } from '../utils/monaco/monacoRuntime';
import { createModelLanguageSetter } from '../utils/monaco/optionalLanguageLoader';
import { getJsonToolEditorTypography } from '../utils/monaco/editorTypography';
import { useEditorContextMenu } from '../composables/useEditorContextMenu';
import { useJsonLevelAnalysis } from '../composables/useJsonLevelAnalysis';
import { setupJsonFoldingInfoDisplay } from '../composables/useJsonFoldingInfoDisplay';
import { useJsonFoldingLevels } from '../composables/useJsonFoldingLevels';
import { useJsonFoldingSummaryPrecompute } from '../composables/useJsonFoldingSummaryPrecompute';
import { formatFileSize } from '../utils/byteUtils';
import { type EditorContentLanguage, debounce, detectInputLanguage } from '../utils/common';
import { detectIndentSize as detectIndentSizeRaw } from '../utils/monaco/indentUtils';
import { getModelDisplayIndentSize } from '../utils/monaco/modelIndentSize';
import { JSON_TOOL_EDITOR_HORIZONTAL_SCROLLBAR_THICKNESS, JSON_TOOL_EDITOR_SCROLLBAR_THICKNESS } from '../utils/monaco/editorScrollbar';
import { JSON_TOOL_UNSAFE_LONG_LINE_THRESHOLD, getJsonToolLongLineViewOptions } from '../utils/monaco/editorWordWrap';
import { normalizeJsonNumberLiteral, tryParseHighPrecisionWrapper, tryReadHighPrecisionWrapperObject } from '../utils/jsonEngine';
import { getJsonToolThemeForLanguage } from '../utils/monaco/monacoThemes';
import { ensureMonacoTextareaAttrs, type MonacoTextareaAttrObserver } from '../utils/monaco/monacoTextareaAttrs';
import { detachFormControlsForUnmount } from '../utils/dom/detachFormControls';
import { getChangedLineRanges } from '../utils/monaco/changedLineRanges';
import type { UseDiffModeReturn } from '../composables/useDiffMode';
import type { AffixMode } from '../composables/useEditorContextMenu';
import type { useJsonEngine } from '../composables/useJsonEngine';
import type { useJsonRepair } from '../composables/useJsonRepair';
import type { useMonacoLanguageRegistry } from '../composables/useMonacoLanguageRegistry';
import type { JsonToolThemeMode, SortMethod, SortOrder } from '../composables/useToolSettings';
import type { InterfaceStyle } from '../../themes/ids';
import type { JsonParseResult } from '../utils/jsonEngine';
import type { JsonToolOutputType } from '../utils/jsonToolLocaleTransition';
import type { SettingsTxt } from '../utils/i18n';
import type { WorkbenchRuntimeState } from './context';

type JsonEngineInstance = ReturnType<typeof useJsonEngine>;
type JsonRepairInstance = ReturnType<typeof useJsonRepair>;
type MonacoLanguageRegistry = ReturnType<typeof useMonacoLanguageRegistry>;

export interface UseWorkbenchEditorsDeps {
    props: { locale?: 'zh' | 'en' };
    runtime: WorkbenchRuntimeState;
    settingsTxt: ComputedRef<SettingsTxt>;
    themeMode: Ref<JsonToolThemeMode>;
    interfaceStyle: Ref<InterfaceStyle>;
    isTabPageClosing: Ref<boolean>;
    diffMode: UseDiffModeReturn;
    jsonEngine: JsonEngineInstance;
    preprocessJSON: (input: string, options?: { preserveNumberLiterals?: boolean; encodingMode?: boolean }) => JsonParseResult;
    repair: JsonRepairInstance;
    outputType: Ref<JsonToolOutputType>;
    maxLevel: Ref<number>;
    maxFoldableLevel: Ref<number | null>;
    selectedLevel: Ref<number>;
    inputContentLanguage: Ref<EditorContentLanguage>;
    indentSize: Ref<number>;
    wordWrap: Ref<boolean>;
    stickyScroll: Ref<boolean>;
    fontSize: Ref<number>;
    showMinimap: Ref<boolean>;
    enableDiagnostics: Ref<boolean>;
    syncScrollEnabled: Ref<boolean>;
    editorsInitialized: Ref<boolean>;
    editorRuntimeReady: Ref<boolean>;
    inputEditorErrors: Ref<monaco.editor.IMarker[]>;
    currentErrorIndex: Ref<number>;
    currentInputLineCount: Ref<number>;
    countLinesWithoutSplit: (text: string) => number;
    editorContainerWidth: Ref<number>;
    inputEditorContainer: Ref<HTMLElement | null>;
    outputEditorContainer: Ref<HTMLElement | null>;
    isMonacoLanguageRegistered: MonacoLanguageRegistry['isMonacoLanguageRegistered'];
    ensureMonacoLanguageRegistered: MonacoLanguageRegistry['ensureMonacoLanguageRegistered'];
    configureJsonLanguageFeatures: MonacoLanguageRegistry['configureJsonLanguageFeatures'];
    affixDialogVisible: Ref<boolean>;
    affixPrefixMode: Ref<AffixMode>;
    affixSuffixMode: Ref<AffixMode>;
    affixPrefixValue: Ref<string>;
    affixSuffixValue: Ref<string>;
    sortMethod: Ref<SortMethod>;
    sortOrder: Ref<SortOrder>;
    JSON_PREVIEW_TOKENIZATION_MAX_LINES: number;
    JSON_PREVIEW_TOKENIZATION_MAX_CHARS: number;
    JSON_FOLDING_MAXIMUM_REGIONS: number;
    LARGE_EDITOR_LINE_THRESHOLD: number;
    LARGE_EDITOR_CHAR_THRESHOLD: number;
    getMainEditorContainer: () => HTMLElement | null;
    isUsableLayoutSize: (value: number | undefined) => value is number;
    scheduleStartupGc: () => void;
    isWalkthroughActive: () => boolean;
    hasInputContent: () => boolean;
    onSetInputHasContent: (hasContent: boolean) => void;
    onSyncWordWrap: () => void;
    onAfterEditorsInitialized: () => Promise<void> | void;
    onInputModelOrContentChanged?: () => void;
}

export function useWorkbenchEditors(deps: UseWorkbenchEditorsDeps) {
    const {
        props,
        runtime,
        settingsTxt,
        themeMode,
        interfaceStyle,
        isTabPageClosing,
        diffMode,
        jsonEngine,
        preprocessJSON,
        repair,
        outputType,
        maxLevel,
        maxFoldableLevel,
        selectedLevel,
        inputContentLanguage,
        indentSize,
        wordWrap,
        stickyScroll,
        fontSize,
        showMinimap,
        enableDiagnostics,
        syncScrollEnabled,
        editorsInitialized,
        editorRuntimeReady,
        inputEditorErrors,
        currentErrorIndex,
        currentInputLineCount,
        countLinesWithoutSplit,
        editorContainerWidth,
        inputEditorContainer,
        outputEditorContainer,
        isMonacoLanguageRegistered,
        ensureMonacoLanguageRegistered,
        configureJsonLanguageFeatures,
        affixDialogVisible,
        affixPrefixMode,
        affixSuffixMode,
        affixPrefixValue,
        affixSuffixValue,
        sortMethod,
        sortOrder,
        JSON_PREVIEW_TOKENIZATION_MAX_LINES,
        JSON_PREVIEW_TOKENIZATION_MAX_CHARS,
        JSON_FOLDING_MAXIMUM_REGIONS,
        LARGE_EDITOR_LINE_THRESHOLD,
        LARGE_EDITOR_CHAR_THRESHOLD,
        getMainEditorContainer,
        isUsableLayoutSize,
        scheduleStartupGc,
        isWalkthroughActive,
        hasInputContent,
        onSetInputHasContent,
        onSyncWordWrap,
        onAfterEditorsInitialized,
        onInputModelOrContentChanged,
    } = deps;

    const walkthrough = {
        active: {
            get value() {
                return isWalkthroughActive();
            },
        },
    };
    const inputHasContent = {
        get value() {
            return hasInputContent();
        },
        set value(next: boolean) {
            onSetInputHasContent(next);
        },
    };

const isLongLineWrapLocked = ref(false);
const inputHasUnsafeLongLine = ref(false);
const outputHasUnsafeLongLine = ref(false);
// Detection alone keeps Monaco's native single-line + Show more behavior.
// Wrapping is requested only when the user explicitly expands an unsafe line.
const inputLongLineWrapRequested = ref(false);
const outputLongLineWrapRequested = ref(false);
// wordWrap=true 的历史语义是“单行显示”。保护状态只覆盖被展开的一侧，
// 另一侧继续使用用户偏好；这也是左右状态栏独立恢复按钮的基础。
const inputEffectiveSingleLine = computed(() => (inputLongLineWrapRequested.value ? false : wordWrap.value));
const outputEffectiveSingleLine = computed(() => (outputLongLineWrapRequested.value ? false : wordWrap.value));
const restoreLongLinePreview = (side: LongLineEditorSide) => {
    const requested = side === 'input' ? inputLongLineWrapRequested : outputLongLineWrapRequested;
    if (!requested.value) return;
    requested.value = false;
    syncLongLineWrapLock();
};

let normalModeInputSnapshot = '';
let normalModeOutputSnapshot = '';
let normalModeInputViewState: monaco.editor.ICodeEditorViewState | null = null;
let normalModeOutputViewState: monaco.editor.ICodeEditorViewState | null = null;

let normalEditorRestoreGeneration = 0;
let normalEditorsDisposed = false;
onBeforeUnmount(() => {
    runtime.normalEditorsDisposed = true;
    normalEditorRestoreGeneration++;
});


// ==================== Tab/Storage（IndexedDB + 标签页隔离） ====================

// ==================== 编辑器生命周期 ====================

const getOutputEditorLanguage = () => {
    switch (outputType.value) {
        case 'yaml':
            return 'yaml';
        case 'toml':
            return 'toml';
        case 'xml':
            return 'xml';
        case 'go':
            return 'go';
        case 'typescript':
            return 'typescript';
        case 'java':
            return 'java';
        case 'python':
            return 'python';
        case 'cpp':
            return 'cpp';
        case 'text':
            return 'plaintext';
        default:
            return 'json';
    }
};

const cacheNormalEditorsState = () => {
    repair.cancel();
    // While optional languages load, the snapshots are the only owners of the text.
    // Missing editors must not turn a rapid Diff/locale transition into an empty draft.
    if (runtime.inputEditor) {
        normalModeInputSnapshot = runtime.inputEditor.getValue();
        normalModeInputViewState = runtime.inputEditor.saveViewState();
    }
    if (runtime.outputEditor) {
        normalModeOutputSnapshot = runtime.outputEditor.getValue();
        normalModeOutputViewState = runtime.outputEditor.saveViewState();
    }
};

const destroyNormalEditors = () => {
    normalEditorRestoreGeneration++;
    cancelPendingLevelAnalysis();
    if (inputEditorResizeObserver) {
        inputEditorResizeObserver.disconnect();
        inputEditorResizeObserver = null;
    }
    if (inputEditorTextareaAttrObserver) {
        inputEditorTextareaAttrObserver.disconnect();
        inputEditorTextareaAttrObserver = null;
    }
    if (outputEditorResizeObserver) {
        outputEditorResizeObserver.disconnect();
        outputEditorResizeObserver = null;
    }
    if (outputEditorTextareaAttrObserver) {
        outputEditorTextareaAttrObserver.disconnect();
        outputEditorTextareaAttrObserver = null;
    }
    if (inputMarkersListener) {
        inputMarkersListener.dispose();
        inputMarkersListener = null;
    }
    if (runtime.inputEditor) {
        diffMode.clearInputSendToDiffContextKeys();
        disposeInputEditorWithModel();
    }
    if (runtime.outputEditor) {
        disposeOutputEditorWithModel();
    }
    if (typeof clearTrackedEditorTimers === 'function') clearTrackedEditorTimers();
    editorsInitialized.value = false;
    inputEditorErrors.value = [];
    currentErrorIndex.value = -1;
    inputEditorStatus.value = '';
    outputEditorStatus.value = '';
};

const restoreNormalEditors = async () => {
    const generation = ++normalEditorRestoreGeneration;
    const isCurrent = () => generation === normalEditorRestoreGeneration
        && !runtime.normalEditorsDisposed && !isTabPageClosing.value && !diffMode.isDiffMode.value;
    if (!isCurrent() || runtime.inputEditor || runtime.outputEditor) return;
    // Restore text immediately after Vue mounts the containers. The model language
    // setter loads optional highlighting independently with per-model stale guards.
    await nextTick();
    if (!isCurrent() || runtime.inputEditor || runtime.outputEditor || !inputEditorContainer.value || !outputEditorContainer.value) return;

    createInputEditor();
    createOutputEditor();
    configureInputEditor();
    configureOutputEditor();

    const inputSnapshot = normalModeInputSnapshot;
    const outputSnapshot = normalModeOutputSnapshot;
    const inputViewState = normalModeInputViewState;
    const outputViewState = normalModeOutputViewState;
    normalModeInputSnapshot = '';
    normalModeOutputSnapshot = '';
    normalModeInputViewState = null;
    normalModeOutputViewState = null;

    if (runtime.inputEditor) {
        setInputEditorValue(inputSnapshot, detectInputLanguage(inputSnapshot));
    }
    if (runtime.outputEditor) {
            setOutputEditorValue(
                outputSnapshot,
                getOutputEditorLanguage(),
                outputType.value === 'json',
                outputType.value === 'go' || outputType.value === 'java' || outputType.value === 'python' || outputType.value === 'cpp'
                    ? 4
                    : outputType.value === 'typescript'
                        ? 2
                        : undefined,
            );
    }

    initializeEditorLayout();
    setupResizeObservers();
    refreshInputEditorErrors();

    // Creation helpers assign these outer refs; TypeScript cannot track those writes.
    const restoredInput = runtime.inputEditor as monaco.editor.IStandaloneCodeEditor | null;
    const restoredOutput = runtime.outputEditor as monaco.editor.IStandaloneCodeEditor | null;
    nextTick(() => {
        if (!isCurrent() || runtime.inputEditor !== restoredInput || runtime.outputEditor !== restoredOutput) return;
        if (inputViewState) {
            runtime.inputEditor?.restoreViewState(inputViewState);
        }
        if (outputViewState) {
            runtime.outputEditor?.restoreViewState(outputViewState);
        }
        if (runtime.inputEditor) {
            updateLineNumberWidth(runtime.inputEditor);
            updateEditorHeight(runtime.inputEditor);
        }
        if (runtime.outputEditor) {
            updateLineNumberWidth(runtime.outputEditor);
            updateEditorHeight(runtime.outputEditor);
        }
        refreshEditorStatus(runtime.inputEditor, inputEditorStatus);
        refreshEditorStatus(runtime.outputEditor, outputEditorStatus);
    });
};

// ==================== Diff 模式 composable

const detectIndentSizeWrapper = (content: string, fallback: number = indentSize.value): number => detectIndentSizeRaw(content, fallback);

const getDisplayIndentSizeForContent = (language: string, content: string, fallback: number = indentSize.value): number => {
    if (language !== 'json') return fallback;
    return detectIndentSizeWrapper(content, fallback);
};

const updateModelDisplayOptions = (
    model: monaco.editor.ITextModel,
    displayIndentSize: number,
    insertSpaces: boolean = true,
) => {
    const options: monaco.editor.ITextModelUpdateOptions = {
        tabSize: displayIndentSize,
        indentSize: displayIndentSize,
        insertSpaces,
    };

    model.updateOptions(options);
};

const modelLanguageSetter = createModelLanguageSetter<monaco.editor.ITextModel>(
    isMonacoLanguageRegistered,
    ensureMonacoLanguageRegistered,
    (model, language) => monacoApi.editor.setModelLanguage(model, language),
);
onBeforeUnmount(() => modelLanguageSetter.dispose());
const ensureModelLanguage = (model: monaco.editor.ITextModel, language: string) => {
    void modelLanguageSetter.set(model, language).catch(() => {
        if (!isTabPageClosing.value) showMessageError(settingsTxt.value.msgConvertFail(language));
    });
};

const updateEditorDisplayIndentOptions = (editor: monaco.editor.IStandaloneCodeEditor, displayIndentSize: number) => {
    editor.updateOptions({ tabSize: displayIndentSize, indentSize: displayIndentSize } as monaco.editor.IEditorOptions);
};

const syncEditorDisplayOptions = (
    editor: monaco.editor.IStandaloneCodeEditor,
    language?: string,
    fallbackIndentSize: number = indentSize.value,
    content?: string,
): number => {
    const model = editor.getModel();
    const resolvedLanguage = language ?? model?.getLanguageId() ?? 'json';
    const displayIndentSize = content == null
        ? getModelDisplayIndentSize(model, resolvedLanguage, fallbackIndentSize)
        : getDisplayIndentSizeForContent(resolvedLanguage, content, fallbackIndentSize);

    if (model && !model.isDisposed()) {
        updateModelDisplayOptions(model, displayIndentSize);
    }
    updateEditorDisplayIndentOptions(editor, displayIndentSize);

    return displayIndentSize;
};

const forceJsonModelTokenization = (model: monaco.editor.ITextModel | null) => {
    if (!model || model.isDisposed() || model.getLanguageId() !== 'json') return;

    const lineCount = model.getLineCount();
    const contentLength = model.getValueLength();
    if (lineCount > JSON_PREVIEW_TOKENIZATION_MAX_LINES || contentLength > JSON_PREVIEW_TOKENIZATION_MAX_CHARS) return;

    const tokenization = (model as any).tokenization;
    if (!tokenization?.forceTokenization) return;

    tokenization.resetTokenization?.();
    tokenization.forceTokenization(lineCount);
};

type LongLineEditorSide = 'input' | 'output';
const longLineDetectionRevision: Record<LongLineEditorSide, number> = { input: 0, output: 0 };
const longLineScannedModels: Record<LongLineEditorSide, monaco.editor.ITextModel | null> = { input: null, output: null };

const syncLongLineWrapLock = () => {
    const shouldLock = inputLongLineWrapRequested.value || outputLongLineWrapRequested.value;
    const wasLocked = isLongLineWrapLocked.value;
    isLongLineWrapLocked.value = shouldLock;
    // Even when the global lock was already on, the newly requested side still
    // needs its own forced-wrap options applied. Only the warning is transition-based.
    onSyncWordWrap();

    if (shouldLock && !wasLocked) {
        const locale = props.locale === 'en' ? 'en-US' : 'zh-CN';
        showMessageWarning(settingsTxt.value.msgLongLineWrapForced(JSON_TOOL_UNSAFE_LONG_LINE_THRESHOLD.toLocaleString(locale)), 7000);
    }
};

const setUnsafeLongLinePresence = (side: LongLineEditorSide, hasUnsafeLongLine: boolean) => {
    const target = side === 'input' ? inputHasUnsafeLongLine : outputHasUnsafeLongLine;
    const requested = side === 'input' ? inputLongLineWrapRequested : outputLongLineWrapRequested;
    const clearsRequest = !hasUnsafeLongLine && requested.value;
    if (!hasUnsafeLongLine) requested.value = false;
    if (target.value === hasUnsafeLongLine && !clearsRequest) return;
    target.value = hasUnsafeLongLine;
    syncLongLineWrapLock();
};

const requestLongLineWrap = (side: LongLineEditorSide) => {
    const requested = side === 'input' ? inputLongLineWrapRequested : outputLongLineWrapRequested;
    requested.value = true;
    syncLongLineWrapLock();
};

// 大文件按时间片扫描，避免为了判断是否存在一条超长行而阻塞百万行文件的主线程。
// 单行转义结果走同步快路径，因此会在 Monaco 首次渲染前立即开启保护。
const scheduleUnsafeLongLineDetection = (side: LongLineEditorSide, editor: monaco.editor.IStandaloneCodeEditor | null, event?: monaco.editor.IModelContentChangedEvent) => {
    const revision = ++longLineDetectionRevision[side];
    const model = editor?.getModel();
    if (!model || model.isDisposed()) {
        longLineScannedModels[side] = null;
        setUnsafeLongLinePresence(side, false);
        return;
    }

    if (model.getValueLength() <= JSON_TOOL_UNSAFE_LONG_LINE_THRESHOLD) {
        longLineScannedModels[side] = model;
        setUnsafeLongLinePresence(side, false);
        return;
    }

    const lineCount = model.getLineCount();
    if (lineCount === 1) {
        longLineScannedModels[side] = model;
        setUnsafeLongLinePresence(side, model.getLineLength(1) > JSON_TOOL_UNSAFE_LONG_LINE_THRESHOLD);
        return;
    }

    const hadUnsafeLine = side === 'input' ? inputHasUnsafeLongLine.value : outputHasUnsafeLongLine.value;
    const canScanChanges = event && !event.isFlush && longLineScannedModels[side] === model && !hadUnsafeLine;
    const ranges = canScanChanges ? getChangedLineRanges(event.changes, lineCount) : [{ start: 1, end: lineCount }];
    longLineScannedModels[side] = null;
    let rangeIndex = 0;
    let lineNumber = ranges[0]?.start ?? lineCount + 1;
    const scanTimeSlice = () => {
        if (longLineDetectionRevision[side] !== revision || model.isDisposed() || editor?.getModel() !== model) return;

        const startedAt = performance.now();
        let inspected = 0;
        while (rangeIndex < ranges.length && inspected < 50000) {
            if (model.getLineLength(lineNumber) > JSON_TOOL_UNSAFE_LONG_LINE_THRESHOLD) {
                longLineScannedModels[side] = model;
                setUnsafeLongLinePresence(side, true);
                return;
            }
            lineNumber++;
            if (lineNumber > ranges[rangeIndex].end) {
                rangeIndex++;
                lineNumber = ranges[rangeIndex]?.start ?? lineCount + 1;
            }
            inspected++;
            if ((inspected & 1023) === 0 && performance.now() - startedAt >= 8) break;
        }

        if (rangeIndex >= ranges.length) {
            longLineScannedModels[side] = model;
            setUnsafeLongLinePresence(side, false);
            return;
        }
        scheduleTrackedEditorTimer(scanTimeSlice, 0);
    };

    scanTimeSlice();
};

let inputEditorResizeObserver: ResizeObserver | null = null; // 输入编辑器容器大小监听器
let inputEditorTextareaAttrObserver: MonacoTextareaAttrObserver | null = null;
const {
    getFoldingSummaryIndex,
    cancelFoldingInfoWorker,
    resetPrecomputedFoldingInfo,
    clearOutputFoldingInfo,
    precomputeFoldingInfo,
    schedulePrecomputeFoldingInfo,
    shouldPrecomputeFoldingInfo,
    getFoldingInfoPrecomputeDelay,
} = useJsonFoldingSummaryPrecompute({
    getOutputEditor: () => runtime.outputEditor as any,
});

const { isFoldLevelDisabled, isSelectedFoldLevelDisabled, resolveMaxFoldableLevel, refreshMaxFoldableLevel, foldByIndentation } = useJsonFoldingLevels({
    selectedLevel,
    maxFoldableLevel,
    getOutputEditor: () => runtime.outputEditor,
});

let outputEditorResizeObserver: ResizeObserver | null = null; // 输出编辑器容器大小监听器
let outputEditorTextareaAttrObserver: MonacoTextareaAttrObserver | null = null;


// 编辑器状态栏信息
const inputEditorStatus = ref('');
const outputEditorStatus = ref('');
// 注：diff 左右两侧的状态栏文本由 useDiffMode composable 内部维护，
// 通过 DIFF_MODE_INJECTION_KEY 提供给 JsonToolDiffPane 子组件读取。

const refreshEditorStatus = (editor: monaco.editor.IStandaloneCodeEditor | null, statusRef: { value: string }) => {
    nextTick(() => updateEditorStatus(editor, statusRef));
};

const disposeTextModel = (model: monaco.editor.ITextModel | null | undefined) => {
    if (model && !model.isDisposed()) {
        model.dispose();
    }
};

const disposeAll = (disposables: monaco.IDisposable[]) => {
    for (const disposable of disposables) {
        try {
            disposable?.dispose?.();
        } catch {
            // Ignore disposal errors from mocked or already-disposed instances.
        }
    }
    disposables.length = 0;
};

const pushDisposables = (target: monaco.IDisposable[], items: monaco.IDisposable | monaco.IDisposable[] | void) => {
    if (!items) return;
    if (Array.isArray(items)) {
        for (const item of items) {
            if (item && typeof item.dispose === 'function') target.push(item);
        }
    } else if (typeof items.dispose === 'function') {
        target.push(items);
    }
};

const trackedEditorTimers = new Set<ReturnType<typeof setTimeout>>();
const scheduleTrackedEditorTimer = (callback: () => void, delay: number) => {
    const timer = setTimeout(() => {
        trackedEditorTimers.delete(timer);
        callback();
    }, delay);
    trackedEditorTimers.add(timer);
    return timer;
};
const clearTrackedEditorTimers = () => {
    for (const timer of trackedEditorTimers) {
        clearTimeout(timer);
    }
    trackedEditorTimers.clear();
};

const inputEditorDisposables: monaco.IDisposable[] = [];
const outputEditorDisposables: monaco.IDisposable[] = [];
const syncScrollDisposables: monaco.IDisposable[] = [];

const disposeOutputEditorWithModel = () => {
    if (!runtime.outputEditor) return;

    const editor = runtime.outputEditor;
    const domNode = typeof editor.getContainerDomNode === 'function' ? editor.getContainerDomNode() : null;
    clearOutputFoldingInfo();
    clearLastFocusedEditor(editor);
    longLineDetectionRevision.output++;
    longLineScannedModels.output = null;
    if (typeof disposeAll === 'function') {
        disposeAll(syncScrollDisposables);
        disposeAll(outputEditorDisposables);
    }
    const model = editor.getModel();
    editor.dispose();
    disposeTextModel(model);
    if (typeof detachFormControlsForUnmount === 'function') {
        detachFormControlsForUnmount(domNode, { clearRoot: true });
    }
    runtime.outputEditor = null;
};

const disposeInputEditorWithModel = () => {
    if (!runtime.inputEditor) return;

    const editor = runtime.inputEditor;
    const domNode = typeof editor.getContainerDomNode === 'function' ? editor.getContainerDomNode() : null;
    clearLastFocusedEditor(editor);
    longLineDetectionRevision.input++;
    longLineScannedModels.input = null;
    if (typeof disposeAll === 'function') {
        disposeAll(syncScrollDisposables);
        disposeAll(inputEditorDisposables);
    }
    const model = editor.getModel();
    editor.dispose();
    disposeTextModel(model);
    if (typeof detachFormControlsForUnmount === 'function') {
        detachFormControlsForUnmount(domNode, { clearRoot: true });
    }
    runtime.inputEditor = null;
};

const shouldUsePreparedJsonModel = (content: string): boolean => {
    if (content.length > JSON_PREVIEW_TOKENIZATION_MAX_CHARS) return false;
    return countLinesWithoutSplit(content) <= JSON_PREVIEW_TOKENIZATION_MAX_LINES;
};

const setOutputEditorValue = (
    content: string,
    language: string = 'json',
    enableLargeFileFolding: boolean = language === 'json',
    customIndentSize?: number,
): boolean => {
    if (!runtime.outputEditor) return false;
    // A different output action supersedes an ordinary asynchronous format operation.
    if (!runtime.applyingFormatResult) { repair.cancel(); repair.comparisonId.value = ''; }

    const resolvedLanguage = language === 'text' ? 'plaintext' : language;

    if (resolvedLanguage === 'json' && shouldUsePreparedJsonModel(content)) {
        const previousModel = runtime.outputEditor.getModel();
        const displayIndentSize = getDisplayIndentSizeForContent(resolvedLanguage, content, customIndentSize ?? indentSize.value);
        const nextModel = monacoApi.editor.createModel(content, resolvedLanguage);

        updateModelDisplayOptions(nextModel, displayIndentSize);
        forceJsonModelTokenization(nextModel);
        runtime.outputEditor.setModel(nextModel);

        if (previousModel !== nextModel) {
            disposeTextModel(previousModel);
        }
    } else {
        runtime.outputEditor.setValue(content);
    }

    updateOutputEditorConfig(resolvedLanguage, enableLargeFileFolding, customIndentSize);
    updateLineNumberWidth(runtime.outputEditor);
    updateEditorHeight(runtime.outputEditor);
    refreshEditorStatus(runtime.outputEditor, outputEditorStatus);
    return true;
};

const getLineNumbersMinChars = (lineCount: number) => Math.max(2, String(lineCount).length) + 1;

// 更新编辑器行号宽度
const updateLineNumberWidth = (editor: monaco.editor.IStandaloneCodeEditor | null) => {
    if (!editor) return;

    const lineCount = editor.getModel()?.getLineCount() || 0;
    const minChars = getLineNumbersMinChars(lineCount);
    // Monaco layout() renders synchronously, even when its options and size did
    // not change. Read the current options so model swaps and other callers that
    // change line-number settings cannot leave a cached width stale.
    const options = editor.getRawOptions();
    if (options.lineNumbers === 'on' && options.lineNumbersMinChars === minChars) return;

    editor.updateOptions({
        lineNumbers: 'on',
        lineNumbersMinChars: minChars,
    });

    // 必须调用 layout() 才能让行号宽度更新生效
    editor.layout();
};

// 更新编辑器高度
const updateEditorHeight = (editor: monaco.editor.IStandaloneCodeEditor | null) => {
    if (!editor) return;

    // 获取 Monaco 编辑器实例的容器（.monaco-editor-instance）
    const editorInstance = editor.getContainerDomNode();

    // 获取父容器（.monaco-editor-container），这是实际控制高度的容器
    const editorContainer = editorInstance.parentElement;
    if (!editorContainer) return;

    // 使用父容器的高度，确保编辑器不会超出容器范围
    const containerHeight = editorContainer.clientHeight;
    const containerWidth = editorContainer.clientWidth;
    if (!isUsableLayoutSize(containerWidth) || !isUsableLayoutSize(containerHeight)) {
        return;
    }

    // window resize 和 ResizeObserver 可能在同一帧触发，尺寸未变时避免重复渲染。
    const layout = editor.getLayoutInfo();
    if (layout.width === containerWidth && layout.height === containerHeight) return;

    editor.layout({
        width: containerWidth,
        height: containerHeight,
    });
};

// 更新编辑器布局
const updateEditorLayout = () => {
    updateEditorHeight(runtime.inputEditor);
    updateEditorHeight(runtime.outputEditor);
};

const getEditorLineCount = (editor: monaco.editor.IStandaloneCodeEditor | null) => editor?.getModel()?.getLineCount() || 1;

const getLargeFileOptions = (enableLargeFileFolding: boolean) =>
    enableLargeFileFolding
        ? {
              foldingMaximumRegions: JSON_FOLDING_MAXIMUM_REGIONS,
              largeFileOptimizations: true,
          }
        : {};

const isLargeEditorContent = (lineCount: number, contentLength: number) =>
    lineCount >= LARGE_EDITOR_LINE_THRESHOLD || contentLength >= LARGE_EDITOR_CHAR_THRESHOLD;

// 保留普通引导线，只有聚焦且启用括号引导线时才显示激活效果。
const getEditorGuideOptions = (enableBracketPairs: boolean, isFocused: boolean): monaco.editor.IGuidesOptions => ({
    indentation: true,
    bracketPairs: enableBracketPairs,
    bracketPairsHorizontal: enableBracketPairs && isFocused ? 'active' : false,
    highlightActiveBracketPair: enableBracketPairs && isFocused,
    highlightActiveIndentation: enableBracketPairs && isFocused,
});

const syncEditorGuideFocus = (editor: monaco.editor.IStandaloneCodeEditor) => {
    const current = editor.getOption(monacoApi.editor.EditorOption.guides);
    const enableBracketPairs = current.bracketPairs !== false;
    const next = getEditorGuideOptions(enableBracketPairs, editor.hasWidgetFocus());
    if (
        current.indentation === next.indentation &&
        current.bracketPairs === next.bracketPairs &&
        current.bracketPairsHorizontal === next.bracketPairsHorizontal &&
        current.highlightActiveBracketPair === next.highlightActiveBracketPair &&
        current.highlightActiveIndentation === next.highlightActiveIndentation
    ) {
        return;
    }
    editor.updateOptions({ guides: next });
};

// 异步扫描尚未完成前，用户也可能点击 Monaco 的 “Show more”。捕获危险长度并立即进入
// 强制换行保护；安全长度继续交给 Monaco 原生 longLinesHelper 展开。
const handleUnsafeLongLineMouseDown = (event: MouseEvent, side: 'input' | 'output') => {
    const element = event.target instanceof Element ? event.target : null;
    if (!element?.closest('.mtkoverflow')) return;

    const editor = side === 'input' ? runtime.inputEditor : runtime.outputEditor;
    const model = editor?.getModel();
    if (!editor || !model || model.isDisposed()) return;

    const mouseTarget = editor.getTargetAtClientPoint(event.clientX, event.clientY);
    const lineNumber = mouseTarget?.position?.lineNumber;
    const lineLength = lineNumber ? model.getLineLength(lineNumber) : model.getLineCount() === 1 ? model.getLineLength(1) : model.getValueLength();
    // Monaco's longLinesHelper does not expand only this line: it sets the
    // editor-wide stopRenderingLineAfter option. If any line in this editor is
    // unsafe, clicking *any* Show more must be intercepted; otherwise a short
    // line's button can expand an unsafe line elsewhere without protection.
    const editorHasUnsafeLine = side === 'input' ? inputHasUnsafeLongLine.value : outputHasUnsafeLongLine.value;
    if (!editorHasUnsafeLine && lineLength <= JSON_TOOL_UNSAFE_LONG_LINE_THRESHOLD) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    // Expanding this line is the explicit opt-in to wrapping. Until this click,
    // the editor keeps Monaco's native single-line preview + Show more control.
    setUnsafeLongLinePresence(side, true);
    requestLongLineWrap(side);
};

const ensureProcessingFeatureAvailable = () => {
    if (repair.repairing.value) return false;
    // Ordinary formatting has no waiting UI; a new processing action takes precedence.
    repair.cancel();
    return true;
};

const ensureCollapseFeatureAvailable = () => true;

const nonJsonIndentationFoldingLanguages = new Set<EditorContentLanguage | 'typescript'>(['yaml', 'toml', 'xml', 'html', 'css', 'plaintext', 'typescript']);

const getFoldingStrategyForLanguage = (language: string) => {
    return nonJsonIndentationFoldingLanguages.has(language as EditorContentLanguage) ? ('indentation' as const) : ('auto' as const);
};

// 获取编辑器配置
const getEditorOptions = (
    size: number,
    isReadOnly: boolean = false,
    language: string = 'json',
    enableLargeFileFolding: boolean = false,
    lineCount: number = 1,
    contentLength: number = 0,
    isFocused: boolean = false,
    singleLineDisplay: boolean = wordWrap.value,
) => {
    const isLargeEditor = isLargeEditorContent(lineCount, contentLength);

    return {
        // 基础配置
        value: '',
        language,
        theme: getJsonToolThemeForLanguage(language, themeMode.value),
        readOnly: isReadOnly || walkthrough.active.value,
        // Keep the native textarea truthful without changing editable paste handling.
        domReadOnly: isReadOnly || walkthrough.active.value,
        ariaLabel: isReadOnly ? settingsTxt.value.previewEditorAriaLabel : settingsTxt.value.inputEditorAriaLabel,
        cursorBlinking: 'blink' as const, // 确保光标闪烁
        cursorStyle: 'line' as const, // 细线光标
        renderLineHighlightOnlyWhenFocus: true, // 仅在编辑器聚焦时显示当前行高亮

        // 外观配置
        // 当前行高亮只绘制一个可见行，性能成本很低；大文件模式也保留，
        // 否则用户在数十万行内容中很难确认光标所在位置。
        renderLineHighlight: 'line' as const,
        minimap: { enabled: !isLargeEditor && showMinimap.value },
        lineNumbers: 'on' as const, // 启用行号
        lineNumbersMinChars: getLineNumbersMinChars(lineCount),
        roundedSelection: false, // 启用圆角选择
        renderIndentGuides: true, // 始终显示缩进指南线
        lineDecorationsWidth: 2, // 缩小行号与折叠箭头之间的 gutter 间距
        renderWhitespace: 'none' as const, // 禁用空白字符显示
        contextmenu: true, // 输入区和只读预览区都使用 Monaco 右键菜单；内置项通过 filterBuiltinContextMenuActions 过滤

        // 滚动配置
        scrollBeyondLastLine: false, // 禁止滚动超过最后一行
        smoothScrolling: !isLargeEditor,
        fixedOverflowWidgets: true, // 使溢出窗口(如提示、自动完成)固定显示
        stickyScroll: { enabled: !isLargeEditor && stickyScroll.value },
        padding: { bottom: 0 },

        // 横向滚动条按需显示但不占内容高度，避免底部固定留白和折叠时高度跳变。
        scrollbar: {
            horizontal: 'auto' as const,
            verticalScrollbarSize: JSON_TOOL_EDITOR_SCROLLBAR_THICKNESS,
            horizontalScrollbarSize: JSON_TOOL_EDITOR_HORIZONTAL_SCROLLBAR_THICKNESS,
            verticalSliderSize: JSON_TOOL_EDITOR_SCROLLBAR_THICKNESS,
            horizontalSliderSize: JSON_TOOL_EDITOR_HORIZONTAL_SCROLLBAR_THICKNESS,
            ignoreHorizontalScrollbarInContentHeight: true,
            useShadows: false,
        },

        // 折叠配置
        folding: true, // 启用代码折叠功能（这是基础配置，必须开启）
        foldingStrategy: getFoldingStrategyForLanguage(language),
        ...getLargeFileOptions(enableLargeFileFolding),

        // 编辑器配置
        links: !isLargeEditor,
        tabSize: size, //  使用传入的大小作为Tab宽度
        indentSize: size, // 使用传入的大小作为缩进宽度
        ...getJsonToolLongLineViewOptions(singleLineDisplay),
        ...getJsonToolEditorTypography(fontSize.value),
        autoClosingBrackets: 'languageDefined' as const, // 根据语言自动闭合括号
        autoClosingQuotes: 'languageDefined' as const, // 根据语言自动闭合引号
        formatOnPaste: false, // 启用粘贴时自动格式化
        maxUndoRedoEntries: 100, // 历史记录可撤销/重做的最大步数为100
        useTabStops: false, // 禁用TabStop
        maxTokenizationLineLength: isLargeEditor ? 200000 : 20000000,
        selectionHighlight: !isLargeEditor,
        occurrencesHighlight: isLargeEditor ? ('off' as const) : ('singleFile' as const),
        renderValidationDecorations: isLargeEditor && isReadOnly ? ('off' as const) : ('on' as const),
        matchBrackets: isLargeEditor ? ('near' as const) : ('always' as const),
        guides: getEditorGuideOptions(!isLargeEditor, isFocused),
        bracketPairColorization: {
            enabled: !isLargeEditor,
        },

        // 添加可访问性支持配置
        quickSuggestions: false,
        find: {
            // 配置查找组件
            addExtraSpaceOnTop: false, // 查找框顶部不添加额外空间
            autoFindInSelection: 'multiline' as const, // 不自动在选择区域内查找
            seedSearchStringFromSelection: 'always' as const, // 不使用选择内容作为查找初始内容
            globalFindClipboard: false, // 禁用全局查找剪贴板
        },

        // Unicode 高亮配置 - 禁用中文等非基本ASCII字符的黄色方框高亮
        unicodeHighlight: { ambiguousCharacters: false },
    };
};

const syncEditorLargeFileOptions = (editor: monaco.editor.IStandaloneCodeEditor | null, enableLargeFileFolding: boolean = false, singleLineDisplay: boolean = wordWrap.value) => {
    if (!editor) return;
    const lineCount = getEditorLineCount(editor);
    const contentLength = editor.getModel()?.getValueLength() ?? 0;
    const isLargeEditor = isLargeEditorContent(lineCount, contentLength);
    editor.updateOptions({
        ...getLargeFileOptions(enableLargeFileFolding),
        // 动态进入或退出大文件模式时都保留当前行背景，与初始化选项一致。
        renderLineHighlight: 'line' as const,
        minimap: { enabled: !isLargeEditor && showMinimap.value },
        smoothScrolling: !isLargeEditor,
        stickyScroll: { enabled: !isLargeEditor && stickyScroll.value },
        links: !isLargeEditor,
        ...getJsonToolLongLineViewOptions(singleLineDisplay),
        maxTokenizationLineLength: isLargeEditor ? 200000 : 20000000,
        selectionHighlight: !isLargeEditor,
        occurrencesHighlight: isLargeEditor ? ('off' as const) : ('singleFile' as const),
        matchBrackets: isLargeEditor ? ('near' as const) : ('always' as const),
        guides: getEditorGuideOptions(!isLargeEditor, editor.hasWidgetFocus()),
        bracketPairColorization: {
            enabled: !isLargeEditor,
        },
    });
};

const getFoldLevelOptionLabel = (level: number): string => {
    if (isFoldLevelDisabled(level)) {
        return settingsTxt.value.levelLabel(level);
    }
    return settingsTxt.value.levelLabel(level);
};

const updateInputEditorConfig = (language?: EditorContentLanguage) => {
    if (!runtime.inputEditor) return;

    const resolvedLanguage = language ?? detectInputLanguage(runtime.inputEditor.getValue() || '');
    inputContentLanguage.value = resolvedLanguage;

    let displayIndentSize = indentSize.value;
    const model = runtime.inputEditor.getModel();
    if (model) {
        ensureModelLanguage(model, resolvedLanguage);
        monacoApi.editor.setTheme(getJsonToolThemeForLanguage(resolvedLanguage, themeMode.value));
        displayIndentSize = syncEditorDisplayOptions(runtime.inputEditor, resolvedLanguage, indentSize.value);

        if (resolvedLanguage !== 'json') {
            monacoApi.editor.setModelMarkers(model, 'json', []);
            inputEditorErrors.value = [];
            currentErrorIndex.value = -1;
        } else {
            configureJsonSchemaSupport();
        }
    }

    runtime.inputEditor.updateOptions(
        getEditorOptions(
            displayIndentSize,
            false,
            resolvedLanguage,
            true,
            getEditorLineCount(runtime.inputEditor),
            runtime.inputEditor.getModel()?.getValueLength() ?? 0,
            runtime.inputEditor.hasWidgetFocus(),
            inputEffectiveSingleLine.value,
        ),
    );
    syncEditorDisplayOptions(runtime.inputEditor, resolvedLanguage, indentSize.value);
    if (resolvedLanguage === 'json') {
        forceJsonModelTokenization(runtime.inputEditor.getModel());
    }
    refreshInputEditorErrors();
    updateLineNumberWidth(runtime.inputEditor);
    updateEditorHeight(runtime.inputEditor);
};

// 更新输出编辑器配置（包括模型选项，确保缩进指南线正确显示）
const updateOutputEditorConfig = (language: string = 'json', enableLargeFileFolding: boolean = false, customIndentSize?: number) => {
    if (!runtime.outputEditor) return;

    const fallbackIndentSize = customIndentSize ?? indentSize.value;
    let displayIndentSize = fallbackIndentSize;
    const model = runtime.outputEditor.getModel();
    if (model) {
        ensureModelLanguage(model, language);
        monacoApi.editor.setTheme(getJsonToolThemeForLanguage(language, themeMode.value));
        displayIndentSize = getModelDisplayIndentSize(model, language, fallbackIndentSize);
        updateModelDisplayOptions(model, displayIndentSize);
    }

    // 更新编辑器配置
    runtime.outputEditor.updateOptions(
        getEditorOptions(
            displayIndentSize,
            true,
            language,
            enableLargeFileFolding,
            getEditorLineCount(runtime.outputEditor),
            runtime.outputEditor.getModel()?.getValueLength() ?? 0,
            runtime.outputEditor.hasWidgetFocus(),
            outputEffectiveSingleLine.value,
        ),
    );
    syncEditorDisplayOptions(runtime.outputEditor, language, fallbackIndentSize);
    if (language === 'json') {
        forceJsonModelTokenization(runtime.outputEditor.getModel());
    }

    updateLineNumberWidth(runtime.outputEditor);
    updateEditorHeight(runtime.outputEditor);
    refreshMaxFoldableLevel(language).catch(() => {});
};

const syncInputEditorIndentFromContent = () => {
    if (!runtime.inputEditor) return;

    const model = runtime.inputEditor.getModel();
    if (!model || model.isDisposed()) return;

    syncEditorDisplayOptions(runtime.inputEditor, model.getLanguageId(), indentSize.value);
};

const syncOutputEditorIndentFromContent = () => {
    if (!runtime.outputEditor) return;

    const model = runtime.outputEditor.getModel();
    if (!model || model.isDisposed()) return;

    syncEditorDisplayOptions(runtime.outputEditor, model.getLanguageId(), indentSize.value);
};

watch([themeMode, interfaceStyle], ([mode]) => {
    if (!editorRuntimeReady.value) return;
    const activeThemeLanguage = inputContentLanguage.value === 'toml' || getOutputEditorLanguage() === 'toml' ? 'toml' : inputContentLanguage.value;
    monacoApi.editor.setTheme(getJsonToolThemeForLanguage(activeThemeLanguage, mode));
});

let lastFocusedEditor: monaco.editor.IStandaloneCodeEditor | null = null;

const trackEditorFocus = (editor: monaco.editor.IStandaloneCodeEditor) => {
    return editor.onDidFocusEditorWidget(() => {
        lastFocusedEditor = editor;
    });
};

const openFindWidgetWithFocus = (editor: monaco.editor.IStandaloneCodeEditor) => {
    editor.focus();
    scheduleTrackedEditorTimer(() => {
        if (!editor.getModel() || editor.getModel()?.isDisposed()) return;
        const findController = editor.getContribution('editor.contrib.findController') as any;
        if (findController) {
            findController.start({
                forceRevealReplace: false,
                seedSearchStringFromSelection: 'always',
                shouldFocus: 1,
            });
        } else {
            editor.getAction('actions.find')?.run();
        }
        scheduleTrackedEditorTimer(() => {
            if (!editor.getModel() || editor.getModel()?.isDisposed()) return;
            const containers = [editor.getDomNode(), editor.getContainerDomNode()];
            for (const container of containers) {
                if (!container) continue;
                const findInput =
                    container.querySelector<HTMLTextAreaElement>('.find-widget .monaco-inputbox textarea') ||
                    container.querySelector<HTMLInputElement>('.find-widget .monaco-inputbox input');
                if (findInput) {
                    findInput.focus();
                    return;
                }
            }
        }, 50);
    }, 0);
};

const handleGlobalFind = (event: KeyboardEvent) => {
    if (!((event.metaKey || event.ctrlKey) && event.key === 'f')) return;

    const target = event.target as HTMLElement | null;
    if (!target) return;

    const isInsideJsonTool = target.closest('.json-tool-container');
    if (!isInsideJsonTool) return;

    event.preventDefault();
    event.stopPropagation();

    const inputPanel = inputEditorContainer.value?.closest('.editor-panel');
    const outputPanel = outputEditorContainer.value?.closest('.editor-panel');
    const diffLeftHost = diffMode.diffLeftEditorContainer.value?.closest('.diff-cell-left');
    const diffRightHost = diffMode.diffRightEditorContainer.value?.closest('.diff-cell-right');

    let targetEditor: monaco.editor.IStandaloneCodeEditor | null = null;

    if (diffMode.isDiffMode.value) {
        // Diff 模式：根据点击/聚焦位置定位到左右 diff 编辑器，
        // 兜底使用 lastFocusedEditor（已记录最近聚焦的 diff 编辑器），
        // 再不行则默认使用左侧 diff 编辑器。
        const dLeft = diffMode.getDiffLeftEditor();
        const dRight = diffMode.getDiffRightEditor();
        if (diffLeftHost && diffLeftHost.contains(target)) {
            targetEditor = dLeft;
        } else if (diffRightHost && diffRightHost.contains(target)) {
            targetEditor = dRight;
        } else if (lastFocusedEditor && (lastFocusedEditor === dLeft || lastFocusedEditor === dRight)) {
            targetEditor = lastFocusedEditor;
        } else {
            targetEditor = dLeft || dRight;
        }
    } else if (inputPanel && inputPanel.contains(target)) {
        targetEditor = runtime.inputEditor;
    } else if (outputPanel && outputPanel.contains(target)) {
        targetEditor = runtime.outputEditor;
    } else if (lastFocusedEditor) {
        targetEditor = lastFocusedEditor;
    } else {
        targetEditor = runtime.inputEditor;
    }

    if (targetEditor) {
        openFindWidgetWithFocus(targetEditor);
    }
};

// 设置折叠信息显示（在折叠区域显示 n keys 或 n items）
const setupFoldingInfoDisplay = (editor: monaco.editor.IStandaloneCodeEditor) => {
    setupJsonFoldingInfoDisplay(editor, {
        getSummaryIndex: getFoldingSummaryIndex,
        getOutputType: () => outputType.value,
    });
};
const findStringRangeByAst = (model: monaco.editor.ITextModel, position: monaco.Position): monaco.Range | null => {
    const languageId = model.getLanguageId();
    if (languageId !== 'json') {
        return null;
    }

    const content = model.getValue();
    const maxOffset = content.length;
    const rawOffset = model.getOffsetAt(position);
    const prefixMatch = findJsonStringRangeByPrefix(content, Math.min(rawOffset, maxOffset));
    if (prefixMatch) {
        const start = model.getPositionAt(prefixMatch.offset);
        const end = model.getPositionAt(prefixMatch.offset + prefixMatch.length);
        return new monacoApi.Range(start.lineNumber, start.column, end.lineNumber, end.column);
    }

    const root = parseTree(content, [], {
        allowTrailingComma: true,
        disallowComments: false,
        allowEmptyContent: true,
    });

    if (!root) {
        return null;
    }

    const candidateOffsets = Array.from(new Set([Math.min(rawOffset, maxOffset), Math.min(Math.max(rawOffset - 1, 0), maxOffset)]));

    const findInnermostStringNode = (node: JsonAstNode, targetOffset: number): JsonAstNode | null => {
        const nodeEnd = node.offset + node.length;
        const isWithinNode = targetOffset >= node.offset && targetOffset < nodeEnd;
        const isAtRightBoundary = targetOffset === nodeEnd;

        if (!isWithinNode && !isAtRightBoundary) {
            return null;
        }

        if (node.children) {
            for (const child of node.children) {
                const matched = findInnermostStringNode(child, targetOffset);
                if (matched) {
                    return matched;
                }
            }
        }

        if (node.type === 'string' && node.length >= 2) {
            return node;
        }

        return null;
    };

    for (const candidateOffset of candidateOffsets) {
        const matchedNode = findInnermostStringNode(root, candidateOffset);
        if (!matchedNode || matchedNode.length < 2) {
            continue;
        }

        const start = model.getPositionAt(matchedNode.offset);
        const end = model.getPositionAt(matchedNode.offset + matchedNode.length);
        return new monacoApi.Range(start.lineNumber, start.column, end.lineNumber, end.column);
    }

    return null;
};

// 兜底：按当前行扫描，查找字符串的完整范围（包括引号）
const findStringRangeByScan = (model: monaco.editor.ITextModel, position: monaco.Position): monaco.Range | null => {
    const lineNumber = position.lineNumber;
    const column = position.column;
    const lineContent = model.getLineContent(lineNumber);

    // Monaco 的 column 是从 1 开始的，转换为数组索引（从 0 开始）
    const currentIndex = column - 1;

    // 辅助函数：检查指定位置是否是转义的引号
    const isEscapedQuote = (index: number, content: string): boolean => {
        if (index <= 0) return false;
        let backslashCount = 0;
        let i = index - 1;
        // 向前查找连续的反斜杠
        while (i >= 0 && content[i] === '\\') {
            backslashCount++;
            i--;
        }
        // 如果反斜杠数量是奇数，说明引号被转义了
        return backslashCount % 2 === 1;
    };

    // 辅助函数：从指定位置向前查找最近的未转义的引号
    const findStartQuote = (startIndex: number, content: string): number | null => {
        for (let i = startIndex; i >= 0; i--) {
            if (content[i] === '"' && !isEscapedQuote(i, content)) {
                return i;
            }
        }
        return null;
    };

    // 辅助函数：从指定位置向后查找最近的未转义的引号
    const findEndQuote = (startIndex: number, content: string): number | null => {
        for (let i = startIndex; i < content.length; i++) {
            if (content[i] === '"' && !isEscapedQuote(i, content)) {
                return i;
            }
        }
        return null;
    };

    // 策略1: 如果当前位置是引号，判断它是开始还是结束
    if (currentIndex < lineContent.length && lineContent[currentIndex] === '"' && !isEscapedQuote(currentIndex, lineContent)) {
        // 尝试向后查找结束引号（假设这是开始引号）
        const endQuote = findEndQuote(currentIndex + 1, lineContent);
        if (endQuote !== null) {
            // 验证：检查这个范围是否包含当前位置
            if (currentIndex <= endQuote) {
                return new monacoApi.Range(lineNumber, currentIndex + 1, lineNumber, endQuote + 2);
            }
        }

        // 尝试向前查找开始引号（假设这是结束引号）
        const startQuote = findStartQuote(currentIndex - 1, lineContent);
        if (startQuote !== null) {
            // 验证：检查这个范围是否包含当前位置
            if (startQuote <= currentIndex) {
                return new monacoApi.Range(lineNumber, startQuote + 1, lineNumber, currentIndex + 2);
            }
        }
    }

    // 策略2: 当前位置不是引号，或者引号匹配失败，从当前位置向前查找字符串开始
    // 首先找到最近的未转义引号（可能是开始或结束）
    let nearestQuote = findStartQuote(currentIndex, lineContent);

    if (nearestQuote === null) {
        return null;
    }

    // 尝试将这个引号作为开始引号，向后查找结束引号
    const endQuote = findEndQuote(nearestQuote + 1, lineContent);
    if (endQuote !== null) {
        // 验证：当前位置是否在这个字符串范围内（包括引号）
        if (currentIndex >= nearestQuote && currentIndex <= endQuote + 1) {
            return new monacoApi.Range(lineNumber, nearestQuote + 1, lineNumber, endQuote + 2);
        }
    }

    // 策略3: 如果上面的策略失败，尝试将最近的引号作为结束引号，向前查找开始引号
    const startQuote = findStartQuote(nearestQuote - 1, lineContent);
    if (startQuote !== null) {
        // 验证：当前位置是否在这个字符串范围内（包括引号）
        if (currentIndex >= startQuote && currentIndex <= nearestQuote + 1) {
            return new monacoApi.Range(lineNumber, startQuote + 1, lineNumber, nearestQuote + 2);
        }
    }

    return null;
};

// 查找字符串的完整范围（包括引号）
const findStringRange = (model: monaco.editor.ITextModel, position: monaco.Position): monaco.Range | null => {
    return findStringRangeByAst(model, position) ?? findStringRangeByScan(model, position);
};

const formatJsonPath = (segments: Array<string | number>): string => {
    if (segments.length === 0) return '';

    let result = '';
    for (const segment of segments) {
        if (typeof segment === 'number') {
            result += `[${segment}]`;
        } else if (!result) {
            result = segment;
        } else {
            result += `.${segment}`;
        }
    }
    return result;
};

const getJsonPathAtPosition = (model: monaco.editor.ITextModel, position: monaco.Position): string | null => {
    if (model.getLanguageId() !== 'json') {
        return null;
    }

    const content = model.getValue();
    const maxOffset = content.length;
    const rawOffset = model.getOffsetAt(position);
    const candidateOffsets = Array.from(new Set([Math.min(rawOffset, maxOffset), Math.min(Math.max(rawOffset - 1, 0), maxOffset)]));

    for (const candidateOffset of candidateOffsets) {
        const location = getLocation(content, candidateOffset);
        if (location.isAtPropertyKey) {
            const propertyPath = formatJsonPath(location.path.filter((segment) => segment !== ''));
            if (propertyPath) {
                return propertyPath;
            }
        }
        if (location.previousNode?.type === 'property') {
            const previousPropertyPath = formatJsonPath(location.path.filter((segment) => segment !== ''));
            if (previousPropertyPath) {
                return previousPropertyPath;
            }
        }
    }

    const root = parseTree(content, [], {
        allowTrailingComma: true,
        disallowComments: false,
        allowEmptyContent: true,
    });
    if (!root) {
        return null;
    }

    for (const candidateOffset of candidateOffsets) {
        const rawNode = findNodeAtOffset(root, candidateOffset, true);
        if (!rawNode) continue;

        const targetNode = rawNode.type === 'property' ? rawNode : rawNode.parent?.type === 'property' ? rawNode.parent : rawNode;

        const path = formatJsonPath(getNodePath(targetNode));
        if (path) {
            return path;
        }
    }

    return null;
};

// 复制文本到剪贴板
const copyToClipboard = async (text: string) => {
    try {
        // 优先使用现代 Clipboard API
        if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
        } else {
            // 降级方案：使用传统方法（execCommand 已废弃，但作为兼容性降级方案）
            const textArea = document.createElement('textarea');
            textArea.value = text;
            textArea.readOnly = true; // 防止用户看到选中内容
            textArea.style.position = 'fixed';
            textArea.style.left = '-999999px';
            textArea.style.top = '-999999px';
            textArea.style.opacity = '0';
            document.body.appendChild(textArea);
            textArea.focus();
            textArea.select();
            try {
                // document.execCommand 已废弃，但作为降级方案仍可使用
                const success = document.execCommand('copy');
                if (!success) {
                    throw new Error('execCommand failed');
                }
            } catch (err) {
                // 忽略错误
            } finally {
                document.body.removeChild(textArea);
            }
        }
    } catch (err) {
        // 如果复制失败，不显示错误，静默处理
    }
};

// 更新编辑器状态栏信息
const updateEditorStatus = (editor: monaco.editor.IStandaloneCodeEditor | null, statusRef: { value: string }) => {
    if (!editor) {
        statusRef.value = '';
        return;
    }

    const model = editor.getModel();
    if (!model) {
        statusRef.value = '';
        return;
    }

    const totalLines = model.getLineCount();
    const selection = editor.getSelection();
    // 失焦时显示默认行列和实际总行数，后台更新也不能恢复旧光标或选区信息。
    if (!editor.hasWidgetFocus() || !selection) {
        statusRef.value = settingsTxt.value.statusCursor(1, 1, totalLines);
        return;
    }

    const startLine = selection.startLineNumber;
    const endLine = selection.endLineNumber;
    const startColumn = selection.startColumn;
    const endColumn = selection.endColumn;

    // 检查是否有选中内容（不是光标位置）
    const hasSelection = !selection.isEmpty();

    // 检查是否全选（从第1行第1列到最后一行的最后一列）
    const isFullSelection = hasSelection && startLine === 1 && startColumn === 1 && endLine === totalLines && endColumn === model.getLineMaxColumn(totalLines);

    if (hasSelection) {
        // 计算选中的行数
        const selectedLines = endLine - startLine + 1;

        // 如果是全选，显示文件大小
        if (isFullSelection) {
            // 不提取全文或创建整份 UTF-8 Blob，保留原有字符数与字节数语义。
            const selectedChars = model.getValueLengthInRange(selection);
            const fileSizeBytes = getModelUtf8ByteLength(model);
            const fileSize = formatFileSize(fileSizeBytes);
            statusRef.value = settingsTxt.value.statusSelectedAll(selectedLines, selectedChars, fileSize);
            return;
        }

        // 非全选仍需选中文本来统计匹配项。
        const selectedText = model.getValueInRange(selection);
        const selectedChars = selectedText.length;

        // 对于非全选的选中内容，搜索匹配项（两个区域都支持）
        if (selectedText.trim()) {
            try {
                // 在整个文档中查找所有完全匹配的位置
                // findMatches 的 isRegex 为 false 时，searchString 为纯字面量，无需转义
                const matchCount = countSelectionMatches(model, selectedText);

                // 格式化显示：行数 字符数 匹配数
                if (selectedLines === 1) {
                    if (matchCount > 1) {
                        statusRef.value = settingsTxt.value.statusSelectedCharsWithMatches(selectedChars, matchCount);
                    } else {
                        statusRef.value = settingsTxt.value.statusSelectedChars(selectedChars);
                    }
                } else {
                    if (matchCount > 1) {
                        statusRef.value = settingsTxt.value.statusSelectedLinesWithMatches(selectedLines, selectedChars, matchCount);
                    } else {
                        statusRef.value = settingsTxt.value.statusSelectedLines(selectedLines, selectedChars);
                    }
                }
            } catch (error) {
                // 如果搜索失败，回退到基本显示
                if (selectedLines === 1) {
                    statusRef.value = settingsTxt.value.statusSelectedChars(selectedChars);
                } else {
                    statusRef.value = settingsTxt.value.statusSelectedLines(selectedLines, selectedChars);
                }
            }
        } else {
            // 选中内容为空或只有空白字符，只显示基本信息
            if (selectedLines === 1) {
                statusRef.value = settingsTxt.value.statusSelectedChars(selectedChars);
            } else {
                statusRef.value = settingsTxt.value.statusSelectedLines(selectedLines, selectedChars);
            }
        }
    } else {
        // 没有选中，显示光标位置
        statusRef.value = settingsTxt.value.statusCursor(startLine, startColumn, totalLines);
    }
};

// 设置编辑器状态监听
const setupSelectionListener = (editor: monaco.editor.IStandaloneCodeEditor | null, statusRef: { value: string }) => {
    if (!editor) return [];

    // 使用组件焦点，保留编辑器内部查找等控件的状态显示。
    const focusDisposable = editor.onDidFocusEditorWidget(() => {
        syncEditorGuideFocus(editor);
        updateEditorStatus(editor, statusRef);
    });
    const blurDisposable = editor.onDidBlurEditorWidget(() => {
        syncEditorGuideFocus(editor);
        updateEditorStatus(editor, statusRef);
    });

    // 监听选择变化
    const selectionDisposable = editor.onDidChangeCursorSelection(() => {
        updateEditorStatus(editor, statusRef);
    });

    // 监听内容变化（更新总行数等信息）
    const contentDisposable = editor.onDidChangeModelContent(() => {
        updateEditorStatus(editor, statusRef);
    });

    // 监听模型替换，覆盖 setModel 写入路径。
    const modelDisposable = editor.onDidChangeModel(() => {
        updateEditorStatus(editor, statusRef);
    });

    // 初始化普通模式和 Diff 模式的引导线及状态。
    syncEditorGuideFocus(editor);
    updateEditorStatus(editor, statusRef);
    return [focusDisposable, blurDisposable, selectionDisposable, contentDisposable, modelDisposable];
};

watch(settingsTxt, () => {
    updateEditorStatus(runtime.inputEditor, inputEditorStatus);
    updateEditorStatus(runtime.outputEditor, outputEditorStatus);
    updateEditorStatus(diffMode.getDiffLeftEditor(), diffMode.diffLeftEditorStatus);
    updateEditorStatus(diffMode.getDiffRightEditor(), diffMode.diffRightEditorStatus);
});

// 设置双击选中整个字符串并复制功能
const setupDoubleClickSelectString = (editor: monaco.editor.IStandaloneCodeEditor, enableCopy: boolean = true) => {
    return editor.onMouseDown((e: monaco.editor.IEditorMouseEvent) => {
        const currentPosition = e.target.position;

        if (!currentPosition) {
            return;
        }

        if (e.event.detail === 2) {
            const model = editor.getModel();
            if (!model || model.isDisposed()) return;

            const clickPosition = new monacoApi.Position(currentPosition.lineNumber, currentPosition.column);

            const timer = setTimeout(() => {
                if (typeof trackedEditorTimers !== 'undefined') trackedEditorTimers.delete(timer);
                if (model.isDisposed() || editor.getModel() !== model) return;
                const stringRange = findStringRange(model, clickPosition);

                if (stringRange) {
                    const stringValueRange = new monacoApi.Range(
                        stringRange.startLineNumber,
                        stringRange.startColumn + 1, // 跳过开始引号
                        stringRange.endLineNumber,
                        stringRange.endColumn - 1, // 跳过结束引号
                    );

                    editor.setSelection(stringValueRange);

                    if (enableCopy) {
                        const stringValueText = model.getValueInRange(stringValueRange);
                        copyToClipboard(stringValueText);
                        showMessageSuccess(settingsTxt.value.msgStringCopied);
                    }
                }
            }, 10);
            if (typeof trackedEditorTimers !== 'undefined') trackedEditorTimers.add(timer);
        }
    });
};

const HIDDEN_CONTEXT_MENU_COMMAND_IDS = [
    'editor.action.changeAll',
    'editor.action.clipboardCutAction',
    'editor.action.clipboardCopyAction',
    'editor.action.clipboardPasteAction',
];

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

const tryParseHighPrecisionLiteral = (value: any): string | null => {
    const literal = typeof value === 'string' ? tryParseHighPrecisionWrapper(value) : tryReadHighPrecisionWrapperObject(value);
    return literal === null ? null : normalizeJsonNumberLiteral(literal);
};

const formatJsonValueForContextAction = (data: any, escapeMap: Map<string, string> = new Map(), compressed: boolean = false): string => {
    return jsonEngine.stringify(data, escapeMap, undefined, compressed);
};

const buildArrayFromTextLines = (raw: string): string => {
    const lines = raw
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);

    if (lines.length === 0) {
        throw new Error(settingsTxt.value.msgContextNoContent);
    }

    const isValidJsonArrayElement = (line: string): boolean => {
        try {
            JSON.parse(line);
            return true;
        } catch {
            return false;
        }
    };
    const elementLines = lines.map((line) => (isValidJsonArrayElement(line) ? line : JSON.stringify(line)));
    const indent = ' '.repeat(indentSize.value);
    return `[\n${elementLines.map((line) => `${indent}${line}`).join(',\n')}\n]`;
};

const transformLines = (raw: string, transform: (line: string) => string): string => {
    if (!raw.trim()) {
        throw new Error(settingsTxt.value.msgContextNoContent);
    }
    const lines = raw.split(/\r?\n/);
    // 文本若以换行结尾，split 会产生一个末尾空字符串。它代表的是"末尾换行"本身，
    // 不应该被加上前后缀（否则会凭空多出一行）。其余空行（首部或中间）都要参与 transform，
    // 这样"批量添加前后缀"对空行也能生效。
    const trailingEmpty = lines.length > 1 && lines[lines.length - 1] === '';
    return lines.map((line, idx) => (trailingEmpty && idx === lines.length - 1 ? line : transform(line))).join('\n');
};

const dedupeSimpleArray = (arr: any[]): any[] => {
    const seen = new Set<string>();
    const result: any[] = [];

    for (const item of arr) {
        let dedupeKey: string;
        if (item === null || item === undefined) {
            dedupeKey = 'null';
        } else if (typeof item === 'boolean') {
            dedupeKey = `boolean:${item}`;
        } else if (typeof item === 'number') {
            dedupeKey = `number:${String(item)}`;
        } else if (typeof item === 'string') {
            const highPrecisionLiteral = tryParseHighPrecisionLiteral(item);
            dedupeKey = highPrecisionLiteral !== null ? `number:${highPrecisionLiteral}` : `string:${item}`;
        } else {
            // 对象 / 数组：用紧凑 JSON 作为指纹，元素相同即视为重复。
            try {
                dedupeKey = `json:${JSON.stringify(item)}`;
            } catch {
                dedupeKey = `ref:${result.length}`; // 无法序列化时不去重，保留元素。
            }
        }

        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        result.push(item);
    }

    return result;
};

/**
 * 在任意层级的 JSON 树中提取指定 key 的 value：
 * - 数组节点继续递归每一项；
 * - 对象节点：先递归每个 value 寻找更深层的同名 key；
 * - 命中目标 key 时：值是简单类型（string/number/boolean/null）→ 收集；
 *                    值是复杂类型（对象/数组）→ 跳过并 +1，认为存在递归结构。
 */
const extractValuesByKey = (data: any, targetKey: string): { values: any[]; skippedComplex: number } => {
    const values: any[] = [];
    let skippedComplex = 0;

    const isComplex = (v: any) => v !== null && typeof v === 'object';

    const walk = (node: any) => {
        if (Array.isArray(node)) {
            node.forEach(walk);
            return;
        }
        if (!node || typeof node !== 'object') return;

        for (const [key, value] of Object.entries(node)) {
            if (key === targetKey) {
                if (isComplex(value)) {
                    skippedComplex += 1;
                } else {
                    values.push(value);
                }
            }
            // 即便命中目标 key，也继续往下走，以便处理嵌套同名 key 的情况。
            if (isComplex(value)) {
                walk(value);
            }
        }
    };

    walk(data);
    return { values, skippedComplex };
};

/**
 * 文本处理 / 数组处理菜单的统一写出口：写到预览区（outputEditor），
 * 不覆盖编辑区原内容。outputKind 决定预览的语言与高亮主题。
 * 当输出为 JSON 时，触发折叠区域统计的预计算，让折叠后能正确显示 n items / n keys；
 * 当输出为纯文本时，清掉之前 JSON 输出残留的折叠统计，避免错位。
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

// 右键菜单注册：拆分到 composables/useEditorContextMenu.ts。
// 这里只把当前作用域的 ref / 工具函数注入进去，拿回 6 个 register* + applyBatchAffix。
// 工具函数统一用 lambda 包一层延迟绑定，避免 TDZ —— 因为这些函数实现都在文件后段。
const {
    registerProcessingActions,
    registerInputDiffTransferActions,
    registerOutputDiffTransferActions,
    registerClipboardActions,
    registerReadonlyClipboardActions,
    registerEncodingActions,
    cancelPendingExtraction,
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
    transformLines: (raw, transform) => transformLines(raw, transform),
    buildArrayFromTextLines: (raw) => buildArrayFromTextLines(raw),
    preprocessJSON: (input, options) => preprocessJSON(input, options),
    formatJsonValueForContextAction: (data, escapeMap, compressed) => formatJsonValueForContextAction(data, escapeMap, compressed),
    dedupeSimpleArray: (arr) => dedupeSimpleArray(arr),
    extractValuesByKey: (data, key) => extractValuesByKey(data, key),
    sendInputContentToDiff: (side) => { if (!walkthrough.active.value) diffMode.sendInputContentToDiff(side); },
    sendContentToDiff: (side, content, emptyMessage) => { if (!walkthrough.active.value) diffMode.sendContentToDiff(side, content, emptyMessage); },
    setInputSendToDiffContextKeys: (left, right) => {
        diffMode.setInputSendToDiffContextKeys(left, right);
    },
    getJsonPathAtPosition: (model, position) => getJsonPathAtPosition(model, position),
    copyToClipboard: (text) => copyToClipboard(text),
});

// 添加窗口大小变化的处理函数
const handleResize = () => {
    const container = getMainEditorContainer();
    if (container) {
        editorContainerWidth.value = container.getBoundingClientRect().width;
    }
    updateEditorLayout();
    diffMode.scheduleDiffEditorLayout();
};

// 输入区和预览区必须各自维护防抖任务。若共用同一个防抖器，连续执行
// “恢复输入内容 → 清空预览内容”时，预览区会取消输入区尚未执行的更新，
// 使大文件恢复后仍沿用演示数据的窄行号栏。
const debouncedUpdateInputLineNumberWidth = debounce(() => updateLineNumberWidth(runtime.inputEditor), 150);
const debouncedUpdateOutputLineNumberWidth = debounce(() => updateLineNumberWidth(runtime.outputEditor), 150);

const { cancelPendingLevelAnalysis, destroyLevelAnalysisWorker, scheduleInputLevelAnalysis } = useJsonLevelAnalysis({
    maxLevel,
    selectedLevel,
    inputContentLanguage,
    getInputEditor: () => runtime.inputEditor,
    getOutputEditor: () => runtime.outputEditor,
    updateInputEditorConfig: (language) => updateInputEditorConfig(language),
    preprocessJson: (input) => preprocessJSON(input).data,
    getParserOptions: () => jsonEngine.resolveOptions(),
    resetPrecomputedFoldingInfo,
    clearOutputFoldingInfo,
    clearOutputEditor: () => setOutputEditorValue('', 'json', true),
    showDepthLimitError: () => showMessageError(settingsTxt.value.msgJsonLevelTooDeep),
});

const relayoutEditors = () => {
    updateEditorHeight(runtime.inputEditor);
    updateEditorHeight(runtime.outputEditor);
    diffMode.layoutDiffEditors();
    handleResize();
};

let inputMarkersListener: monaco.IDisposable | null = null;

const refreshInputEditorErrors = () => {
    const model = runtime.inputEditor?.getModel();
    if (!model || !enableDiagnostics.value || model.getLanguageId() !== 'json') {
        inputEditorErrors.value = [];
        currentErrorIndex.value = -1;
        return;
    }

    const markers = monacoApi.editor.getModelMarkers({ resource: model.uri });
    const errors = markers
        .filter((m) => m.severity === monacoApi.MarkerSeverity.Error)
        .sort((a, b) => a.startLineNumber - b.startLineNumber || a.startColumn - b.startColumn);

    inputEditorErrors.value = errors;
    if (errors.length === 0) {
        currentErrorIndex.value = -1;
        return;
    }
    if (currentErrorIndex.value < 0 || currentErrorIndex.value >= errors.length) {
        currentErrorIndex.value = 0;
    }
};

const refreshInputMarkersListener = () => {
    inputMarkersListener?.dispose();
    inputMarkersListener = null;

    const inputModel = runtime.inputEditor?.getModel();
    if (!inputModel) {
        refreshInputEditorErrors();
        return;
    }

    inputMarkersListener = monacoApi.editor.onDidChangeMarkers((uris) => {
        const hit = uris.some((u) => u.toString() === inputModel.uri.toString());
        if (!hit) return;
        refreshInputEditorErrors();
    });
    refreshInputEditorErrors();
};

let suppressContentLevelAnalysis = false;

const setInputEditorValue = (content: string, language: EditorContentLanguage = 'json',
    beforeWrite?: (model: monaco.editor.ITextModel, version: number) => void): boolean => {
    if (!runtime.inputEditor) return false;

    if (language === 'json' && shouldUsePreparedJsonModel(content)) {
        const previousModel = runtime.inputEditor.getModel();
        const displayIndentSize = getDisplayIndentSizeForContent('json', content, indentSize.value);
        const nextModel = monacoApi.editor.createModel(content, 'json');
        beforeWrite?.(nextModel, nextModel.getVersionId());

        updateModelDisplayOptions(nextModel, displayIndentSize);
        forceJsonModelTokenization(nextModel);
        runtime.inputEditor.setModel(nextModel);

        if (previousModel !== nextModel) {
            disposeTextModel(previousModel);
        }
        refreshInputMarkersListener();
    } else {
        const model = runtime.inputEditor.getModel();
        if (model) beforeWrite?.(model, model.getVersionId() + 1);
        suppressContentLevelAnalysis = true;
        try {
            runtime.inputEditor.setValue(content);
        } finally {
            suppressContentLevelAnalysis = false;
        }
    }

    inputContentLanguage.value = language;
    updateInputEditorConfig(language);
    currentInputLineCount.value = getEditorLineCount(runtime.inputEditor);
    const hasContent = content.length > 0;
    inputHasContent.value = hasContent;
    scheduleInputLevelAnalysis(hasContent);
    updateLineNumberWidth(runtime.inputEditor);
    updateEditorHeight(runtime.inputEditor);
    refreshEditorStatus(runtime.inputEditor, inputEditorStatus);
    return true;
};

const goToPrevError = () => {
    const errors = inputEditorErrors.value;
    if (!errors.length || !runtime.inputEditor) return;
    currentErrorIndex.value = currentErrorIndex.value <= 0 ? errors.length - 1 : currentErrorIndex.value - 1;
    jumpToError(errors[currentErrorIndex.value]);
};

const goToNextError = () => {
    const errors = inputEditorErrors.value;
    if (!errors.length || !runtime.inputEditor) return;
    currentErrorIndex.value = currentErrorIndex.value >= errors.length - 1 ? 0 : currentErrorIndex.value + 1;
    jumpToError(errors[currentErrorIndex.value]);
};

const jumpToError = (error: monaco.editor.IMarker) => {
    if (!runtime.inputEditor) return;
    const range = new monacoApi.Range(error.startLineNumber, error.startColumn, error.endLineNumber, error.endColumn);
    runtime.inputEditor.focus();
    runtime.inputEditor.setSelection(range);
    runtime.inputEditor.revealRangeInCenter(range);
};

// ==================== 自动保存设置到 localStorage（已抽离至 useToolSettings） ====================
// useToolSettings 内部已建立 deep watch 自动保存，这里不再重复声明。

// 创建输入编辑器
const createInputEditor = () => {
    if (!inputEditorContainer.value) return;

    const inputOptions = getEditorOptions(indentSize.value, false, inputContentLanguage.value, true, 1, 0, false, inputEffectiveSingleLine.value);
    // Explicit model ownership lets walkthroughs detach it without Monaco disposing its undo history.
    const initialModel = monacoApi.editor.createModel('', inputContentLanguage.value);
    try { runtime.inputEditor = monacoApi.editor.create(inputEditorContainer.value, { ...inputOptions, model: initialModel }); }
    catch (error) { initialModel.dispose(); throw error; }
    optimizeLargeEditorLineMapping(runtime.inputEditor);
    currentInputLineCount.value = getEditorLineCount(runtime.inputEditor);

    inputEditorTextareaAttrObserver?.disconnect();
    inputEditorTextareaAttrObserver = ensureMonacoTextareaAttrs(inputEditorContainer.value, 'monaco-input-editor');

    nextTick(() => {
        inputEditorTextareaAttrObserver?.syncNow();

        // 监听粘贴事件，自动检测并调整缩进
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

    // 默认启用大文件折叠优化（因为是输出编辑器，通常会处理较大的JSON）
    const options = getEditorOptions(indentSize.value, true, 'json', true, 1, 0, false, outputEffectiveSingleLine.value);
    const initialModel = monacoApi.editor.createModel('', 'json');
    try { runtime.outputEditor = monacoApi.editor.create(outputEditorContainer.value, { ...options, model: initialModel }); }
    catch (error) { initialModel.dispose(); throw error; }
    optimizeLargeEditorLineMapping(runtime.outputEditor);
    outputEditorTextareaAttrObserver?.disconnect();
    outputEditorTextareaAttrObserver = ensureMonacoTextareaAttrs(outputEditorContainer.value, 'monaco-output-editor');
    nextTick(() => {
        outputEditorTextareaAttrObserver?.syncNow();
    });
};

// 配置JSON Schema支持
const configureJsonSchemaSupport = () => {
    const model = runtime.inputEditor?.getModel();
    const isJsonModel = model?.getLanguageId() === 'json';

    // 关闭语法检查时，需要手动清除已有的 markers，否则红色波浪线不会消失
    if ((!enableDiagnostics.value || !isJsonModel) && model) {
        monacoApi.editor.setModelMarkers(model, 'json', []);
        inputEditorErrors.value = [];
        currentErrorIndex.value = -1;
    }

    // 空白页面保留高亮与手动补全；有 JSON 内容后再启用自动语言服务。
    configureJsonLanguageFeatures(enableDiagnostics.value);
};

// 配置输入编辑器
const configureInputEditor: () => void = () => {
    if (!runtime.inputEditor) return;

    // 配置JSON Schema支持
    configureJsonSchemaSupport();

    syncEditorDisplayOptions(runtime.inputEditor, 'json', indentSize.value, '');

    // 初始化时不加载数据，保持空白
    runtime.inputEditor.setValue('');
    inputHasContent.value = false;
    updateInputEditorConfig('json');
    maxLevel.value = 0;
    selectedLevel.value = 0;

    // 设置双击选中整个字符串（不复制到剪贴板）
    pushDisposables(inputEditorDisposables, setupDoubleClickSelectString(runtime.inputEditor, false));

    pushDisposables(inputEditorDisposables, trackEditorFocus(runtime.inputEditor));

    // 注册 Base64 / URL 编解码右键菜单（与 Diff 模式共用同一份注册逻辑）
    pushDisposables(inputEditorDisposables, registerEncodingActions(runtime.inputEditor));
    pushDisposables(inputEditorDisposables, registerInputDiffTransferActions(runtime.inputEditor));
    pushDisposables(inputEditorDisposables, registerClipboardActions(runtime.inputEditor));
    pushDisposables(inputEditorDisposables, registerProcessingActions(runtime.inputEditor));
    filterBuiltinContextMenuActions(runtime.inputEditor, HIDDEN_CONTEXT_MENU_COMMAND_IDS);

    // 设置选择变化监听
    pushDisposables(inputEditorDisposables, setupSelectionListener(runtime.inputEditor, inputEditorStatus));

    // 监听输入变化
    let prevInputLineCount = getEditorLineCount(runtime.inputEditor);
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
        currentInputLineCount.value = lineCount;

        const isFullReplace = e.changes.some((change) => {
            const replacedLines = change.range.endLineNumber - change.range.startLineNumber + 1;
            return replacedLines >= prevInputLineCount && change.text.includes('\n');
        });
        if (isFullReplace && lineCount < LARGE_EDITOR_LINE_THRESHOLD) {
            const resettingEditor = runtime.inputEditor;
            resettingEditor?.updateOptions({ folding: false });
            nextTick(() => {
                if (resettingEditor && runtime.inputEditor === resettingEditor && resettingEditor.getModel() === model && !model?.isDisposed()) {
                    resettingEditor.updateOptions({ folding: true });
                }
            });
        }
        if (e.isUndoing || e.isRedoing || isFullReplace) {
            syncInputEditorIndentFromContent();
        }
        prevInputLineCount = lineCount;
        syncEditorLargeFileOptions(runtime.inputEditor, true, inputEffectiveSingleLine.value);

        // 使用防抖更新行号宽度，避免频繁调用
        debouncedUpdateInputLineNumberWidth();
        const hasModelContent = Boolean((model?.getValueLength?.() ?? 0) > 0);
        inputHasContent.value = hasModelContent;
        if (!suppressContentLevelAnalysis) scheduleInputLevelAnalysis(hasModelContent);
    }));
};

// 配置输出编辑器
const configureOutputEditor: () => void = () => {
    if (!runtime.outputEditor) return;

    syncEditorDisplayOptions(runtime.outputEditor, 'json');
    // 设置双击选中整个字符串并复制功能
    pushDisposables(outputEditorDisposables, setupDoubleClickSelectString(runtime.outputEditor));
    // 设置选择变化监听
    pushDisposables(outputEditorDisposables, setupSelectionListener(runtime.outputEditor, outputEditorStatus));
    // 设置折叠信息显示
    setupFoldingInfoDisplay(runtime.outputEditor);
    pushDisposables(outputEditorDisposables, trackEditorFocus(runtime.outputEditor));
    pushDisposables(outputEditorDisposables, registerOutputDiffTransferActions(runtime.outputEditor));
    pushDisposables(outputEditorDisposables, registerReadonlyClipboardActions(runtime.outputEditor));
    filterBuiltinContextMenuActions(runtime.outputEditor, HIDDEN_CONTEXT_MENU_COMMAND_IDS);

    let prevOutputLineCount = getEditorLineCount(runtime.outputEditor);
    pushDisposables(outputEditorDisposables, runtime.outputEditor.onDidChangeModel(() => {
        clearOutputFoldingInfo();
        scheduleUnsafeLongLineDetection('output', runtime.outputEditor);
        prevOutputLineCount = getEditorLineCount(runtime.outputEditor);
        syncOutputEditorIndentFromContent();
        syncEditorLargeFileOptions(runtime.outputEditor, outputType.value === 'json', outputEffectiveSingleLine.value);
        debouncedUpdateOutputLineNumberWidth();
    }));
    pushDisposables(outputEditorDisposables, runtime.outputEditor.onDidChangeModelContent((e) => {
        clearOutputFoldingInfo();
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

// 使用Monaco Editor原生API的简单同步滚动
const syncScrollByNativeAPI = (sourceEditor: monaco.editor.IStandaloneCodeEditor, targetEditor: monaco.editor.IStandaloneCodeEditor) => {
    if (!sourceEditor || !targetEditor) return;

    try {
        // 获取源编辑器的滚动信息
        const sourceScrollTop = sourceEditor.getScrollTop();
        const sourceScrollLeft = sourceEditor.getScrollLeft();
        const sourceScrollHeight = sourceEditor.getScrollHeight();
        const targetScrollHeight = targetEditor.getScrollHeight();

        // 计算比例并同步滚动位置
        if (sourceScrollHeight > 0 && targetScrollHeight > 0) {
            const scrollRatio = sourceScrollTop / sourceScrollHeight;
            const targetScrollTop = Math.min(scrollRatio * targetScrollHeight, targetScrollHeight - (targetEditor.getDomNode()?.clientHeight || 0));

            // 使用Monaco Editor的原生API直接设置滚动位置
            targetEditor.setScrollTop(targetScrollTop);
            targetEditor.setScrollLeft(sourceScrollLeft);
        }
    } catch (error) {}
};

// 设置同步滚动功能
const setupSyncScroll = () => {
    disposeAll(syncScrollDisposables);
    if (!runtime.inputEditor || !runtime.outputEditor) return;

    let isSyncing = false; // 防止递归同步
    let scrollThrottleTimer: ReturnType<typeof setTimeout> | null = null; // 节流定时器

    // 输入编辑器滚动监听
    pushDisposables(syncScrollDisposables, runtime.inputEditor.onDidScrollChange(() => {
        if (!syncScrollEnabled.value || isSyncing) return;
        if (!runtime.outputEditor) return;

        // 使用节流控制同步频率，避免快速滚动时的性能问题
        if (scrollThrottleTimer) return;

        isSyncing = true;

        // 使用Monaco Editor原生API进行简单同步
        if (runtime.inputEditor && runtime.outputEditor) {
            syncScrollByNativeAPI(runtime.inputEditor, runtime.outputEditor);
        }

        // 设置节流定时器（4ms ≈ 240fps）
        scrollThrottleTimer = scheduleTrackedEditorTimer(() => {
            scrollThrottleTimer = null;
        }, 4);

        // 延迟重置同步标志，避免递归
        scheduleTrackedEditorTimer(() => {
            isSyncing = false;
        }, 10);
    }));

    // 输出编辑器滚动监听
    pushDisposables(syncScrollDisposables, runtime.outputEditor.onDidScrollChange(() => {
        if (!syncScrollEnabled.value || isSyncing) return;
        if (!runtime.inputEditor) return;

        // 使用节流控制同步频率
        if (scrollThrottleTimer) return;

        isSyncing = true;

        // 使用Monaco Editor原生API进行简单同步
        if (runtime.inputEditor && runtime.outputEditor) {
            syncScrollByNativeAPI(runtime.outputEditor, runtime.inputEditor);
        }

        // 设置节流定时器（4ms ≈ 240fps）
        scrollThrottleTimer = scheduleTrackedEditorTimer(() => {
            scrollThrottleTimer = null;
        }, 4);

        // 延迟重置同步标志，避免递归
        scheduleTrackedEditorTimer(() => {
            isSyncing = false;
        }, 10);
    }));
};

// 初始化编辑器布局
const initializeEditorLayout = () => {
    updateLineNumberWidth(runtime.inputEditor);
    updateLineNumberWidth(runtime.outputEditor);
    updateEditorHeight(runtime.inputEditor);
    updateEditorHeight(runtime.outputEditor);

    // 设置同步滚动
    setupSyncScroll();

    // 设置初始化成功标志
    editorsInitialized.value = true;
    if (!performance.getEntriesByName('json-tool:editor-ready').length) performance.mark('json-tool:editor-ready');
    scheduleStartupGc();
};


// 设置窗口resize监听器

// 容器尺寸变化（分栏、存档侧栏、工具全屏等）也使用当前实际尺寸。
// 与 window resize 共用布局路径，避免 contentRect 小数尺寸和 clientWidth
// 整数尺寸交替写入，以及防抖期间仍显示旧宽度的滚动条。
const setupResizeObservers = () => {
    if (typeof ResizeObserver === 'undefined') return;

    const inputContainer = inputEditorContainer.value?.parentElement;
    if (inputContainer && !inputEditorResizeObserver) {
        inputEditorResizeObserver = new ResizeObserver(handleResize);
        inputEditorResizeObserver.observe(inputContainer);
    }

    const outputContainer = outputEditorContainer.value?.parentElement;
    if (outputContainer && !outputEditorResizeObserver) {
        outputEditorResizeObserver = new ResizeObserver(handleResize);
        outputEditorResizeObserver.observe(outputContainer);
    }
};


const pendingAnimationFrames = new Set<number>();

const requestTrackedAnimationFrame = (callback: FrameRequestCallback): number => {
    const frameId = requestAnimationFrame((time) => {
        pendingAnimationFrames.delete(frameId);
        callback(time);
    });
    pendingAnimationFrames.add(frameId);
    return frameId;
};

const waitForNextFrame = (): Promise<void> =>
    new Promise((resolve) => {
        requestTrackedAnimationFrame(() => resolve());
    });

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

        // Both models and containers exist; finalize as the restore path does,
        // without keeping already-created editors inert for another frame.
        initializeEditorLayout();
        setupResizeObservers();
        await onAfterEditorsInitialized();
    } catch (error: any) {
        showMessageError(settingsTxt.value.msgEditorInitFail(error.message));
    }
};


    const getNormalLocaleState = () => ({
        input: { text: normalModeInputSnapshot, viewState: normalModeInputViewState },
        output: { text: normalModeOutputSnapshot, viewState: normalModeOutputViewState },
    });

    const clearLastFocusedEditor = (editor: monaco.editor.ICodeEditor) => {
        if (lastFocusedEditor === editor) lastFocusedEditor = null;
    };

    const disposeEditors = () => {
        window.removeEventListener('keydown', handleGlobalFind, true);
        clearTrackedEditorTimers();
        destroyLevelAnalysisWorker();
        cancelFoldingInfoWorker();
        clearOutputFoldingInfo();
        normalModeInputSnapshot = '';
        normalModeOutputSnapshot = '';
        normalModeInputViewState = null;
        normalModeOutputViewState = null;
        lastFocusedEditor = null;
        longLineDetectionRevision.input++;
        longLineDetectionRevision.output++;
        longLineScannedModels.input = null;
        longLineScannedModels.output = null;
        pendingAnimationFrames.forEach((frameId) => cancelAnimationFrame(frameId));
        pendingAnimationFrames.clear();
        if (inputEditorResizeObserver) {
            inputEditorResizeObserver.disconnect();
            inputEditorResizeObserver = null;
        }
        if (inputEditorTextareaAttrObserver) {
            inputEditorTextareaAttrObserver.disconnect();
            inputEditorTextareaAttrObserver = null;
        }
        if (outputEditorResizeObserver) {
            outputEditorResizeObserver.disconnect();
            outputEditorResizeObserver = null;
        }
        if (outputEditorTextareaAttrObserver) {
            outputEditorTextareaAttrObserver.disconnect();
            outputEditorTextareaAttrObserver = null;
        }
        diffMode.destroyDiffEditor();
        if (runtime.inputEditor) {
            diffMode.clearInputSendToDiffContextKeys();
            disposeInputEditorWithModel();
        }
        if (runtime.outputEditor) {
            disposeOutputEditorWithModel();
        }
        if (inputMarkersListener) {
            inputMarkersListener.dispose();
            inputMarkersListener = null;
        }
    };

    return {
        inputLongLineWrapRequested,
        outputLongLineWrapRequested,
        inputEffectiveSingleLine,
        outputEffectiveSingleLine,
        restoreLongLinePreview,
        getNormalLocaleState,
        cacheNormalEditorsState,
        destroyNormalEditors,
        restoreNormalEditors,
        detectIndentSizeWrapper,
        updateModelDisplayOptions,
        updateEditorDisplayIndentOptions,
        syncEditorDisplayOptions,
        inputEditorStatus,
        outputEditorStatus,
        refreshEditorStatus,
        disposeInputEditorWithModel,
        disposeOutputEditorWithModel,
        setOutputEditorValue,
        getFoldingInfoPrecomputeDelay,
        shouldPrecomputeFoldingInfo,
        schedulePrecomputeFoldingInfo,
        precomputeFoldingInfo,
        clearOutputFoldingInfo,
        getFoldLevelOptionLabel,
        isFoldLevelDisabled,
        isSelectedFoldLevelDisabled,
        resolveMaxFoldableLevel,
        foldByIndentation,
        updateLineNumberWidth,
        updateEditorHeight,
        updateEditorLayout,
        handleUnsafeLongLineMouseDown,
        ensureProcessingFeatureAvailable,
        ensureCollapseFeatureAvailable,
        updateInputEditorConfig,
        updateOutputEditorConfig,
        trackEditorFocus,
        clearLastFocusedEditor,
        openFindWidgetWithFocus,
        handleGlobalFind,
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
        cancelPendingExtraction,
        filterBuiltinContextMenuActions,
        applyBatchAffix,
        handleResize,
        cancelPendingLevelAnalysis,
        destroyLevelAnalysisWorker,
        refreshInputEditorErrors,
        setInputEditorValue,
        goToPrevError,
        goToNextError,
        configureJsonSchemaSupport,
        initializeNormalEditors,
        requestTrackedAnimationFrame,
        disposeEditors,
    };
}
