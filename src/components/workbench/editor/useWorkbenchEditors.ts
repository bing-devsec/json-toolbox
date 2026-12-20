import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';

import { showMessageError } from '@/utils/jsonToolMessage';

import { useJsonLevelAnalysis } from '../../../composables/useJsonLevelAnalysis';
import { detectInputLanguage, type EditorContentLanguage } from '../../../utils/common';
import { detachFormControlsForUnmount } from '../../../utils/dom/detachFormControls';
import { BASE_JSON_COMPLEXITY_THRESHOLDS } from '../../../utils/jsonComplexity';
import { detectIndentSize as detectIndentSizeRaw } from '../../../utils/monaco/indentUtils';
import { getModelDisplayIndentSize } from '../../../utils/monaco/modelIndentSize';
import { monacoApi } from '../../../utils/monaco/monacoRuntime';
import type { MonacoTextareaAttrObserver } from '../../../utils/monaco/monacoTextareaAttrs';
import { getJsonToolThemeForLanguage } from '../../../utils/monaco/monacoThemes';
import { createModelLanguageSetter } from '../../../utils/monaco/optionalLanguageLoader';
import type { WorkbenchCoreRefs, WorkbenchDialogsState, WorkbenchDocumentState, WorkbenchEngineServices, WorkbenchLayoutDomState, WorkbenchSettingsState } from '../context';
import { useJsonFoldingLevels } from '../folding/useJsonFoldingLevels';
import { useJsonFoldingSummaryPrecompute } from '../folding/useJsonFoldingSummaryPrecompute';

import { buildWorkbenchEditorOptions, isEditorLargeContent, layoutEditorToContainer as layoutEditorToParentContainer, syncEditorLargeFileOptions as applyLargeFileOptionsSync, updateLineNumberWidth } from './editorOptions';
import { useEditorDiagnostics } from './useEditorDiagnostics';
import { useEditorFindWidget } from './useEditorFindWidget';
import { useEditorLongLineGuard } from './useEditorLongLineGuard';
import { useEditorSyncScroll } from './useEditorSyncScroll';
import { createWorkbenchEditorSetup } from './workbenchEditorSetup';

interface UseWorkbenchEditorsDeps {
    core: WorkbenchCoreRefs;
    settings: Pick<WorkbenchSettingsState, 'themeMode' | 'interfaceStyle' | 'indentSize' | 'wordWrap' | 'doubleClickSelectString' | 'stickyScroll' | 'fontSize' | 'showMinimap' | 'enableDiagnostics' | 'syncScrollEnabled' | 'sortMethod' | 'sortOrder'>;
    document: Pick<WorkbenchDocumentState, 'outputType' | 'maxLevel' | 'maxFoldableLevel' | 'selectedLevel' | 'inputContentLanguage' | 'editorsInitialized' | 'editorRuntimeReady' | 'inputEditorErrors' | 'currentErrorIndex' | 'currentInputLineCount' | 'countLinesWithoutSplit'>;
    layoutDom: Pick<WorkbenchLayoutDomState, 'inputEditorContainer' | 'outputEditorContainer'> & Partial<Pick<WorkbenchLayoutDomState, 'isResizing'>>;
    dialogs: Pick<WorkbenchDialogsState, 'affixDialogVisible' | 'affixPrefixMode' | 'affixSuffixMode' | 'affixPrefixValue' | 'affixSuffixValue'>;
    engine: Omit<WorkbenchEngineServices, 'loadMonacoLanguageContribution' | 'MAX_FILE_SIZE'>;
    callbacks: {
        isUsableLayoutSize: (value: number | undefined) => value is number;
        scheduleStartupGc: () => void;
        hasInputContent: () => boolean;
        onSetInputHasContent: (hasContent: boolean) => void;
        onSyncWordWrap: () => void;
        onAfterEditorsInitialized: () => Promise<void> | void;
        onAfterNormalEditorsRestored?: () => void;
        onInputModelOrContentChanged?: () => void;
        onInputContentChanged?: () => void;
    };
}

