<template>
    <div
        ref="workbenchRootRef"
        class="json-tool-root"
        :class="themeRootClass"
        :style="interfaceVariables"
        :data-keyboard-navigation="keyboardNavigation ? 'true' : undefined"
        @keydown.capture="keyboardNavigation = true"
        @pointerdown.capture="keyboardNavigation = false">
        <!-- 原有的 JSON 工具容器 -->
        <div class="json-tool-container">
            <JsonToolToolbar></JsonToolToolbar>

            <!-- Diff 模式编辑区域：拆分到 JsonToolDiffPane 子组件 -->
            <JsonToolDiffPane
                v-if="diffMode.isDiffMode.value"
                :settings-txt="settingsTxt"
                :comparison="comparisonMode"
                :comparison-kind="comparisonKind"
                :word-wrap="wordWrap"
                :enable-diagnostics="enableDiagnostics">
            </JsonToolDiffPane>

            <!-- 普通编辑区域：拆分到 JsonToolNormalPane 子组件 -->
            <JsonToolNormalPane v-else></JsonToolNormalPane>
        </div>

        <JsonToolFloatingActions
            :locale="props.locale"
            :interface-style="interfaceStyle"
            :theme-mode="themeMode"
            :dialog-open="isAnyDialogOpen"
            @tips="tips.openTipsManual()">
        </JsonToolFloatingActions>

        <DataMaskingDialog
            v-if="dataMaskingDialogVisible"
            v-model="dataMaskingDialogVisible"
            :json-data="maskingDialogInputSnapshot"
            :locale="props.locale"
            @apply="handleDataMaskingApply">
        </DataMaskingDialog>

        <ArchiveNameDialog
            v-if="archiveNameDialogVisible"
            v-model="archiveNameDialogVisible"
            :settings-txt="settingsTxt"
            :title="archiveNameDialogTitle"
            :input-value="archiveNameDialogInputValue"
            :placeholder="archiveNameDialogPlaceholder"
            :existing-archives="archives"
            :exclude-archive-id="archiveNameDialogExcludeId"
            :locale="props.locale"
            @confirm="handleArchiveNameConfirm"
            @cancel="handleArchiveNameCancel">
        </ArchiveNameDialog>

        <SettingsDialog
            v-if="settingsDialogVisible"
            v-model:visible="settingsDialogVisible"
            v-model:active-name="settingsCollapseActiveNames"
            :settings="toolSettings"
            :locale="props.locale"
            :settings-txt="settingsTxt"
            :is-diff-mode="diffMode.isDiffMode.value"
            @switch-locale="switchJsonToolLocale">
        </SettingsDialog>

        <JsonSortFeature v-if="fieldSortDialogVisible || demoGuideVisible" :feature="sortFeature" :settings-txt="settingsTxt"></JsonSortFeature>

        <BatchAffixDialog
            v-if="affixDialogVisible"
            v-model:visible="affixDialogVisible"
            :form="affixForm"
            :settings-txt="settingsTxt"
            @apply="applyBatchAffix">
        </BatchAffixDialog>

        <JsonToolTipsDialog
            v-if="tips.visible.value"
            :visible="tips.visible.value"
            :active-index="tips.activeIndex.value"
            :locale="props.locale"
            :extension="true"
            @close="tips.closeTips"
            @prev="tips.prevTip"
            @next="tips.nextTip"
            @select="tips.goToTip">
        </JsonToolTipsDialog>
    </div>
</template>

<script setup lang="ts">
import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, onUnmounted, provide, ref, shallowReactive, shallowRef, watch } from 'vue';

import { bindJsonToolMessageToolbar, showMessageError, showMessageSuccess, showMessageWarning } from '@/utils/jsonToolMessage';

