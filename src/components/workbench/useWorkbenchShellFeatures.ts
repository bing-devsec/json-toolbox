import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

import { showMessageError, showMessageSuccess, showMessageWarning } from '@/utils/jsonToolMessage';

import type { DemoPopoverPlacement, JsonSortFeatureModel, PathSuggestion, SortDemoStep, UseJsonSortReturn } from '../composables/useJsonSort';
import { useJsonToolSettingsDialog } from '../composables/useJsonToolSettingsDialog';
import { USAGE_TIPS_COUNT, useJsonToolTips } from '../composables/useJsonToolTips';

import type { ComparisonKind, WorkbenchCoreRefs, WorkbenchDialogsState, WorkbenchDocumentState, WorkbenchEngineServices, WorkbenchSettingsState } from './context';
import type { useWorkbenchEditors } from './useWorkbenchEditors';

type EditorsApi = ReturnType<typeof useWorkbenchEditors>;

export interface UseWorkbenchShellFeaturesDeps {
    core: WorkbenchCoreRefs;
    settings: Pick<
        WorkbenchSettingsState,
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
    >;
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
        | 'isLargeEditor'
        | 'syncEmptyEditorsIndentSize'
    >;
    callbacks: {
        onSwitchLocale: () => void;
        onCheckToolBarScroll: () => void;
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
    } = deps.settings;
    const {
        outputType,
        selectedLevel,
        maxLevel,
        maxFoldableLevel,
        editorsInitialized,
        isInputDragActive,
        editorRuntimeError,
    } = deps.document;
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
        isLargeEditor,
        syncEmptyEditorsIndentSize,
    } = deps.editors;
    const {
        onSwitchLocale,
        onCheckToolBarScroll,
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

    const tipsViewportAvailable = ref(typeof window !== 'undefined' && window.innerWidth > 900);
    const updateTipsViewport = () => { tipsViewportAvailable.value = window.innerWidth > 900; };
    onMounted(() => window.addEventListener('resize', updateTipsViewport, { passive: true }));
    onBeforeUnmount(() => window.removeEventListener('resize', updateTipsViewport));
    const inputHasContent = ref(false);
    const tips = useJsonToolTips({
        tipCount: USAGE_TIPS_COUNT,
        editorsInitialized,
        isDiffMode: diffMode.isDiffMode,
        isInputDragActive,
        inputHasContent,
        unavailable: computed(
            () =>
                !tipsViewportAvailable.value ||
                editorRuntimeError.value ||
                comparisonMode.value ||
                isDemoMode.value ||
                repair.busy.value ||
                settingsDialogVisible.value ||
                fieldSortDialogVisible.value ||
                affixDialogVisible.value,
        ),
        // 首次打开或刷新时不自动弹出全屏技巧遮罩，用户点击右下角悬浮卡通小人即可随时查看使用技巧。
        suppressAutomaticPopup: computed(() => true),
    });

    onBeforeUnmount(() => {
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
        inputHasContent,
        tips,
    };
}
