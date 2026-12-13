import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

import type { JsonToolThemeMode } from '../composables/useToolSettings';
import type { EditorContentLanguage } from '../utils/common';
import type { SettingsTxt } from '../utils/i18n';
import { BASE_JSON_COMPLEXITY_THRESHOLDS, computeDepthAmplifier } from '../utils/jsonComplexity';
import { JSON_TOOL_EDITOR_HORIZONTAL_SCROLLBAR_THICKNESS, JSON_TOOL_EDITOR_SCROLLBAR_THICKNESS } from '../utils/monaco/editorScrollbar';
import { getJsonToolEditorTypography } from '../utils/monaco/editorTypography';
import { getJsonToolLongLineViewOptions } from '../utils/monaco/editorWordWrap';
import { monacoApi } from '../utils/monaco/monacoRuntime';
import { getJsonToolThemeForLanguage } from '../utils/monaco/monacoThemes';

const NON_JSON_INDENTATION_FOLDING_LANGUAGES = new Set<EditorContentLanguage | 'typescript'>([
    'yaml',
    'toml',
    'xml',
    'html',
    'css',
    'plaintext',
    'typescript',
]);

export interface EditorLargeContentThresholds {
    foldingMaximumRegions: number;
    largeEditorLineThreshold: number;
    largeEditorCharThreshold: number;
    largeDepthThreshold?: number;
    hugeDepthThreshold?: number;
}

export interface BuildWorkbenchEditorOptionsParams {
    size: number;
    isReadOnly: boolean;
    language: string;
    enableLargeFileFolding: boolean;
    lineCount: number;
    contentLength: number;
    nestingDepth?: number;
    isFocused: boolean;
    singleLineDisplay: boolean;
    themeMode: JsonToolThemeMode;
    walkthroughActive: boolean;
    settingsTxt: Pick<SettingsTxt, 'previewEditorAriaLabel' | 'inputEditorAriaLabel'>;
    showMinimap: boolean;
    stickyScroll: boolean;
    fontSize: number;
    thresholds: EditorLargeContentThresholds;
}

export const getLineNumbersMinChars = (lineCount: number) => Math.max(2, String(lineCount).length) + 1;

export const updateLineNumberWidth = (editor: monaco.editor.IStandaloneCodeEditor | null) => {
    if (!editor) return;

    const lineCount = editor.getModel()?.getLineCount() || 0;
    const minChars = getLineNumbersMinChars(lineCount);
    const options = editor.getRawOptions();
    if (options.lineNumbers === 'on' && options.lineNumbersMinChars === minChars) return;

    editor.updateOptions({
        lineNumbers: 'on',
        lineNumbersMinChars: minChars,
    });
    editor.layout();
};

export const layoutEditorToContainer = (editor: monaco.editor.IStandaloneCodeEditor | null, isUsableLayoutSize: (value: number | undefined) => value is number) => {
    if (!editor) return;

    const editorInstance = editor.getContainerDomNode();
    const editorContainer = editorInstance.parentElement;
    if (!editorContainer) return;

    const containerHeight = editorContainer.clientHeight;
    const containerWidth = editorContainer.clientWidth;
    if (!isUsableLayoutSize(containerWidth) || !isUsableLayoutSize(containerHeight)) {
        return;
    }

    const layout = editor.getLayoutInfo();
    if (layout.width === containerWidth && layout.height === containerHeight) return;

    editor.layout({
        width: containerWidth,
        height: containerHeight,
    });
};

export const getLargeFileOptions = (enableLargeFileFolding: boolean, foldingMaximumRegions: number) =>
    enableLargeFileFolding
        ? {
              foldingMaximumRegions,
              largeFileOptimizations: true,
          }
        : {};

export const isLargeEditorContent = (lineCount: number, contentLength: number, lineThreshold: number, charThreshold: number, depth: number = 0) => Math.round(lineCount * computeDepthAmplifier(depth)) > lineThreshold || contentLength > charThreshold;

export const getEditorDegradationFlags = (lineCount: number, contentLength: number, thresholds: EditorLargeContentThresholds, depth: number = 0) => {
    const isLargeEditor = isLargeEditorContent(lineCount, contentLength, thresholds.largeEditorLineThreshold, thresholds.largeEditorCharThreshold, depth);
    const largeDepthThreshold = thresholds.largeDepthThreshold ?? BASE_JSON_COMPLEXITY_THRESHOLDS.largeDepth;
    const hugeDepthThreshold = thresholds.hugeDepthThreshold ?? BASE_JSON_COMPLEXITY_THRESHOLDS.hugeDepth;
    return {
        isLargeEditor,
        disableStickyScroll: isLargeEditor || depth >= largeDepthThreshold,
        disableBracketGuides: isLargeEditor || depth >= hugeDepthThreshold,
    };
};

