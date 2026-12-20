import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { nextTick, onBeforeUnmount, type Ref } from 'vue';

import { detectInputLanguage, type EditorContentLanguage } from '../../../utils/common';
import { detachFormControlsForUnmount } from '../../../utils/dom/detachFormControls';
import type { JsonToolOutputType } from '../../../utils/jsonToolLocaleTransition';
import type { WorkbenchRuntimeState } from '../context';
import type { UseDiffModeReturn } from '../diff/useDiffMode';

interface InitialNormalSideState {
    text: string;
    viewState?: monaco.editor.ICodeEditorViewState | null;
}

interface InitialNormalEditorsState {
    input: InitialNormalSideState;
    output: InitialNormalSideState;
}

interface UseNormalEditorsLifecycleDeps {
    runtime: WorkbenchRuntimeState;
    diffMode: Pick<UseDiffModeReturn, 'isDiffMode' | 'clearInputSendToDiffContextKeys'>;
    isTabPageClosing: Ref<boolean>;
    outputType: Ref<JsonToolOutputType>;
    editorsInitialized: Ref<boolean>;
    inputEditorErrors: Ref<monaco.editor.IMarker[]>;
    currentErrorIndex: Ref<number>;
    inputEditorStatus: Ref<string>;
    outputEditorStatus: Ref<string>;
    outputHasContent: Ref<boolean>;
    inputEditorContainer: Ref<HTMLElement | null>;
    outputEditorContainer: Ref<HTMLElement | null>;
    inputEditorDisposables: monaco.IDisposable[];
    outputEditorDisposables: monaco.IDisposable[];
    syncScrollDisposables: monaco.IDisposable[];
    initialNormalState?: InitialNormalEditorsState;
    repair: { cancel: () => void };
    disconnectNormalObservers: () => void;
    cancelPendingLevelAnalysis: () => void;
    disposeDiagnostics: () => void;
    clearTrackedEditorTimers: () => void;
    clearOutputFoldingInfo: () => void;
    clearLastFocusedEditor: (editor?: monaco.editor.ICodeEditor | null) => void;
    resetLongLineGuardSide: (side: 'input' | 'output') => void;
    disposeAll: (disposables: monaco.IDisposable[]) => void;
    disposeTextModel: (model: monaco.editor.ITextModel | null | undefined) => void;
    createInputEditor: () => void;
    createOutputEditor: () => void;
    configureInputEditor: () => void;
    configureOutputEditor: () => void;
    setInputEditorValue: (content: string, language?: EditorContentLanguage) => boolean;
    setOutputEditorValue: (content: string, language?: string, enableLargeFileFolding?: boolean, customIndentSize?: number) => boolean;
    initializeEditorLayout: () => void;
    setupResizeObservers: () => void;
    refreshInputEditorErrors: () => void;
    onAfterNormalEditorsRestored?: () => void;
    runWithoutSyncScroll?: (callback: () => void) => void;
    updateLineNumberWidth: (editor: monaco.editor.IStandaloneCodeEditor) => void;
    layoutEditorToContainer: (editor: monaco.editor.IStandaloneCodeEditor | null) => void;
    refreshEditorStatus: (editor: monaco.editor.IStandaloneCodeEditor | null, statusRef: { value: string }) => void;
}

/**
 * 普通模式左右编辑器的快照暂存、销毁与从 Diff 模式切回时的竞态安全恢复。
 */
