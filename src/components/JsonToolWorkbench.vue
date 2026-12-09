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
            <JsonToolToolbar />

            <JsonToolWelcome v-if="shouldShowFirstUseGuide" :visible="shouldShowFirstUseGuide" :locale="props.locale" @start="walkthrough.start" @skip="dismissFirstUseGuide" />

            <div v-if="editorRuntimeError" class="editor-runtime-error" role="alert">
                <span>{{ settingsTxt.editorLoadFailed }}</span>
                <el-button size="small" @click="reloadEditorPage">{{ settingsTxt.editorReloadRetry }}</el-button>
            </div>

            <!-- Diff 模式编辑区域：拆分到 JsonToolDiffPane 子组件 -->
            <JsonToolDiffPane v-if="diffMode.isDiffMode.value" :settings-txt="settingsTxt" :comparison="comparisonMode" :comparison-kind="comparisonKind" :word-wrap="wordWrap" :enable-diagnostics="enableDiagnostics" />

            <!-- 普通编辑区域：拆分到 JsonToolNormalPane 子组件 -->
            <JsonToolNormalPane v-else />
        </div>

        <!-- 数据脱敏对话框 -->
        <DataMaskingDialog v-if="dataMaskingDialogVisible" v-model="dataMaskingDialogVisible" :json-data="getInputEditorValue()" :locale="props.locale" @apply="handleDataMaskingApply" />

        <!-- 存档名称输入对话框 -->
        <ArchiveNameDialog
            v-if="archiveNameDialogVisible"
            v-model="archiveNameDialogVisible"
            :title="archiveNameDialogTitle"
            :input-value="archiveNameDialogInputValue"
            :placeholder="archiveNameDialogPlaceholder"
            :existing-archives="archives"
            :exclude-archive-id="archiveNameDialogExcludeId"
            :locale="props.locale"
            @confirm="handleArchiveNameConfirm"
            @cancel="handleArchiveNameCancel" />

        <JsonToolWalkthrough v-if="walkthrough.active.value && !settingsDialogVisible" :active="walkthrough.active.value" :step="walkthrough.step.value" :busy="walkthrough.busy.value" :done="walkthrough.done.value" :error="walkthrough.error.value" :target="walkthroughLiveTarget || walkthrough.target.value" :pointer="walkthroughPointer" :caption="walkthroughGuideCaption" :awaiting-continue="walkthroughAwaitingFold" :locale="props.locale" :extension="true" @action="walkthrough.action" @select="walkthrough.goTo" @next="walkthrough.next" @back="walkthrough.back" @close="walkthrough.finish()" />

        <SettingsDialog
            v-if="settingsDialogVisible"
            v-model:visible="settingsDialogVisible"
            v-model:active-name="settingsCollapseActiveNames"
            v-model:button-visibility="buttonVisibility"
            v-model:interface-style="interfaceStyle"
            v-model:theme-mode="themeMode"
            v-model:font-size="fontSize"
            v-model:indent-size="indentSize"
            v-model:enable-diagnostics="enableDiagnostics"
            v-model:word-wrap="wordWrap"
            v-model:sync-scroll-enabled="syncScrollEnabled"
            v-model:sticky-scroll="stickyScroll"
            v-model:show-minimap="showMinimap"
            v-model:encoding-mode="encodingMode"
            v-model:array-new-line="arrayNewLine"
            v-model:repair-on-format="repairOnFormat"
            v-model:recursive-unescape="recursiveUnescape"
            v-model:sort-method="sortMethod"
            v-model:sort-order="sortOrder"
            v-model:diff-sort-arrays="diffSortArrays"
            :locale="props.locale"
            :settings-txt="settingsTxt"
            :is-diff-mode="diffMode.isDiffMode.value"
            @switch-locale="switchJsonToolLocale"
            @update-font-size="updateFontSize"
            @update-word-wrap="updateWordWrap"
            @update-minimap="updateMinimap"
            @update-sticky-scroll="updateStickyScroll"
            :walkthrough-active="walkthrough.active.value">
            <template v-if="walkthrough.active.value" #walkthrough>
                <JsonToolWalkthrough embedded :active="walkthrough.active.value" :step="walkthrough.step.value" :busy="walkthrough.busy.value" :done="walkthrough.done.value" :error="walkthrough.error.value" :target="walkthroughLiveTarget || walkthrough.target.value" :pointer="walkthroughPointer" :caption="walkthroughGuideCaption" :awaiting-continue="walkthroughAwaitingFold" :locale="props.locale" :extension="true" @action="walkthrough.action" @select="walkthrough.goTo" @next="walkthrough.next" @back="walkthrough.back" @close="walkthrough.finish()" />
            </template>
        </SettingsDialog>

        <JsonSortFeature
            v-if="fieldSortDialogVisible || demoGuideVisible"
            v-model:field-sort-dialog-visible="fieldSortDialogVisible"
            v-model:sort-root-path="sortRootPath"
            v-model:sort-field-name="sortFieldName"
            :settings-txt="settingsTxt"
            v-model:sort-order="sortOrder"
            :is-demo-mode="isDemoMode"
            :demo-guide-visible="demoGuideVisible"
            :current-demo-step-data="currentDemoStepData"
            :demo-popover-anchor="demoPopoverAnchor"
            :demo-popover-placement="demoPopoverPlacement"
            :current-demo-step="currentDemoStep"
            :query-root-paths="queryRootPaths"
            :query-field-paths-from-scope="queryFieldPathsFromScope"
            :get-type-label="getTypeLabel"
            :show-field-sort-demo="showFieldSortDemo"
            :execute-field-sort="executeFieldSort"
            :end-demo-mode="endDemoMode" />

        <BatchAffixDialog
            v-if="affixDialogVisible"
            v-model:visible="affixDialogVisible"
            v-model:prefix-mode="affixPrefixMode"
            v-model:suffix-mode="affixSuffixMode"
            v-model:prefix-value="affixPrefixValue"
            v-model:suffix-value="affixSuffixValue"
            :settings-txt="settingsTxt"
            @apply="applyBatchAffix" />
    </div>