export const isEditorLargeContent = (editor: monaco.editor.IStandaloneCodeEditor | null, thresholds: EditorLargeContentThresholds, depth: number = 0): boolean => {
    if (!editor) return false;
    const model = editor.getModel();
    const lineCount = model?.getLineCount() || 1;
    const contentLength = model?.getValueLength() ?? 0;
    return isLargeEditorContent(lineCount, contentLength, thresholds.largeEditorLineThreshold, thresholds.largeEditorCharThreshold, depth);
};

export const getEditorGuideOptions = (enableBracketPairs: boolean, isFocused: boolean): monaco.editor.IGuidesOptions => ({
    indentation: true,
    bracketPairs: enableBracketPairs,
    bracketPairsHorizontal: enableBracketPairs && isFocused ? 'active' : false,
    highlightActiveBracketPair: enableBracketPairs && isFocused,
    highlightActiveIndentation: enableBracketPairs && isFocused,
});

export const syncEditorGuideFocus = (editor: monaco.editor.IStandaloneCodeEditor) => {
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

export const getFoldingStrategyForLanguage = (language: string) =>
    NON_JSON_INDENTATION_FOLDING_LANGUAGES.has(language as EditorContentLanguage) ? ('indentation' as const) : ('auto' as const);

export const buildWorkbenchEditorOptions = (params: BuildWorkbenchEditorOptionsParams) => {
    const {
        size,
        isReadOnly,
        language,
        enableLargeFileFolding,
        lineCount,
        contentLength,
        nestingDepth = 0,
        isFocused,
        singleLineDisplay,
        themeMode,
        walkthroughActive,
        settingsTxt,
        showMinimap,
        stickyScroll,
        fontSize,
        thresholds,
    } = params;
    const { isLargeEditor, disableStickyScroll, disableBracketGuides } = getEditorDegradationFlags(
        lineCount,
        contentLength,
        thresholds,
        nestingDepth,
    );

    return {
        value: '',
        language,
        theme: getJsonToolThemeForLanguage(language, themeMode),
        readOnly: isReadOnly || walkthroughActive,
        domReadOnly: isReadOnly || walkthroughActive,
        ariaLabel: isReadOnly ? settingsTxt.previewEditorAriaLabel : settingsTxt.inputEditorAriaLabel,
        cursorBlinking: 'blink' as const,
        cursorStyle: 'line' as const,
        renderLineHighlightOnlyWhenFocus: true,
        renderLineHighlight: 'line' as const,
        minimap: { enabled: !isLargeEditor && showMinimap },
        lineNumbers: 'on' as const,
        lineNumbersMinChars: getLineNumbersMinChars(lineCount),
        roundedSelection: false,
        renderIndentGuides: true,
        lineDecorationsWidth: 2,
        renderWhitespace: 'none' as const,
        contextmenu: true,
        scrollBeyondLastLine: false,
        smoothScrolling: !isLargeEditor,
        fixedOverflowWidgets: true,
        stickyScroll: { enabled: !disableStickyScroll && stickyScroll },
        padding: { bottom: 0 },
        scrollbar: {
            horizontal: 'auto' as const,
            verticalScrollbarSize: JSON_TOOL_EDITOR_SCROLLBAR_THICKNESS,
            horizontalScrollbarSize: JSON_TOOL_EDITOR_HORIZONTAL_SCROLLBAR_THICKNESS,
            verticalSliderSize: JSON_TOOL_EDITOR_SCROLLBAR_THICKNESS,
            horizontalSliderSize: JSON_TOOL_EDITOR_HORIZONTAL_SCROLLBAR_THICKNESS,
            ignoreHorizontalScrollbarInContentHeight: true,
            useShadows: false,
        },
        folding: true,
        foldingStrategy: getFoldingStrategyForLanguage(language),
        ...getLargeFileOptions(enableLargeFileFolding, thresholds.foldingMaximumRegions),
        // Viewport HTTP/HTTPS links are handled by editorHttpLinkController without spawning editor.worker.
        links: false,
        tabSize: size,
        indentSize: size,
        ...getJsonToolLongLineViewOptions(singleLineDisplay),
        ...getJsonToolEditorTypography(fontSize),
        autoClosingBrackets: 'languageDefined' as const,
        autoClosingQuotes: 'languageDefined' as const,
        formatOnPaste: false,
        maxUndoRedoEntries: 100,
        useTabStops: false,
        maxTokenizationLineLength: isLargeEditor ? 200000 : 20000000,
        selectionHighlight: !isLargeEditor,
        occurrencesHighlight: isLargeEditor ? ('off' as const) : ('singleFile' as const),
        renderValidationDecorations: isLargeEditor && isReadOnly ? ('off' as const) : ('on' as const),
        matchBrackets: disableStickyScroll ? ('near' as const) : ('always' as const),
        guides: getEditorGuideOptions(!disableBracketGuides, isFocused),
        bracketPairColorization: {
            enabled: !disableBracketGuides,
        },
        quickSuggestions: false,
        find: {
            addExtraSpaceOnTop: false,
            autoFindInSelection: 'multiline' as const,
            seedSearchStringFromSelection: 'always' as const,
            globalFindClipboard: false,
        },
        unicodeHighlight: { ambiguousCharacters: false },
    };
};

export interface SyncEditorLargeFileOptionsParams {
    editor: monaco.editor.IStandaloneCodeEditor | null;
    enableLargeFileFolding: boolean;
    singleLineDisplay: boolean;
    showMinimap: boolean;
    stickyScroll: boolean;
    nestingDepth?: number;
    thresholds: EditorLargeContentThresholds;
}

export const syncEditorLargeFileOptions = (params: SyncEditorLargeFileOptionsParams) => {
    const { editor, enableLargeFileFolding, singleLineDisplay, showMinimap, stickyScroll, nestingDepth = 0, thresholds } = params;
    if (!editor) return;
    const model = editor.getModel();
    const { isLargeEditor, disableStickyScroll, disableBracketGuides } = getEditorDegradationFlags(
        model?.getLineCount() || 1,
        model?.getValueLength() ?? 0,
        thresholds,
        nestingDepth,
    );
    editor.updateOptions({
        ...getLargeFileOptions(enableLargeFileFolding, thresholds.foldingMaximumRegions),
        renderLineHighlight: 'line' as const,
        minimap: { enabled: !isLargeEditor && showMinimap },
        smoothScrolling: !isLargeEditor,
        stickyScroll: { enabled: !disableStickyScroll && stickyScroll },
        // Viewport HTTP/HTTPS links are handled by editorHttpLinkController without spawning editor.worker.
        links: false,
        ...getJsonToolLongLineViewOptions(singleLineDisplay),
        maxTokenizationLineLength: isLargeEditor ? 200000 : 20000000,
        selectionHighlight: !isLargeEditor,
        occurrencesHighlight: isLargeEditor ? ('off' as const) : ('singleFile' as const),
        matchBrackets: disableStickyScroll ? ('near' as const) : ('always' as const),
        guides: getEditorGuideOptions(!disableBracketGuides, editor.hasWidgetFocus()),
        bracketPairColorization: {
            enabled: !disableBracketGuides,
        },
    });
};

export interface InitializeWorkbenchEditorLayoutParams {
    inputEditor: monaco.editor.IStandaloneCodeEditor | null;
    outputEditor: monaco.editor.IStandaloneCodeEditor | null;
    isUsableLayoutSize: (value: number | undefined) => value is number;
    setupSyncScroll: () => void;
    editorsInitialized: { value: boolean };
    scheduleStartupGc: () => void;
    perf?: Pick<Performance, 'getEntriesByName' | 'mark'>;
}

export const initializeWorkbenchEditorLayout = (params: InitializeWorkbenchEditorLayoutParams) => {
    const {
        inputEditor,
        outputEditor,
        isUsableLayoutSize,
        setupSyncScroll,
        editorsInitialized,
        scheduleStartupGc,
        perf = typeof performance !== 'undefined' ? performance : undefined,
    } = params;
    updateLineNumberWidth(inputEditor);
    updateLineNumberWidth(outputEditor);
    layoutEditorToContainer(inputEditor, isUsableLayoutSize);
    layoutEditorToContainer(outputEditor, isUsableLayoutSize);
    setupSyncScroll();
    editorsInitialized.value = true;
    if (perf && !perf.getEntriesByName('json-tool:editor-ready').length) {
        perf.mark('json-tool:editor-ready');
    }
    scheduleStartupGc();
};
