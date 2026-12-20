import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

import { getErrorName } from '../../../utils/common';
import type { DiffLineChange } from '../../../utils/diff/diffEngine';
import { buildDiffViewZoneSpecs, getDiffChangeTop, replaceDiffViewZones } from '../../../utils/diff/diffMonaco';
import { getDiffNavigationScrollTop, type DiffNavigationBounds } from '../../../utils/diff/diffNavigation';
import { computeLargeDiffSyncedScrollTop } from '../../../utils/diff/diffScroll';
import { getUnalignedSyncButtonTop } from '../../../utils/diff/diffSyncActions';
import { collectVisibleSyncButtonIndices } from '../../../utils/diff/diffViewport';
import type { createDiffWorkerController } from '../../../utils/diff/diffWorkerClient';
import { getRuntimeJsonComplexityThresholds } from '../../../utils/jsonComplexity';
import { JSON_TOOL_EDITOR_HORIZONTAL_SCROLLBAR_THICKNESS, JSON_TOOL_EDITOR_SCROLLBAR_THICKNESS } from '../../../utils/monaco/editorScrollbar';
import { getJsonToolEditorTypography } from '../../../utils/monaco/editorTypography';
import { getJsonToolLongLineViewOptions } from '../../../utils/monaco/editorWordWrap';
import { getModelDisplayIndentSize } from '../../../utils/monaco/modelIndentSize';
import { monacoApi } from '../../../utils/monaco/monacoRuntime';
import { getJsonToolThemeForLanguage, type JsonToolThemeMode } from '../../../utils/monaco/monacoThemes';

type DiffEngineModule = Pick<typeof import('../../../utils/diff/diffEngine'), 'computeLineDiff' | 'computeInlineDiff' | 'refineRepairLineChanges'>;

interface RepairComparisonChanges {
    changes: DiffLineChange[];
    navigationChanges: DiffLineChange[];
}

export interface DiffSyncButton {
    top: number;
    changeIndex: number;
}

let diffEnginePromise: Promise<DiffEngineModule> | null = null;
let loadedDiffEngine: DiffEngineModule | null = null;

export const getLoadedComputeInlineDiff = () => loadedDiffEngine?.computeInlineDiff ?? null;

export const loadDiffEngine = (): Promise<DiffEngineModule> => {
    if (loadedDiffEngine) return Promise.resolve(loadedDiffEngine);
    if (!diffEnginePromise) {
        diffEnginePromise = import('../../../utils/diff/diffEngine')
            .then(({ computeLineDiff, computeInlineDiff, refineRepairLineChanges }) => {
                loadedDiffEngine = { computeLineDiff, computeInlineDiff, refineRepairLineChanges };
                return loadedDiffEngine;
            })
            .catch(error => { diffEnginePromise = null; throw error; });
    }
    return diffEnginePromise;
};

interface ComputeDiffComparisonChangesParams {
    diffWorker: ReturnType<typeof createDiffWorkerController>;
    leftModel: monaco.editor.ITextModel;
    rightModel: monaco.editor.ITextModel;
    isExact: boolean;
    totalChars: number;
}

export const computeDiffComparisonChanges = async (params: ComputeDiffComparisonChangesParams): Promise<RepairComparisonChanges> => {
    const { diffWorker, leftModel, rightModel, isExact, totalChars } = params;
    const computeFallback = async (): Promise<RepairComparisonChanges> => {
        const diffEngine = await loadDiffEngine();
        const leftLines = leftModel.getLinesContent();
        const rightLines = rightModel.getLinesContent();
        const navigationChanges = diffEngine.computeLineDiff(leftLines, rightLines, { exact: isExact });
        const changes = isExact ? diffEngine.refineRepairLineChanges(leftLines, rightLines, navigationChanges) : navigationChanges;
        return { changes, navigationChanges };
    };

    if (typeof Worker !== 'undefined') {
        const comparePromise = diffWorker.compare(
            () => leftModel.getValue(),
            () => rightModel.getValue(),
            { exact: isExact, totalCharsHint: totalChars },
        );
        try {
            return await comparePromise;
        } catch (workerError) {
            if (getErrorName(workerError) !== 'DiffWorkerInitError') throw workerError;
            return computeFallback();
        }
    }

    return computeFallback();
};

export const updateDiffModelDisplayOptions = (model: monaco.editor.ITextModel, displayIndentSize: number) => {
    model.updateOptions({
        tabSize: displayIndentSize,
        indentSize: displayIndentSize,
        insertSpaces: true,
    });
};

