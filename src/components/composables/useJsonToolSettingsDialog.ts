import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { nextTick, ref, watch, type Ref } from 'vue';

import { BASE_JSON_COMPLEXITY_THRESHOLDS } from '../utils/jsonComplexity';
import { JSON_TOOL_EDITOR_HORIZONTAL_SCROLLBAR_THICKNESS } from '../utils/monaco/editorScrollbar';
import { getJsonToolEditorTypography } from '../utils/monaco/editorTypography';
import { getJsonToolLongLineViewOptions } from '../utils/monaco/editorWordWrap';

import type { ButtonVisibility } from './useToolSettings';

export interface UseJsonToolSettingsDialogCtx {
    wordWrap: Ref<boolean>;
    /** Effective single-line values per editor; optional for older callers. */
    inputWordWrap?: Ref<boolean>;
    outputWordWrap?: Ref<boolean>;
    fontSize: Ref<number>;
    indentSize: Ref<number>;
    arrayNewLine: Ref<boolean>;
    showMinimap: Ref<boolean>;
    stickyScroll: Ref<boolean>;
    enableDiagnostics: Ref<boolean>;
    buttonVisibility: Ref<ButtonVisibility>;
    selectedLevel: Ref<number>;
    getInputEditor: () => monaco.editor.IStandaloneCodeEditor | null;
    getOutputEditor: () => monaco.editor.IStandaloneCodeEditor | null;
    isLargeEditor?: (editor: monaco.editor.IStandaloneCodeEditor | null) => boolean;
    getNestingDepth?: () => number;
    syncEmptyEditorsIndentSize?: () => void;
    isDiffMode: Ref<boolean>;
    updateDiffEditorOptions: (options: monaco.editor.IEditorOptions) => void;
    scheduleDiffEditorLayout: () => void;
    scheduleDiffRecompute: () => void;
    updateEditorLayout: () => void;
    configureJsonSchemaSupport: () => void;
    refreshInputEditorErrors: () => void;
    checkToolBarScroll: () => void;
}

/**
 * 把设置面板的改动同步到普通输入、预览和 Diff 编辑器。
 * 换行按左右各自的临时保护值应用，其余选项统一透传给所有编辑器。
 */
