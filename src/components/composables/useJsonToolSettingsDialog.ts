import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { nextTick, ref, watch, type Ref } from 'vue';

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
    preferredStickyScroll: Ref<boolean>;
    preferredEnableDiagnostics: Ref<boolean>;
    buttonVisibility: Ref<ButtonVisibility>;
    selectedLevel: Ref<number>;
    getInputEditor: () => monaco.editor.IStandaloneCodeEditor | null;
    getOutputEditor: () => monaco.editor.IStandaloneCodeEditor | null;
    isDiffMode: Ref<boolean>;
    updateDiffEditorOptions: (options: monaco.editor.IEditorOptions) => void;
    scheduleDiffEditorLayout: () => void;
    scheduleDiffRecompute: () => void;
    updateEditorLayout: () => void;
    configureJsonSchemaSupport: () => void;
    refreshInputEditorErrors: () => void;
    checkToolBarScroll: () => void;
}

export const useJsonToolSettingsDialog = (ctx: UseJsonToolSettingsDialogCtx) => {
    const settingsDialogVisible = ref(false);
    const settingsCollapseActiveNames = ref<string | number>('');

    const updateWordWrap = () => {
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
        const options = {
            minimap: { enabled: ctx.showMinimap.value },
        };

        ctx.getInputEditor()?.updateOptions(options);
        ctx.getOutputEditor()?.updateOptions(options);
        ctx.updateDiffEditorOptions(options);
    };

    const updateStickyScroll = () => {
        const options = {
            stickyScroll: { enabled: ctx.stickyScroll.value },
        };

        ctx.getInputEditor()?.updateOptions(options);
        ctx.getOutputEditor()?.updateOptions(options);
    };

    const openSettingsDialog = () => {
        settingsDialogVisible.value = true;
        if (ctx.isDiffMode.value && ['settings', 'unescape'].includes(String(settingsCollapseActiveNames.value))) {
            settingsCollapseActiveNames.value = '';
            return;
        }
    };

    watch(ctx.showMinimap, () => {
        updateMinimap();
    });

    watch(ctx.stickyScroll, () => {
        updateStickyScroll();
    });

    watch(ctx.stickyScroll, (value) => {
        ctx.preferredStickyScroll.value = value;
    });

    watch(ctx.enableDiagnostics, () => {
        ctx.configureJsonSchemaSupport();
        ctx.refreshInputEditorErrors();
    });

    watch(ctx.enableDiagnostics, (value) => {
        ctx.preferredEnableDiagnostics.value = value;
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
