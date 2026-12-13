import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { getCurrentScope, nextTick, onScopeDispose, ref, watch, type Ref } from 'vue';

import { getErrorMessage } from '../utils/common';
import { startFieldSortTask, startSortSchemaSampleTask, startSortTask, type FormatTask, type SortSchemaSampleTask } from '../utils/formatWorkerClient';
import type { SettingsTxt } from '../utils/i18n';
import { getRuntimeJsonComplexityThresholds, JSON_MAX_FILE_SIZE } from '../utils/jsonComplexity';
import type { JsonFormatterOptions } from '../utils/jsonEngine/types';
import { exceedsJsonNestingLimit, exceedsJsonNestingLimitAsync } from '../utils/sort/jsonLevelAnalysis';
import { applyFieldSortToData, sortJsonObject, type SortMethod, type SortOrder } from '../utils/sort/jsonSort';
import { containsEscapeToken, getFieldPathSuggestions, getRootPathSuggestions, unwrapSampledSchemaForSort, type PathSuggestion } from '../utils/sort/jsonSortSuggestions';
import { createEditorDemoSession } from '../utils/walkthrough/editorDemoSession';

export type { PathSuggestion } from '../utils/sort/jsonSortSuggestions';

export type DemoPopoverPlacement = 'right-start' | 'left-start' | 'bottom-start' | 'top-start';

export interface SortDemoStep {
    title: string;
    goal: string;
    reason: string;
    transferHint?: string;
    highlight: string | null;
    buttons: Array<{ text: string; action: () => void; type?: 'primary' | 'default' }>;
    examples: Array<{ text: string; action: () => void }>;
    completed: boolean;
}

export interface JsonSortFeatureModel {
    fieldSortDialogVisible: Ref<boolean>;
    sortRootPath: Ref<string>;
    sortFieldName: Ref<string>;
    sortOrder: Ref<SortOrder>;
    isDemoMode: Ref<boolean>;
    demoGuideVisible: Ref<boolean>;
    currentDemoStepData: Ref<SortDemoStep | null>;
    demoPopoverAnchor: Ref<HTMLElement | null>;
    demoPopoverPlacement: Ref<DemoPopoverPlacement>;
    currentDemoStep: Ref<number>;
    queryRootPaths: (queryString: string, cb: (suggestions: PathSuggestion[]) => void) => void;
    queryFieldPathsFromScope: (queryString: string, cb: (suggestions: PathSuggestion[]) => void) => void;
    getTypeLabel: (type?: string) => string;
    showFieldSortDemo: () => void;
    executeFieldSort: () => void;
    endDemoMode: () => void;
}

export interface UseJsonSortSharedState {
    fieldSortDialogVisible: Ref<boolean>;
    sortRootPath: Ref<string>;
    sortFieldName: Ref<string>;
    isDemoMode: Ref<boolean>;
    demoGuideVisible: Ref<boolean>;
    currentDemoStepData: Ref<SortDemoStep | null>;
    demoPopoverAnchor: Ref<HTMLElement | null>;
    demoPopoverPlacement: Ref<DemoPopoverPlacement>;
    currentDemoStep: Ref<number>;
}

interface PreprocessResult {
    data: unknown;
    escapeMap: Map<string, string>;
}

interface SuggestionCacheSnapshot {
    editor: monaco.editor.IStandaloneCodeEditor;
    model: monaco.editor.ITextModel | null;
    versionId: number | undefined;
    rawLength: number;
    rawFallback: string | null;
    data: unknown;
    escapeMap?: ReadonlyMap<string, string>;
}

const SCHEMA_SAMPLE_WORKER_MIN_CHARS = 2 * 1024 * 1024;

const DEMO_DATA = [
    {
        id: 3,
        name: 'Emma Davis',
        education: [
            { university: 'Stanford University', graduationYear: 2010 },
            { university: 'Columbia University', graduationYear: 2015 },
        ],
    },
    {
        id: 1,
        name: 'Dylan Mullins',
        education: [
            { university: 'MIT', graduationYear: 2003 },
            { university: 'Harvard University', graduationYear: 1983 },
        ],
    },
    {
        id: 2,
        name: 'Logan Boyle',
        education: [
            { university: 'Yale University', graduationYear: 2000 },
            { university: 'University of Pennsylvania', graduationYear: 2020 },
        ],
    },
] as const;