import { useJsonArchives } from '../composables/useJsonArchives';
import { useJsonEngine } from '../composables/useJsonEngine';
import { useJsonRepair } from '../composables/useJsonRepair';
import { useToolSettings } from '../composables/useToolSettings';
import { createExternalImportGate, type ExternalJsonImport } from '../extension/externalImport';
import { createFormattedImportController } from '../extension/formatImportedResponse';
import type { ImportFormatWarning } from '../extension/importSession';
import { clearEarlyTheme } from '../themes/early';
import { loadThemeDefinition } from '../themes/lazyRegistry';
import { loadThemeStyles } from '../themes/styles';
import { useInterfaceTheme } from '../themes/useInterfaceTheme';
import { formatWholeStorageSize } from '../utils/byteUtils';
import type { EditorContentLanguage } from '../utils/common';
import { detachFormControlsForUnmount } from '../utils/dom/detachFormControls';
import { getLoadedWorkbenchTxt, loadWorkbenchTxt, type SettingsTxt } from '../utils/i18n';
import { getRuntimeJsonComplexityThresholds, JSON_MAX_FILE_SIZE } from '../utils/jsonComplexity';
import { startDiffSortTask, startFormatTask } from '../utils/jsonEngine/formatWorkerClient';
import { createRetryableModuleLoader } from '../utils/jsonToolLoadController';
import type { JsonToolOutputType } from '../utils/jsonToolLocaleTransition';
import { loadMonacoRuntime } from '../utils/monaco/monacoRuntime';
import { MAX_TAB_TOTAL_STORAGE_SIZE, TAB_STORAGE_WARNING_RATIO } from '../utils/storage/idb';

import JsonToolFloatingActions from './floating/JsonToolFloatingActions.vue';
import JsonToolNormalPane from './workbench/JsonToolNormalPane.vue';
import JsonToolToolbar from './workbench/JsonToolToolbar.vue';
import { WORKBENCH_CONTEXT_KEY, type WorkbenchRuntimeState } from './workbench/context';
import type { AffixMode } from './workbench/contextMenu/useEditorContextMenu';
import { DIFF_MODE_INJECTION_KEY, useDiffMode } from './workbench/diff/useDiffMode';
import { useWorkbenchEditors } from './workbench/editor/useWorkbenchEditors';
import { useMonacoLanguageRegistry } from './workbench/folding/useMonacoLanguageRegistry';
import { useWorkbenchActions } from './workbench/useWorkbenchActions';
import { useWorkbenchLayoutAndTabs } from './workbench/useWorkbenchLayoutAndTabs';
import { useWorkbenchShellFeatures } from './workbench/useWorkbenchShellFeatures';

import './workbench/styles/primitives.css';
import '../themes/actions.css';
import '../themes/nonDefaultBase.css';
import '../themes/default/workbench.css';
import './workbench/styles/statusBar.css';

const BatchAffixDialog = defineAsyncComponent(() => import('./dialogs/BatchAffixDialog.vue'));
const ArchiveNameDialog = defineAsyncComponent(() => import('./dialogs/ArchiveNameDialog.vue'));
const DataMaskingDialog = defineAsyncComponent(() => import('./dialogs/masking/DataMaskingDialog.vue'));
const JsonToolDiffPane = defineAsyncComponent(() => import('./workbench/diff/JsonToolDiffPane.vue'));
const JsonSortFeature = defineAsyncComponent(() => import('./dialogs/JsonSortFeature.vue'));
const SettingsDialog = defineAsyncComponent(() => import('./dialogs/settings/SettingsDialog.vue'));
const JsonToolTipsDialog = defineAsyncComponent(() => import('./dialogs/JsonToolTipsDialog.vue'));

const loadJsonDiffSortModule = createRetryableModuleLoader(() => import('../utils/sort/jsonDiffSort'));

const props = defineProps<{ locale?: 'zh' | 'en'; externalImport?: ExternalJsonImport | null }>();
const emit = defineEmits<{
    switchLocale: [];
    'external-imported': [id: string, warning?: ImportFormatWarning];
    'external-import-failed': [id: string, reason: string];
}>();

const editorRuntime = loadMonacoRuntime();
void editorRuntime.catch(() => {}); // 可见错误状态由挂载后的初始化流程统一管理。

const runtime = shallowReactive<WorkbenchRuntimeState>({
    inputEditor: null,
    outputEditor: null,
    normalEditorsDisposed: false,
    applyingFormatResult: false,
    isFoldOperationLocked: false,
    restoringLocaleDiff: false,
    restoringLocaleNormal: false,
});

const externalEditorReady = ref(false);
const externalImportGate = createExternalImportGate();

const resolvedTxt = shallowRef<SettingsTxt>(getLoadedWorkbenchTxt(props.locale) as SettingsTxt);
if (!resolvedTxt.value) {
    void loadWorkbenchTxt(props.locale).then((txt) => {
        resolvedTxt.value = txt;
    }).catch(() => {});
}
watch(() => props.locale, async (nextLocale) => {
    const cached = getLoadedWorkbenchTxt(nextLocale);
    if (cached) {
        resolvedTxt.value = cached;
        return;
    }
    resolvedTxt.value = await loadWorkbenchTxt(nextLocale);
});
const settingsTxt = computed<SettingsTxt>(() => getLoadedWorkbenchTxt(props.locale) ?? resolvedTxt.value);
const appendErrorDetail = (base: string, detail?: string): string => (detail ? `${base}: ${detail}` : base);