export function useWorkbenchEditors(deps: UseWorkbenchEditorsDeps) {
    const { props, runtime, settingsTxt, isTabPageClosing, diffMode } = deps.core;
    const { themeMode, interfaceStyle, indentSize, wordWrap, stickyScroll, fontSize, showMinimap, enableDiagnostics, syncScrollEnabled } = deps.settings;
    const { outputType, maxLevel, maxFoldableLevel, selectedLevel, inputContentLanguage, editorsInitialized, editorRuntimeReady, inputEditorErrors, currentErrorIndex, currentInputLineCount, countLinesWithoutSplit } = deps.document;
    const { inputEditorContainer, outputEditorContainer } = deps.layoutDom;
    const { jsonEngine, preprocessJSON, repair, isMonacoLanguageRegistered, ensureMonacoLanguageRegistered, JSON_PREVIEW_TOKENIZATION_MAX_LINES, JSON_PREVIEW_TOKENIZATION_MAX_CHARS, JSON_FOLDING_MAXIMUM_REGIONS, LARGE_EDITOR_LINE_THRESHOLD, LARGE_EDITOR_CHAR_THRESHOLD } = deps.engine;
    const { isUsableLayoutSize, scheduleStartupGc, hasInputContent, onSetInputHasContent, onSyncWordWrap, onAfterEditorsInitialized, onAfterNormalEditorsRestored, onInputModelOrContentChanged, onInputContentChanged } = deps.callbacks;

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

    // Tab/Storage（IndexedDB + 标签页隔离）

    // 编辑器生命周期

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
        // 可选语言包加载期间，快照是文本的唯一持有者。
        // 编辑器尚未重建时，快速的 Diff 或语言切换不得把草稿覆盖为空。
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
        outputHasContent.value = false;
    };

    const restoreNormalEditors = async () => {
        const generation = ++normalEditorRestoreGeneration;
        const isCurrent = () => generation === normalEditorRestoreGeneration
            && !runtime.normalEditorsDisposed && !isTabPageClosing.value && !diffMode.isDiffMode.value;
        if (!isCurrent() || runtime.inputEditor || runtime.outputEditor) return;
        // Vue 挂载容器后立即恢复文本；model 语言设置器会通过各自的过期守卫独立加载可选语法高亮。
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
        if (typeof onAfterNormalEditorsRestored === 'function') onAfterNormalEditorsRestored();

        // 创建辅助函数会赋值给外部 ref，TypeScript 无法追踪这些跨函数写入。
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

    // Diff 模式 composable

    const detectEditorIndentSize = (content: string, fallback: number = indentSize.value): number => detectIndentSizeRaw(content, fallback);

    const getDisplayIndentSizeForContent = (language: string, content: string, fallback: number = indentSize.value): number => {
        if (language !== 'json') return fallback;
        return detectEditorIndentSize(content, fallback);
    };

    const updateModelDisplayOptions = (model: monaco.editor.ITextModel, displayIndentSize: number, insertSpaces: boolean = true) => {
        model.updateOptions({ tabSize: displayIndentSize, indentSize: displayIndentSize, insertSpaces });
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

    let inputEditorResizeObserver: ResizeObserver | null = null;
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

    const {
        isFoldLevelDisabled,
        isSelectedFoldLevelDisabled,
        resolveMaxFoldableLevel,
        refreshMaxFoldableLevel,
        foldByIndentation,
    } = useJsonFoldingLevels({
        selectedLevel,
        maxFoldableLevel,
        getOutputEditor: () => runtime.outputEditor,
    });

    let outputEditorResizeObserver: ResizeObserver | null = null;
    let outputEditorTextareaAttrObserver: MonacoTextareaAttrObserver | null = null;

    // 编辑器状态栏信息
    const inputEditorStatus = ref('');
    const outputEditorStatus = ref('');
    const outputHasContent = ref(false);

    const refreshEditorStatus = (editor: monaco.editor.IStandaloneCodeEditor | null, statusRef: { value: string }) => {
        nextTick(() => updateEditorStatus(editor, statusRef));
    };

    const disposeTextModel = (model: monaco.editor.ITextModel | null | undefined) => {
        if (model && !model.isDisposed()) model.dispose();
    };

    const disposeAll = (disposables: monaco.IDisposable[]) => {
        for (const disposable of disposables) {
            try {
                disposable?.dispose?.();
            } catch {
                // 忽略测试桩或已销毁实例重复释放时的异常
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
        const timer = setTimeout(() => { trackedEditorTimers.delete(timer); callback(); }, delay);
        trackedEditorTimers.add(timer);
        return timer;
    };
    const clearTrackedEditorTimers = () => {
        for (const timer of trackedEditorTimers) clearTimeout(timer);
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
        outputHasContent.value = content.length > 0;
        updateLineNumberWidth(runtime.outputEditor);
        layoutEditorToContainer(runtime.outputEditor);
        refreshEditorStatus(runtime.outputEditor, outputEditorStatus);
        return true;
    };

    const layoutEditorToContainer = (editor: monaco.editor.IStandaloneCodeEditor | null) =>
        layoutEditorToParentContainer(editor, isUsableLayoutSize);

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
        repair.cancel();
        return true;
    };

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

    const {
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
    } = createWorkbenchEditorSetup({
        core: deps.core,
        settings: deps.settings,
        document: deps.document,
        layoutDom: deps.layoutDom,
        dialogs: deps.dialogs,
        engine: deps.engine,
        state: {
            inputHasContent,
            inputEditorStatus,
            outputEditorStatus,
            outputHasContent,
            inputEffectiveSingleLine,
            outputEffectiveSingleLine,
            inputEditorDisposables,
            outputEditorDisposables,
        },
        observers: {
            getInputResizeObserver: () => inputEditorResizeObserver,
            setInputResizeObserver: (next) => { inputEditorResizeObserver = next; },
            getInputTextareaObserver: () => inputEditorTextareaAttrObserver,
            setInputTextareaObserver: (next) => { inputEditorTextareaAttrObserver = next; },
            getOutputResizeObserver: () => outputEditorResizeObserver,
            setOutputResizeObserver: (next) => { outputEditorResizeObserver = next; },
            getOutputTextareaObserver: () => outputEditorTextareaAttrObserver,
            setOutputTextareaObserver: (next) => { outputEditorTextareaAttrObserver = next; },
        },
        suppression: {
            isSuppressingContentLevelAnalysis: () => suppressContentLevelAnalysis,
            isSuppressingFoldingReset: () => suppressFoldingReset,
        },
        helpers: {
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
        },
    });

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
            // setModel 不会触发 onDidChangeModelContent；补发变更通知以驱动自动保存（归档恢复与首屏默认写入自带抑制守卫）。
            if (typeof onInputContentChanged === 'function') onInputContentChanged();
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

    // 自动保存设置到 localStorage（已抽离至 useToolSettings）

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
        cancelPendingAnimationFrames();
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
        outputHasContent,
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