</template>

<script setup lang="ts">
import 'element-plus/es/components/button/style/css';
import 'element-plus/es/components/button-group/style/css';
import 'element-plus/es/components/dropdown/style/css';
import 'element-plus/es/components/dropdown-item/style/css';
import 'element-plus/es/components/dropdown-menu/style/css';
import 'element-plus/es/components/icon/style/css';
import 'element-plus/es/components/message/style/css';
import 'element-plus/es/components/option/style/css';
import 'element-plus/es/components/select/style/css';

import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, onUnmounted, provide, ref, shallowReactive, watch } from 'vue';
import { ElButton } from 'element-plus';
import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

import JsonToolToolbar from './workbench/JsonToolToolbar.vue';
import JsonToolNormalPane from './workbench/JsonToolNormalPane.vue';
const BatchAffixDialog = defineAsyncComponent(() => import('./dialogs/BatchAffixDialog.vue'));
const ArchiveNameDialog = defineAsyncComponent(() => import('./dialogs/ArchiveNameDialog.vue'));
const DataMaskingDialog = defineAsyncComponent(() => import('./dialogs/DataMaskingDialog.vue'));
const JsonToolDiffPane = defineAsyncComponent(() => import('./workbench/JsonToolDiffPane.vue'));
const JsonSortFeature = defineAsyncComponent(() => import('./dialogs/JsonSortFeature.vue'));
const SettingsDialog = defineAsyncComponent(async () => {
    const [component] = await Promise.all([
        import('./dialogs/SettingsDialog.vue'),
        preloadThemeStyles(),
        preloadThemeDefinitions(),
    ]);
    return component.default;
});
const JsonToolWelcome = defineAsyncComponent(() => import('./dialogs/JsonToolWelcome.vue'));
const JsonToolWalkthrough = defineAsyncComponent(() => import('./dialogs/JsonToolWalkthrough.vue'));

import { showMessageError, showMessageSuccess, showMessageWarning, bindJsonToolMessageToolbar } from '@/utils/jsonToolMessage';
import { loadMonacoRuntime } from './utils/monaco/monacoRuntime';
import { DIFF_MODE_INJECTION_KEY, useDiffMode } from './composables/useDiffMode';
import type { AffixMode } from './composables/useEditorContextMenu';
import { useJsonArchives } from './composables/useJsonArchives';
import { useJsonEngine } from './composables/useJsonEngine';
import { useJsonRepair } from './composables/useJsonRepair';
import { useMonacoLanguageRegistry } from './composables/useMonacoLanguageRegistry';
import { useToolSettings } from './composables/useToolSettings';
import { useInterfaceTheme } from '../themes/useInterfaceTheme';
import { clearEarlyTheme } from '../themes/early';
import { loadThemeStyles, preloadThemeStyles } from '../themes/styles';
import { loadThemeDefinition, preloadThemeDefinitions } from '../themes/lazyRegistry';
import '../themes/actions.css';
import '../themes/nonDefaultBase.css';
import '../themes/default/workbench.css';
import './workbench/styles/statusBar.css';
import './styles/dialogs.css';