// 常量与共享状态
const complexityThresholds = getRuntimeJsonComplexityThresholds();
const MAX_FILE_SIZE = JSON_MAX_FILE_SIZE;
const LARGE_EDITOR_LINE_THRESHOLD = complexityThresholds.hugeLines;
const LARGE_EDITOR_CHAR_THRESHOLD = complexityThresholds.hugeChars;
const JSON_PREVIEW_TOKENIZATION_MAX_LINES = complexityThresholds.largeLines;
const JSON_PREVIEW_TOKENIZATION_MAX_CHARS = complexityThresholds.largeChars;
const JSON_FOLDING_MAXIMUM_REGIONS = 1_000_000;

const outputType = ref<JsonToolOutputType>('json');
const maxLevel = ref(0);
const inputContentLanguage = ref<EditorContentLanguage>('json');
const maxFoldableLevel = ref<number | null>(null);
const selectedLevel = ref<number>(0);
const isResizing = ref(false);
const leftPanelWidth = ref(50);
const dataMaskingDialogVisible = ref(false);
const archiveNameDialogVisible = ref(false);
const affixDialogVisible = ref(false);
const affixPrefixMode = ref<AffixMode>('none');
const affixSuffixMode = ref<AffixMode>('none');
const affixPrefixValue = ref('');
const affixSuffixValue = ref('');
const affixForm = {
    prefixMode: affixPrefixMode,
    suffixMode: affixSuffixMode,
    prefixValue: affixPrefixValue,
    suffixValue: affixSuffixValue,
};
const archiveNameDialogTitle = ref('');
const archiveNameDialogInputValue = ref('');
const archiveNameDialogPlaceholder = ref('');
const archiveNameDialogExcludeId = ref<string | undefined>(undefined);
const archiveNameDialogCallback = ref<((name: string) => Promise<void> | void) | null>(null);
const isInputDragActive = ref(false);
const inputDragEnterDepth = ref(0);
const editorsInitialized = ref(false);
const editorRuntimeReady = ref(false);
const editorRuntimeError = ref(false);

const toolSettings = useToolSettings();
const {
    indentSize, recursiveUnescape, wordWrap, doubleClickSelectString, fontSize, arrayNewLine, repairOnFormat,
    preserveNumberLiterals, showMinimap, enableDiagnostics,
    encodingMode, sortMethod, sortOrder, diffSortArrays, stickyScroll,
    themeMode, interfaceStyle, buttonVisibility, syncScrollEnabled,
    markInitialized: markSettingsInitialized,
} = toolSettings;

const {
    isMonacoLanguageRegistered, ensureMonacoLanguageRegistered,
    initializeMonacoEnvironment, configureJsonLanguageFeatures, loadMonacoLanguageContribution,
} = useMonacoLanguageRegistry(themeMode, enableDiagnostics);

const jsonEngine = useJsonEngine({ indentSize, arrayNewLine, preserveNumberLiterals, encodingMode });
const preprocessJSON = (input: string, options?: { preserveNumberLiterals?: boolean; encodingMode?: boolean }) =>
    jsonEngine.parse(input, options);
const repair = useJsonRepair();

clearEarlyTheme();
const interfaceVariables = useInterfaceTheme(interfaceStyle, themeMode);
watch(interfaceStyle, nextStyle => {
    void Promise.all([loadThemeStyles(nextStyle), loadThemeDefinition(nextStyle)]);
}, { immediate: true });
watch(
    themeMode,
    (mode) => {
        if (typeof document === 'undefined') return;
        document.body.classList.toggle('json-tool-theme-dark', mode === 'dark');
    },
    { immediate: true, flush: 'sync' },
);
onBeforeUnmount(() => {
    if (typeof document !== 'undefined') {
        document.body.classList.remove('json-tool-theme-dark');
    }
});
const keyboardNavigation = ref(false);
const themeRootClass = computed(() => (themeMode.value === 'dark' ? 'theme-dark' : 'theme-light'));
const inputEditorErrors = ref<monaco.editor.IMarker[]>([]);
const currentErrorIndex = ref(-1);
const currentInputLineCount = ref(1);
const countLinesWithoutSplit = (text: string): number => {
    if (!text) return 1;
    let count = 1;
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) count++;
    return count;
};

