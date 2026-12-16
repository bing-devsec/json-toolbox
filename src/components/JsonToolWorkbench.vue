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

            <JsonToolWelcome
                v-if="shouldShowFirstUseGuide"
                :visible="shouldShowFirstUseGuide"
                :locale="props.locale"
                @start="walkthrough.start"
                @skip="dismissFirstUseGuide">
            </JsonToolWelcome>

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

        <JsonToolWalkthrough
            v-if="walkthrough.active.value && !settingsDialogVisible"
            :active="walkthrough.active.value"
            :step="walkthrough.step.value"
            :busy="walkthrough.busy.value"
            :done="walkthrough.done.value"
            :error="walkthrough.error.value"
            :target="walkthroughLiveTarget || walkthrough.target.value"
            :pointer="walkthroughPointer"
            :caption="walkthroughGuideCaption"
            :awaiting-continue="walkthroughAwaitingFold"
            :locale="props.locale"
            :extension="true"
            @action="walkthrough.action"
            @select="walkthrough.goTo"
            @next="walkthrough.next"
            @back="walkthrough.back"
            @close="walkthrough.finish()">
        </JsonToolWalkthrough>

        <SettingsDialog
            v-if="settingsDialogVisible"
            v-model:visible="settingsDialogVisible"
            v-model:active-name="settingsCollapseActiveNames"
            :settings="toolSettings"
            :locale="props.locale"
            :settings-txt="settingsTxt"
            :is-diff-mode="diffMode.isDiffMode.value"
            :walkthrough-active="walkthrough.active.value"
            @switch-locale="switchJsonToolLocale">
            <template v-if="walkthrough.active.value" #walkthrough>
                <JsonToolWalkthrough
                    embedded
                    :active="walkthrough.active.value"
                    :step="walkthrough.step.value"
                    :busy="walkthrough.busy.value"
                    :done="walkthrough.done.value"
                    :error="walkthrough.error.value"
                    :target="walkthroughLiveTarget || walkthrough.target.value"
                    :pointer="walkthroughPointer"
                    :caption="walkthroughGuideCaption"
                    :awaiting-continue="walkthroughAwaitingFold"
                    :locale="props.locale"
                    :extension="true"
                    @action="walkthrough.action"
                    @select="walkthrough.goTo"
                    @next="walkthrough.next"
                    @back="walkthrough.back"
                    @close="walkthrough.finish()">
                </JsonToolWalkthrough>
            </template>
        </SettingsDialog>

        <JsonSortFeature v-if="fieldSortDialogVisible || demoGuideVisible" :feature="sortFeature" :settings-txt="settingsTxt"></JsonSortFeature>

        <BatchAffixDialog
            v-if="affixDialogVisible"
            v-model:visible="affixDialogVisible"
            :form="affixForm"
            :settings-txt="settingsTxt"
            @apply="applyBatchAffix">
        </BatchAffixDialog>
    </div>
</template>

<script setup lang="ts">
import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, onUnmounted, provide, ref, shallowReactive, shallowRef, watch } from 'vue';

import { bindJsonToolMessageToolbar, showMessageError, showMessageSuccess, showMessageWarning } from '@/utils/jsonToolMessage';

import { createExternalImportGate, type ExternalJsonImport } from '../extension/externalImport';
import { createFormattedImportController } from '../extension/formatImportedResponse';
import type { ImportFormatWarning } from '../extension/importSession';
import type { ReviewUsageKind } from '../extension/reviewClient';
import { clearEarlyTheme } from '../themes/early';
import { loadThemeDefinition } from '../themes/lazyRegistry';
import { loadThemeStyles } from '../themes/styles';
import { useInterfaceTheme } from '../themes/useInterfaceTheme';