import { createRetryableModuleLoader } from './utils/jsonToolLoadController';
import { type EditorContentLanguage } from './utils/common';
import { detachFormControlsForUnmount } from './utils/dom/detachFormControls';
import { type JsonToolOutputType } from './utils/jsonToolLocaleTransition';
import { getSettingsTxt, type SettingsTxt } from './utils/i18n';

const loadJsonDiffSortModule = createRetryableModuleLoader(() => import('./utils/sort/jsonDiffSort'));

import { createExternalImportGate, type ExternalJsonImport } from '../extension/externalImport';
import { createFormattedImportController } from '../extension/formatImportedResponse';
import type { ImportFormatWarning } from '../extension/importSession';
import type { ReviewUsageKind } from '../extension/reviewClient';

import { WORKBENCH_CONTEXT_KEY, type WorkbenchRuntimeState } from './workbench/context';
import { useWorkbenchLayoutAndTabs } from './workbench/useWorkbenchLayoutAndTabs';
import { useWorkbenchEditors } from './workbench/useWorkbenchEditors';
import { useWorkbenchActions } from './workbench/useWorkbenchActions';
import { useWorkbenchShellFeatures } from './workbench/useWorkbenchShellFeatures';

const props = defineProps<{ locale?: 'zh' | 'en'; externalImport?: ExternalJsonImport | null }>();
const emit = defineEmits<{
    switchLocale: [];
    'external-imported': [id: string, warning?: ImportFormatWarning];
    'external-import-failed': [id: string, reason: string];
    'successful-use': [kind: ReviewUsageKind];
    'review-blocked': [blocked: boolean];
}>();

const editorRuntime = loadMonacoRuntime();
void editorRuntime.catch(() => {}); // Mounted initialization owns the visible error state.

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
const reviewConversionBusy = ref(0);
const externalImportGate = createExternalImportGate();

const settingsTxt = computed<SettingsTxt>(() => getSettingsTxt(props.locale));
const appendErrorDetail = (base: string, detail?: string): string => (detail ? `${base}: ${detail}` : base);

// ==================== 常量与共享状态 ====================
const MAX_FILE_SIZE = 100 * 1024 * 1024;
const LARGE_EDITOR_LINE_THRESHOLD = 300000;
const LARGE_EDITOR_CHAR_THRESHOLD = 8 * 1024 * 1024;
const JSON_PREVIEW_TOKENIZATION_MAX_LINES = 50000;
const JSON_PREVIEW_TOKENIZATION_MAX_CHARS = LARGE_EDITOR_CHAR_THRESHOLD;
const JSON_FOLDING_MAXIMUM_REGIONS = 10000000;

const outputType = ref<JsonToolOutputType>('json');
const maxLevel = ref(0);
const inputContentLanguage = ref<EditorContentLanguage>('json');
const maxFoldableLevel = ref<number | null>(null);
const selectedLevel = ref<number>(0);
const isResizing = ref(false);
const leftPanelWidth = ref(50);
const stableLeftPanelWidth = ref(50);
const dataMaskingDialogVisible = ref(false);
const archiveNameDialogVisible = ref(false);
const affixDialogVisible = ref(false);
const affixPrefixMode = ref<AffixMode>('none');
const affixSuffixMode = ref<AffixMode>('none');
const affixPrefixValue = ref('');
const affixSuffixValue = ref('');
const archiveNameDialogTitle = ref('');
const archiveNameDialogInputValue = ref('');
const archiveNameDialogPlaceholder = ref('');
const archiveNameDialogExcludeId = ref<string | undefined>(undefined);
const archiveNameDialogCallback = ref<((name: string) => Promise<void> | void) | null>(null);
const isInputDragActive = ref(false);
const inputDragEnterDepth = ref(0);
const isInputMaximized = ref(false);
const isOutputMaximized = ref(false);
const editorsInitialized = ref(false);
const editorRuntimeReady = ref(false);
const editorRuntimeError = ref(false);
const reloadEditorPage = () => { if (typeof window !== 'undefined') window.location.reload(); };