const isBothEditorsNoWrap = (leftEditor: monaco.editor.IStandaloneCodeEditor, rightEditor: monaco.editor.IStandaloneCodeEditor): boolean => {
    const wordWrapOpt = monacoApi.editor?.EditorOption?.wordWrap;
    if (wordWrapOpt === undefined) return false;
    if (typeof leftEditor.getOption !== 'function' || typeof rightEditor.getOption !== 'function') return false;
    return leftEditor.getOption(wordWrapOpt) === 'off' && rightEditor.getOption(wordWrapOpt) === 'off';
};

interface RebuildAlignedDiffViewZonesParams {
    leftEditor: monaco.editor.IStandaloneCodeEditor | null;
    rightEditor: monaco.editor.IStandaloneCodeEditor | null;
    leftZoneIds: string[];
    rightZoneIds: string[];
    changes: DiffLineChange[];
    largeDiff: boolean;
}

export const rebuildAlignedDiffViewZones = (params: RebuildAlignedDiffViewZonesParams): { leftZoneIds: string[]; rightZoneIds: string[] } => {
    const { leftEditor, rightEditor, changes, largeDiff } = params;
    let { leftZoneIds, rightZoneIds } = params;
    // 当普通 Diff 或修复 Diff 存在大量变更时，避免创建数千个 DOM view zone。
    if (largeDiff) {
        return {
            leftZoneIds: replaceDiffViewZones(leftEditor, leftZoneIds, []),
            rightZoneIds: replaceDiffViewZones(rightEditor, rightZoneIds, []),
        };
    }
    if (!leftEditor || !rightEditor) {
        return { leftZoneIds: [], rightZoneIds: [] };
    }
    const canReplaceDirectly = isBothEditorsNoWrap(leftEditor, rightEditor)
        || (leftZoneIds.length === 0 && rightZoneIds.length === 0);
    if (!canReplaceDirectly) {
        leftZoneIds = replaceDiffViewZones(leftEditor, leftZoneIds, [], { skipRender: true });
        rightZoneIds = replaceDiffViewZones(rightEditor, rightZoneIds, [], { skipRender: true });
    }
    const { leftSpecs, rightSpecs } = buildDiffViewZoneSpecs(leftEditor, rightEditor, changes);
    return {
        leftZoneIds: replaceDiffViewZones(leftEditor, leftZoneIds, leftSpecs),
        rightZoneIds: replaceDiffViewZones(rightEditor, rightZoneIds, rightSpecs),
    };
};

export const getModelLengthEstimate = (model: monaco.editor.ITextModel | null): number => {
    if (!model) return 0;
    if (typeof model.getValueLength === 'function') return model.getValueLength();
    return (model.getLineCount?.() ?? 0) * 80;
};

interface DiffEditorOptionSyncerParams {
    getBuiltinIndentFallback?: () => number;
    detectIndentSize: (content: string) => number;
}

export const createDiffEditorOptionSyncers = (params: DiffEditorOptionSyncerParams) => {
    const { getBuiltinIndentFallback, detectIndentSize } = params;
    const diffLargeOptionsState = new WeakMap<monaco.editor.IStandaloneCodeEditor, boolean>();
    const lastAppliedTabSize = new WeakMap<monaco.editor.IStandaloneCodeEditor, number>();
    const lastAppliedTabModel = new WeakMap<monaco.editor.IStandaloneCodeEditor, monaco.editor.ITextModel>();

    const syncDiffEditorLargeFileOptions = (editor: monaco.editor.IStandaloneCodeEditor | null) => {
        if (!editor) return;
        const model = editor.getModel();
        const thresholds = getRuntimeJsonComplexityThresholds();
        const lineCount = model?.getLineCount() ?? 1;
        const charLength = getModelLengthEstimate(model ?? null);
        const isLarge = lineCount > thresholds.hugeLines || charLength > thresholds.hugeChars;
        const wasLarge = diffLargeOptionsState.get(editor) ?? false;
        if (isLarge === wasLarge) return;
        diffLargeOptionsState.set(editor, isLarge);
        editor.updateOptions({
            smoothScrolling: !isLarge,
            maxTokenizationLineLength: isLarge ? 200000 : 20000000,
            selectionHighlight: !isLarge,
            occurrencesHighlight: isLarge ? 'off' : 'singleFile',
            matchBrackets: isLarge ? 'near' : 'always',
            bracketPairColorization: { enabled: !isLarge },
            guides: {
                indentation: !isLarge,
                bracketPairs: !isLarge,
                highlightActiveIndentation: !isLarge,
            },
            unicodeHighlight: {
                ambiguousCharacters: !isLarge,
                invisibleCharacters: !isLarge,
                nonBasicASCII: false,
            },
        });
    };

    const updateDiffEditorTabSize = (editor: monaco.editor.IStandaloneCodeEditor, changedModel?: monaco.editor.ITextModel, change?: monaco.editor.IModelContentChangedEvent) => {
        const model = editor.getModel();
        const detected = getBuiltinIndentFallback
            ? getModelDisplayIndentSize(model, 'json', getBuiltinIndentFallback(), model === changedModel ? change : undefined)
            : detectIndentSize((changedModel ?? model)?.getValue() ?? '');
        if (lastAppliedTabSize.get(editor) === detected && lastAppliedTabModel.get(editor) === (model ?? undefined)) {
            return;
        }
        lastAppliedTabSize.set(editor, detected);
        if (model) {
            lastAppliedTabModel.set(editor, model);
            updateDiffModelDisplayOptions(model, detected);
        }
        editor.updateOptions({ tabSize: detected, indentSize: detected } as monaco.editor.IEditorOptions);
    };

    return {
        syncDiffEditorLargeFileOptions,
        updateDiffEditorTabSize,
    };
};