const workbenchRootRef = ref<HTMLElement | null>(null);
const inputEditorContainer = ref<HTMLElement | null>(null);
const outputEditorContainer = ref<HTMLElement | null>(null);
const mainEditorContainer = ref<HTMLElement | null>(null);
const toolBarRef = ref<HTMLElement | null>(null);
const messageToolbarRef = ref<HTMLElement | null>(null);
let disposeMessageToolbar = () => {};
onMounted(() => {
    if (messageToolbarRef.value) disposeMessageToolbar = bindJsonToolMessageToolbar(messageToolbarRef.value);
});
const canScrollLeft = ref(false);
const canScrollRight = ref(false);

interface WorkbenchServiceRegistry {
    editors?: ReturnType<typeof useWorkbenchEditors>;
    actions?: ReturnType<typeof useWorkbenchActions>;
    layout?: ReturnType<typeof useWorkbenchLayoutAndTabs>;
    shellFeatures?: ReturnType<typeof useWorkbenchShellFeatures>;
    archives?: ReturnType<typeof useJsonArchives>;
    externalImport?: ReturnType<typeof createFormattedImportController>;
}
const services: WorkbenchServiceRegistry = {};
const requireService = <K extends keyof WorkbenchServiceRegistry>(key: K): NonNullable<WorkbenchServiceRegistry[K]> => {
    const instance = services[key];
    if (!instance) throw new Error(`[JsonToolWorkbench] Service "${key}" accessed before setup completed`);
    return instance;
};

const tabId = ref('');
const diffMode = useDiffMode({
    exactComparison: computed(() => services.shellFeatures?.comparisonMode.value ?? false),
    onComparisonMounted: () => { void requireService('shellFeatures').loadComparison(); },
    settingsTxt, tabId,
    hasPersistedTabData: computed(() => services.layout?.hasPersistedTabData.value ?? false),
    onPersistenceChange: () => { services.layout?.syncTabPersistence(); },
    isTabPageClosing: computed(() => services.layout?.isTabPageClosing.value ?? false),
    fontSize, wordWrap, themeMode, diffSortArrays, sortOrder,
    showMessageSuccess, showMessageWarning, showMessageError,
    getInputEditor: () => runtime.inputEditor,
    cacheNormalEditorsState: () => {
        void services.actions?.flushActiveArchive({ silent: true });
        requireService('editors').cacheNormalEditorsState();
    },
    destroyNormalEditors: () => requireService('editors').destroyNormalEditors(),
    restoreNormalEditors: () => requireService('editors').restoreNormalEditors(),
    trackEditorFocus: (editor) => requireService('editors').trackEditorFocus(editor),
    setupDoubleClickSelectString: (editor, copy) => requireService('editors').setupDoubleClickSelectString(editor, copy),
    registerClipboardActions: (editor) => requireService('editors').registerClipboardActions(editor),
    registerEncodingActions: (editor) => requireService('editors').registerEncodingActions(editor),
    filterBuiltinContextMenuActions: (editor, hiddenIds) => requireService('editors').filterBuiltinContextMenuActions(editor, hiddenIds),
    setupSelectionListener: (editor, statusRef) => requireService('editors').setupSelectionListener(editor, statusRef),
    updateLineNumberWidth: (editor) => requireService('editors').updateLineNumberWidth(editor),
    detectIndentSize: (content) => requireService('editors').detectEditorIndentSize(content),
    getBuiltinIndentFallback: () => indentSize.value,
    onBeforeDisposeEditor: (editor) => requireService('editors').clearLastFocusedEditor(editor),
    formatJsonValue: async (value: string) => {
        if (value.length >= getRuntimeJsonComplexityThresholds().mediumChars && typeof Worker !== 'undefined') {
            return (await startFormatTask(value, jsonEngine.resolveOptions(), false, () => {}).promise).formatted;
        }
        return jsonEngine.formatText(value);
    },
    sortJsonForDiffValue: async (value: string, sortArrays: boolean, order) => {
        if (value.length >= getRuntimeJsonComplexityThresholds().mediumChars && typeof Worker !== 'undefined') {
            return (await startDiffSortTask(value, jsonEngine.resolveOptions(), sortArrays, order).promise).formatted;
        }
        const { sortJsonForDiff } = await loadJsonDiffSortModule();
        const result = preprocessJSON(value, { preserveNumberLiterals: true, encodingMode: false });
        return jsonEngine.stringify(sortJsonForDiff(result.data, { sortArrays, sortOrder: order, escapeMap: result.escapeMap }), result.escapeMap, { arrayNewLine: true, encodingMode: false });
    },
});
provide(DIFF_MODE_INJECTION_KEY, diffMode);

