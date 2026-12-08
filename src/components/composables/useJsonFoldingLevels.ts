import { computed, type Ref } from 'vue';
import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { sleep } from '../utils/common';
import { captureEditorSnapshot } from '../utils/monaco/editorSnapshot';
import { rememberCurrentTransferFolding } from '../utils/monaco/editorTransferFolding';

export interface JsonFoldingLevelFoldResult {
    firstTargetLevelLine: number | null;
    firstCollapsedLine: number | null;
    targetRegionCount: number;
}

interface UseJsonFoldingLevelsOptions {
    selectedLevel: Ref<number>;
    maxFoldableLevel: Ref<number | null>;
    getOutputEditor: () => monaco.editor.IStandaloneCodeEditor | null;
}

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

export const getFoldingModelAsync = async (editor: monaco.editor.IStandaloneCodeEditor): Promise<any> => {
    const controller = (editor as any).getContribution?.('editor.contrib.folding');
    return controller?.getFoldingModel?.() ?? null;
};

const forEachFoldingRegionLevel = (regions: any, callback: (index: number, level: number) => void) => {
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

const getMaxFoldingRegionLevel = (regions: any) => {
    let maxComputedLevel = 0;
    forEachFoldingRegionLevel(regions, (_index, level) => {
        maxComputedLevel = Math.max(maxComputedLevel, level);
    });

    return maxComputedLevel;
};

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
        if (typeof (model as any).getValueLength === 'function' && (model as any).getValueLength() === 0) return 0;
        const isCurrent = captureEditorSnapshot(() => editor);

        for (let attempt = 0; attempt < 4; attempt++) {
            const foldingModel = await getFoldingModelAsync(editor);
            if (!isCurrent() || model.getLanguageId() !== 'json') return null;
            const regions = foldingModel?.regions;
            if (regions && regions.length > 0) {
                return getMaxFoldingRegionLevel(regions);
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

        const toExpand: any[] = [];
        const toCollapse: any[] = [];
        let firstCollapsedLine: number | null = null;
        let firstTargetLevelLine: number | null = null;
        let targetRegionCount = 0;

        forEachFoldingRegionLevel(regions, (index, level) => {
            const region = regions.toRegion(index);
            const isCollapsed = regions.isCollapsed(index);
            const startLine = regions.getStartLineNumber(index);

            if (level === targetLevel) {
                firstTargetLevelLine = firstTargetLevelLine === null ? startLine : Math.min(firstTargetLevelLine, startLine);
                targetRegionCount++;
            }
            if (level >= targetLevel) {
                if (!isCollapsed) {
                    toCollapse.push(region);
                    firstCollapsedLine = firstCollapsedLine === null ? startLine : Math.min(firstCollapsedLine, startLine);
                }
            } else if (isCollapsed) {
                toExpand.push(region);
            }
        });

        if (toExpand.length > 0) {
            foldingModel.toggleCollapseState(toExpand);
        }
        if (toCollapse.length > 0) {
            foldingModel.toggleCollapseState(toCollapse);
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