const DEMO_MAP_DATA = {
    B: { id: 102, key: 'task-B', value: { score: 100 } },
    A: { id: 101, key: 'task-A', value: { score: 70 } },
    C: { id: 103, key: 'task-C', value: { score: 80 } },
    E: { id: 105, key: 'task-E', value: { score: 60 } },
    D: { id: 104, key: 'task-D', value: { score: null } },
} as const;

export interface UseJsonSortCtx {
    settingsTxt: Ref<SettingsTxt>;
    sortMethod: Ref<SortMethod>;
    sortOrder: Ref<SortOrder>;

    getInputEditor: () => monaco.editor.IStandaloneCodeEditor | null;
    getOutputEditor: () => monaco.editor.IStandaloneCodeEditor | null;

    ensureProcessingFeatureAvailable: () => boolean;
    showMessageSuccess: (msg: string) => void;
    showMessageError: (msg: string) => void;

    preprocessJSON: (input: string, options?: { preserveNumberLiterals?: boolean; encodingMode?: boolean }) => PreprocessResult;
    formatJsonResult: (data: unknown, escapeMap: Map<string, string>) => string;
    formatDemoResult: (data: unknown) => string;
    writeOutputJson: (content: string) => void;
    setOutputTypeJson: () => void;
    clearOutputEditor: () => void;
    layoutEditorToContainer: (editor: monaco.editor.IStandaloneCodeEditor) => void;
    updateLineNumberWidth: (editor: monaco.editor.IStandaloneCodeEditor) => void;
    getFormatterOptions?: () => JsonFormatterOptions;
    onDemoSessionStart?: () => void;
    onDemoSessionRestore?: () => void;
    state?: Partial<UseJsonSortSharedState>;
}

/**
 * 管理 JSON 排序（普通排序、字段路径排序）及字段排序演示。
 * 路径建议、读取与执行必须使用同一编辑器/解析器；演示模式可恢复排序参数和编辑器内容。
 */