const workbenchCoreBase = {
    props,
    runtime,
    settingsTxt,
    diffMode,
};

const workbenchSettings = {
    themeMode,
    interfaceStyle,
    indentSize,
    recursiveUnescape,
    wordWrap,
    doubleClickSelectString,
    fontSize,
    arrayNewLine,
    repairOnFormat,
    showMinimap,
    stickyScroll,
    enableDiagnostics,
    encodingMode,
    sortMethod,
    sortOrder,
    buttonVisibility,
    syncScrollEnabled,
};

const workbenchDocument = {
    outputType,
    maxLevel,
    maxFoldableLevel,
    selectedLevel,
    inputContentLanguage,
    editorsInitialized,
    editorRuntimeReady,
    editorRuntimeError,
    inputEditorErrors,
    currentErrorIndex,
    currentInputLineCount,
    isInputDragActive,
    inputDragEnterDepth,
    countLinesWithoutSplit,
};

const workbenchLayoutDom = {
    leftPanelWidth,
    isResizing,
    mainEditorContainer,
    inputEditorContainer,
    outputEditorContainer,
    toolBarRef,
    canScrollLeft,
    canScrollRight,
};

const workbenchDialogs = {
    dataMaskingDialogVisible,
    affixDialogVisible,
    affixPrefixMode,
    affixSuffixMode,
    affixPrefixValue,
    affixSuffixValue,
    archiveNameDialogVisible,
    archiveNameDialogTitle,
    archiveNameDialogInputValue,
    archiveNameDialogPlaceholder,
    archiveNameDialogExcludeId,
    archiveNameDialogCallback,
};

const workbenchEngine = {
    jsonEngine,
    preprocessJSON,
    repair,
    isMonacoLanguageRegistered,
    ensureMonacoLanguageRegistered,
    configureJsonLanguageFeatures,
    loadMonacoLanguageContribution,
    MAX_FILE_SIZE,
    JSON_PREVIEW_TOKENIZATION_MAX_LINES,
    JSON_PREVIEW_TOKENIZATION_MAX_CHARS,
    JSON_FOLDING_MAXIMUM_REGIONS,
    LARGE_EDITOR_LINE_THRESHOLD,
    LARGE_EDITOR_CHAR_THRESHOLD,
};

const layoutApi = services.layout = useWorkbenchLayoutAndTabs({
    core: workbenchCoreBase,
    settings: workbenchSettings,
    document: workbenchDocument,
    layoutDom: workbenchLayoutDom,
    getArchives: () => requireService('archives'),
    callbacks: {
        isComparisonMode: () => services.shellFeatures?.comparisonMode.value ?? false,
        getIsDemoMode: () => services.shellFeatures?.isDemoMode.value ?? false,
        isRepairBusy: () => repair.busy.value,
        onExitComparisonMode: () => requireService('shellFeatures').exitComparisonMode(),
        onHandleResize: () => requireService('editors').handleResize(),
        onUpdateEditorLayout: () => requireService('editors').updateEditorLayout(),
        onSetInputEditorValue: (v, l, bw, opts) => requireService('editors').setInputEditorValue(v, l, bw, opts),
        onSetOutputEditorValue: (v, l, fp) => requireService('editors').setOutputEditorValue(v, l, fp),
        onRunWithoutSyncScroll: (callback) => requireService('editors').runWithoutSyncScroll(callback),
        onRefreshEditorStatus: (ed, statusRef) => requireService('editors').refreshEditorStatus(ed, statusRef),
        inputEditorStatus: computed({ get: () => services.editors?.inputEditorStatus.value ?? '', set: (v) => { requireService('editors').inputEditorStatus.value = v; } }),
        onClearOutputFoldingInfo: () => requireService('editors').clearOutputFoldingInfo(),
        onFlushActiveArchive: () => requireService('actions').flushActiveArchive({ silent: true }),
        onArchivesRestored: () => requireService('actions').restorePendingArchiveIfNeeded(),
    },
});
watch(layoutApi.tabId, (id) => { tabId.value = id; }, { immediate: true });

const workbenchCore = {
    ...workbenchCoreBase,
    isTabPageClosing: layoutApi.isTabPageClosing,
};

