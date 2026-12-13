import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';

import { showMessageError, showMessageSuccess, showMessageWarning } from '@/utils/jsonToolMessage';

import { HIDDEN_CONTEXT_MENU_COMMAND_IDS, useEditorContextMenu } from '../composables/useEditorContextMenu';
import { setupJsonFoldingInfoDisplay } from '../composables/useJsonFoldingInfoDisplay';
import { useJsonFoldingLevels } from '../composables/useJsonFoldingLevels';
import { useJsonFoldingSummaryPrecompute } from '../composables/useJsonFoldingSummaryPrecompute';
import { useJsonLevelAnalysis } from '../composables/useJsonLevelAnalysis';
import { debounce, detectInputLanguage, getErrorMessage, type EditorContentLanguage } from '../utils/common';
import { detachFormControlsForUnmount } from '../utils/dom/detachFormControls';
import { BASE_JSON_COMPLEXITY_THRESHOLDS } from '../utils/jsonComplexity';
import { isWholeDocumentContentReplacement } from '../utils/monaco/editorEdits';
import { attachEditorHttpLinks, pickEditorHttpLinkLabels } from '../utils/monaco/editorHttpLinkController';
import { detectIndentSize as detectIndentSizeRaw } from '../utils/monaco/indentUtils';
import { getModelDisplayIndentSize } from '../utils/monaco/modelIndentSize';
import { attachMonacoContextMenuTheme } from '../utils/monaco/monacoContextMenuTheme';
import { monacoApi, optimizeLargeEditorLineMapping } from '../utils/monaco/monacoRuntime';
import { ensureMonacoTextareaAttrs, type MonacoTextareaAttrObserver } from '../utils/monaco/monacoTextareaAttrs';
import { getJsonToolThemeForLanguage } from '../utils/monaco/monacoThemes';
import { createModelLanguageSetter } from '../utils/monaco/optionalLanguageLoader';

import type { WorkbenchCoreRefs, WorkbenchDialogsState, WorkbenchDocumentState, WorkbenchEngineServices, WorkbenchLayoutDomState, WorkbenchSettingsState } from './context';
import { buildWorkbenchEditorOptions, initializeWorkbenchEditorLayout, isEditorLargeContent, layoutEditorToContainer as layoutEditorToParentContainer, syncEditorGuideFocus, syncEditorLargeFileOptions as applyLargeFileOptionsSync, updateLineNumberWidth } from './editorOptions';
import { copyTextToClipboard, setupEditorSelectionListener, updateEditorStatus as applyEditorStatusUpdate } from './editorStatus';
import { buildArrayFromTextLines, dedupeSimpleArray, extractValuesByKey, findStringRange, getJsonPathAtPosition, transformLines } from './editorTextTransforms';
import { useEditorDiagnostics } from './useEditorDiagnostics';
import { useEditorFindWidget } from './useEditorFindWidget';
import { useEditorLongLineGuard } from './useEditorLongLineGuard';
import { useEditorSyncScroll } from './useEditorSyncScroll';

export interface UseWorkbenchEditorsDeps {
    core: WorkbenchCoreRefs;
    settings: Pick<
        WorkbenchSettingsState,
        | 'themeMode'
        | 'interfaceStyle'
        | 'indentSize'
        | 'wordWrap'
        | 'stickyScroll'
        | 'fontSize'
        | 'showMinimap'
        | 'enableDiagnostics'
        | 'syncScrollEnabled'
        | 'sortMethod'
        | 'sortOrder'
    >;
    document: Pick<
        WorkbenchDocumentState,
        | 'outputType'
        | 'maxLevel'
        | 'maxFoldableLevel'
        | 'selectedLevel'
        | 'inputContentLanguage'
        | 'editorsInitialized'
        | 'editorRuntimeReady'
        | 'inputEditorErrors'
        | 'currentErrorIndex'
        | 'currentInputLineCount'
        | 'countLinesWithoutSplit'
    >;
    layoutDom: Pick<WorkbenchLayoutDomState, 'inputEditorContainer' | 'outputEditorContainer'> & Partial<Pick<WorkbenchLayoutDomState, 'isResizing'>>;
    dialogs: Pick<
        WorkbenchDialogsState,
        'affixDialogVisible' | 'affixPrefixMode' | 'affixSuffixMode' | 'affixPrefixValue' | 'affixSuffixValue'
    >;
    engine: Omit<WorkbenchEngineServices, 'loadMonacoLanguageContribution' | 'MAX_FILE_SIZE'>;
    callbacks: {
        isUsableLayoutSize: (value: number | undefined) => value is number;
        scheduleStartupGc: () => void;
        isWalkthroughActive: () => boolean;
        hasInputContent: () => boolean;
        onSetInputHasContent: (hasContent: boolean) => void;
        onSyncWordWrap: () => void;
        onAfterEditorsInitialized: () => Promise<void> | void;
        onInputModelOrContentChanged?: () => void;
    };
}

