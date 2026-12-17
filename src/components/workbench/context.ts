import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { inject, type ComputedRef, type InjectionKey, type Ref } from 'vue';

import type { ExternalJsonImport } from '../../extension/externalImport';
import type { InterfaceStyle } from '../../themes/ids';
import type { UseDiffModeReturn } from '../composables/useDiffMode';
import type { AffixMode } from '../composables/useEditorContextMenu';
import type { JsonArchive } from '../composables/useJsonArchives';
import type { useJsonEngine } from '../composables/useJsonEngine';
import type { useJsonRepair } from '../composables/useJsonRepair';
import type { useMonacoLanguageRegistry } from '../composables/useMonacoLanguageRegistry';
import type { ButtonVisibility, JsonToolThemeMode, SortMethod, SortOrder } from '../composables/useToolSettings';
import type { EditorContentLanguage } from '../utils/common';
import type { SettingsTxt } from '../utils/i18n';
import type { JsonParseResult } from '../utils/jsonEngine';
import type { JsonToolOutputType } from '../utils/jsonToolLocaleTransition';

import type { useWorkbenchLayoutAndTabs } from './useWorkbenchLayoutAndTabs';

export type ComparisonKind = 'repair' | 'masking';

export interface WorkbenchRuntimeState {
    inputEditor: monaco.editor.IStandaloneCodeEditor | null;
    outputEditor: monaco.editor.IStandaloneCodeEditor | null;
    normalEditorsDisposed: boolean;
    applyingFormatResult: boolean;
    isFoldOperationLocked: boolean;
    restoringLocaleDiff: boolean;
    restoringLocaleNormal: boolean;
}

export interface WorkbenchCoreRefs {
    props: { locale?: 'zh' | 'en'; externalImport?: ExternalJsonImport | null };
    runtime: WorkbenchRuntimeState;
    settingsTxt: ComputedRef<SettingsTxt>;
    isTabPageClosing: Ref<boolean>;
    diffMode: UseDiffModeReturn;
}

export interface WorkbenchSettingsState {
    themeMode: Ref<JsonToolThemeMode>;
    interfaceStyle: Ref<InterfaceStyle>;
    indentSize: Ref<number>;
    recursiveUnescape: Ref<boolean>;
    wordWrap: Ref<boolean>;
    doubleClickSelectString: Ref<boolean>;
    fontSize: Ref<number>;
    arrayNewLine: Ref<boolean>;
    repairOnFormat: Ref<boolean>;
    showMinimap: Ref<boolean>;
    stickyScroll: Ref<boolean>;
    enableDiagnostics: Ref<boolean>;
    encodingMode: Ref<boolean>;
    sortMethod: Ref<SortMethod>;
    sortOrder: Ref<SortOrder>;
    buttonVisibility: Ref<ButtonVisibility>;
    syncScrollEnabled: Ref<boolean>;
}

export interface WorkbenchDocumentState {
    outputType: Ref<JsonToolOutputType>;
    maxLevel: Ref<number>;
    maxFoldableLevel: Ref<number | null>;
    selectedLevel: Ref<number>;
    inputContentLanguage: Ref<EditorContentLanguage>;
    editorsInitialized: Ref<boolean>;
    editorRuntimeReady: Ref<boolean>;
    editorRuntimeError: Ref<boolean>;
    inputEditorErrors: Ref<monaco.editor.IMarker[]>;
    currentErrorIndex: Ref<number>;
    currentInputLineCount: Ref<number>;
    isInputDragActive: Ref<boolean>;
    inputDragEnterDepth: Ref<number>;
    countLinesWithoutSplit: (text: string) => number;
}

export interface WorkbenchLayoutDomState {
    leftPanelWidth: Ref<number>;
    isResizing: Ref<boolean>;
    mainEditorContainer: Ref<HTMLElement | null>;
    inputEditorContainer: Ref<HTMLElement | null>;
    outputEditorContainer: Ref<HTMLElement | null>;
    toolBarRef: Ref<HTMLElement | null>;
    canScrollLeft: Ref<boolean>;
    canScrollRight: Ref<boolean>;
}