const archivesApi = services.archives = useJsonArchives({
    tabId: layoutApi.tabId, settingsTxt,
    updateEditorLayouts: (updateOutputEditor) => layoutApi.relayoutVisibleEditors(updateOutputEditor),
    onPersistenceChange: () => { layoutApi.syncTabPersistence(); },
});

const tabStorageUsage = computed(() => {
    const usedBytes = archivesApi.archivesTotalSize.value;
    return {
        usedBytes,
        limitBytes: MAX_TAB_TOTAL_STORAGE_SIZE,
        isHighWatermark: usedBytes >= MAX_TAB_TOTAL_STORAGE_SIZE * TAB_STORAGE_WARNING_RATIO,
        usedLabel: formatWholeStorageSize(usedBytes),
    };
});

const editorsApi = services.editors = useWorkbenchEditors({
    core: workbenchCore,
    settings: workbenchSettings,
    document: workbenchDocument,
    layoutDom: workbenchLayoutDom,
    dialogs: workbenchDialogs,
    engine: workbenchEngine,
    callbacks: {
        isUsableLayoutSize: layoutApi.isUsableLayoutSize,
        scheduleStartupGc: layoutApi.scheduleStartupGc,
        hasInputContent: () => services.shellFeatures?.inputHasContent.value ?? false,
        onSetInputHasContent: (next) => { requireService('shellFeatures').inputHasContent.value = next; },
        onSyncWordWrap: () => requireService('shellFeatures').updateWordWrap(),
        onInputModelOrContentChanged: () => services.externalImport?.editorChanged(),
        onAfterNormalEditorsRestored: () => requireService('actions').markEditorSyncedWithActiveArchive(),
        onInputContentChanged: () => requireService('actions').scheduleActiveArchiveAutoSave(),
        onAfterEditorsInitialized: async () => {
            const act = requireService('actions');
            await act.restorePendingArchiveIfNeeded();
            if (!runtime.inputEditor?.getValue()?.length) {
                act.markEditorSyncedWithActiveArchive();
            }
            externalEditorReady.value = true;
        },
    },
});

const actionsApi = services.actions = useWorkbenchActions({
    core: workbenchCore,
    settings: workbenchSettings,
    document: workbenchDocument,
    dialogs: workbenchDialogs,
    engine: workbenchEngine,
    archives: {
        archives: archivesApi.archives,
        activeArchiveId: archivesApi.activeArchiveId,
        pendingRestoreArchiveId: archivesApi.pendingRestoreArchiveId,
        dragEnabledArchiveId: archivesApi.dragEnabledArchiveId,
        createArchive: archivesApi.createArchive,
        updateArchiveContent: archivesApi.updateArchiveContent,
        renameArchive: archivesApi.renameArchive,
        deleteArchive: archivesApi.deleteArchive,
        readArchiveContent: archivesApi.readArchiveContent,
        persistActiveArchiveSelection: archivesApi.persistActiveArchiveSelection,
        getArchivesTotalSizeInfo: archivesApi.getArchivesTotalSizeInfo,
    },
    editors: editorsApi,
    callbacks: {
        appendErrorDetail,
        openRepairComparisonById: (id) => requireService('shellFeatures').openRepairComparisonById(id),
        openMaskingComparisonById: (id) => requireService('shellFeatures').openMaskingComparisonById(id),
        deleteRepairComparisonById: (id) => requireService('shellFeatures').deleteRepairComparisonById(id),
        deleteMaskingComparisonById: (id) => requireService('shellFeatures').deleteMaskingComparisonById(id),
        applySort: () => requireService('shellFeatures').applySort(),
    },
});

const shellFeaturesApi = services.shellFeatures = useWorkbenchShellFeatures({
    core: workbenchCore,
    settings: workbenchSettings,
    document: workbenchDocument,
    engine: workbenchEngine,
    editors: editorsApi,
    callbacks: {
        onSwitchLocale: () => emit('switchLocale'),
        onCheckToolBarScroll: layoutApi.checkToolBarScroll,
    },
});