const {
    indentSize, recursiveUnescape, wordWrap, fontSize, arrayNewLine, repairOnFormat,
    preserveNumberLiterals, showMinimap, enableDiagnostics,
    preferredEnableDiagnostics, encodingMode, sortMethod, sortOrder, diffSortArrays, stickyScroll,
    preferredStickyScroll, themeMode, interfaceStyle, buttonVisibility, syncScrollEnabled,
    markInitialized: markSettingsInitialized,
} = useToolSettings();

const {
    isMonacoLanguageRegistered, ensureMonacoLanguageRegistered,
    initializeMonacoEnvironment, configureJsonLanguageFeatures, loadMonacoLanguageContribution,
} = useMonacoLanguageRegistry(themeMode);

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
const editorContainerWidth = ref(0);
const toolBarRef = ref<HTMLElement | null>(null);
const messageToolbarRef = ref<HTMLElement | null>(null);
let disposeMessageToolbar = () => {};
onMounted(() => {
    if (messageToolbarRef.value) disposeMessageToolbar = bindJsonToolMessageToolbar(messageToolbarRef.value);
});
const canScrollLeft = ref(false);
const canScrollRight = ref(false);

let editorsApi!: ReturnType<typeof useWorkbenchEditors>;
let actionsApi!: ReturnType<typeof useWorkbenchActions>;
let layoutApi!: ReturnType<typeof useWorkbenchLayoutAndTabs>;
let shellFeaturesApi!: ReturnType<typeof useWorkbenchShellFeatures>;
let archivesApi!: ReturnType<typeof useJsonArchives>;

const recordReviewUse = (kind: ReviewUsageKind) => {
    if (!layoutApi.isTabPageClosing.value && !shellFeaturesApi.walkthrough.active.value && !shellFeaturesApi.isDemoMode.value) {
        emit('successful-use', kind);
    }
};

const tabId = ref('');
const diffMode = useDiffMode({
    exactComparison: computed(() => shellFeaturesApi?.comparisonMode.value ?? false),
    onComparisonMounted: () => { void shellFeaturesApi.loadComparison(); },
    settingsTxt, locale: computed(() => props.locale), tabId,
    isTabPageClosing: computed(() => layoutApi?.isTabPageClosing.value ?? false),
    showMinimap, fontSize, wordWrap, themeMode, diffSortArrays, sortOrder,
    showMessageSuccess, showMessageWarning, showMessageError,
    getInputEditor: () => runtime.inputEditor,
    cacheNormalEditorsState: () => editorsApi.cacheNormalEditorsState(),
    destroyNormalEditors: () => editorsApi.destroyNormalEditors(),
    restoreNormalEditors: () => editorsApi.restoreNormalEditors(),
    trackEditorFocus: (editor) => editorsApi.trackEditorFocus(editor),
    setupDoubleClickSelectString: (editor, copy) => editorsApi.setupDoubleClickSelectString(editor, copy),
    registerClipboardActions: (editor) => editorsApi.registerClipboardActions(editor),
    registerEncodingActions: (editor) => editorsApi.registerEncodingActions(editor),
    filterBuiltinContextMenuActions: (editor, hiddenIds) => editorsApi.filterBuiltinContextMenuActions(editor, hiddenIds),
    setupSelectionListener: (editor, statusRef) => editorsApi.setupSelectionListener(editor, statusRef),
    updateLineNumberWidth: (editor) => editorsApi.updateLineNumberWidth(editor),
    detectIndentSize: (content) => editorsApi.detectIndentSizeWrapper(content),
    getBuiltinIndentFallback: () => indentSize.value,
    onBeforeDisposeEditor: (editor) => editorsApi.clearLastFocusedEditor(editor),
    formatJsonValue: (value: string) => jsonEngine.formatInput(value).formatted,
    sortJsonForDiffValue: async (value: string, sortArrays: boolean, order) => {
        const [{ sortJsonForDiff }, result] = await Promise.all([
            loadJsonDiffSortModule(),
            Promise.resolve().then(() => preprocessJSON(value, { preserveNumberLiterals: true })),
        ]);
        return jsonEngine.stringify(sortJsonForDiff(result.data, { sortArrays, sortOrder: order }), result.escapeMap);
    },
});
provide(DIFF_MODE_INJECTION_KEY, diffMode);

