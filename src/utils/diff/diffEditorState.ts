import { ref } from 'vue';

import type { DiffLocaleState } from '../jsonToolLocaleTransition';

/** 在 Diff 视图创建前就需使用的状态：右键菜单、草稿与语言切换接力。 */
export const createDiffEditorState = (localeState?: DiffLocaleState) => ({
    comparisonBusy: ref(false),
    diffCount: ref(0),
    activeDiffIndex: ref(-1),
    diffSyncButtons: ref<Array<{ top: number; changeIndex: number }>>([]),
    diffDraftLeftText: ref(localeState?.left.text ?? ''),
    diffDraftRightText: ref(localeState?.right.text ?? ''),
});
export type DiffEditorState = ReturnType<typeof createDiffEditorState>;