export function useWorkbenchEditors(deps: UseWorkbenchEditorsDeps) {
    const {
        props,
        runtime,
        settingsTxt,
        isTabPageClosing,
        diffMode,
    } = deps.core;
    const {
        themeMode,
        interfaceStyle,
        indentSize,
        wordWrap,
        stickyScroll,
        fontSize,
        showMinimap,
        enableDiagnostics,
        syncScrollEnabled,
        sortMethod,
        sortOrder,
    } = deps.settings;
    const {
        outputType,
        maxLevel,
        maxFoldableLevel,
        selectedLevel,
        inputContentLanguage,
        editorsInitialized,
        editorRuntimeReady,
        inputEditorErrors,
        currentErrorIndex,
        currentInputLineCount,
        countLinesWithoutSplit,
    } = deps.document;
    const { inputEditorContainer, outputEditorContainer, isResizing } = deps.layoutDom;
    const {
        affixDialogVisible,
        affixPrefixMode,
        affixSuffixMode,
        affixPrefixValue,
        affixSuffixValue,
    } = deps.dialogs;
    const {
        jsonEngine,
        preprocessJSON,
        repair,
        isMonacoLanguageRegistered,
        ensureMonacoLanguageRegistered,
        configureJsonLanguageFeatures,
        JSON_PREVIEW_TOKENIZATION_MAX_LINES,
        JSON_PREVIEW_TOKENIZATION_MAX_CHARS,
        JSON_FOLDING_MAXIMUM_REGIONS,
        LARGE_EDITOR_LINE_THRESHOLD,
        LARGE_EDITOR_CHAR_THRESHOLD,
    } = deps.engine;
    const {
        isUsableLayoutSize,
        scheduleStartupGc,
        isWalkthroughActive,
        hasInputContent,
        onSetInputHasContent,
        onSyncWordWrap,
        onAfterEditorsInitialized,
        onInputModelOrContentChanged,
    } = deps.callbacks;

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

    let normalModeInputSnapshot = '';
    let normalModeOutputSnapshot = '';
    let normalModeInputViewState: monaco.editor.ICodeEditorViewState | null = null;
    let normalModeOutputViewState: monaco.editor.ICodeEditorViewState | null = null;

    let normalEditorRestoreGeneration = 0;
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
        disposeDiagnostics();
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
            const restoreViews = () => {
                if (inputViewState) runtime.inputEditor?.restoreViewState(inputViewState);
                if (outputViewState) runtime.outputEditor?.restoreViewState(outputViewState);
            };
            if (typeof runWithoutSyncScroll === 'function') runWithoutSyncScroll(restoreViews);
            else restoreViews();
            if (runtime.inputEditor) {
                updateLineNumberWidth(runtime.inputEditor);
                layoutEditorToContainer(runtime.inputEditor);
            }
            if (runtime.outputEditor) {
                updateLineNumberWidth(runtime.outputEditor);
                layoutEditorToContainer(runtime.outputEditor);
            }
            refreshEditorStatus(runtime.inputEditor, inputEditorStatus);
            refreshEditorStatus(runtime.outputEditor, outputEditorStatus);
        });
    };

    // ==================== Diff 模式 composable

    const detectEditorIndentSize = (content: string, fallback: number = indentSize.value): number => detectIndentSizeRaw(content, fallback);

    const getDisplayIndentSizeForContent = (language: string, content: string, fallback: number = indentSize.value): number => {
        if (language !== 'json') return fallback;
        return detectEditorIndentSize(content, fallback);
    };

    const updateModelDisplayOptions = (model: monaco.editor.ITextModel, displayIndentSize: number, insertSpaces: boolean = true) => {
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

    const syncEmptyEditorsIndentSize = () => {
        const size = indentSize.value;
        for (const editor of [runtime.inputEditor, runtime.outputEditor, diffMode.getDiffLeftEditor(), diffMode.getDiffRightEditor()]) {
            const model = editor?.getModel();
            if (!editor || !model || model.isDisposed() || model.getValueLength() !== 0) continue;
            updateModelDisplayOptions(model, size);
            updateEditorDisplayIndentOptions(editor, size);
        }
    };

    const syncEditorDisplayOptions = (editor: monaco.editor.IStandaloneCodeEditor, language?: string, fallbackIndentSize: number = indentSize.value, content?: string): number => {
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

        const modelWithTokenization = model as monaco.editor.ITextModel & {
            tokenization?: {
                forceTokenization?: (lineCount: number) => void;
                resetTokenization?: () => void;
            };
        };
        const tokenization = modelWithTokenization.tokenization;
        if (!tokenization?.forceTokenization) return;

        tokenization.resetTokenization?.();
        tokenization.forceTokenization(lineCount);
    };

    let inputEditorResizeObserver: ResizeObserver | null = null; // 输入编辑器容器大小监听器
    let inputEditorTextareaAttrObserver: MonacoTextareaAttrObserver | null = null;
    const {
        getFoldingSummaryIndex,
        resetPrecomputedFoldingInfo,
        clearOutputFoldingInfo,
        precomputeFoldingInfo,
        schedulePrecomputeFoldingInfo,
        shouldPrecomputeFoldingInfo,
        getFoldingInfoPrecomputeDelay,
    } = useJsonFoldingSummaryPrecompute({
        getOutputEditor: () => runtime.outputEditor,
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

    const {
        inputLongLineWrapRequested,
        outputLongLineWrapRequested,
        inputEffectiveSingleLine,
        outputEffectiveSingleLine,
        restoreLongLinePreview,
        scheduleUnsafeLongLineDetection,
        handleUnsafeLongLineMouseDown,
        resetLongLineGuardSide,
    } = useEditorLongLineGuard({
        props,
        runtime,
        settingsTxt,
        wordWrap,
        scheduleTrackedEditorTimer,
        onSyncWordWrap,
    });

    const {
        trackEditorFocus,
        clearLastFocusedEditor,
        openFindWidgetWithFocus,
        handleGlobalFind,
    } = useEditorFindWidget({
        runtime,
        diffMode,
        inputEditorContainer,
        outputEditorContainer,
        scheduleTrackedEditorTimer,
    });

    const { setupSyncScroll, runWithoutSyncScroll } = useEditorSyncScroll({
        runtime,
        syncScrollEnabled,
        syncScrollDisposables,
        disposeAll,
        pushDisposables,
    });

    const disposeOutputEditorWithModel = () => {
        if (!runtime.outputEditor) return;

        const editor = runtime.outputEditor;
        const domNode = typeof editor.getContainerDomNode === 'function' ? editor.getContainerDomNode() : null;
        clearOutputFoldingInfo();
        clearLastFocusedEditor(editor);
        resetLongLineGuardSide('output');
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
        resetLongLineGuardSide('input');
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

    const setOutputEditorValue = (content: string, language: string = 'json', enableLargeFileFolding: boolean = language === 'json', customIndentSize?: number): boolean => {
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
        layoutEditorToContainer(runtime.outputEditor);
        refreshEditorStatus(runtime.outputEditor, outputEditorStatus);
        return true;
    };

    // 更新编辑器高度
    const layoutEditorToContainer = (editor: monaco.editor.IStandaloneCodeEditor | null) =>
        layoutEditorToParentContainer(editor, isUsableLayoutSize);

    // 更新编辑器布局
    const updateEditorLayout = () => {
        layoutEditorToContainer(runtime.inputEditor);
        layoutEditorToContainer(runtime.outputEditor);
    };

    const getEditorLineCount = (editor: monaco.editor.IStandaloneCodeEditor | null) => editor?.getModel()?.getLineCount() || 1;
    const getEditorValueLength = (editor: monaco.editor.IStandaloneCodeEditor | null) => editor?.getModel()?.getValueLength?.() ?? 0;

    const getLargeContentThresholds = () => ({
        foldingMaximumRegions: JSON_FOLDING_MAXIMUM_REGIONS,
        largeEditorLineThreshold: LARGE_EDITOR_LINE_THRESHOLD,
        largeEditorCharThreshold: LARGE_EDITOR_CHAR_THRESHOLD,
        largeDepthThreshold: BASE_JSON_COMPLEXITY_THRESHOLDS.largeDepth,
        hugeDepthThreshold: BASE_JSON_COMPLEXITY_THRESHOLDS.hugeDepth,
    });

    const getEditorNestingDepth = (editor: monaco.editor.IStandaloneCodeEditor | null, language?: string) => {
        const resolvedLang = language ?? editor?.getModel()?.getLanguageId();
        return resolvedLang === 'json' ? maxLevel.value : 0;
    };

    const getDepthDegradationBand = (depth: number): 0 | 1 | 2 => {
        if (depth >= BASE_JSON_COMPLEXITY_THRESHOLDS.hugeDepth) return 2;
        if (depth >= BASE_JSON_COMPLEXITY_THRESHOLDS.largeDepth) return 1;
        return 0;
    };

    const isLargeEditor = (editor: monaco.editor.IStandaloneCodeEditor | null) =>
        isEditorLargeContent(editor, getLargeContentThresholds(), getEditorNestingDepth(editor));

    const ensureProcessingFeatureAvailable = () => {
        if (repair.repairing.value) return false;
        // Ordinary formatting has no waiting UI; a new processing action takes precedence.
        repair.cancel();
        return true;
    };

    // 获取编辑器配置
    const getEditorOptions = (size: number, isReadOnly: boolean = false, language: string = 'json', enableLargeFileFolding: boolean = false, lineCount: number = 1, contentLength: number = 0, isFocused: boolean = false, singleLineDisplay: boolean = wordWrap.value) =>
        buildWorkbenchEditorOptions({
            size,
            isReadOnly,
            language,
            enableLargeFileFolding,
            lineCount,
            contentLength,
            nestingDepth: language === 'json' ? maxLevel.value : 0,
            isFocused,
            singleLineDisplay,
            themeMode: themeMode.value,
            walkthroughActive: walkthrough.active.value,
            settingsTxt: settingsTxt.value,
            showMinimap: showMinimap.value,
            stickyScroll: stickyScroll.value,
            fontSize: fontSize.value,
            thresholds: getLargeContentThresholds(),
        });

    const syncEditorLargeFileOptions = (editor: monaco.editor.IStandaloneCodeEditor | null, enableLargeFileFolding: boolean = false, singleLineDisplay: boolean = wordWrap.value) =>
        applyLargeFileOptionsSync({
            editor,
            enableLargeFileFolding,
            singleLineDisplay,
            showMinimap: showMinimap.value,
            stickyScroll: stickyScroll.value,
            nestingDepth: getEditorNestingDepth(editor),
            thresholds: getLargeContentThresholds(),
        });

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
        updateEditorDisplayIndentOptions(runtime.inputEditor, displayIndentSize);
        if (resolvedLanguage === 'json') {
            forceJsonModelTokenization(runtime.inputEditor.getModel());
        }
        refreshInputEditorErrors();
        updateLineNumberWidth(runtime.inputEditor);
        layoutEditorToContainer(runtime.inputEditor);
    };

    // 更新输出编辑器配置（包括模型选项，确保缩进指南线正确显示）
    const updateOutputEditorConfig = (language: string = 'json', enableLargeFileFolding: boolean = false, customIndentSize?: number, options?: { skipTokenization?: boolean; skipRefreshFoldableLevel?: boolean }) => {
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
        if (language === 'json' && !options?.skipTokenization) {
            forceJsonModelTokenization(runtime.outputEditor.getModel());
        }

        updateLineNumberWidth(runtime.outputEditor);
        layoutEditorToContainer(runtime.outputEditor);
        if (!options?.skipRefreshFoldableLevel) {
            refreshMaxFoldableLevel(language).catch(() => {});
        }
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
        const activeThemeLanguage = diffMode.isDiffMode.value
            ? 'json'
            : inputContentLanguage.value === 'toml' || getOutputEditorLanguage() === 'toml'
                ? 'toml'
                : inputContentLanguage.value;
        monacoApi.editor.setTheme(getJsonToolThemeForLanguage(activeThemeLanguage, mode));
    });

    // 设置折叠信息显示（在折叠区域显示 n keys 或 n items）
    const setupFoldingInfoDisplay = (editor: monaco.editor.IStandaloneCodeEditor) => {
        setupJsonFoldingInfoDisplay(editor, {
            getSummaryIndex: getFoldingSummaryIndex,
            getOutputType: () => outputType.value,
        });
    };

    // 复制文本到剪贴板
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
    // Monaco 默认双击选词同步发生在 onMouseDown 触发前；此处同步扩选即可在首帧绘制前完成，
    // 避免 setTimeout 导致的「先选一部分再跳转全选」闪烁。
    const setupDoubleClickSelectString = (editor: monaco.editor.IStandaloneCodeEditor, enableCopy: boolean = true) => {
        return editor.onMouseDown((e: monaco.editor.IEditorMouseEvent) => {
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
        transformLines: (raw, transform) => transformLines(raw, transform, settingsTxt.value.msgContextNoContent),
        buildArrayFromTextLines: (raw) => buildArrayFromTextLines(raw, indentSize.value, settingsTxt.value.msgContextNoContent),
        preprocessJSON: (input, options) => preprocessJSON(input, options),
        formatJsonValueForContextAction: (data, escapeMap, compressed) => formatJsonValueForContextAction(data, escapeMap, compressed),
        dedupeSimpleArray: (arr, escapeMap) => dedupeSimpleArray(arr, escapeMap),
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


    const {
        refreshInputEditorErrors,
        refreshInputMarkersListener,
        goToPrevError,
        goToNextError,
        disposeDiagnostics,
    } = useEditorDiagnostics({
        getInputEditor: () => runtime.inputEditor,
        enableDiagnostics,
        inputEditorErrors,
        currentErrorIndex,
    });

    let suppressContentLevelAnalysis = false;
    let suppressFoldingReset = false;

    const setInputEditorValue = (content: string, language: EditorContentLanguage = 'json', beforeWrite?: (model: monaco.editor.ITextModel, version: number) => void, options?: { preserveFolding?: boolean }): boolean => {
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
            suppressFoldingReset = Boolean(options?.preserveFolding);
            try {
                runtime.inputEditor.setValue(content);
            } finally {
                suppressContentLevelAnalysis = false;
                suppressFoldingReset = false;
            }
        }

        inputContentLanguage.value = language;
        updateInputEditorConfig(language);
        currentInputLineCount.value = getEditorLineCount(runtime.inputEditor);
        const hasContent = content.length > 0;
        inputHasContent.value = hasContent;
        scheduleInputLevelAnalysis(hasContent);
        updateLineNumberWidth(runtime.inputEditor);
        layoutEditorToContainer(runtime.inputEditor);
        refreshEditorStatus(runtime.inputEditor, inputEditorStatus);
        return true;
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
        if (!enableDiagnostics.value) {
            for (const diffModel of [diffMode.getDiffLeftEditor()?.getModel(), diffMode.getDiffRightEditor()?.getModel()]) {
                if (diffModel && !diffModel.isDisposed()) {
                    monacoApi.editor.setModelMarkers(diffModel, 'json', []);
                }
            }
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
        pushDisposables(inputEditorDisposables, attachEditorHttpLinks(runtime.inputEditor, { getLabels: () => pickEditorHttpLinkLabels(settingsTxt.value) }));
        pushDisposables(inputEditorDisposables, attachMonacoContextMenuTheme(runtime.inputEditor));

        pushDisposables(inputEditorDisposables, trackEditorFocus(runtime.inputEditor));

        // 注册 Base64 / URL / 解析 JWT 右键菜单
        pushDisposables(inputEditorDisposables, registerEncodingActions(runtime.inputEditor, { includeJwtDecode: true }));
        pushDisposables(inputEditorDisposables, registerInputDiffTransferActions(runtime.inputEditor));
        pushDisposables(inputEditorDisposables, registerClipboardActions(runtime.inputEditor));
        pushDisposables(inputEditorDisposables, registerProcessingActions(runtime.inputEditor));
        filterBuiltinContextMenuActions(runtime.inputEditor, HIDDEN_CONTEXT_MENU_COMMAND_IDS);

        // 设置选择变化监听
        pushDisposables(inputEditorDisposables, setupSelectionListener(runtime.inputEditor, inputEditorStatus));

        // 监听输入变化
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
            if (!suppressFoldingReset && (isFullReplace || isWholeDocReplaced) && lineCount < FOLDING_RESET_MAX_LINES) {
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

            // 使用防抖更新行号宽度，避免频繁调用
            debouncedUpdateInputLineNumberWidth();
            const hasModelContent = Boolean(currentInputLength > 0);
            inputHasContent.value = hasModelContent;
            if (!suppressContentLevelAnalysis) scheduleInputLevelAnalysis(hasModelContent);
            if (isWholeDocReplaced && !suppressContentLevelAnalysis && !isWalkthroughActive() && runtime.outputEditor) {
                if (getEditorValueLength(runtime.outputEditor) > 0 || outputType.value !== 'json') {
                    clearOutputFoldingInfo();
                    outputType.value = 'json';
                    setOutputEditorValue('', 'json', true);
                }
            }
        }));
    };

    // 配置输出编辑器
    const configureOutputEditor: () => void = () => {
        if (!runtime.outputEditor) return;

        syncEditorDisplayOptions(runtime.outputEditor, 'json');
        // 设置双击选中整个字符串并复制功能
        pushDisposables(outputEditorDisposables, setupDoubleClickSelectString(runtime.outputEditor));
        pushDisposables(outputEditorDisposables, attachEditorHttpLinks(runtime.outputEditor, { getLabels: () => pickEditorHttpLinkLabels(settingsTxt.value) }));
        pushDisposables(outputEditorDisposables, attachMonacoContextMenuTheme(runtime.outputEditor));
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

    // 初始化编辑器布局
    const initializeEditorLayout = () =>
        initializeWorkbenchEditorLayout({
            inputEditor: runtime.inputEditor,
            outputEditor: runtime.outputEditor,
            isUsableLayoutSize,
            setupSyncScroll,
            editorsInitialized,
            scheduleStartupGc,
        });


    // 设置窗口resize监听器

    // 容器尺寸变化（分栏、存档侧栏、工具全屏等）也使用当前实际尺寸。
    // 与 window resize 共用布局路径，避免 contentRect 小数尺寸和 clientWidth
    // 整数尺寸交替写入，以及防抖期间仍显示旧宽度的滚动条。
    const setupResizeObservers = () => {
        if (typeof ResizeObserver === 'undefined') return;

        const onContainerResize = () => {
            if (isResizing?.value) return;
            handleResize();
        };

        const inputContainer = inputEditorContainer.value?.parentElement;
        if (inputContainer && !inputEditorResizeObserver) {
            inputEditorResizeObserver = new ResizeObserver(onContainerResize);
            inputEditorResizeObserver.observe(inputContainer);
        }

        const outputContainer = outputEditorContainer.value?.parentElement;
        if (outputContainer && !outputEditorResizeObserver) {
            outputEditorResizeObserver = new ResizeObserver(onContainerResize);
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
        } catch (error: unknown) {
            showMessageError(settingsTxt.value.msgEditorInitFail(getErrorMessage(error)));
        }
    };


    const getNormalLocaleState = () => ({
        input: { text: normalModeInputSnapshot, viewState: normalModeInputViewState },
        output: { text: normalModeOutputSnapshot, viewState: normalModeOutputViewState },
    });

    const disposeEditors = () => {
        window.removeEventListener('keydown', handleGlobalFind, true);
        clearTrackedEditorTimers();
        destroyLevelAnalysisWorker();
        clearOutputFoldingInfo();
        normalModeInputSnapshot = '';
        normalModeOutputSnapshot = '';
        normalModeInputViewState = null;
        normalModeOutputViewState = null;
        clearLastFocusedEditor();
        resetLongLineGuardSide('input');
        resetLongLineGuardSide('output');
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
        disposeDiagnostics();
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
        detectEditorIndentSize,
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
        isFoldLevelDisabled,
        isSelectedFoldLevelDisabled,
        resolveMaxFoldableLevel,
        foldByIndentation,
        updateLineNumberWidth,
        layoutEditorToContainer,
        updateEditorLayout,
        handleUnsafeLongLineMouseDown,
        ensureProcessingFeatureAvailable,
        isLargeEditor,
        syncEmptyEditorsIndentSize,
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
        runWithoutSyncScroll,
        disposeEditors,
    };
}