import { DIFF_MODE_INJECTION_KEY, useDiffMode } from './composables/useDiffMode';
import type { AffixMode } from './composables/useEditorContextMenu';
import { useJsonArchives } from './composables/useJsonArchives';
import { useJsonEngine } from './composables/useJsonEngine';
import { useJsonRepair } from './composables/useJsonRepair';
import { useMonacoLanguageRegistry } from './composables/useMonacoLanguageRegistry';
import { useToolSettings } from './composables/useToolSettings';
import type { EditorContentLanguage } from './utils/common';
import { detachFormControlsForUnmount } from './utils/dom/detachFormControls';
import { startDiffSortTask, startFormatTask } from './utils/formatWorkerClient';
import { getLoadedWorkbenchTxt, loadWorkbenchTxt, type SettingsTxt } from './utils/i18n';
import { getRuntimeJsonComplexityThresholds, JSON_MAX_FILE_SIZE } from './utils/jsonComplexity';
import { createRetryableModuleLoader } from './utils/jsonToolLoadController';
import type { JsonToolOutputType } from './utils/jsonToolLocaleTransition';
import { loadMonacoRuntime } from './utils/monaco/monacoRuntime';
import JsonToolNormalPane from './workbench/JsonToolNormalPane.vue';
import JsonToolToolbar from './workbench/JsonToolToolbar.vue';
import { WORKBENCH_CONTEXT_KEY, type WorkbenchRuntimeState } from './workbench/context';
import { useWorkbenchActions } from './workbench/useWorkbenchActions';
import { useWorkbenchEditors } from './workbench/useWorkbenchEditors';
import { useWorkbenchLayoutAndTabs } from './workbench/useWorkbenchLayoutAndTabs';
import { useWorkbenchShellFeatures } from './workbench/useWorkbenchShellFeatures';

import './workbench/styles/primitives.css';
import '../themes/actions.css';
import '../themes/nonDefaultBase.css';
import '../themes/default/workbench.css';
import './workbench/styles/statusBar.css';

const BatchAffixDialog = defineAsyncComponent(() => import('./dialogs/BatchAffixDialog.vue'));
const ArchiveNameDialog = defineAsyncComponent(() => import('./dialogs/ArchiveNameDialog.vue'));
const DataMaskingDialog = defineAsyncComponent(() => import('./dialogs/DataMaskingDialog.vue'));
const JsonToolDiffPane = defineAsyncComponent(() => import('./workbench/JsonToolDiffPane.vue'));
const JsonSortFeature = defineAsyncComponent(() => import('./dialogs/JsonSortFeature.vue'));
const SettingsDialog = defineAsyncComponent(() => import('./dialogs/SettingsDialog.vue'));
const JsonToolWelcome = defineAsyncComponent(() => import('./dialogs/JsonToolWelcome.vue'));
const JsonToolWalkthrough = defineAsyncComponent(() => import('./dialogs/JsonToolWalkthrough.vue'));

const loadJsonDiffSortModule = createRetryableModuleLoader(() => import('./utils/sort/jsonDiffSort'));

