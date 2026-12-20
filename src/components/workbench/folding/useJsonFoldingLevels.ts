import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { computed, type Ref } from 'vue';

import { sleep } from '../../../utils/common';
import { captureEditorSnapshot } from '../../../utils/monaco/editorSnapshot';
import { rememberCurrentTransferFolding } from '../../../utils/monaco/editorTransferFolding';

interface JsonFoldingLevelFoldResult {
    firstTargetLevelLine: number | null;
    firstCollapsedLine: number | null;
    targetRegionCount: number;
}

interface UseJsonFoldingLevelsOptions {
    selectedLevel: Ref<number>;
    maxFoldableLevel: Ref<number | null>;
    getOutputEditor: () => monaco.editor.IStandaloneCodeEditor | null;
}

/** 根据最大层级选择默认折叠层级：0 层不折叠，1 层折叠 1，2 层及以上折叠 2。 */
export const getDefaultFoldLevel = (level: number) => {
    if (level >= 2) return 2;
    if (level > 0) return 1;
    return 0;
};

/** 根据新的最大层级同步已选折叠层级：无层级归 0；未选择时取默认层级；超出新上限时收敛到新上限。 */
export const resolveSelectedFoldLevel = (maxLevel: number, currentSelectedLevel: number): number => {
    if (maxLevel <= 0) return 0;
    if (currentSelectedLevel <= 0) return getDefaultFoldLevel(maxLevel);
    return Math.min(currentSelectedLevel, maxLevel);
};

interface FoldingRegionItem {
    startLineNumber: number;
    endLineNumber: number;
    isCollapsed: boolean;
}

interface FoldingRegionsLike {
    readonly length: number;
    getStartLineNumber(index: number): number;
    getEndLineNumber(index: number): number;
    isCollapsed(index: number): boolean;
    toRegion(index: number): FoldingRegionItem;
}

interface FoldingModelLike {
    readonly regions?: FoldingRegionsLike | null;
    toggleCollapseState(regions: FoldingRegionItem[]): void;
}

interface FoldingContributionLike extends monaco.editor.IEditorContribution {
    getFoldingModel?: () => Promise<FoldingModelLike | null>;
}

/** 读取 Monaco 私有 folding contribution 的当前模型；未就绪时返回 null。 */
const getFoldingModelAsync = async (editor: monaco.editor.IStandaloneCodeEditor): Promise<FoldingModelLike | null> => {
    const controller = editor.getContribution?.('editor.contrib.folding') as FoldingContributionLike | null | undefined;
    return controller?.getFoldingModel?.() ?? null;
};

/**
 * 用父区域行区间栈推导每个折叠区域的层级。
 * 前提是 regions 按起始行有序且嵌套/不交叉；层级 1 为最外层。
 */
const forEachFoldingRegionLevel = (regions: FoldingRegionsLike, callback: (index: number, level: number) => void) => {
    const parentStack: number[] = [];

    for (let i = 0; i < regions.length; i++) {
        const startLine = regions.getStartLineNumber(i);
        while (parentStack.length > 0) {
            const parentIdx = parentStack[parentStack.length - 1];
            if (regions.getEndLineNumber(parentIdx) >= startLine) break;
            parentStack.pop();
        }
        const level = parentStack.length + 1;
        parentStack.push(i);
        callback(i, level);
    }
};

/**
 * 提供按折叠区域层级展开/折叠的能力。
 * 层级来自 Monaco folding regions，本 composable 不生成括号范围本身。
 */