layoutApi = useWorkbenchLayoutAndTabs({
    runtime, settingsTxt, outputType, indentSize, inputContentLanguage, leftPanelWidth, stableLeftPanelWidth,
    isInputMaximized, isOutputMaximized, editorsInitialized, isResizing, mainEditorContainer,
    editorContainerWidth, toolBarRef, canScrollLeft, canScrollRight, diffMode,
    getArchives: () => archivesApi,
    isComparisonMode: () => shellFeaturesApi.comparisonMode.value,
    getIsDemoMode: () => shellFeaturesApi.isDemoMode.value,
    isWalkthroughActive: () => shellFeaturesApi.walkthrough.active.value,
    onExitComparisonMode: () => shellFeaturesApi.exitComparisonMode(),
    onHandleResize: () => editorsApi.handleResize(),
    onUpdateEditorLayout: () => editorsApi.updateEditorLayout(),
    onSetInputEditorValue: (v, l, bw) => editorsApi.setInputEditorValue(v, l, bw),
    onSetOutputEditorValue: (v, l, fp) => editorsApi.setOutputEditorValue(v, l, fp),
    onSyncEditorDisplayOptions: (ed, l, f, c) => (ed ? editorsApi.syncEditorDisplayOptions(ed, l, f, c) : 0),
    onRefreshEditorStatus: (ed, statusRef) => editorsApi.refreshEditorStatus(ed, statusRef),
    inputEditorStatus: computed({ get: () => editorsApi.inputEditorStatus.value, set: (v) => { editorsApi.inputEditorStatus.value = v; } }),
    onClearOutputFoldingInfo: () => editorsApi.clearOutputFoldingInfo(),
});
watch(layoutApi.tabId, (id) => { tabId.value = id; }, { immediate: true });

archivesApi = useJsonArchives({
    tabId: layoutApi.tabId, settingsTxt, inputEditorContainer,
    updateEditorLayouts: (updateOutputEditor) => layoutApi.updateEditorLayouts(updateOutputEditor),
});

let externalImportController!: ReturnType<typeof createFormattedImportController>;

editorsApi = useWorkbenchEditors({
    props, runtime, settingsTxt, themeMode, interfaceStyle,
    isTabPageClosing: layoutApi.isTabPageClosing, diffMode, jsonEngine, preprocessJSON, repair, outputType,
    maxLevel, maxFoldableLevel, selectedLevel, inputContentLanguage, indentSize, wordWrap, stickyScroll,
    fontSize, showMinimap, enableDiagnostics, syncScrollEnabled, editorsInitialized, editorRuntimeReady,
    inputEditorErrors, currentErrorIndex, currentInputLineCount, countLinesWithoutSplit, editorContainerWidth,
    inputEditorContainer, outputEditorContainer, isMonacoLanguageRegistered, ensureMonacoLanguageRegistered,
    configureJsonLanguageFeatures, affixDialogVisible, affixPrefixMode, affixSuffixMode, affixPrefixValue,
    affixSuffixValue, sortMethod, sortOrder, JSON_PREVIEW_TOKENIZATION_MAX_LINES, JSON_PREVIEW_TOKENIZATION_MAX_CHARS,
    JSON_FOLDING_MAXIMUM_REGIONS, LARGE_EDITOR_LINE_THRESHOLD, LARGE_EDITOR_CHAR_THRESHOLD,
    getMainEditorContainer: layoutApi.getMainEditorContainer, isUsableLayoutSize: layoutApi.isUsableLayoutSize,
    scheduleStartupGc: layoutApi.scheduleStartupGc,
    isWalkthroughActive: () => shellFeaturesApi.walkthrough.active.value,
    hasInputContent: () => shellFeaturesApi.inputHasContent.value,
    onSetInputHasContent: (next) => { shellFeaturesApi.inputHasContent.value = next; },
    onSyncWordWrap: () => shellFeaturesApi.updateWordWrap(),
    onInputModelOrContentChanged: () => externalImportController?.editorChanged(),
    onAfterEditorsInitialized: () => { externalEditorReady.value = true; },
});