export interface WorkbenchEngineServices {
    jsonEngine: ReturnType<typeof useJsonEngine>;
    preprocessJSON: (input: string, options?: { preserveNumberLiterals?: boolean; encodingMode?: boolean }) => JsonParseResult;
    repair: ReturnType<typeof useJsonRepair>;
    isMonacoLanguageRegistered: ReturnType<typeof useMonacoLanguageRegistry>['isMonacoLanguageRegistered'];
    ensureMonacoLanguageRegistered: ReturnType<typeof useMonacoLanguageRegistry>['ensureMonacoLanguageRegistered'];
    configureJsonLanguageFeatures: ReturnType<typeof useMonacoLanguageRegistry>['configureJsonLanguageFeatures'];
    loadMonacoLanguageContribution: ReturnType<typeof useMonacoLanguageRegistry>['loadMonacoLanguageContribution'];
    MAX_FILE_SIZE: number;
    JSON_PREVIEW_TOKENIZATION_MAX_LINES: number;
    JSON_PREVIEW_TOKENIZATION_MAX_CHARS: number;
    JSON_FOLDING_MAXIMUM_REGIONS: number;
    LARGE_EDITOR_LINE_THRESHOLD: number;
    LARGE_EDITOR_CHAR_THRESHOLD: number;
}

export interface WorkbenchDialogsState {
    dataMaskingDialogVisible: Ref<boolean>;
    affixDialogVisible: Ref<boolean>;
    affixPrefixMode: Ref<AffixMode>;
    affixSuffixMode: Ref<AffixMode>;
    affixPrefixValue: Ref<string>;
    affixSuffixValue: Ref<string>;
    archiveNameDialogVisible: Ref<boolean>;
    archiveNameDialogTitle: Ref<string>;
    archiveNameDialogInputValue: Ref<string>;
    archiveNameDialogPlaceholder: Ref<string>;
    archiveNameDialogExcludeId: Ref<string | undefined>;
    archiveNameDialogCallback: Ref<((name: string) => Promise<void> | void) | null>;
}

export interface TabStorageUsage {
    usedBytes: number;
    limitBytes: number;
    isHighWatermark: boolean;
    usedLabel: string;
}

export interface WorkbenchArchiveBridge {
    archives: Ref<JsonArchive[]>;
    activeArchiveId: Ref<string | null>;
    hasPersistedArchives?: Ref<boolean>;
    pendingRestoreArchiveId?: Ref<string | null>;
    dragEnabledArchiveId: Ref<string | null>;
    createArchive: (archive: JsonArchive, content: string, insertIndex?: number) => Promise<boolean>;
    updateArchiveContent: (archiveId: string, content: string, size: number, options?: { silent?: boolean }) => Promise<boolean>;
    renameArchive: (archiveId: string, name: string) => Promise<boolean>;
    deleteArchive: (archiveId: string) => Promise<boolean>;
    readArchiveContent: (archiveId: string) => Promise<string | null>;
    persistActiveArchiveSelection?: () => Promise<boolean>;
    getArchivesTotalSizeInfo: () => string;
}