export function useNormalEditorsLifecycle(deps: UseNormalEditorsLifecycleDeps) {
    const {
        runtime,
        diffMode,
        isTabPageClosing,
        outputType,
        editorsInitialized,
        inputEditorErrors,
        currentErrorIndex,
        inputEditorStatus,
        outputEditorStatus,
        outputHasContent,
        inputEditorContainer,
        outputEditorContainer,
        inputEditorDisposables,
        outputEditorDisposables,
        syncScrollDisposables,
        initialNormalState,
        repair,
    } = deps;

    let normalModeInputSnapshot = initialNormalState?.input.text ?? '';
    let normalModeOutputSnapshot = initialNormalState?.output.text ?? '';
    let normalModeInputViewState: monaco.editor.ICodeEditorViewState | null = initialNormalState?.input.viewState ?? null;
    let normalModeOutputViewState: monaco.editor.ICodeEditorViewState | null = initialNormalState?.output.viewState ?? null;
    let normalEditorRestoreGeneration = 0;

    onBeforeUnmount(() => {
        runtime.normalEditorsDisposed = true;
        normalEditorRestoreGeneration++;
    });

    const getOutputEditorLanguage = () => {
        switch (outputType.value) {
            case 'yaml':
                return 'yaml';
            case 'toml':
                return 'toml';
            case 'xml':
                return 'xml';
            case 'go':
                return 'go';
            case 'typescript':
                return 'typescript';
            case 'java':
                return 'java';
            case 'python':
                return 'python';
            case 'cpp':
                return 'cpp';
            case 'text':
                return 'plaintext';
            default:
                return 'json';
        }
    };

    const disposeOutputEditorWithModel = () => {
        if (!runtime.outputEditor) return;

        const editor = runtime.outputEditor;
        const domNode = typeof editor.getContainerDomNode === 'function' ? editor.getContainerDomNode() : null;
        deps.clearOutputFoldingInfo();
        deps.clearLastFocusedEditor(editor);
        deps.resetLongLineGuardSide('output');
        deps.disposeAll(syncScrollDisposables);
        deps.disposeAll(outputEditorDisposables);
        const model = editor.getModel();
        editor.dispose();
        deps.disposeTextModel(model);
        detachFormControlsForUnmount(domNode, { clearRoot: true });
        runtime.outputEditor = null;
    };

    const disposeInputEditorWithModel = () => {
        if (!runtime.inputEditor) return;

        const editor = runtime.inputEditor;
        const domNode = typeof editor.getContainerDomNode === 'function' ? editor.getContainerDomNode() : null;
        deps.clearLastFocusedEditor(editor);
        deps.resetLongLineGuardSide('input');
        deps.disposeAll(syncScrollDisposables);
        deps.disposeAll(inputEditorDisposables);
        const model = editor.getModel();
        editor.dispose();
        deps.disposeTextModel(model);
        detachFormControlsForUnmount(domNode, { clearRoot: true });
        runtime.inputEditor = null;
    };

    const cacheNormalEditorsState = () => {
        repair.cancel();
        // 可选语言包加载期间，快照是文本的唯一持有者；缺失编辑器实例时不得将既有草稿覆盖为空。
        if (runtime.inputEditor) {
            normalModeInputSnapshot = runtime.inputEditor.getValue();
            normalModeInputViewState = runtime.inputEditor.saveViewState();
        }
        if (runtime.outputEditor) {
            normalModeOutputSnapshot = runtime.outputEditor.getValue();
            normalModeOutputViewState = runtime.outputEditor.saveViewState();
        }
    };

    const destroyNormalEditors = () => {
        normalEditorRestoreGeneration++;
        deps.cancelPendingLevelAnalysis();
        deps.disconnectNormalObservers();
        deps.disposeDiagnostics();
        if (runtime.inputEditor) {
            diffMode.clearInputSendToDiffContextKeys();
            disposeInputEditorWithModel();
        }
        if (runtime.outputEditor) {
            disposeOutputEditorWithModel();
        }
        deps.clearTrackedEditorTimers();
        editorsInitialized.value = false;
        inputEditorErrors.value = [];
        currentErrorIndex.value = -1;
        inputEditorStatus.value = '';
        outputEditorStatus.value = '';
        outputHasContent.value = false;
    };

    const restoreNormalEditors = async () => {
        const generation = ++normalEditorRestoreGeneration;
        const isCurrent = () => generation === normalEditorRestoreGeneration
            && !runtime.normalEditorsDisposed && !isTabPageClosing.value && !diffMode.isDiffMode.value;
        if (!isCurrent() || runtime.inputEditor || runtime.outputEditor) return;
        // Vue 挂载容器后立即恢复文本；model 语言设置器会通过各自的过期守卫独立加载可选语法高亮。
        await nextTick();
        if (!isCurrent() || runtime.inputEditor || runtime.outputEditor || !inputEditorContainer.value || !outputEditorContainer.value) return;

        deps.createInputEditor();
        deps.createOutputEditor();
        deps.configureInputEditor();
        deps.configureOutputEditor();

        const inputSnapshot = normalModeInputSnapshot;
        const outputSnapshot = normalModeOutputSnapshot;
        const inputViewState = normalModeInputViewState;
        const outputViewState = normalModeOutputViewState;
        normalModeInputSnapshot = '';
        normalModeOutputSnapshot = '';
        normalModeInputViewState = null;
        normalModeOutputViewState = null;

        if (runtime.inputEditor) {
            deps.setInputEditorValue(inputSnapshot, detectInputLanguage(inputSnapshot));
        }
        if (runtime.outputEditor) {
            deps.setOutputEditorValue(
                outputSnapshot,
                getOutputEditorLanguage(),
                outputType.value === 'json',
                outputType.value === 'go' || outputType.value === 'java' || outputType.value === 'python' || outputType.value === 'cpp'
                    ? 4
                    : outputType.value === 'typescript'
                        ? 2
                        : undefined,
            );
        }

        deps.initializeEditorLayout();
        deps.setupResizeObservers();
        deps.refreshInputEditorErrors();
        deps.onAfterNormalEditorsRestored?.();

        const restoredInput = runtime.inputEditor as monaco.editor.IStandaloneCodeEditor | null;
        const restoredOutput = runtime.outputEditor as monaco.editor.IStandaloneCodeEditor | null;
        nextTick(() => {
            if (!isCurrent() || runtime.inputEditor !== restoredInput || runtime.outputEditor !== restoredOutput) return;
            const restoreViews = () => {
                if (inputViewState) runtime.inputEditor?.restoreViewState(inputViewState);
                if (outputViewState) runtime.outputEditor?.restoreViewState(outputViewState);
            };
            if (typeof deps.runWithoutSyncScroll === 'function') deps.runWithoutSyncScroll(restoreViews);
            else restoreViews();
            if (runtime.inputEditor) {
                deps.updateLineNumberWidth(runtime.inputEditor);
                deps.layoutEditorToContainer(runtime.inputEditor);
            }
            if (runtime.outputEditor) {
                deps.updateLineNumberWidth(runtime.outputEditor);
                deps.layoutEditorToContainer(runtime.outputEditor);
            }
            deps.refreshEditorStatus(runtime.inputEditor, inputEditorStatus);
            deps.refreshEditorStatus(runtime.outputEditor, outputEditorStatus);
        });
    };

    const getNormalLocaleState = () => ({
        input: { text: normalModeInputSnapshot, viewState: normalModeInputViewState },
        output: { text: normalModeOutputSnapshot, viewState: normalModeOutputViewState },
    });

    const clearNormalModeSnapshots = () => {
        normalModeInputSnapshot = '';
        normalModeOutputSnapshot = '';
        normalModeInputViewState = null;
        normalModeOutputViewState = null;
    };

    return {
        getOutputEditorLanguage,
        disposeInputEditorWithModel,
        disposeOutputEditorWithModel,
        cacheNormalEditorsState,
        destroyNormalEditors,
        restoreNormalEditors,
        getNormalLocaleState,
        clearNormalModeSnapshots,
    };
}