export const useJsonFoldingLevels = (options: UseJsonFoldingLevelsOptions) => {
    const isFoldLevelDisabled = (level: number): boolean => {
        return options.maxFoldableLevel.value !== null && options.maxFoldableLevel.value > 0 && level > options.maxFoldableLevel.value;
    };

    const isSelectedFoldLevelDisabled = computed(() => {
        return options.selectedLevel.value > 0 && isFoldLevelDisabled(options.selectedLevel.value);
    });

    const resolveMaxFoldableLevel = async (editor: monaco.editor.IStandaloneCodeEditor | null = options.getOutputEditor()): Promise<number | null> => {
        if (!editor) return null;
        const model = editor.getModel();
        if (!model || model.getLanguageId() !== 'json') return null;
        const modelWithLength = model as monaco.editor.ITextModel & { getValueLength?: () => number; getLineCount?: () => number };
        if (typeof modelWithLength.getValueLength === 'function' && modelWithLength.getValueLength() === 0) return 0;
        if (typeof modelWithLength.getLineCount === 'function' && modelWithLength.getLineCount() <= 1) return 0;
        const isCurrent = captureEditorSnapshot(() => editor);

        for (let attempt = 0; attempt < 4; attempt++) {
            const foldingModel = await getFoldingModelAsync(editor);
            if (!isCurrent() || model.getLanguageId() !== 'json') return null;
            const regions = foldingModel?.regions;
            if (regions && regions.length > 0) {
                let maxLevel = 0;
                forEachFoldingRegionLevel(regions, (_index, level) => {
                    maxLevel = Math.max(maxLevel, level);
                });
                return maxLevel;
            }
            await sleep(150 * (attempt + 1));
            if (!isCurrent() || model.getLanguageId() !== 'json') return null;
        }

        return 0;
    };

    const refreshMaxFoldableLevel = async (language: string = 'json') => {
        const outputEditor = options.getOutputEditor();
        if (!outputEditor || language !== 'json') {
            options.maxFoldableLevel.value = null;
            return;
        }
        options.maxFoldableLevel.value = null;
        const isCurrent = captureEditorSnapshot(options.getOutputEditor);
        const resolvedLevel = await resolveMaxFoldableLevel(outputEditor);
        if (!isCurrent() || outputEditor.getModel()?.getLanguageId() !== language) return;
        options.maxFoldableLevel.value = resolvedLevel;
    };

    /**
     * 按当前 selectedLevel 批量调整折叠状态：低于目标层级的区域展开，
     * 高于等于目标层级的区域折叠；返回首个目标行/首个折叠行和区域数量。
     */
    const foldByIndentation = async (): Promise<JsonFoldingLevelFoldResult> => {
        const outputEditor = options.getOutputEditor();
        if (!outputEditor) return { firstTargetLevelLine: null, firstCollapsedLine: null, targetRegionCount: 0 };

        const model = outputEditor.getModel();
        if (!model) return { firstTargetLevelLine: null, firstCollapsedLine: null, targetRegionCount: 0 };

        const targetLevel = options.selectedLevel.value;
        const isCurrent = captureEditorSnapshot(options.getOutputEditor);
        const foldingModel = await getFoldingModelAsync(outputEditor);
        if (!isCurrent() || options.selectedLevel.value !== targetLevel || !foldingModel) return { firstTargetLevelLine: null, firstCollapsedLine: null, targetRegionCount: 0 };

        const regions = foldingModel.regions;
        if (!regions || regions.length === 0) return { firstTargetLevelLine: null, firstCollapsedLine: null, targetRegionCount: 0 };

        const toToggle: FoldingRegionItem[] = [];
        let firstCollapsedLine: number | null = null;
        let firstTargetLevelLine: number | null = null;
        let targetRegionCount = 0;

        forEachFoldingRegionLevel(regions, (index, level) => {
            const isCollapsed = regions.isCollapsed(index);
            const startLine = regions.getStartLineNumber(index);

            if (level === targetLevel) {
                firstTargetLevelLine = firstTargetLevelLine === null ? startLine : Math.min(firstTargetLevelLine, startLine);
                targetRegionCount++;
            }
            if (level >= targetLevel) {
                if (!isCollapsed) {
                    toToggle.push(regions.toRegion(index));
                    firstCollapsedLine = firstCollapsedLine === null ? startLine : Math.min(firstCollapsedLine, startLine);
                }
            } else if (isCollapsed) {
                toToggle.push(regions.toRegion(index));
            }
        });

        if (toToggle.length > 0) {
            foldingModel.toggleCollapseState(toToggle);
        }

        if (isCurrent()) rememberCurrentTransferFolding(outputEditor, foldingModel);

        return { firstTargetLevelLine, firstCollapsedLine, targetRegionCount };
    };

    return {
        isFoldLevelDisabled,
        isSelectedFoldLevelDisabled,
        resolveMaxFoldableLevel,
        refreshMaxFoldableLevel,
        foldByIndentation,
    };
};