export interface WorkbenchContext {
    settingsTxt: ComputedRef<SettingsTxt>;
    repair: ReturnType<typeof useJsonRepair>;
    diffMode: UseDiffModeReturn;
    buttonVisibility: Ref<ButtonVisibility>;
    editorsInitialized: Ref<boolean>;
    editorRuntimeReady: Ref<boolean>;
    maxLevel: Ref<number>;
    selectedLevel: Ref<number>;
    leftPanelWidth: Ref<number>;
    isResizing: Ref<boolean>;
    isInputMaximized: ComputedRef<boolean>;
    isOutputMaximized: ComputedRef<boolean>;
    isInputDragActive: Ref<boolean>;
    inputEditorErrors: Ref<monaco.editor.IMarker[]>;
    inputEditorStatus: Ref<string>;
    outputEditorStatus: Ref<string>;
    inputHasContent: Ref<boolean>;
    outputHasContent: Ref<boolean>;
    inputLongLineWrapRequested: Ref<boolean>;
    outputLongLineWrapRequested: Ref<boolean>;
    inputEditorContainer: Ref<HTMLElement | null>;
    outputEditorContainer: Ref<HTMLElement | null>;
    mainEditorContainer: Ref<HTMLElement | null>;
    toolBarRef: Ref<HTMLElement | null>;
    messageToolbarRef: Ref<HTMLElement | null>;
    inputFilePicker: Ref<HTMLInputElement | null>;
    canScrollLeft: Ref<boolean>;
    canScrollRight: Ref<boolean>;
    archives: Ref<JsonArchive[]>;
    activeArchiveId: Ref<string | null>;
    draggingArchiveId: Ref<string | null>;
    dragOverArchiveId: Ref<string | null>;
    dragEnabledArchiveId: Ref<string | null>;
    dropIndicatorIndex: Ref<number | null>;
    archiveListRef: Ref<HTMLElement | null>;
    archiveSidebarWidth: Ref<number>;
    isArchiveSidebarCollapsed: Ref<boolean>;
    isArchiveResizing: Ref<boolean>;
    tabStorageUsage: ComputedRef<TabStorageUsage>;
    toggleArchiveSidebar: () => void;
    comparisonMode: Ref<boolean>;
    comparisonKind: Ref<ComparisonKind | null>;
    comparisonLoading: Ref<boolean>;
    isDemoMode: Ref<boolean>;
    scrollToolBar: (direction: 'left' | 'right') => void;
    handleToolBarScroll: () => void;
    openSettingsDialog: () => void;
    exitComparisonMode: () => Promise<void>;
    formatJSON: () => Promise<void>;
    compressJSON: () => Promise<void>;
    compressAndEscapeJSON: () => Promise<void>;
    unescapeJSON: () => Promise<void>;
    openDataMaskingDialog: () => void;
    handleAdvancedCommand: (command: string) => void;
    handleConvert: (command: string) => Promise<void>;
    isFoldLevelDisabled: (level: number) => boolean;
    isSelectedFoldLevelDisabled: ComputedRef<boolean>;
    handleLevelAction: () => void;
    calculateArchiveMinWidth: () => number;
    handleCreateArchiveTab: () => void;
    handleRenameArchive: (archive: JsonArchive) => void;
    handleDuplicateArchive: (archive: JsonArchive) => void;
    handleDeleteArchive: (archive: JsonArchive) => void;
    startArchiveResize: (event: MouseEvent | TouchEvent) => void;
    handleArchiveCommand: (id: string) => void;
    onArchivePressStart: (id: string, event: MouseEvent | TouchEvent) => void;
    onArchiveDragStart: (archive: JsonArchive, event: DragEvent) => void;
    onArchiveDragEnter: (id: string) => void;
    onArchiveDragEnd: () => void;
    onArchiveListDragOver: (event: DragEvent) => void;
    onArchiveListDrop: (event: DragEvent) => void;
    togglePanelMaximize: (side: 'input' | 'output') => void;
    clearInput: (confirm?: boolean) => void;
    openInputFilePicker: () => void;
    handleFileUpload: (event: Event) => Promise<void>;
    handleInputDragEnter: (event: DragEvent) => void;
    handleInputDragOver: (event: DragEvent) => void;
    handleInputDragLeave: (event: DragEvent) => void;
    handleInputFileDrop: (event: DragEvent) => void;
    handleUnsafeLongLineMouseDown: (event: MouseEvent, side: 'input' | 'output') => void;
    restoreLongLinePreview: (side: 'input' | 'output') => void;
    goToPrevError: () => void;
    goToNextError: () => void;
    startResize: (event: PointerEvent) => void;
    transferToInput: ReturnType<typeof useWorkbenchLayoutAndTabs>['transferToInput'];
    copyOutput: () => Promise<void>;
    downloadOutput: () => void;
}

export const WORKBENCH_CONTEXT_KEY: InjectionKey<WorkbenchContext> = Symbol('JsonToolWorkbenchContext');

export function useWorkbenchContext(): WorkbenchContext {
    const context = inject(WORKBENCH_CONTEXT_KEY);
    if (!context) {
        throw new Error('useWorkbenchContext must be used inside JsonToolWorkbench');
    }
    return context;
}

export type WorkbenchContentLanguage = EditorContentLanguage;