// 独立格式化捕获的响应；保留 worker 运行期间用户进行的编辑。
const externalImportController = services.externalImport = createFormattedImportController({
    readEditor: () => {
        const model = runtime.inputEditor?.getModel() ?? null;
        return {
            model, version: model?.getVersionId() ?? 0,
            ready: externalEditorReady.value && Boolean(runtime.inputEditor && runtime.outputEditor)
                && !diffMode.isDiffMode.value && !layoutApi.isTabPageClosing.value,
            hasContent: Boolean(model?.getValueLength()),
        };
    },
    settings: () => ({
        indentSize: indentSize.value, arrayNewLine: arrayNewLine.value,
        preserveNumberLiterals: true, encodingMode: encodingMode.value,
    }),
    write: request => {
        const result = externalImportGate.apply(request, {
            ready: Boolean(runtime.inputEditor && runtime.outputEditor) && !diffMode.isDiffMode.value,
            hasContent: () => Boolean(runtime.inputEditor?.getModel()?.getValueLength()),
            setText: text => editorsApi.setInputEditorValue(text, 'json'),
        });
        if (result === 'applied') {
            try {
                editorsApi.clearOutputFoldingInfo();
                editorsApi.setOutputEditorValue('', 'json', true);
                runtime.inputEditor?.setPosition({ lineNumber: 1, column: 1 });
                runtime.inputEditor?.revealLine(1);
            } catch {
                // 输入区写入已成功；视图状态清理失败不应阻断确认回执。
            }
        }
        return result;
    },
    imported: (id, warning) => emit('external-imported', id, warning),
    failed: (id, reason) => emit('external-import-failed', id, reason),
});
watch([() => props.externalImport, externalEditorReady, diffMode.isDiffMode, layoutApi.isTabPageClosing],
    () => {
        if (diffMode.isDiffMode.value || layoutApi.isTabPageClosing.value) externalImportController.cancel();
        else void externalImportController.apply(props.externalImport);
    }, { flush: 'post' });
onBeforeUnmount(() => externalImportController.dispose());

provide(WORKBENCH_CONTEXT_KEY, {
    settingsTxt, repair, diffMode, buttonVisibility, editorsInitialized,
    editorRuntimeReady, maxLevel, selectedLevel, leftPanelWidth, isResizing,
    isInputMaximized: layoutApi.isInputMaximized, isOutputMaximized: layoutApi.isOutputMaximized,
    isInputDragActive, inputEditorErrors,
    inputEditorStatus: editorsApi.inputEditorStatus, outputEditorStatus: editorsApi.outputEditorStatus,
    inputHasContent: shellFeaturesApi.inputHasContent, outputHasContent: editorsApi.outputHasContent,
    inputLongLineWrapRequested: editorsApi.inputLongLineWrapRequested, outputLongLineWrapRequested: editorsApi.outputLongLineWrapRequested,
    inputEditorContainer, outputEditorContainer, mainEditorContainer, toolBarRef, messageToolbarRef,
    inputFilePicker: actionsApi.inputFilePicker, canScrollLeft, canScrollRight,
    archives: archivesApi.archives, activeArchiveId: archivesApi.activeArchiveId,
    draggingArchiveId: archivesApi.draggingArchiveId, dragOverArchiveId: archivesApi.dragOverArchiveId,
    dragEnabledArchiveId: archivesApi.dragEnabledArchiveId, dropIndicatorIndex: archivesApi.dropIndicatorIndex,
    archiveListRef: archivesApi.archiveListRef, archiveSidebarWidth: archivesApi.archiveSidebarWidth,
    isArchiveSidebarCollapsed: archivesApi.isArchiveSidebarCollapsed,
    isArchiveResizing: archivesApi.isArchiveResizing, tabStorageUsage, toggleArchiveSidebar: archivesApi.toggleArchiveSidebar,
    comparisonMode: shellFeaturesApi.comparisonMode, comparisonKind: shellFeaturesApi.comparisonKind, comparisonLoading: shellFeaturesApi.comparisonLoading,
    isDemoMode: shellFeaturesApi.isDemoMode,
    scrollToolBar: layoutApi.scrollToolBar, handleToolBarScroll: layoutApi.handleToolBarScroll,
    openSettingsDialog: shellFeaturesApi.openSettingsDialog, exitComparisonMode: shellFeaturesApi.exitComparisonMode,
    formatJSON: actionsApi.formatJSON,
    compressJSON: actionsApi.compressJSON, compressAndEscapeJSON: actionsApi.compressAndEscapeJSON,
    unescapeJSON: () => actionsApi.unescapeJSON(), openDataMaskingDialog: actionsApi.openDataMaskingDialog,
    handleAdvancedCommand: actionsApi.handleAdvancedCommand,
    handleConvert: actionsApi.handleConvert,
    isFoldLevelDisabled: editorsApi.isFoldLevelDisabled,
    isSelectedFoldLevelDisabled: editorsApi.isSelectedFoldLevelDisabled, handleLevelAction: actionsApi.handleLevelAction,
    calculateArchiveMinWidth: archivesApi.calculateArchiveMinWidth,
    handleCreateArchiveTab: actionsApi.handleCreateArchiveTab,
    handleRenameArchive: actionsApi.handleRenameArchive, handleDuplicateArchive: actionsApi.handleDuplicateArchive,
    handleDeleteArchive: actionsApi.handleDeleteArchive, startArchiveResize: archivesApi.startArchiveResize,
    handleArchiveCommand: actionsApi.handleArchiveCommand, onArchivePressStart: archivesApi.onArchivePressStart,
    onArchiveDragStart: archivesApi.onArchiveDragStart, onArchiveDragEnter: archivesApi.onArchiveDragEnter,
    onArchiveDragEnd: archivesApi.onArchiveDragEnd, onArchiveListDragOver: archivesApi.onArchiveListDragOver,
    onArchiveListDrop: archivesApi.onArchiveListDrop, togglePanelMaximize: layoutApi.togglePanelMaximize,
    clearInput: actionsApi.clearInput,
    openInputFilePicker: actionsApi.openInputFilePicker, handleFileUpload: actionsApi.handleFileUpload,
    handleInputDragEnter: actionsApi.handleInputDragEnter, handleInputDragOver: actionsApi.handleInputDragOver,
    handleInputDragLeave: actionsApi.handleInputDragLeave, handleInputFileDrop: actionsApi.handleInputFileDrop,
    handleUnsafeLongLineMouseDown: editorsApi.handleUnsafeLongLineMouseDown, restoreLongLinePreview: editorsApi.restoreLongLinePreview,
    goToPrevError: editorsApi.goToPrevError, goToNextError: editorsApi.goToNextError,
    startResize: layoutApi.startResize, transferToInput: layoutApi.transferToInput,
    copyOutput: actionsApi.copyOutput, downloadOutput: actionsApi.downloadOutput,
});