actionsApi = useWorkbenchActions({
    runtime, settingsTxt, appendErrorDetail, isTabPageClosing: layoutApi.isTabPageClosing,
    jsonEngine, preprocessJSON, repair, outputType, indentSize, arrayNewLine, repairOnFormat, preserveNumberLiterals,
    recursiveUnescape, encodingMode, maxLevel, maxFoldableLevel, selectedLevel, currentInputLineCount,
    loadMonacoLanguageContribution, MAX_FILE_SIZE, dataMaskingDialogVisible,
    archiveNameDialogVisible, archiveNameDialogTitle, archiveNameDialogInputValue, archiveNameDialogPlaceholder,
    archiveNameDialogExcludeId, archiveNameDialogCallback, isInputDragActive, inputDragEnterDepth,
    archives: archivesApi.archives, activeArchiveId: archivesApi.activeArchiveId, dragEnabledArchiveId: archivesApi.dragEnabledArchiveId,
    saveArchives: archivesApi.saveArchives, getArchivesTotalSizeInfo: archivesApi.getArchivesTotalSizeInfo,
    ensureProcessingFeatureAvailable: editorsApi.ensureProcessingFeatureAvailable,
    ensureCollapseFeatureAvailable: editorsApi.ensureCollapseFeatureAvailable,
    setInputEditorValue: editorsApi.setInputEditorValue, setOutputEditorValue: editorsApi.setOutputEditorValue,
    writeProcessingResultToOutput: editorsApi.writeProcessingResultToOutput,
    updateModelDisplayOptions: editorsApi.updateModelDisplayOptions,
    updateEditorDisplayIndentOptions: editorsApi.updateEditorDisplayIndentOptions,
    updateInputEditorConfig: editorsApi.updateInputEditorConfig, updateOutputEditorConfig: editorsApi.updateOutputEditorConfig,
    updateEditorHeight: editorsApi.updateEditorHeight, refreshEditorStatus: editorsApi.refreshEditorStatus,
    outputEditorStatus: editorsApi.outputEditorStatus, clearOutputFoldingInfo: editorsApi.clearOutputFoldingInfo,
    cancelPendingLevelAnalysis: editorsApi.cancelPendingLevelAnalysis,
    shouldPrecomputeFoldingInfo: editorsApi.shouldPrecomputeFoldingInfo,
    schedulePrecomputeFoldingInfo: editorsApi.schedulePrecomputeFoldingInfo,
    getFoldingInfoPrecomputeDelay: editorsApi.getFoldingInfoPrecomputeDelay,
    resolveMaxFoldableLevel: editorsApi.resolveMaxFoldableLevel, foldByIndentation: editorsApi.foldByIndentation,
    precomputeFoldingInfo: editorsApi.precomputeFoldingInfo,
    openRepairComparisonById: (id) => shellFeaturesApi.openRepairComparisonById(id),
    openMaskingComparisonById: (id) => shellFeaturesApi.openMaskingComparisonById(id),
    applySort: () => shellFeaturesApi.applySort(),
    reviewConversionBusy,
    recordReviewUse,
});

shellFeaturesApi = useWorkbenchShellFeatures({
    props, onSwitchLocale: () => emit('switchLocale'),
    runtime, settingsTxt, diffMode, outputType, repair,
    selectedLevel, maxLevel, maxFoldableLevel, sortMethod, sortOrder, encodingMode,
    jsonEngine, preprocessJSON, wordWrap, fontSize, indentSize, arrayNewLine, showMinimap, stickyScroll,
    enableDiagnostics, preferredStickyScroll, preferredEnableDiagnostics, buttonVisibility, editorsInitialized,
    isInputDragActive, editorRuntimeError, inputContentLanguage, leftPanelWidth, stableLeftPanelWidth,
    isInputMaximized, isOutputMaximized, affixDialogVisible, themeMode, isTabPageClosing: layoutApi.isTabPageClosing,
    updateEditorLayout: editorsApi.updateEditorLayout, configureJsonSchemaSupport: editorsApi.configureJsonSchemaSupport,
    refreshInputEditorErrors: editorsApi.refreshInputEditorErrors, clearOutputFoldingInfo: editorsApi.clearOutputFoldingInfo,
    ensureProcessingFeatureAvailable: editorsApi.ensureProcessingFeatureAvailable,
    setOutputEditorValue: editorsApi.setOutputEditorValue,
    shouldPrecomputeFoldingInfo: editorsApi.shouldPrecomputeFoldingInfo,
    schedulePrecomputeFoldingInfo: editorsApi.schedulePrecomputeFoldingInfo,
    getFoldingInfoPrecomputeDelay: editorsApi.getFoldingInfoPrecomputeDelay,
    updateEditorHeight: editorsApi.updateEditorHeight, updateLineNumberWidth: editorsApi.updateLineNumberWidth,
    inputEffectiveSingleLine: editorsApi.inputEffectiveSingleLine, outputEffectiveSingleLine: editorsApi.outputEffectiveSingleLine,
    cancelPendingLevelAnalysis: editorsApi.cancelPendingLevelAnalysis, setInputEditorValue: editorsApi.setInputEditorValue,
    cancelPendingExtraction: editorsApi.cancelPendingExtraction, onCancelPendingFold: actionsApi.cancelPendingFold,
    onCancelPendingTransfer: layoutApi.cancelPendingTransfer, onCheckToolBarScroll: layoutApi.checkToolBarScroll,
    formatJSON: actionsApi.formatJSON, stringifyJsonValueForCurrentSettings: actionsApi.stringifyJsonValueForCurrentSettings,
});

