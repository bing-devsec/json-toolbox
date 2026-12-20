import { onBeforeUnmount } from 'vue';

import { createDiffDrafts } from '../../../utils/diff/diffDrafts';
import { createDiffEditorState } from '../../../utils/diff/diffEditorState';

import type { UseDiffEditorsOptions, UseDiffEditorsReturn } from './diffEditorRuntime';

export type { UseDiffEditorsOptions, UseDiffEditorsReturn } from './diffEditorRuntime';

type RuntimeModule = typeof import('./diffEditorRuntime');
const loadRuntime = () => import('./diffEditorRuntime');

/** 同步状态与生命周期外观；Monaco 渲染仅由 Diff 面板按需加载。 */
export const useDiffEditors = (opts: UseDiffEditorsOptions, load: () => Promise<RuntimeModule> = loadRuntime): UseDiffEditorsReturn => {
    const state = createDiffEditorState(opts.localeState);
    let runtime: UseDiffEditorsReturn | undefined;
    let loading: Promise<RuntimeModule> | undefined;
    let generation = 0;
    let disposed = false;
    const getDiffLeftEditor = () => runtime?.getDiffLeftEditor() ?? null;
    const getDiffRightEditor = () => runtime?.getDiffRightEditor() ?? null;
    const getDiffSideEditor: UseDiffEditorsReturn['getDiffSideEditor'] = side => runtime?.getDiffSideEditor(side) ?? null;
    const drafts = createDiffDrafts(state, { ...opts, getMessages: opts.getDraftMessages, getEditors: () => [getDiffLeftEditor(), getDiffRightEditor()] });
    /** 确保运行时只加载一次，并在当前 generation 仍然有效时创建编辑器。 */
    const createDiffEditor = async () => {
        if (disposed) return;
        const request = generation;
        if (!runtime) {
            loading ??= load().catch(error => { loading = undefined; throw error; });
            let module: RuntimeModule;
            try { module = await loading; }
            catch (error) {
                if (disposed || generation !== request) return;
                throw error;
            }
            if (disposed || generation !== request) return;
            runtime ??= module.createDiffEditorRuntime(opts, state, drafts);
        }
        if (!disposed && generation === request) await runtime.createDiffEditor();
    };
    /** 递增 generation、恢复快照并销毁编辑器；旧异步任务不得重新创建。 */
    const destroyDiffEditor = () => {
        generation++;
        drafts.invalidate();
        opts.localeState = undefined;
        runtime?.destroyDiffEditor();
    };
    onBeforeUnmount(() => {
        disposed = true;
        destroyDiffEditor();
        drafts.dispose();
    });
    return {
        ...state,
        createDiffEditor, destroyDiffEditor,
        getDiffLeftEditor, getDiffRightEditor, getDiffSideEditor,
        isDiffEditorReady: () => runtime?.isDiffEditorReady() ?? false,
        captureDiffDraftFromEditors: drafts.captureDiffDraftFromEditors,
        saveDiffDraft: drafts.saveDiffDraft,
        loadDiffDraftSnapshot: drafts.loadDiffDraftSnapshot,
        restoreDiffDraftIntoEditors: async () => { await runtime?.restoreDiffDraftIntoEditors(); },
        cancelComparison: () => runtime?.cancelComparison(),
        scheduleDiffEditorLayout: () => runtime?.scheduleDiffEditorLayout(),
        scheduleDiffRecompute: () => runtime?.scheduleDiffRecompute(),
        recomputeDiff: () => runtime?.recomputeDiff(),
        updateDiffSyncButtons: () => runtime?.updateDiffSyncButtons(),
        goToNextDiff: () => runtime?.goToNextDiff(),
        goToPrevDiff: () => runtime?.goToPrevDiff(),
        revealDiffChange: index => runtime?.revealDiffChange(index),
        handleDiffSync: (index, direction) => runtime?.handleDiffSync(index, direction),
        updateDiffEditorOptions: options => runtime?.updateDiffEditorOptions(options),
        layoutDiffEditors: () => runtime?.layoutDiffEditors(),
    };
};