const {
    comparisonMode, comparisonKind, fieldSortDialogVisible, demoGuideVisible,
    sortFeature, settingsDialogVisible, settingsCollapseActiveNames,
    switchJsonToolLocale, tips,
} = shellFeaturesApi;
const { archives } = archivesApi;
const {
    maskingDialogInputSnapshot,
    handleDataMaskingApply, handleArchiveNameConfirm, handleArchiveNameCancel,
} = actionsApi;
const { applyBatchAffix } = editorsApi;
const isAnyDialogOpen = computed(() =>
    settingsDialogVisible.value
    || dataMaskingDialogVisible.value
    || archiveNameDialogVisible.value
    || affixDialogVisible.value
    || fieldSortDialogVisible.value
    || demoGuideVisible.value
    || tips.visible.value,
);

onMounted(async () => {
    if (typeof window === 'undefined') return;
    window.addEventListener('keydown', layoutApi.handleEscapeKey);
    window.addEventListener('keydown', editorsApi.handleGlobalFind, true);

    try {
        await editorRuntime;
    } catch {
        if (!layoutApi.isTabPageClosing.value) {
            editorRuntimeError.value = true;
            showMessageError(settingsTxt.value.editorLoadFailed);
        }
        return;
    }
    if (layoutApi.isTabPageClosing.value) return;
    initializeMonacoEnvironment();
    editorRuntimeReady.value = true;

    if (comparisonMode.value || runtime.restoringLocaleDiff) {
        diffMode.enterDiffMode();
        markSettingsInitialized();
        return;
    }

    await nextTick();
    if (layoutApi.isTabPageClosing.value) return;
    editorsApi.requestTrackedAnimationFrame(() => {
        void editorsApi.initializeNormalEditors();
    });

    layoutApi.setupWindowResizeListener();
    layoutApi.initToolbarScrollObserver();
    markSettingsInitialized();
});

let unmountingRootEl: HTMLElement | null = null;
onBeforeUnmount(() => {
    unmountingRootEl = workbenchRootRef.value;
    actionsApi.disposeArchiveAutoSave();
    disposeMessageToolbar();
    editorsApi.disposeEditors();
});

onUnmounted(() => {
    detachFormControlsForUnmount(unmountingRootEl);
    unmountingRootEl = null;
    workbenchRootRef.value = null;
    if (typeof window !== 'undefined' && window.MonacoEnvironment) {
        delete (window as { MonacoEnvironment?: unknown }).MonacoEnvironment;
    }
});
</script>

<style scoped src="./workbench/styles/shell.css"></style>