const props = defineProps<{ locale?: 'zh' | 'en'; externalImport?: ExternalJsonImport | null }>();
const emit = defineEmits<{
    switchLocale: [];
    'external-imported': [id: string, warning?: ImportFormatWarning];
    'external-import-failed': [id: string, reason: string];
    'successful-use': [kind: ReviewUsageKind];
    'review-blocked': [blocked: boolean];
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
const reviewConversionBusy = ref(0);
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
const JSON_FOLDING_MAXIMUM_REGIONS = 10000000;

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
    settingsTxt, tabId,
    hasPersistedTabData: computed(() => layoutApi?.hasPersistedTabData.value ?? false),
    onPersistenceChange: () => { layoutApi?.syncTabPersistence(); },
    isTabPageClosing: computed(() => layoutApi?.isTabPageClosing.value ?? false),
    fontSize, wordWrap, themeMode, diffSortArrays, sortOrder,
    showMessageSuccess, showMessageWarning, showMessageError,
    getInputEditor: () => runtime.inputEditor,
    cacheNormalEditorsState: () => {
        void actionsApi?.flushActiveArchive({ silent: true });
        editorsApi.cacheNormalEditorsState();
    },
    destroyNormalEditors: () => editorsApi.destroyNormalEditors(),
    restoreNormalEditors: () => editorsApi.restoreNormalEditors(),
    trackEditorFocus: (editor) => editorsApi.trackEditorFocus(editor),
    setupDoubleClickSelectString: (editor, copy) => editorsApi.setupDoubleClickSelectString(editor, copy),
    registerClipboardActions: (editor) => editorsApi.registerClipboardActions(editor),
    registerEncodingActions: (editor) => editorsApi.registerEncodingActions(editor),
    filterBuiltinContextMenuActions: (editor, hiddenIds) => editorsApi.filterBuiltinContextMenuActions(editor, hiddenIds),
    setupSelectionListener: (editor, statusRef) => editorsApi.setupSelectionListener(editor, statusRef),
    updateLineNumberWidth: (editor) => editorsApi.updateLineNumberWidth(editor),
    detectIndentSize: (content) => editorsApi.detectEditorIndentSize(content),
    getBuiltinIndentFallback: () => indentSize.value,
    onBeforeDisposeEditor: (editor) => editorsApi.clearLastFocusedEditor(editor),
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
        const [{ sortJsonForDiff }, result] = await Promise.all([
            loadJsonDiffSortModule(),
            Promise.resolve().then(() => preprocessJSON(value, { preserveNumberLiterals: true, encodingMode: false })),
        ]);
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

layoutApi = useWorkbenchLayoutAndTabs({
    core: workbenchCoreBase,
    settings: workbenchSettings,
    document: workbenchDocument,
    layoutDom: workbenchLayoutDom,
    getArchives: () => archivesApi,
    callbacks: {
        isComparisonMode: () => shellFeaturesApi.comparisonMode.value,
        getIsDemoMode: () => shellFeaturesApi.isDemoMode.value,
        isWalkthroughActive: () => shellFeaturesApi.walkthrough.active.value,
        isRepairBusy: () => repair.busy.value,
        onExitComparisonMode: () => shellFeaturesApi.exitComparisonMode(),
        onHandleResize: () => editorsApi.handleResize(),
        onUpdateEditorLayout: () => editorsApi.updateEditorLayout(),
        onSetInputEditorValue: (v, l, bw, opts) => editorsApi.setInputEditorValue(v, l, bw, opts),
        onSetOutputEditorValue: (v, l, fp) => editorsApi.setOutputEditorValue(v, l, fp),
        onRunWithoutSyncScroll: (callback) => editorsApi.runWithoutSyncScroll(callback),
        onRefreshEditorStatus: (ed, statusRef) => editorsApi.refreshEditorStatus(ed, statusRef),
        inputEditorStatus: computed({ get: () => editorsApi.inputEditorStatus.value, set: (v) => { editorsApi.inputEditorStatus.value = v; } }),
        onClearOutputFoldingInfo: () => editorsApi.clearOutputFoldingInfo(),
        onFlushActiveArchive: () => actionsApi.flushActiveArchive({ silent: true }),
        onArchivesRestored: () => actionsApi.restorePendingArchiveIfNeeded(),
    },
});
watch(layoutApi.tabId, (id) => { tabId.value = id; }, { immediate: true });

const workbenchCore = {
    ...workbenchCoreBase,
    isTabPageClosing: layoutApi.isTabPageClosing,
};

archivesApi = useJsonArchives({
    tabId: layoutApi.tabId, settingsTxt,
    updateEditorLayouts: (updateOutputEditor) => layoutApi.relayoutVisibleEditors(updateOutputEditor),
    onPersistenceChange: () => { layoutApi.syncTabPersistence(); },
});

let externalImportController!: ReturnType<typeof createFormattedImportController>;

editorsApi = useWorkbenchEditors({
    core: workbenchCore,
    settings: workbenchSettings,
    document: workbenchDocument,
    layoutDom: workbenchLayoutDom,
    dialogs: workbenchDialogs,
    engine: workbenchEngine,
    callbacks: {
        isUsableLayoutSize: layoutApi.isUsableLayoutSize,
        scheduleStartupGc: layoutApi.scheduleStartupGc,
        isWalkthroughActive: () => shellFeaturesApi.walkthrough.active.value,
        hasInputContent: () => shellFeaturesApi.inputHasContent.value,
        onSetInputHasContent: (next) => { shellFeaturesApi.inputHasContent.value = next; },
        onSyncWordWrap: () => shellFeaturesApi.updateWordWrap(),
        onInputModelOrContentChanged: () => externalImportController?.editorChanged(),
        onAfterNormalEditorsRestored: () => actionsApi.markEditorSyncedWithActiveArchive(),
        onInputContentChanged: () => actionsApi.scheduleActiveArchiveAutoSave(),
        onAfterEditorsInitialized: async () => {
            await actionsApi.restorePendingArchiveIfNeeded();
            if (!runtime.inputEditor?.getValue()?.length) {
                actionsApi.markEditorSyncedWithActiveArchive();
            }
            externalEditorReady.value = true;
        },
    },
});

actionsApi = useWorkbenchActions({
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
        openRepairComparisonById: (id) => shellFeaturesApi.openRepairComparisonById(id),
        openMaskingComparisonById: (id) => shellFeaturesApi.openMaskingComparisonById(id),
        deleteRepairComparisonById: (id) => shellFeaturesApi.deleteRepairComparisonById(id),
        deleteMaskingComparisonById: (id) => shellFeaturesApi.deleteMaskingComparisonById(id),
        applySort: () => shellFeaturesApi.applySort(),
        reviewConversionBusy,
        recordReviewUse,
    },
});

