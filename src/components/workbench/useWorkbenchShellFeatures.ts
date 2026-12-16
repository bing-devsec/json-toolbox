import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';

import { showMessageError, showMessageSuccess, showMessageWarning } from '@/utils/jsonToolMessage';

import { preloadThemeStyles } from '../../themes/styles';
import type { DemoPopoverPlacement, JsonSortFeatureModel, PathSuggestion, SortDemoStep, UseJsonSortReturn } from '../composables/useJsonSort';
import { useJsonToolFirstUseGuide } from '../composables/useJsonToolFirstUseGuide';
import { useJsonToolSettingsDialog } from '../composables/useJsonToolSettingsDialog';
import type { EditorContentLanguage } from '../utils/common';
import { createRetryableModuleLoader } from '../utils/jsonToolLoadController';
import { getMonacoMenuItems } from '../utils/monaco/monacoMenuItems';
import { monacoApi } from '../utils/monaco/monacoRuntime';
import { getJsonToolThemeForLanguage } from '../utils/monaco/monacoThemes';
import type { WalkthroughTopic } from '../utils/walkthrough/jsonToolWalkthroughContent';
import type { DemoPointer } from '../utils/walkthrough/walkthroughPlayback';

import type { ComparisonKind, WorkbenchCoreRefs, WorkbenchDialogsState, WorkbenchDocumentState, WorkbenchEngineServices, WorkbenchLayoutDomState, WorkbenchSettingsState } from './context';
import type { useWorkbenchActions } from './useWorkbenchActions';
import type { useWorkbenchEditors } from './useWorkbenchEditors';

type WalkthroughRuntime = typeof import('../utils/walkthrough/runtime');
const loadWalkthroughRuntime = createRetryableModuleLoader<WalkthroughRuntime>(() => import('../utils/walkthrough/runtime'));

type EditorsApi = ReturnType<typeof useWorkbenchEditors>;
type ActionsApi = ReturnType<typeof useWorkbenchActions>;

export interface UseWorkbenchShellFeaturesDeps {
    core: WorkbenchCoreRefs;
    settings: Pick<
        WorkbenchSettingsState,
        | 'themeMode'
        | 'indentSize'
        | 'wordWrap'
        | 'fontSize'
        | 'arrayNewLine'
        | 'showMinimap'
        | 'stickyScroll'
        | 'enableDiagnostics'
        | 'sortMethod'
        | 'sortOrder'
        | 'buttonVisibility'
    >;
    document: Pick<
        WorkbenchDocumentState,
        | 'outputType'
        | 'selectedLevel'
        | 'maxLevel'
        | 'maxFoldableLevel'
        | 'editorsInitialized'
        | 'isInputDragActive'
        | 'editorRuntimeError'
        | 'inputContentLanguage'
    >;
    layoutDom: Pick<WorkbenchLayoutDomState, 'leftPanelWidth'>;
    dialogs: Pick<WorkbenchDialogsState, 'affixDialogVisible'>;
    engine: Pick<WorkbenchEngineServices, 'repair' | 'jsonEngine' | 'preprocessJSON'>;
    editors: Pick<
        EditorsApi,
        | 'updateEditorLayout'
        | 'configureJsonSchemaSupport'
        | 'refreshInputEditorErrors'
        | 'clearOutputFoldingInfo'
        | 'ensureProcessingFeatureAvailable'
        | 'setOutputEditorValue'
        | 'shouldPrecomputeFoldingInfo'
        | 'schedulePrecomputeFoldingInfo'
        | 'getFoldingInfoPrecomputeDelay'
        | 'layoutEditorToContainer'
        | 'updateLineNumberWidth'
        | 'inputEffectiveSingleLine'
        | 'outputEffectiveSingleLine'
        | 'cancelPendingLevelAnalysis'
        | 'setInputEditorValue'
        | 'cancelPendingExtraction'
        | 'isLargeEditor'
        | 'syncEmptyEditorsIndentSize'
    >;
    callbacks: {
        onSwitchLocale: () => void;
        onCancelPendingFold: () => void;
        onCancelPendingTransfer: () => void;
        onCheckToolBarScroll: () => void;
        formatJSON: ActionsApi['formatJSON'];
    };
}

