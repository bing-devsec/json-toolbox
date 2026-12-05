import { inject, type ComputedRef, type InjectionKey, type Ref } from 'vue';
import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import type { UseDiffModeReturn } from '../composables/useDiffMode';
import type { JsonArchive } from '../composables/useJsonArchives';
import type { useJsonRepair } from '../composables/useJsonRepair';
import type { ButtonVisibility } from '../composables/useToolSettings';
import type { EditorContentLanguage } from '../utils/common';
import type { SettingsTxt } from '../utils/i18n';
import type { useWorkbenchLayoutAndTabs } from './useWorkbenchLayoutAndTabs';
import type { useWorkbenchShellFeatures } from './useWorkbenchShellFeatures';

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
    isInputDragActive: Ref<boolean>;
    inputEditorErrors: Ref<monaco.editor.IMarker[]>;
    inputEditorStatus: Ref<string>;
    outputEditorStatus: Ref<string>;
    inputLongLineWrapRequested: Ref<boolean>;
    outputLongLineWrapRequested: Ref<boolean>;
    showInputActions: ComputedRef<boolean>;
    showOutputActions: ComputedRef<boolean>;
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
    comparisonMode: Ref<boolean>;
    comparisonKind: Ref<ComparisonKind | null>;
    comparisonLoading: Ref<boolean>;
    isDemoMode: Ref<boolean>;
    walkthrough: ReturnType<typeof useWorkbenchShellFeatures>['walkthrough'];
    scrollToolBar: (direction: 'left' | 'right') => void;
    handleToolBarScroll: () => void;
    openSettingsDialog: () => void;
    exitComparisonMode: () => Promise<void>;
    formatJSON: () => Promise<void>;
    compressJSON: () => void;
    compressAndEscapeJSON: () => void;
    handleEscapeCommand: (command: string) => void;
    openDataMaskingDialog: () => void;
    handleAdvancedCommand: (command: string) => void;
    handleSaveArchive: () => void;
    handleConvert: (command: string) => Promise<void>;
    getFoldLevelOptionLabel: (level: number) => string;
    isFoldLevelDisabled: (level: number) => boolean;
    isSelectedFoldLevelDisabled: ComputedRef<boolean>;
    handleLevelAction: () => void;
    calculateArchiveMinWidth: () => number;
    getArchiveHeaderGap: () => number;
    getCollapsedArchiveName: (name: string) => string;
    handleRenameActiveArchive: () => void;
    handleRefreshActiveArchive: () => void;
    handleDeleteActiveArchive: () => void;
    startArchiveResize: (event: MouseEvent | TouchEvent) => void;
    handleArchiveCommand: (id: string) => void;
    onArchivePressStart: (id: string, event: MouseEvent | TouchEvent) => void;
    onArchiveDragStart: (archive: JsonArchive, event: DragEvent) => void;
    onArchiveDragEnter: (id: string) => void;
    onArchiveDragOver: (event: DragEvent, id: string, index: number) => void;
    onArchiveDrop: (id: string) => void;
    onArchiveDragEnd: () => void;
    onArchiveListDragOver: (event: DragEvent) => void;
    onArchiveListDrop: (event: DragEvent) => void;
    toggleInputMaximize: () => void;
    toggleOutputMaximize: () => void;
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