shellFeaturesApi = useWorkbenchShellFeatures({
    core: workbenchCore,
    settings: workbenchSettings,
    document: workbenchDocument,
    layoutDom: workbenchLayoutDom,
    dialogs: workbenchDialogs,
    engine: workbenchEngine,
    editors: editorsApi,
    callbacks: {
        onSwitchLocale: () => emit('switchLocale'),
        onCancelPendingFold: actionsApi.cancelPendingFold,
        onCancelPendingTransfer: layoutApi.cancelPendingTransfer,
        onCheckToolBarScroll: layoutApi.checkToolBarScroll,
        formatJSON: actionsApi.formatJSON,
    },
});

// 独立格式化捕获的响应；保留 worker 运行期间用户进行的编辑。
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
    editorRuntimeReady, maxLevel, selectedLevel, leftPanelWidth, isResizing,
    isInputMaximized: layoutApi.isInputMaximized, isOutputMaximized: layoutApi.isOutputMaximized,
    isInputDragActive, inputEditorErrors,
    inputEditorStatus: editorsApi.inputEditorStatus, outputEditorStatus: editorsApi.outputEditorStatus,
    inputLongLineWrapRequested: editorsApi.inputLongLineWrapRequested, outputLongLineWrapRequested: editorsApi.outputLongLineWrapRequested,
    inputEditorContainer, outputEditorContainer, mainEditorContainer, toolBarRef, messageToolbarRef,
    inputFilePicker: actionsApi.inputFilePicker, canScrollLeft, canScrollRight,
    archives: archivesApi.archives, activeArchiveId: archivesApi.activeArchiveId,
    draggingArchiveId: archivesApi.draggingArchiveId, dragOverArchiveId: archivesApi.dragOverArchiveId,
    dragEnabledArchiveId: archivesApi.dragEnabledArchiveId, dropIndicatorIndex: archivesApi.dropIndicatorIndex,
    archiveListRef: archivesApi.archiveListRef, archiveSidebarWidth: archivesApi.archiveSidebarWidth,
    isArchiveSidebarCollapsed: archivesApi.isArchiveSidebarCollapsed,
    isArchiveResizing: archivesApi.isArchiveResizing, toggleArchiveSidebar: archivesApi.toggleArchiveSidebar,
    comparisonMode: shellFeaturesApi.comparisonMode, comparisonKind: shellFeaturesApi.comparisonKind, comparisonLoading: shellFeaturesApi.comparisonLoading,
    isDemoMode: shellFeaturesApi.isDemoMode, walkthrough: shellFeaturesApi.walkthrough,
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
    startResize: layoutApi.startResize, resetSplitRatio: layoutApi.resetSplitRatio, transferToInput: layoutApi.transferToInput,
    copyOutput: actionsApi.copyOutput, downloadOutput: actionsApi.downloadOutput,
});

const {
    comparisonMode, comparisonKind, fieldSortDialogVisible, demoGuideVisible,
    sortFeature, settingsDialogVisible, settingsCollapseActiveNames,
    switchJsonToolLocale, walkthroughPointer,
    walkthroughLiveTarget, walkthroughGuideCaption, walkthroughAwaitingFold, walkthrough,
    shouldShowFirstUseGuide, dismissFirstUseGuide,
} = shellFeaturesApi;
const { archives } = archivesApi;
const {
    maskingDialogInputSnapshot,
    handleDataMaskingApply, handleArchiveNameConfirm, handleArchiveNameCancel,
} = actionsApi;
const { applyBatchAffix } = editorsApi;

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
        // @ts-ignore
        window.MonacoEnvironment = undefined;
    }
});
</script>

<style scoped src="./workbench/styles/shell.css"></style>