export function useWorkbenchShellFeatures(deps: UseWorkbenchShellFeaturesDeps) {
    const { props, runtime, settingsTxt, diffMode, isTabPageClosing } = deps.core;
    const {
        wordWrap,
        fontSize,
        indentSize,
        arrayNewLine,
        showMinimap,
        stickyScroll,
        enableDiagnostics,
        buttonVisibility,
        sortMethod,
        sortOrder,
        themeMode,
    } = deps.settings;
    const {
        outputType,
        selectedLevel,
        maxLevel,
        maxFoldableLevel,
        editorsInitialized,
        isInputDragActive,
        editorRuntimeError,
        inputContentLanguage,
    } = deps.document;
    const { leftPanelWidth } = deps.layoutDom;
    const { affixDialogVisible } = deps.dialogs;
    const { repair, jsonEngine, preprocessJSON } = deps.engine;
    const {
        updateEditorLayout,
        configureJsonSchemaSupport,
        refreshInputEditorErrors,
        clearOutputFoldingInfo,
        ensureProcessingFeatureAvailable,
        setOutputEditorValue,
        shouldPrecomputeFoldingInfo,
        schedulePrecomputeFoldingInfo,
        getFoldingInfoPrecomputeDelay,
        layoutEditorToContainer,
        updateLineNumberWidth,
        inputEffectiveSingleLine,
        outputEffectiveSingleLine,
        cancelPendingLevelAnalysis,
        setInputEditorValue,
        cancelPendingExtraction,
        isLargeEditor,
        syncEmptyEditorsIndentSize,
    } = deps.editors;
    const {
        onSwitchLocale,
        onCancelPendingFold,
        onCancelPendingTransfer,
        onCheckToolBarScroll,
        formatJSON,
    } = deps.callbacks;

    const switchJsonToolLocale = () => {
        onSwitchLocale();
    };

    const deleteRepairComparisonById = async (comparisonId: string) => {
        if (!comparisonId) return;
        try {
            const { deleteRepairSnapshot } = await import('../utils/repair/repairSnapshots');
            await deleteRepairSnapshot(comparisonId);
        } catch {
            // 清理失败属于非关键路径，不阻塞主流程。
        }
    };
    const deleteMaskingComparisonById = async (comparisonId: string) => {
        if (!comparisonId) return;
        try {
            const { deleteMaskingSnapshot } = await import('../utils/masking/maskingSnapshots');
            await deleteMaskingSnapshot(comparisonId);
        } catch {
            // 清理失败属于非关键路径，不阻塞主流程。
        }
    };

    const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const repairDiffToken = searchParams?.get('repairDiff') || '';
    const maskingDiffToken = searchParams?.get('maskingDiff') || '';
    const comparisonKind = ref<ComparisonKind | null>(repairDiffToken ? 'repair' : maskingDiffToken ? 'masking' : null);
    const comparisonToken = repairDiffToken || maskingDiffToken;
    const comparisonMode = ref(Boolean(comparisonKind.value));
    const comparisonLoading = ref(false);
    let comparisonLoadId = 0;
    const loadComparison = async () => {
        const kind = comparisonKind.value;
        if (!kind || !comparisonToken) return;
        const id = ++comparisonLoadId;
        comparisonLoading.value = true;
        diffMode.cancelComparison();
        try {
            const result = kind === 'masking'
                ? await (await import('../utils/masking/maskingSnapshots')).loadMaskingSnapshot(comparisonToken)
                : await (await import('../utils/repair/repairSnapshots')).loadRepairSnapshot(comparisonToken, 'repair');
            if (id !== comparisonLoadId || !comparisonMode.value || isTabPageClosing.value) return;
            diffMode.getDiffLeftEditor()?.setValue(result.original);
            diffMode.getDiffRightEditor()?.setValue(result.result);
            diffMode.scheduleDiffRecompute();
            void (kind === 'masking' ? deleteMaskingComparisonById(comparisonToken) : deleteRepairComparisonById(comparisonToken));
        } catch {
            if (id === comparisonLoadId && comparisonMode.value && !isTabPageClosing.value) {
                showMessageError(kind === 'masking' ? settingsTxt.value.maskingCompareFailed : settingsTxt.value.repairCompareFailed);
            }
        } finally { if (id === comparisonLoadId) comparisonLoading.value = false; }
    };
    const exitComparisonMode = async () => {
        if (comparisonMode.value) {
            comparisonLoadId++;
            const activeKind = comparisonKind.value;
            if (activeKind && typeof comparisonToken === 'string' && comparisonToken) {
                if (activeKind === 'masking' && typeof deleteMaskingComparisonById === 'function') {
                    void deleteMaskingComparisonById(comparisonToken);
                } else if (activeKind !== 'masking' && typeof deleteRepairComparisonById === 'function') {
                    void deleteRepairComparisonById(comparisonToken);
                }
            }
            // 退出期间保持审计模式开启，避免将原始快照误存为普通 Diff 草稿。
            await diffMode.exitDiffMode();
            diffMode.diffDraftLeftText.value = '';
            diffMode.diffDraftRightText.value = '';
            comparisonMode.value = false;
            comparisonKind.value = null;
            const url = new URL(window.location.href);
            url.searchParams.delete('repairDiff');
            url.searchParams.delete('maskingDiff');
            history.replaceState(history.state, '', url);
            return;
        }
        await diffMode.exitDiffMode();
    };
    const openComparisonTab = (paramName: 'repairDiff' | 'maskingDiff', comparisonId: string) => {
        const url = new URL(window.location.href);
        url.searchParams.delete('capture');
        url.searchParams.delete('repairDiff');
        url.searchParams.delete('maskingDiff');
        url.searchParams.set(paramName, comparisonId);
        // 在用户点击的同步上下文中打开新标签页；输入与结果绝不写入 URL。
        const tab = window.open(url.href, '_blank');
        if (tab) {
            tab.opener = null;
            return true;
        }
        showMessageWarning(settingsTxt.value.repairPopupBlocked);
        return false;
    };
    const openRepairComparisonById = (comparisonId: string) => {
        if (repair.repairing.value || !comparisonId || isTabPageClosing.value) return false;
        return openComparisonTab('repairDiff', comparisonId);
    };
    const openMaskingComparisonById = (comparisonId: string) => {
        if (!comparisonId || isTabPageClosing.value) return false;
        return openComparisonTab('maskingDiff', comparisonId);
    };

    let sortDemoSnapshot: { output: typeof outputType.value; level: number; max: number; foldable: number | null } | null = null;
    let jsonSortOwnerDisposed = false;
    let jsonSort: UseJsonSortReturn | null = null;
    let jsonSortPromise: Promise<UseJsonSortReturn> | null = null;

    const fieldSortDialogVisible = ref(false);
    const sortRootPath = ref('');
    const sortFieldName = ref('');
    const isDemoMode = ref(false);
    const demoGuideVisible = ref(false);
    const currentDemoStepData = ref<SortDemoStep | null>(null);
    const demoPopoverAnchor = ref<HTMLElement | null>(null);
    const demoPopoverPlacement = ref<DemoPopoverPlacement>('right-start');
    const currentDemoStep = ref(0);

    type PathSuggestionCallback = (suggestions: PathSuggestion[]) => void;

    const createJsonSort = async (): Promise<UseJsonSortReturn> => {
        const jsonSortModule = await import('../composables/useJsonSort');
        return jsonSortModule.useJsonSort({
            onDemoSessionStart: () => { sortDemoSnapshot = { output: outputType.value, level: selectedLevel.value, max: maxLevel.value, foldable: maxFoldableLevel.value }; },
            onDemoSessionRestore: () => {
                if (sortDemoSnapshot) {
                    outputType.value = sortDemoSnapshot.output; selectedLevel.value = sortDemoSnapshot.level;
                    maxLevel.value = sortDemoSnapshot.max; maxFoldableLevel.value = sortDemoSnapshot.foldable;
                    sortDemoSnapshot = null;
                }
                inputHasContent.value = Boolean(runtime.inputEditor?.getValue());
                clearOutputFoldingInfo();
            },
            settingsTxt,
            sortMethod,
            sortOrder,
            getInputEditor: () => runtime.inputEditor,
            getOutputEditor: () => runtime.outputEditor,
            ensureProcessingFeatureAvailable: () => ensureProcessingFeatureAvailable(),
            showMessageSuccess: (msg: string) => showMessageSuccess(msg),
            showMessageError: (msg: string) => showMessageError(msg),
            preprocessJSON: (input: string, options?: { preserveNumberLiterals?: boolean; encodingMode?: boolean }) => preprocessJSON(input, options),
            formatJsonResult: (data: unknown, escapeMap: Map<string, string>) => {
                return jsonEngine.stringify(data, escapeMap, { arrayNewLine: true, encodingMode: false });
            },
            formatDemoResult: (data: unknown) => {
                return jsonEngine.stringify(data, new Map<string, string>(), { indentSize: 2, arrayNewLine: true, preserveNumberLiterals: true, encodingMode: false });
            },
            getFormatterOptions: () => jsonEngine.resolveOptions(),
            writeOutputJson: (content: string) => {
                setOutputEditorValue(content, 'json', true);
                if (shouldPrecomputeFoldingInfo(content.length)) {
                    schedulePrecomputeFoldingInfo(undefined, getFoldingInfoPrecomputeDelay(content.length)).catch(() => {
                        /* 静默处理 */
                    });
                } else {
                    clearOutputFoldingInfo();
                }
            },
            setOutputTypeJson: () => {
                outputType.value = 'json';
            },
            clearOutputEditor: () => {
                clearOutputFoldingInfo();
                setOutputEditorValue('', 'json', true);
            },
            layoutEditorToContainer: (editor: monaco.editor.IStandaloneCodeEditor) => layoutEditorToContainer(editor),
            updateLineNumberWidth: (editor: monaco.editor.IStandaloneCodeEditor) => updateLineNumberWidth(editor),
            state: {
                fieldSortDialogVisible,
                sortRootPath,
                sortFieldName,
                isDemoMode,
                demoGuideVisible,
                currentDemoStepData,
                demoPopoverAnchor,
                demoPopoverPlacement,
                currentDemoStep,
            },
        });
    };

    const ensureJsonSort = async (): Promise<UseJsonSortReturn> => {
        if (jsonSort) return jsonSort;
        if (!jsonSortPromise) {
            jsonSortPromise = createJsonSort().then((instance) => {
                if (jsonSortOwnerDisposed) instance.dispose();
                else jsonSort = instance;
                return instance;
            }).catch(error => {
                jsonSortPromise = null;
                throw error;
            });
        }
        return jsonSortPromise;
    };

    // 对话框仅在 ensureJsonSort 解析完成后才打开，保持路径查询同步即可。
    const queryRootPaths = (query: string, cb: PathSuggestionCallback) => {
        if (!fieldSortDialogVisible.value || !jsonSort) return cb([]);
        jsonSort.queryRootPaths(query, cb);
    };
    const queryFieldPathsFromScope = (query: string, cb: PathSuggestionCallback) => {
        if (!fieldSortDialogVisible.value || !jsonSort) return cb([]);
        jsonSort.queryFieldPathsFromScope(query, cb);
    };
    const getTypeLabel = (type?: string) => jsonSort?.getTypeLabel(type ?? '') ?? '';
    const reportLazySortLoadError = (error: unknown) => {
        if (!jsonSortOwnerDisposed) {
            showMessageError(settingsTxt.value.msgSortFail(error instanceof Error ? error.message : String(error)));
        }
    };
    const showFieldSortDemo = () => {
        void ensureJsonSort()
            .then((sort) => {
                if (!jsonSortOwnerDisposed && !diffMode.isDiffMode.value) sort.showFieldSortDemo();
            })
            .catch(reportLazySortLoadError);
    };
    const executeFieldSort = () => {
        void ensureJsonSort()
            .then((sort) => {
                if (!jsonSortOwnerDisposed && !diffMode.isDiffMode.value) return sort.executeFieldSort();
            })
            .catch(reportLazySortLoadError);
    };
    const endDemoMode = () => {
        void ensureJsonSort()
            .then((sort) => {
                if (!jsonSortOwnerDisposed) sort.endDemoMode();
            })
            .catch(reportLazySortLoadError);
    };
    const applySort = async () => {
        try {
            const sort = await ensureJsonSort();
            if (!jsonSortOwnerDisposed && !diffMode.isDiffMode.value) {
                await sort.applySort();
            }
        } catch (error) {
            reportLazySortLoadError(error);
        }
    };
    const sortFeature: JsonSortFeatureModel = {
        fieldSortDialogVisible,
        sortRootPath,
        sortFieldName,
        sortOrder: deps.settings.sortOrder,
        isDemoMode,
        demoGuideVisible,
        currentDemoStepData,
        demoPopoverAnchor,
        demoPopoverPlacement,
        currentDemoStep,
        queryRootPaths,
        queryFieldPathsFromScope,
        getTypeLabel,
        showFieldSortDemo,
        executeFieldSort,
        endDemoMode,
    };

    const jsonToolSettingsDialog = useJsonToolSettingsDialog({
        wordWrap: wordWrap,
        inputWordWrap: inputEffectiveSingleLine,
        outputWordWrap: outputEffectiveSingleLine,
        fontSize,
        indentSize,
        arrayNewLine,
        showMinimap,
        stickyScroll,
        enableDiagnostics,
        buttonVisibility,
        selectedLevel,
        getInputEditor: () => runtime.inputEditor,
        getOutputEditor: () => runtime.outputEditor,
        isLargeEditor: (editor) => isLargeEditor(editor),
        getNestingDepth: () => maxLevel.value,
        syncEmptyEditorsIndentSize: () => syncEmptyEditorsIndentSize(),
        isDiffMode: diffMode.isDiffMode,
        updateDiffEditorOptions: (options) => diffMode.updateDiffEditorOptions(options),
        scheduleDiffEditorLayout: () => diffMode.scheduleDiffEditorLayout(),
        scheduleDiffRecompute: () => diffMode.scheduleDiffRecompute(),
        updateEditorLayout: () => updateEditorLayout(),
        configureJsonSchemaSupport: () => configureJsonSchemaSupport(),
        refreshInputEditorErrors: () => refreshInputEditorErrors(),
        checkToolBarScroll: () => onCheckToolBarScroll(),
    });

    const { settingsDialogVisible, settingsCollapseActiveNames, updateWordWrap, updateFontSize, updateMinimap, updateStickyScroll, openSettingsDialog } =
        jsonToolSettingsDialog;

    // 引导演示仅持有临时模型，用户真实模型仍保留各自的撤销历史。
    const walkthroughViewportAvailable = ref(typeof window !== 'undefined' && window.innerWidth > 900);
    const updateWalkthroughViewport = () => { walkthroughViewportAvailable.value = window.innerWidth > 900; };
    onMounted(() => window.addEventListener('resize', updateWalkthroughViewport, { passive: true }));
    onBeforeUnmount(() => window.removeEventListener('resize', updateWalkthroughViewport));
    const walkthroughRuntime = shallowRef<WalkthroughRuntime | null>(null);
    let walkthroughSession: ReturnType<WalkthroughRuntime['createEditorDemoSession']> | null = null;
    let walkthroughSnapshot: { output: typeof outputType.value; language: EditorContentLanguage; level: number; max: number; foldable: number | null; section: string | number; layout: number } | null = null;
    const walkthroughTopics = computed(() => walkthroughRuntime.value?.getWalkthroughTopics(props.locale === 'en' ? 'en' : 'zh', true) ?? []);
    const loadWalkthroughSource = () => {
        cancelPendingLevelAnalysis();
        if (walkthroughRuntime.value) setInputEditorValue(walkthroughRuntime.value.getFirstUseSampleJson(props.locale));
        outputType.value = 'json';
        setOutputEditorValue('', 'json', true);
        runtime.inputEditor?.setScrollTop(0);
    };
    const walkthroughPointer = ref<DemoPointer>({ x: 0, y: 0, visible: false, pressing: false });
    const walkthroughLiveTarget = ref<HTMLElement | null>(null);
    const walkthroughCaption = ref('');
    const walkthroughAwaitingFold = ref(false);
    const guideTxt = computed(() => walkthroughRuntime.value?.getGuideTxt(props.locale));
    const walkthroughGuideCaption = computed(() => walkthroughCaption.value || (walkthroughAwaitingFold.value
        ? (guideTxt.value?.captionCompareFormatted ?? '')
        : ''));
    let walkthroughPlayback: ReturnType<WalkthroughRuntime['createWalkthroughPlayback']> | null = null;
    const prepareWalkthroughExtraction = () => {
        loadWalkthroughSource();
        setInputEditorValue(JSON.stringify({ team: [{ name: 'Alice', role: 'Design' }, { name: 'Bob', profile: { name: 'Charlie' } }] }, null, 2));
        runtime.inputEditor?.setPosition({ lineNumber: 4, column: 8 });
        runtime.inputEditor?.setScrollTop(0);
    };
    const clearWalkthroughPlayback = () => {
        walkthroughPlayback?.cancel();
        document.querySelector('[data-guide-tool="fold"] input')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
        cancelPendingExtraction();
        walkthroughLiveTarget.value = null;
        walkthroughCaption.value = '';
        // 通过聚焦的 Monaco 菜单关闭可保留其自身的清理与焦点恢复逻辑。
        const menu = getMonacoMenuItems()[0];
        menu?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    };
    const showWalkthroughSettings = async (topic: WalkthroughTopic, isCurrent: () => boolean) => {
        await Promise.all([import('../dialogs/SettingsDialog.vue'), preloadThemeStyles()]);
        if (!isCurrent()) return;
        settingsCollapseActiveNames.value = topic.settingsSection || 'format';
        openSettingsDialog();
        const preparation = walkthroughPlayback!.start(isCurrent);
        try {
            const section = await preparation.waitFor(() => {
                const element = document.querySelector<HTMLElement>(topic.target);
                return element?.getClientRects().length ? element : null;
            });
            preparation.check();
            section.scrollIntoView({ block: 'nearest' });
        } finally { preparation.finish(); }
    };
    const walkthrough = useJsonToolFirstUseGuide({
        stepCount: computed(() => walkthroughTopics.value.length),
        locale: computed(() => props.locale), editorsInitialized, isDiffMode: diffMode.isDiffMode, isInputDragActive,
        unavailable: computed(() => !walkthroughViewportAvailable.value || editorRuntimeError.value || comparisonMode.value || isDemoMode.value),
        suppressAutomaticInvitation: computed(() => Boolean(props.externalImport)),
        getStepFailedMessage: () => guideTxt.value?.stepFailed ?? '',
        beginDemo: async () => {
            if (repair.busy.value || isTabPageClosing.value) return false;
            const mod = await loadWalkthroughRuntime();
            if (repair.busy.value || isTabPageClosing.value) return false;
            walkthroughRuntime.value = mod;
            walkthroughSession ??= mod.createEditorDemoSession({
                getInputEditor: () => runtime.inputEditor,
                getOutputEditor: () => runtime.outputEditor,
                createModel: (value, language) => monacoApi.editor.createModel(value, language),
            });
            walkthroughPlayback ??= mod.createWalkthroughPlayback(pointer => { walkthroughPointer.value = pointer; });
            walkthroughSnapshot = { output: outputType.value, language: inputContentLanguage.value, level: selectedLevel.value,
                max: maxLevel.value, foldable: maxFoldableLevel.value, section: settingsCollapseActiveNames.value, layout: leftPanelWidth.value };
            if (!walkthroughSession.begin()) return false;
            leftPanelWidth.value = 50;
            void nextTick(() => updateEditorLayout());
            return true;
        },
        restoreDemo: () => {
            clearWalkthroughPlayback();
            walkthroughAwaitingFold.value = false;
            repair.cancel();
            cancelPendingLevelAnalysis();
            onCancelPendingFold();
            runtime.isFoldOperationLocked = false;
            onCancelPendingTransfer();
            settingsDialogVisible.value = false;
            affixDialogVisible.value = false;
            const saved = walkthroughSnapshot;
            walkthroughSnapshot = null;
            if (saved) { outputType.value = saved.output; inputContentLanguage.value = saved.language; }
            walkthroughSession?.restore();
            monacoApi.editor.setTheme(getJsonToolThemeForLanguage(runtime.outputEditor?.getModel()?.getLanguageId() || 'json', themeMode.value));
            if (saved) {
                selectedLevel.value = saved.level; maxLevel.value = saved.max; maxFoldableLevel.value = saved.foldable;
                settingsCollapseActiveNames.value = saved.section;
                leftPanelWidth.value = saved.layout;
                void nextTick(() => updateEditorLayout());
            }
            inputHasContent.value = Boolean(runtime.inputEditor?.getValue());
            clearOutputFoldingInfo();
            refreshInputEditorErrors();
            updateLineNumberWidth(runtime.inputEditor); updateLineNumberWidth(runtime.outputEditor);
        },
        prepareStep: async (step, isCurrent) => {
            clearWalkthroughPlayback();
            walkthroughAwaitingFold.value = false;
            const topic = walkthroughTopics.value[step];
            if (!topic) throw new Error('Unknown walkthrough step');
            if (topic.action !== 'settings') settingsDialogVisible.value = false;
            runtime.inputEditor?.focus();
            if (topic.action === 'settings') {
                if (!runtime.inputEditor?.getValue()) loadWalkthroughSource();
                await showWalkthroughSettings(topic, isCurrent);
            } else if (topic.action === 'extract') prepareWalkthroughExtraction();
            else if (topic.action === 'format') loadWalkthroughSource();
            await nextTick();
            if (isCurrent() && topic.action === 'format') document.querySelector(topic.target)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        },
        autoPlayStep: () => false,
        performStep: async (step, isCurrent) => {
            const topic = walkthroughTopics.value[step];
            if (!topic) throw new Error('Unknown walkthrough step');
            const playback = walkthroughPlayback!.start(isCurrent, window.matchMedia('(prefers-reduced-motion: reduce)').matches);
            const explain = (target: HTMLElement, caption: string) => {
                playback.check(); walkthroughLiveTarget.value = target; walkthroughCaption.value = caption;
            };
            try {
                if (topic.action === 'format') {
                    if (!walkthroughAwaitingFold.value) {
                        // 重放从尚未执行折叠或传送的原始示例开始。
                        loadWalkthroughSource();
                        const button = document.querySelector<HTMLElement>(topic.target);
                        if (!button) throw new Error('Format button unavailable');
                        explain(button, guideTxt.value!.captionClickFormat);
                        await playback.point(button);
                        let formatting: Promise<void> | undefined;
                        await playback.press(() => { formatting = formatJSON(); });
                        await formatting;
                        playback.check();
                        if (!runtime.outputEditor?.getValue()) throw new Error('No formatted result');
                        walkthroughAwaitingFold.value = true;
                        return false;
                    }
                    const preview = document.querySelector<HTMLElement>('.editor-panel-output');
                    if (!preview) throw new Error('Preview unavailable');
                    const levelSelect = document.querySelector<HTMLElement>('[data-guide-tool="fold"] .el-select__wrapper');
                    if (!levelSelect) throw new Error('Folding selector unavailable');
                    levelSelect.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                    explain(levelSelect, guideTxt.value!.captionOpenFoldLevels);
                    await playback.point(levelSelect);
                    await playback.press(() => levelSelect.click());
                    const levelTwo = await playback.waitFor(() => {
                        const option = document.querySelector<HTMLElement>('.level-select-dropdown [data-guide-fold-level="2"]');
                        return option?.getClientRects().length && !option.classList.contains('is-disabled') ? option : null;
                    });
                    explain(levelTwo, guideTxt.value!.captionChooseLevelTwo);
                    await playback.point(levelTwo);
                    await playback.press(() => levelTwo.click());
                    await playback.waitFor(() => selectedLevel.value === 2);
                    const foldButton = document.querySelector<HTMLButtonElement>('[data-guide-tool="fold"] .level-action-button');
                    if (!foldButton || foldButton.disabled) throw new Error('Fold button unavailable');
                    explain(foldButton, guideTxt.value!.captionClickFold);
                    await playback.point(foldButton);
                    await playback.press(() => foldButton.click());

                    // 两个工具栏操作均为异步完成，应观察实际的折叠区域状态，
                    // 而不是把点击事件或固定动画延迟当作完成标志。
                    const foldedRanges = (editor: monaco.editor.IStandaloneCodeEditor | null) => {
                        const ranges = editor?.saveViewState()?.contributionsState?.['editor.contrib.folding']?.collapsedRegions;
                        return Array.isArray(ranges) ? ranges.map((range: { startLineNumber: number; endLineNumber: number }) =>
                            [range.startLineNumber, range.endLineNumber]) : [];
                    };
                    const previewFolds = await playback.waitFor(() => {
                        const ranges = foldedRanges(runtime.outputEditor);
                        return !runtime.isFoldOperationLocked && ranges.length ? ranges : null;
                    });
                    playback.check();
                    const previewText = runtime.outputEditor!.getValue();
                    explain(preview, guideTxt.value!.captionLevelTwoFolded);
                    await playback.pause(1000);
                    const transferButton = document.querySelector<HTMLButtonElement>('[data-guide-tool="transfer"]');
                    if (!transferButton || transferButton.disabled) throw new Error('Transfer button unavailable');
                    explain(transferButton, guideTxt.value!.captionClickTransfer);
                    await playback.point(transferButton);
                    await playback.press(() => transferButton.click());
                    await playback.waitFor(() => runtime.inputEditor?.getValue() === previewText && !runtime.outputEditor?.getValue()
                        && JSON.stringify(foldedRanges(runtime.inputEditor)) === JSON.stringify(previewFolds));
                    playback.check();
                    walkthroughAwaitingFold.value = false;
                } else if (topic.action === 'extract' && runtime.inputEditor) {
                    prepareWalkthroughExtraction();
                    const editor = runtime.inputEditor;
                    const node = editor.getDomNode();
                    if (!node) throw new Error('Editor unavailable');
                    const rect = node.getBoundingClientRect();
                    const caret = editor.getScrolledVisiblePosition(editor.getPosition()!);
                    explain(node, guideTxt.value!.captionOpenContextMenu);
                    await playback.point({ x: rect.left + (caret?.left || 130), y: rect.top + (caret?.top || 80) + 8 });
                    await playback.press(() => { editor.focus(); void editor.getAction('editor.action.showContextMenu')?.run(); });
                    const item = await playback.waitFor(() => getMonacoMenuItems().find(element => element.textContent?.trim() === settingsTxt.value.ctxExtractValuesByKey));
                    explain(item.closest<HTMLElement>('.monaco-menu-container') || item, guideTxt.value!.captionChooseExtractByKey);
                    await playback.pause(450);
                    await playback.point(item);
                    await playback.press(() => {
                        // 使用 Monaco 的同步激活路径，确保取消操作能立即接管当前动作。
                        item.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true, view: window }));
                        item.focus({ preventScroll: true });
                        item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true, view: window }));
                    });
                    const input = await playback.waitFor(() => document.querySelector<HTMLInputElement>('.json-tool-extract-values-prompt input'));
                    explain(input.closest<HTMLElement>('.el-message-box') || input, guideTxt.value!.captionEnterFieldName);
                    await playback.point(input);
                    await playback.press(() => input.focus());
                    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
                    if (!setter) throw new Error('Input setter unavailable');
                    for (const value of ['n', 'na', 'nam', 'name']) {
                        playback.check(); setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true }));
                        await playback.pause(150);
                    }
                    const confirm = await playback.waitFor(() => document.querySelector<HTMLElement>('.json-tool-extract-values-prompt .json-tool-extract-confirm'));
                    await playback.pause(350);
                    await playback.point(confirm);
                    await playback.press(() => confirm.click());
                    await playback.waitFor(() => {
                        try { return JSON.stringify(JSON.parse(runtime.outputEditor?.getValue() || '')) === '["Alice","Bob","Charlie"]'; }
                        catch { return false; }
                    });
                    playback.check();
                }
            } catch (error) {
                if (isCurrent()) clearWalkthroughPlayback();
                throw error;
            } finally {
                playback.finish();
                if (isCurrent()) { walkthroughLiveTarget.value = null; walkthroughCaption.value = ''; }
            }
        },
        getTarget: step => {
            const topic = walkthroughTopics.value[step];
            if (topic?.action === 'format' && walkthrough.done.value) return document.querySelector<HTMLElement>('.editor-panel-input');
            if (['format', 'extract'].includes(topic?.action || '') && runtime.outputEditor?.getValue()) return document.querySelector<HTMLElement>('.editor-panel-output');
            return topic ? document.querySelector<HTMLElement>(topic.target) : null;
        },
    });
    const { inputHasContent, shouldShowFirstUseGuide, dismissFirstUseGuide } = walkthrough;


    onBeforeUnmount(() => {
        walkthrough.finish(false);
        jsonSortOwnerDisposed = true;
        jsonSort?.dispose();
    });

    return {
        switchJsonToolLocale,
        comparisonMode,
        comparisonKind,
        comparisonLoading,
        loadComparison,
        exitComparisonMode,
        openRepairComparisonById,
        openMaskingComparisonById,
        deleteRepairComparisonById,
        deleteMaskingComparisonById,
        fieldSortDialogVisible,
        isDemoMode,
        demoGuideVisible,
        sortFeature,
        applySort,
        settingsDialogVisible,
        settingsCollapseActiveNames,
        updateWordWrap,
        updateFontSize,
        updateMinimap,
        updateStickyScroll,
        openSettingsDialog,
        walkthroughPointer,
        walkthroughLiveTarget,
        walkthroughGuideCaption,
        walkthroughAwaitingFold,
        walkthrough,
        inputHasContent,
        shouldShowFirstUseGuide,
        dismissFirstUseGuide,
    };
}