interface ComputeVisibleDiffSyncButtonsParams {
    leftEditor: monaco.editor.IStandaloneCodeEditor;
    rightEditor: monaco.editor.IStandaloneCodeEditor;
    changes: DiffLineChange[];
    largeDiff: boolean;
}

export const computeVisibleDiffSyncButtons = (params: ComputeVisibleDiffSyncButtonsParams): DiffSyncButton[] => {
    const { leftEditor, rightEditor, changes, largeDiff } = params;
    const rightVisibleRanges = rightEditor.getVisibleRanges();
    const leftVisibleRanges = largeDiff ? [] : leftEditor.getVisibleRanges();
    if (!rightVisibleRanges.length && !leftVisibleRanges.length) {
        return [];
    }
    const rightStart = rightVisibleRanges.length ? rightVisibleRanges[0].startLineNumber : 1;
    const rightEnd = rightVisibleRanges.length ? rightVisibleRanges[rightVisibleRanges.length - 1].endLineNumber : 0;
    const leftStart = leftVisibleRanges.length ? leftVisibleRanges[0].startLineNumber : undefined;
    const leftEnd = leftVisibleRanges.length ? leftVisibleRanges[leftVisibleRanges.length - 1].endLineNumber : undefined;
    const candidateIndices = collectVisibleSyncButtonIndices(changes, rightStart, rightEnd, leftStart, leftEnd);
    const scrollTop = rightEditor.getScrollTop();
    const viewportHeight = rightEditor.getLayoutInfo().height;
    const buttons: DiffSyncButton[] = [];

    for (const index of candidateIndices) {
        const change = changes[index];
        const buttonTop = largeDiff
            ? getUnalignedSyncButtonTop(rightEditor, change, scrollTop)
            : getDiffChangeTop(leftEditor, rightEditor, change) - scrollTop;
        if (buttonTop < -30 || buttonTop > viewportHeight + 30) continue;
        buttons.push({ top: buttonTop, changeIndex: index });
    }
    return buttons;
};

interface RevealDiffChangeParams {
    leftEditor: monaco.editor.IStandaloneCodeEditor;
    rightEditor: monaco.editor.IStandaloneCodeEditor;
    bounds: { left: DiffNavigationBounds | null; right: DiffNavigationBounds | null };
    largeDiff: boolean;
    centerTallBlock: boolean;
    withSyncLock: (callback: () => void) => void;
}

export const revealDiffChangeInViewports = (params: RevealDiffChangeParams): boolean => {
    const { leftEditor, rightEditor, bounds, largeDiff, centerTallBlock, withSyncLock } = params;
    if (largeDiff) {
        withSyncLock(() => {
            for (const [editor, target] of [[leftEditor, bounds.left], [rightEditor, bounds.right]] as const) {
                if (!target) continue;
                const layout = editor.getLayoutInfo();
                const scrollTop = getDiffNavigationScrollTop(
                    target,
                    editor.getScrollTop(),
                    layout.height - layout.horizontalScrollbarHeight,
                    editor.getOption(monacoApi.editor.EditorOption.lineHeight),
                    { centerTallBlock },
                );
                if (scrollTop !== null) editor.setScrollTop(scrollTop);
            }
        });
        return true;
    }

    if (!bounds.right) return false;
    const layout = rightEditor.getLayoutInfo();
    const viewportHeight = layout.height - layout.horizontalScrollbarHeight;
    const rightLineHeight = rightEditor.getOption(monacoApi.editor.EditorOption.lineHeight);
    const targetScrollTop = getDiffNavigationScrollTop(bounds.right, rightEditor.getScrollTop(), viewportHeight, rightLineHeight, { centerTallBlock });

    withSyncLock(() => {
        if (targetScrollTop !== null) {
            leftEditor.setScrollTop(targetScrollTop);
            rightEditor.setScrollTop(targetScrollTop);
        }
    });
    return true;
};