export const useJsonSort = (ctx: UseJsonSortCtx) => {
    // 字段排序对话框相关状态
    const fieldSortDialogVisible = ctx.state?.fieldSortDialogVisible ?? ref(false);
    const sortRootPath = ctx.state?.sortRootPath ?? ref<string>('');
    const sortFieldName = ctx.state?.sortFieldName ?? ref<string>('');

    // 字段排序演示相关状态
    const isDemoMode = ctx.state?.isDemoMode ?? ref(false);
    const demoGuideVisible = ctx.state?.demoGuideVisible ?? ref(false);
    const currentDemoStepData = ctx.state?.currentDemoStepData ?? ref<SortDemoStep | null>(null);
    const currentDemoStep = ctx.state?.currentDemoStep ?? ref(0);
    let demoGeneration = 0;
    let demoStarting = false;
    let demoResultVisible = false;
    let disposed = false;
    let hasExternalDemoSnapshot = false;
    let savedSortState: { root: string; field: string; order: SortOrder; method: SortMethod } | null = null;
    let cachedSuggestionSnapshot: SuggestionCacheSnapshot | null = null;
    let activeSchemaSampleTask: SortSchemaSampleTask | null = null;
    let schemaSampleToken = 0;
    let activeSortTask: FormatTask | null = null;
    let sortRunToken = 0;

    const editorDemoSession = createEditorDemoSession({
        getInputEditor: ctx.getInputEditor,
        getOutputEditor: ctx.getOutputEditor,
        createModel: (value, language) => monaco.editor.createModel(value, language),
    });

    // 演示 Popover 锚点与定位相关状态
    const demoPopoverAnchor = ctx.state?.demoPopoverAnchor ?? ref<HTMLElement | null>(null);
    const demoPopoverPlacement = ctx.state?.demoPopoverPlacement ?? ref<DemoPopoverPlacement>('right-start');
    const demoHighlightedEl = ref<HTMLElement | null>(null);

    const cancelActiveSchemaSampleTask = () => {
        schemaSampleToken++;
        if (activeSchemaSampleTask) {
            activeSchemaSampleTask.cancel();
            activeSchemaSampleTask = null;
        }
    };

    const clearSuggestionCache = () => {
        cancelActiveSchemaSampleTask();
        cachedSuggestionSnapshot = null;
    };

    const cancelActiveSortTask = () => {
        sortRunToken++;
        if (activeSortTask) {
            activeSortTask.cancel();
            activeSortTask = null;
        }
    };

    const getFieldSortMessages = () => ({
        invalidPath: (path: string) => ctx.settingsTxt.value.msgFieldSortInvalidPath(path),
        invalidField: (field: string) => ctx.settingsTxt.value.msgFieldSortInvalidField(field),
        notSortable: (path: string) => ctx.settingsTxt.value.msgFieldSortPathNotSortable(path),
    });

    const formatFieldSortError = (error: unknown): string => {
        const typed = error as Error & { code?: string; path?: string };
        if (typed?.code === 'field-sort-invalid-path') return ctx.settingsTxt.value.msgFieldSortInvalidPath(typed.path ?? '');
        if (typed?.code === 'field-sort-invalid-field') return ctx.settingsTxt.value.msgFieldSortInvalidField(typed.path ?? '');
        if (typed?.code === 'field-sort-not-sortable') return ctx.settingsTxt.value.msgFieldSortPathNotSortable(typed.path ?? '');
        return getErrorMessage(error);
    };

    const resolveFormatterOptions = (): JsonFormatterOptions =>
        ctx.getFormatterOptions?.() ?? { indentSize: 2, arrayNewLine: true, preserveNumberLiterals: true, encodingMode: false };

    const isEditorSnapshotCurrent = (editor: monaco.editor.IStandaloneCodeEditor | null, model: monaco.editor.ITextModel | null, versionId: number | undefined): boolean => {
        if (!editor || ctx.getInputEditor() !== editor) return false;
        const currentModel = editor.getModel?.() ?? null;
        if (model && currentModel !== model) return false;
        if (currentModel?.isDisposed?.()) return false;
        return currentModel?.getVersionId?.() === versionId;
    };

    const isCancellationError = (error: unknown): boolean =>
        error instanceof Error && (error.name === 'AbortError' || error.message === 'Cancelled');

    watch(fieldSortDialogVisible, (visible) => {
        if (!visible) clearSuggestionCache();
    });

    const resolveDemoAnchor = (selector: string | null): HTMLElement | null => {
        if (typeof window === 'undefined') return null;
        const fallback = '.editor-panel-output';
        const sel = selector || fallback;
        try {
            const el = document.querySelector<HTMLElement>(sel);
            if (el) return el;
        } catch {
            // ignore invalid selector
        }
        return document.querySelector<HTMLElement>('.json-tool-container') || document.body;
    };

    const pickPlacementForEl = (el: HTMLElement): DemoPopoverPlacement => {
        if (typeof window === 'undefined') return 'right-start';
        const rect = el.getBoundingClientRect();
        const POPOVER_WIDTH = 420;
        const POPOVER_HEIGHT_EST = 260;
        const rightSpace = window.innerWidth - rect.right;
        const leftSpace = rect.left;
        if (rightSpace >= POPOVER_WIDTH + 24) return 'right-start';
        if (leftSpace >= POPOVER_WIDTH + 24) return 'left-start';
        const bottomSpace = window.innerHeight - rect.bottom;
        if (bottomSpace >= POPOVER_HEIGHT_EST + 24) return 'bottom-start';
        return 'top-start';
    };

    const applyDemoHighlight = (el: HTMLElement | null) => {
        if (demoHighlightedEl.value && demoHighlightedEl.value !== el) {
            demoHighlightedEl.value.classList.remove('demo-highlight-target');
        }
        if (el) {
            el.classList.add('demo-highlight-target');
            demoHighlightedEl.value = el;
            try {
                el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
            } catch {
                // ignore
            }
        } else {
            demoHighlightedEl.value = null;
        }
    };

    const updateDemoPopoverAnchor = (selector: string | null) => {
        const el = resolveDemoAnchor(selector);
        demoPopoverAnchor.value = el;
        if (el) {
            demoPopoverPlacement.value = pickPlacementForEl(el);
        }
        if (isDemoMode.value) {
            applyDemoHighlight(el);
        }
    };

    // 演示数据与用户数据的行数位数可能相差很大。setValue 后必须同步刷新
    // lineNumbersMinChars，再执行容器布局；只调用 layout() 不会重新计算
    // 已由业务代码显式设置的行号栏最小字符数。
    const refreshEditorAfterDemoContentChange = (editor: monaco.editor.IStandaloneCodeEditor) => {
        ctx.updateLineNumberWidth(editor);
        ctx.layoutEditorToContainer(editor);
    };

    const resolveSuggestionsFromData = (kind: 'root' | 'field', data: unknown, query: string, escapeMap?: ReadonlyMap<string, string>): PathSuggestion[] => {
        const suggestions = kind === 'root'
            ? getRootPathSuggestions(data, query)
            : getFieldPathSuggestions(data, sortRootPath.value, query);
        // Protected escape placeholders are internal and change on each parse.
        // Never offer them as user-editable paths; keep the sort/escape contract intact.
        return escapeMap?.size ? suggestions.filter((item) => !containsEscapeToken(item.value, escapeMap)) : suggestions;
    };

    const getMatchingSuggestionCache = (editor: monaco.editor.IStandaloneCodeEditor, model: monaco.editor.ITextModel | null, versionId: number | undefined, raw: string): SuggestionCacheSnapshot | null => {
        if (!cachedSuggestionSnapshot) return null;
        if (cachedSuggestionSnapshot.editor !== editor || cachedSuggestionSnapshot.model !== model) return null;
        if (versionId !== undefined) {
            return cachedSuggestionSnapshot.versionId === versionId && cachedSuggestionSnapshot.rawLength === raw.length
                ? cachedSuggestionSnapshot
                : null;
        }
        return cachedSuggestionSnapshot.rawFallback === raw ? cachedSuggestionSnapshot : null;
    };

    /** 从当前排序源解析路径建议（弹窗开启期间按版本缓存；超大文件走 Worker 采样）。无效 JSON 返回空建议。 */
    const queryPaths = (kind: 'root' | 'field', query: string, cb: (suggestions: PathSuggestion[]) => void) => {
        const editor = ctx.getInputEditor();
        if (!editor) {
            clearSuggestionCache();
            cb([]);
            return;
        }
        const model = editor.getModel?.() ?? null;
        const versionId = model?.getVersionId?.();
        const raw = editor.getValue() || '';
        if (!raw.trim() || raw.length > JSON_MAX_FILE_SIZE) {
            clearSuggestionCache();
            cb([]);
            return;
        }

        const cached = getMatchingSuggestionCache(editor, model, versionId, raw);
        if (cached) {
            try {
                cb(resolveSuggestionsFromData(kind, cached.data, query, cached.escapeMap));
            } catch {
                cb([]);
            }
            return;
        }

        if (raw.length > SCHEMA_SAMPLE_WORKER_MIN_CHARS && typeof Worker !== 'undefined') {
            cancelActiveSchemaSampleTask();
            const token = schemaSampleToken;
            const task = startSortSchemaSampleTask(raw);
            activeSchemaSampleTask = task;
            void task.promise
                .then((schema) => {
                    if (activeSchemaSampleTask === task) activeSchemaSampleTask = null;
                    if (disposed || token !== schemaSampleToken || !fieldSortDialogVisible.value || !isEditorSnapshotCurrent(editor, model, versionId)) {
                        cb([]);
                        return;
                    }
                    const unwrapped = unwrapSampledSchemaForSort(schema);
                    if (unwrapped === undefined) {
                        cb([]);
                        return;
                    }
                    cachedSuggestionSnapshot = {
                        editor,
                        model,
                        versionId,
                        rawLength: raw.length,
                        rawFallback: versionId === undefined ? raw : null,
                        data: unwrapped,
                    };
                    cb(resolveSuggestionsFromData(kind, unwrapped, query));
                })
                .catch(() => {
                    if (activeSchemaSampleTask === task) activeSchemaSampleTask = null;
                    cb([]);
                });
            return;
        }

        let suggestions: PathSuggestion[] = [];
        try {
            const { data, escapeMap } = ctx.preprocessJSON(raw, { preserveNumberLiterals: true, encodingMode: false });
            if (fieldSortDialogVisible.value) {
                cachedSuggestionSnapshot = {
                    editor,
                    model,
                    versionId,
                    rawLength: raw.length,
                    rawFallback: versionId === undefined ? raw : null,
                    data,
                    escapeMap,
                };
            }
            suggestions = resolveSuggestionsFromData(kind, data, query, escapeMap);
        } catch {
            cachedSuggestionSnapshot = null;
        }
        cb(suggestions);
    };

    const queryRootPaths = (query: string, cb: (suggestions: PathSuggestion[]) => void) => queryPaths('root', query, cb);
    const queryFieldPathsFromScope = (query: string, cb: (suggestions: PathSuggestion[]) => void) => queryPaths('field', query, cb);

    const getTypeLabel = (type: string): string => {
        const typeMap: Record<string, string> = {
            exact: ctx.settingsTxt.value.sortTypeExact,
            'array-wildcard': ctx.settingsTxt.value.sortTypeArrayWildcard,
            'array-index': ctx.settingsTxt.value.sortTypeArrayIndex,
            key: ctx.settingsTxt.value.sortTypeKey,
        };
        return typeMap[type] || type;
    };

    const showFieldSortDemo = () => {
        if (disposed || demoStarting || isDemoMode.value || !ctx.ensureProcessingFeatureAvailable()) return;
        demoStarting = true;
        cancelActiveSortTask();
        fieldSortDialogVisible.value = false;
        savedSortState = {
            root: sortRootPath.value, field: sortFieldName.value,
            order: ctx.sortOrder.value, method: ctx.sortMethod.value,
        };
        try {
            hasExternalDemoSnapshot = true;
            ctx.onDemoSessionStart?.();
            if (!editorDemoSession.begin({ language: 'json' })) {
                endDemoMode();
                ctx.showMessageError(ctx.settingsTxt.value.msgNoAvailableEditor);
                return;
            }
            startDemoMode();
        } catch (error) {
            if (!disposed) {
                endDemoMode();
                ctx.showMessageError(ctx.settingsTxt.value.msgSortFail(getErrorMessage(error)));
            }
        } finally {
            demoStarting = false;
        }
    };

    const startDemoMode = () => {
        if (disposed || !editorDemoSession.active) return;
        isDemoMode.value = true;
        showDemoStep(0);
    };

    // The four foundational usages are independent examples. Selecting one
    // prepares its real input and parameters; one click performs the real sort.
    const showDemoStep = (example: number, completed = false) => {
        if (disposed || !isDemoMode.value || example < 0 || example > 3) return;
        currentDemoStep.value = example;
        demoResultVisible = completed;
        const txt = ctx.settingsTxt.value;
        const examples = [
            {
                text: txt.demoTabArrayId,
                goal: txt.demoArrayIdGoal, reason: txt.demoArrayIdReason, transferHint: txt.demoArrayIdTransferHint,
                root: '', field: 'id', data: DEMO_DATA,
            },
            {
                text: txt.demoTabArrayNested,
                goal: txt.demoArrayEducationGoal, reason: txt.demoArrayEducationReason, transferHint: txt.demoArrayEducationTransferHint,
                root: '[*].education', field: 'graduationYear', data: DEMO_DATA,
            },
            {
                text: txt.demoTabMapId,
                goal: txt.demoMapIdGoal, reason: txt.demoMapIdReason, transferHint: txt.demoMapIdTransferHint,
                root: '', field: 'id', data: DEMO_MAP_DATA,
            },
            {
                text: txt.demoTabMapNested,
                goal: txt.demoMapScoreGoal, reason: txt.demoMapScoreReason, transferHint: txt.demoMapScoreTransferHint,
                root: '', field: 'value.score', data: DEMO_MAP_DATA,
            },
        ];
        const selected = examples[example]!;
        sortRootPath.value = selected.root;
        sortFieldName.value = selected.field;
        const inputEditor = ctx.getInputEditor();
        if (inputEditor) {
            const content = JSON.stringify(selected.data, null, 2);
            if (inputEditor.getValue() !== content) inputEditor.setValue(content);
            refreshEditorAfterDemoContentChange(inputEditor);
        }
        if (completed) {
            const result = applyFieldSortToData(selected.data, selected.root, selected.field, ctx.sortOrder.value, undefined, { clone: true, messages: getFieldSortMessages() });
            const outputEditor = ctx.getOutputEditor();
            if (outputEditor) {
                const content = ctx.formatDemoResult(result);
                if (outputEditor.getValue() !== content) outputEditor.setValue(content);
                refreshEditorAfterDemoContentChange(outputEditor);
            }
        } else {
            ctx.clearOutputEditor();
        }
        currentDemoStepData.value = {
            title: txt.demoExamplesTitle,
            goal: selected.goal,
            reason: selected.reason,
            transferHint: selected.transferHint,
            highlight: completed ? '.editor-panel-output' : '.editor-panel-input',
            examples: examples.map((item, index) => ({ text: item.text, action: () => showDemoStep(index) })),
            completed,
            buttons: [
                { text: txt.demoEnd, action: () => endDemoMode() },
                { text: txt.demoExecuteSort, type: 'primary', action: () => showDemoStep(example, true) },
            ],
        };
        demoGuideVisible.value = true;
        const generation = demoGeneration;
        nextTick(() => {
            if (disposed || !isDemoMode.value || generation !== demoGeneration || currentDemoStep.value !== example || demoResultVisible !== completed) return;
            updateDemoPopoverAnchor(currentDemoStepData.value?.highlight ?? null);
        });
    };

    const endDemoMode = () => {
        ++demoGeneration;
        isDemoMode.value = false;
        demoGuideVisible.value = false;
        currentDemoStepData.value = null;
        demoPopoverAnchor.value = null;
        applyDemoHighlight(null);
        editorDemoSession.restore();
        if (hasExternalDemoSnapshot) {
            hasExternalDemoSnapshot = false;
            ctx.onDemoSessionRestore?.();
        }
        if (savedSortState) {
            sortRootPath.value = savedSortState.root;
            sortFieldName.value = savedSortState.field;
            ctx.sortOrder.value = savedSortState.order;
            ctx.sortMethod.value = savedSortState.method;
            savedSortState = null;
        }
        if (!disposed) {
            for (const editor of [ctx.getInputEditor(), ctx.getOutputEditor()]) {
                if (editor) refreshEditorAfterDemoContentChange(editor);
            }
        }
    };

    const stopDemoTextWatch = watch([ctx.settingsTxt, ctx.sortOrder], () => {
        if (isDemoMode.value) showDemoStep(currentDemoStep.value, demoResultVisible);
    });
    const dispose = () => {
        if (disposed) return;
        disposed = true;
        cancelActiveSortTask();
        clearSuggestionCache();
        stopDemoTextWatch();
        endDemoMode();
    };
    // The workbench lazy-loads this composable after setup; it also calls dispose
    // explicitly. Scope cleanup covers synchronous consumers and test fixtures.
    if (getCurrentScope()) onScopeDispose(dispose);

    /** 执行字段排序并写回预览编辑器。小数据同步直排，中/大数据自动卸载到 Worker。 */
    const executeFieldSort = () => {
        if (!ctx.ensureProcessingFeatureAvailable()) return;
        fieldSortDialogVisible.value = false;

        const sourceEditor = ctx.getInputEditor();
        if (!sourceEditor) {
            ctx.showMessageError(ctx.settingsTxt.value.msgNoAvailableEditor);
            return;
        }

        const model = sourceEditor.getModel?.() ?? null;
        const versionId = model?.getVersionId?.();
        const value = sourceEditor.getValue() || '';
        const rootPathTrim = sortRootPath.value.trim();
        const fieldTrim = sortFieldName.value.trim();
        const order = ctx.sortOrder.value;
        const rootDesc = rootPathTrim ? ctx.settingsTxt.value.fieldSortPathData(rootPathTrim) : ctx.settingsTxt.value.fieldSortRootData;
        const useWorker = value.length >= getRuntimeJsonComplexityThresholds().mediumChars && typeof Worker !== 'undefined';

        if (!useWorker) {
            if (exceedsJsonNestingLimit(value)) {
                ctx.showMessageError(ctx.settingsTxt.value.msgJsonLevelTooDeep);
                return;
            }
            try {
                const result = ctx.preprocessJSON(value, { preserveNumberLiterals: true, encodingMode: false });
                const finalResult = applyFieldSortToData(result.data, rootPathTrim, fieldTrim, order, result.escapeMap, { messages: getFieldSortMessages() });
                const finalOutput = ctx.formatJsonResult(finalResult, result.escapeMap);
                ctx.writeOutputJson(finalOutput);
                ctx.showMessageSuccess(ctx.settingsTxt.value.msgFieldSortSuccess(fieldTrim, rootDesc));
            } catch (error: unknown) {
                ctx.showMessageError(ctx.settingsTxt.value.msgSortFail(formatFieldSortError(error)));
            }
            return;
        }

        cancelActiveSortTask();
        const token = sortRunToken;
        const canApplyResult = () => !disposed && token === sortRunToken && !isDemoMode.value && isEditorSnapshotCurrent(sourceEditor, model, versionId);
        return (async () => {
            try {
                if (await exceedsJsonNestingLimitAsync(value)) {
                    if (canApplyResult()) ctx.showMessageError(ctx.settingsTxt.value.msgJsonLevelTooDeep);
                    return;
                }
                if (!canApplyResult()) return;
                const task = startFieldSortTask(value, resolveFormatterOptions(), rootPathTrim, fieldTrim, order);
                activeSortTask = task;
                const { formatted } = await task.promise;
                if (activeSortTask === task) activeSortTask = null;
                if (!canApplyResult()) return;
                ctx.setOutputTypeJson();
                ctx.writeOutputJson(formatted);
                ctx.showMessageSuccess(ctx.settingsTxt.value.msgFieldSortSuccess(fieldTrim, rootDesc));
            } catch (error: unknown) {
                activeSortTask = null;
                if (isCancellationError(error) || !canApplyResult()) return;
                ctx.showMessageError(ctx.settingsTxt.value.msgSortFail(formatFieldSortError(error)));
            }
        })();
    };

    const applySort = () => {
        if (!ctx.ensureProcessingFeatureAvailable()) return;
        try {
            const inputEditor = ctx.getInputEditor();
            const model = inputEditor?.getModel?.() ?? null;
            const versionId = model?.getVersionId?.();
            const value = inputEditor?.getValue() || '';

            if (!value.trim()) {
                ctx.showMessageError(ctx.settingsTxt.value.msgSortDataRequired);
                return;
            }

            if (ctx.sortMethod.value === 'field') {
                sortRootPath.value = '';
                sortFieldName.value = '';
                fieldSortDialogVisible.value = true;
                return;
            }

            const method = ctx.sortMethod.value;
            const order = ctx.sortOrder.value;
            const useWorker = value.length >= getRuntimeJsonComplexityThresholds().mediumChars && typeof Worker !== 'undefined';

            if (!useWorker) {
                if (exceedsJsonNestingLimit(value)) {
                    ctx.showMessageError(ctx.settingsTxt.value.msgJsonLevelTooDeep);
                    return;
                }
                ctx.setOutputTypeJson();
                const result = ctx.preprocessJSON(value, { preserveNumberLiterals: true, encodingMode: false });
                const sorted = sortJsonObject(result.data, method, order, '', result.escapeMap);
                const outputResult = ctx.formatJsonResult(sorted, result.escapeMap);
                ctx.writeOutputJson(outputResult);
                ctx.showMessageSuccess(ctx.settingsTxt.value.msgSortFormatSuccess(ctx.settingsTxt.value.sortFormatJson));
                return;
            }

            cancelActiveSortTask();
            const token = sortRunToken;
            const canApplyResult = () => !disposed && token === sortRunToken && !isDemoMode.value && isEditorSnapshotCurrent(inputEditor, model, versionId);
            return (async () => {
                try {
                    if (await exceedsJsonNestingLimitAsync(value)) {
                        if (canApplyResult()) ctx.showMessageError(ctx.settingsTxt.value.msgJsonLevelTooDeep);
                        return;
                    }
                    if (!canApplyResult()) return;
                    const task = startSortTask(value, resolveFormatterOptions(), method === 'length' ? 'length' : 'dictionary', order);
                    activeSortTask = task;
                    const { formatted } = await task.promise;
                    if (activeSortTask === task) activeSortTask = null;
                    if (!canApplyResult()) return;
                    ctx.setOutputTypeJson();
                    ctx.writeOutputJson(formatted);
                    ctx.showMessageSuccess(ctx.settingsTxt.value.msgSortFormatSuccess(ctx.settingsTxt.value.sortFormatJson));
                } catch (error: unknown) {
                    activeSortTask = null;
                    if (isCancellationError(error) || !canApplyResult()) return;
                    ctx.showMessageError(ctx.settingsTxt.value.msgSortFail(getErrorMessage(error)));
                }
            })();
        } catch (error: unknown) {
            ctx.showMessageError(ctx.settingsTxt.value.msgSortFail(getErrorMessage(error)));
        }
    };

    return {
        fieldSortDialogVisible,
        sortRootPath,
        sortFieldName,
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
        applySort,
        dispose,
    };
};

export type UseJsonSortReturn = ReturnType<typeof useJsonSort>;