export const useJsonToolSettingsDialog = (ctx: UseJsonToolSettingsDialogCtx) => {
    const settingsDialogVisible = ref(false);
    const settingsCollapseActiveNames = ref<string | number>('');
    let lastAppliedFontSize = ctx.fontSize?.value;
    let lastAppliedWordWrap = ctx.wordWrap?.value;

    /** 分别应用输入、预览和 Diff 的换行策略，并在下一帧重新布局。 */
    const updateWordWrap = () => {
        lastAppliedWordWrap = ctx.wordWrap.value;
        const baseOptions: monaco.editor.IEditorOptions = {
            padding: { bottom: 0 },
            scrollbar: {
                horizontal: 'auto' as const,
                horizontalScrollbarSize: JSON_TOOL_EDITOR_HORIZONTAL_SCROLLBAR_THICKNESS,
                horizontalSliderSize: JSON_TOOL_EDITOR_HORIZONTAL_SCROLLBAR_THICKNESS,
                ignoreHorizontalScrollbarInContentHeight: true,
            },
        };
        const inputOptions = {
            ...baseOptions,
            ...getJsonToolLongLineViewOptions((ctx.inputWordWrap ?? ctx.wordWrap).value),
        };
        const outputOptions = {
            ...baseOptions,
            ...getJsonToolLongLineViewOptions((ctx.outputWordWrap ?? ctx.wordWrap).value),
        };
        const diffOptions = {
            ...baseOptions,
            ...getJsonToolLongLineViewOptions(ctx.wordWrap.value),
        };

        ctx.getInputEditor()?.updateOptions(inputOptions);
        ctx.getOutputEditor()?.updateOptions(outputOptions);
        ctx.updateDiffEditorOptions(diffOptions);

        nextTick(() => {
            ctx.updateEditorLayout();
            ctx.scheduleDiffEditorLayout();
            ctx.scheduleDiffRecompute();
        });
    };

    const updateFontSize = () => {
        lastAppliedFontSize = ctx.fontSize.value;
        const options = getJsonToolEditorTypography(ctx.fontSize.value);

        ctx.getInputEditor()?.updateOptions(options);
        ctx.getOutputEditor()?.updateOptions(options);
        ctx.updateDiffEditorOptions(options);

        nextTick(() => {
            ctx.updateEditorLayout();
            ctx.scheduleDiffEditorLayout();
            ctx.scheduleDiffRecompute();
        });
    };

    const updateMinimap = () => {
        const isLarge = ctx.isLargeEditor ?? (() => false);
        const inputEditor = ctx.getInputEditor();
        const outputEditor = ctx.getOutputEditor();
        inputEditor?.updateOptions({ minimap: { enabled: !isLarge(inputEditor) && ctx.showMinimap.value } });
        outputEditor?.updateOptions({ minimap: { enabled: !isLarge(outputEditor) && ctx.showMinimap.value } });
    };

    const updateStickyScroll = () => {
        const isLarge = ctx.isLargeEditor ?? (() => false);
        const depth = ctx.getNestingDepth?.() ?? 0;
        const inputEditor = ctx.getInputEditor();
        const outputEditor = ctx.getOutputEditor();
        const shouldDisable = (editor: monaco.editor.IStandaloneCodeEditor | null) =>
            isLarge(editor) || (editor?.getModel?.()?.getLanguageId?.() === 'json' && depth >= BASE_JSON_COMPLEXITY_THRESHOLDS.largeDepth);
        inputEditor?.updateOptions({ stickyScroll: { enabled: !shouldDisable(inputEditor) && ctx.stickyScroll.value } });
        outputEditor?.updateOptions({ stickyScroll: { enabled: !shouldDisable(outputEditor) && ctx.stickyScroll.value } });
    };

    /** 打开设置；从 Diff 进入时收起不适用于 Diff 的展开项。 */
    const openSettingsDialog = () => {
        settingsDialogVisible.value = true;
        if (ctx.isDiffMode.value && ['settings', 'unescape'].includes(String(settingsCollapseActiveNames.value))) {
            settingsCollapseActiveNames.value = '';
            return;
        }
    };

    if (ctx.fontSize) {
        watch(ctx.fontSize, (next) => {
            if (next !== lastAppliedFontSize) updateFontSize();
        });
    }

    if (ctx.wordWrap) {
        watch(ctx.wordWrap, (next) => {
            if (next !== lastAppliedWordWrap) updateWordWrap();
        });
    }

    watch(ctx.showMinimap, () => {
        updateMinimap();
    });

    watch(ctx.stickyScroll, () => {
        updateStickyScroll();
    });

    watch(ctx.enableDiagnostics, () => {
        ctx.configureJsonSchemaSupport();
        ctx.refreshInputEditorErrors();
    });

    watch(ctx.indentSize, () => {
        ctx.syncEmptyEditorsIndentSize?.();
    });

    watch([ctx.indentSize, ctx.arrayNewLine], () => {
        if (!ctx.getInputEditor()?.getValue()?.trim()) {
            ctx.selectedLevel.value = 0;
            return;
        }
    });

    watch(
        () => ctx.buttonVisibility.value.format,
        (newVal) => {
            if (!newVal) {
                ctx.buttonVisibility.value.format = true;
            }
        },
        { immediate: true },
    );

    watch(
        () => ctx.buttonVisibility.value.collapse,
        (newVal) => {
            if (!newVal) {
                ctx.buttonVisibility.value.collapse = true;
            }
        },
        { immediate: true },
    );


    watch(
        () => ctx.buttonVisibility.value,
        () => {
            ctx.checkToolBarScroll();
        },
        { deep: true },
    );

    return {
        settingsDialogVisible,
        settingsCollapseActiveNames,
        updateWordWrap,
        updateFontSize,
        updateMinimap,
        updateStickyScroll,
        openSettingsDialog,
    };
};