interface BuildDiffEditorBaseOptionsParams {
    initialIndentSize: number;
    themeMode: JsonToolThemeMode;
    exactComparison: boolean;
    fontSize: number;
    wordWrap: boolean;
}

export const buildDiffEditorBaseOptions = (params: BuildDiffEditorBaseOptionsParams): monaco.editor.IStandaloneEditorConstructionOptions => {
    const { initialIndentSize, themeMode, exactComparison, fontSize, wordWrap } = params;
    return {
        language: 'json',
        theme: getJsonToolThemeForLanguage('json', themeMode),
        folding: false,
        readOnly: exactComparison,
        domReadOnly: exactComparison,
        minimap: { enabled: false },
        lineNumbers: 'on',
        lineNumbersMinChars: 2,
        roundedSelection: true,
        scrollBeyondLastLine: false,
        smoothScrolling: true,
        padding: { bottom: 0 },
        scrollbar: {
            horizontal: 'auto',
            verticalScrollbarSize: JSON_TOOL_EDITOR_SCROLLBAR_THICKNESS,
            horizontalScrollbarSize: JSON_TOOL_EDITOR_HORIZONTAL_SCROLLBAR_THICKNESS,
            verticalSliderSize: JSON_TOOL_EDITOR_SCROLLBAR_THICKNESS,
            horizontalSliderSize: JSON_TOOL_EDITOR_HORIZONTAL_SCROLLBAR_THICKNESS,
            ignoreHorizontalScrollbarInContentHeight: true,
            useShadows: false,
        },
        ...getJsonToolEditorTypography(fontSize),
        tabSize: initialIndentSize,
        // 注意：设置对话框里的 switch 做了值反转（active=false, inactive=true），
        // 所以 wordWrap === true 代表“用户要不换行”，与普通模式保持同一语义约定。
        ...getJsonToolLongLineViewOptions(wordWrap),
        unicodeHighlight: {
            ambiguousCharacters: true,
            invisibleCharacters: true,
            nonBasicASCII: false,
        },
        stickyScroll: { enabled: false },
        links: false,
        automaticLayout: false,
        renderLineHighlight: 'all',
        renderLineHighlightOnlyWhenFocus: true,
        // 与普通模式保持一致：禁用查找框打开时顶部预留的空行。
        find: {
            addExtraSpaceOnTop: false,
            autoFindInSelection: 'multiline' as const,
            seedSearchStringFromSelection: 'always' as const,
        },
        guides: {
            indentation: true,
            bracketPairs: true,
            highlightActiveIndentation: true,
        },
        bracketPairColorization: {
            enabled: true,
        },
    };
};

interface SyncOneSideDiffScrollParams {
    sourceEditor: monaco.editor.IStandaloneCodeEditor;
    targetEditor: monaco.editor.IStandaloneCodeEditor | null;
    event: monaco.IScrollEvent;
    changes: DiffLineChange[];
    fromSide: 'left' | 'right';
    largeDiff: boolean;
    isSyncingScroll: boolean;
    withSyncLock: (callback: () => void) => void;
}

export const syncOneSideDiffScroll = (params: SyncOneSideDiffScrollParams) => {
    const { sourceEditor, targetEditor, event, changes, fromSide, largeDiff, isSyncingScroll, withSyncLock } = params;
    const syncTop = event.scrollTopChanged !== false;
    const syncLeft = event.scrollLeftChanged !== false;
    if ((!syncTop && !syncLeft) || isSyncingScroll || !targetEditor) return;

    withSyncLock(() => {
        if (largeDiff) {
            if (syncTop) {
                const nextTop = computeLargeDiffSyncedScrollTop(sourceEditor, targetEditor, event, changes, fromSide);
                if (nextTop !== null && targetEditor.getScrollTop() !== nextTop) {
                    targetEditor.setScrollTop(nextTop);
                }
            }
            if (syncLeft && targetEditor.getScrollLeft() !== event.scrollLeft) {
                targetEditor.setScrollLeft(event.scrollLeft);
            }
        } else {
            if (syncTop) targetEditor.setScrollTop(event.scrollTop);
            if (syncLeft) targetEditor.setScrollLeft(event.scrollLeft);
        }
    });
};