// Format captured responses independently; preserve edits made while the worker runs.
externalImportController = createFormattedImportController({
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
                // The input write succeeded; presentation cleanup must not strand its acknowledgement.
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

const reviewUiBlocked = computed(() => !externalEditorReady.value || layoutApi.isTabPageClosing.value
    || repair.busy.value || reviewConversionBusy.value > 0 || shellFeaturesApi.comparisonMode.value || shellFeaturesApi.comparisonLoading.value
    || diffMode.isDiffMode.value || diffMode.comparisonBusy.value || isResizing.value || isInputDragActive.value
    || shellFeaturesApi.settingsDialogVisible.value || dataMaskingDialogVisible.value || archiveNameDialogVisible.value
    || affixDialogVisible.value || shellFeaturesApi.fieldSortDialogVisible.value || shellFeaturesApi.demoGuideVisible.value
    || shellFeaturesApi.walkthrough.active.value || shellFeaturesApi.shouldShowFirstUseGuide.value);

watch(() => props.externalImport, () => shellFeaturesApi.walkthrough.finish(false), { flush: 'sync' });
watch(reviewUiBlocked, blocked => emit('review-blocked', blocked), { immediate: true, flush: 'sync' });

provide(WORKBENCH_CONTEXT_KEY, {
    settingsTxt, repair, diffMode, buttonVisibility, editorsInitialized,
    editorRuntimeReady, maxLevel, selectedLevel, leftPanelWidth, isInputDragActive, inputEditorErrors,
    inputEditorStatus: editorsApi.inputEditorStatus, outputEditorStatus: editorsApi.outputEditorStatus,
    inputLongLineWrapRequested: editorsApi.inputLongLineWrapRequested, outputLongLineWrapRequested: editorsApi.outputLongLineWrapRequested,
    showInputActions: layoutApi.showInputActions, showOutputActions: layoutApi.showOutputActions,
    inputEditorContainer, outputEditorContainer, mainEditorContainer, toolBarRef, messageToolbarRef,
    inputFilePicker: actionsApi.inputFilePicker, canScrollLeft, canScrollRight,
    archives: archivesApi.archives, activeArchiveId: archivesApi.activeArchiveId,
    draggingArchiveId: archivesApi.draggingArchiveId, dragOverArchiveId: archivesApi.dragOverArchiveId,
    dragEnabledArchiveId: archivesApi.dragEnabledArchiveId, dropIndicatorIndex: archivesApi.dropIndicatorIndex,
    archiveListRef: archivesApi.archiveListRef, archiveSidebarWidth: archivesApi.archiveSidebarWidth,
    comparisonMode: shellFeaturesApi.comparisonMode, comparisonKind: shellFeaturesApi.comparisonKind, comparisonLoading: shellFeaturesApi.comparisonLoading,
    isDemoMode: shellFeaturesApi.isDemoMode, walkthrough: shellFeaturesApi.walkthrough,
    scrollToolBar: layoutApi.scrollToolBar, handleToolBarScroll: layoutApi.handleToolBarScroll,
    openSettingsDialog: shellFeaturesApi.openSettingsDialog, exitComparisonMode: shellFeaturesApi.exitComparisonMode,
    formatJSON: actionsApi.formatJSON,
    compressJSON: actionsApi.compressJSON, compressAndEscapeJSON: actionsApi.compressAndEscapeJSON,
    handleEscapeCommand: actionsApi.handleEscapeCommand, openDataMaskingDialog: actionsApi.openDataMaskingDialog,
    handleAdvancedCommand: actionsApi.handleAdvancedCommand, handleSaveArchive: actionsApi.handleSaveArchive,
    handleConvert: actionsApi.handleConvert,
    getFoldLevelOptionLabel: editorsApi.getFoldLevelOptionLabel, isFoldLevelDisabled: editorsApi.isFoldLevelDisabled,
    isSelectedFoldLevelDisabled: editorsApi.isSelectedFoldLevelDisabled, handleLevelAction: actionsApi.handleLevelAction,
    calculateArchiveMinWidth: archivesApi.calculateArchiveMinWidth,
    getArchiveHeaderGap: archivesApi.getArchiveHeaderGap, getCollapsedArchiveName: archivesApi.getCollapsedArchiveName,
    handleRenameActiveArchive: actionsApi.handleRenameActiveArchive, handleRefreshActiveArchive: actionsApi.handleRefreshActiveArchive,
    handleDeleteActiveArchive: actionsApi.handleDeleteActiveArchive, startArchiveResize: archivesApi.startArchiveResize,
    handleArchiveCommand: actionsApi.handleArchiveCommand, onArchivePressStart: archivesApi.onArchivePressStart,
    onArchiveDragStart: archivesApi.onArchiveDragStart, onArchiveDragEnter: archivesApi.onArchiveDragEnter,
    onArchiveDragOver: archivesApi.onArchiveDragOver, onArchiveDrop: archivesApi.onArchiveDrop,
    onArchiveDragEnd: archivesApi.onArchiveDragEnd, onArchiveListDragOver: archivesApi.onArchiveListDragOver,
    onArchiveListDrop: archivesApi.onArchiveListDrop, toggleInputMaximize: layoutApi.toggleInputMaximize,
    toggleOutputMaximize: layoutApi.toggleOutputMaximize, clearInput: actionsApi.clearInput,
    openInputFilePicker: actionsApi.openInputFilePicker, handleFileUpload: actionsApi.handleFileUpload,
    handleInputDragEnter: actionsApi.handleInputDragEnter, handleInputDragOver: actionsApi.handleInputDragOver,
    handleInputDragLeave: actionsApi.handleInputDragLeave, handleInputFileDrop: actionsApi.handleInputFileDrop,
    handleUnsafeLongLineMouseDown: editorsApi.handleUnsafeLongLineMouseDown, restoreLongLinePreview: editorsApi.restoreLongLinePreview,
    goToPrevError: editorsApi.goToPrevError, goToNextError: editorsApi.goToNextError,
    startResize: layoutApi.startResize, transferToInput: layoutApi.transferToInput,
    copyOutput: actionsApi.copyOutput, downloadOutput: actionsApi.downloadOutput,
});

const {
    comparisonMode, comparisonKind, fieldSortDialogVisible, sortRootPath, sortFieldName, isDemoMode, demoGuideVisible,
    currentDemoStepData, demoPopoverAnchor, demoPopoverPlacement, currentDemoStep, queryRootPaths,
    queryFieldPathsFromScope, getTypeLabel, showFieldSortDemo, executeFieldSort, endDemoMode,
    settingsDialogVisible, settingsCollapseActiveNames, updateWordWrap, updateFontSize, updateMinimap,
    updateStickyScroll, switchJsonToolLocale, walkthroughPointer,
    walkthroughLiveTarget, walkthroughGuideCaption, walkthroughAwaitingFold, walkthrough,
    shouldShowFirstUseGuide, dismissFirstUseGuide,
} = shellFeaturesApi;
const { archives } = archivesApi;
const {
    getInputEditorValue, handleDataMaskingApply, handleArchiveNameConfirm, handleArchiveNameCancel,
} = actionsApi;
const { applyBatchAffix } = editorsApi;

onMounted(async () => {
    if (typeof window === 'undefined') return;
    window.addEventListener('keydown', layoutApi.handleEscapeKey);
    window.addEventListener('keydown', editorsApi.handleGlobalFind, true);

    try {
        await editorRuntime;
    } catch {
        if (!layoutApi.isTabPageClosing.value) editorRuntimeError.value = true;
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
    layoutApi.initializeContainerWidth();
    layoutApi.initToolbarScrollObserver();
    markSettingsInitialized();
});

let unmountingRootEl: HTMLElement | null = null;
onBeforeUnmount(() => {
    unmountingRootEl = workbenchRootRef.value;
    disposeMessageToolbar();
    editorsApi.disposeEditors();
});

onUnmounted(() => {
    detachFormControlsForUnmount(unmountingRootEl);
    unmountingRootEl = null;
    workbenchRootRef.value = null;
    if (typeof window !== 'undefined' && window.MonacoEnvironment) {
        // @ts-ignore
        window.MonacoEnvironment = undefined;
    }
});
</script>

<style scoped src="./workbench/styles/shell.css"></style>
