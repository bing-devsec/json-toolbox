import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import type { Ref } from 'vue';

import { calculateByteSize } from '../byteUtils';
import { getErrorMessage, getErrorName } from '../common';
import type { SettingsTxt } from '../i18n';
import type { DiffLocaleState } from '../jsonToolLocaleTransition';
import { IDB_STORE_DIFF_DRAFTS, idbCount, idbGet, idbPut, MAX_DIFF_SIDE_SIZE, MAX_DIFF_TAB_COUNT } from '../storage/idb';

import type { DiffEditorState } from './diffEditorState';

interface DiffDraftRecord {
    tabId: string;
    leftText: string;
    rightText: string;
    updatedAt: number;
    version: number;
}

type DiffDraftMessages = Pick<SettingsTxt, 'msgDiffDraftTooLarge' | 'msgDiffDraftTabLimit' | 'msgDiffDraftSaveFail' | 'msgDiffDraftLoadFail'>;
type Editor = monaco.editor.IStandaloneCodeEditor;
interface Options {
    tabId: Ref<string>;
    exactComparison?: Ref<boolean>;
    localeState?: DiffLocaleState;
    onError: (message: string) => void;
    getEditors: () => readonly [Editor | null, Editor | null];
    getMessages?: () => DiffDraftMessages | undefined;
}

/** Draft IO remains available in normal mode without downloading Diff rendering. */
export const createDiffDrafts = (state: DiffEditorState, opts: Options) => {
    let generation = 0;
    let readRequest = 0;
    let writeRequest = 0;
    let disposed = false;
    // A locale handoff is authoritative even when the user deliberately cleared both sides.
    let leftReady = Boolean(opts.localeState);
    let rightReady = Boolean(opts.localeState);
    const invalidate = () => { generation++; readRequest++; writeRequest++; };
    const enabled = () => !disposed && !opts.exactComparison?.value && typeof window !== 'undefined' && Boolean(opts.tabId.value);
    // Monaco creates empty models at version 1 before the asynchronous draft restore.
    // A user edit (including typing then clearing/undoing) advances that version.
    const isEmptyPlaceholder = (editor: Editor, text: string) => text === '' && editor.getModel()?.getVersionId() === 1;
    const captureDiffDraftFromEditors = (): boolean => {
        if (!enabled()) return false;
        const [left, right] = opts.getEditors();
        if (!left || !right) return false;
        const leftText = left.getValue() ?? '', rightText = right.getValue() ?? '';
        const captureLeft = !isEmptyPlaceholder(left, leftText), captureRight = !isEmptyPlaceholder(right, rightText);
        if (captureLeft) {
            state.diffDraftLeftText.value = leftText;
            leftReady = true;
        }
        if (captureRight) {
            state.diffDraftRightText.value = rightText;
            rightReady = true;
        }
        return captureLeft || captureRight;
    };
    const saveDiffDraft = async (reason: string): Promise<boolean> => {
        if (!enabled()) return true;
        const request = ++writeRequest;
        const currentGeneration = generation;
        const captured = captureDiffDraftFromEditors();
        const tabId = opts.tabId.value;
        const left = state.diffDraftLeftText.value ?? '';
        const right = state.diffDraftRightText.value ?? '';
        // Do not persist an unread default empty state during navigation.
        leftReady ||= left !== '';
        rightReady ||= right !== '';
        if (!leftReady && !rightReady) return true;
        const [leftEditor, rightEditor] = opts.getEditors();
        const leftModel = leftEditor?.getModel(), rightModel = rightEditor?.getModel();
        const leftVersion = leftModel?.getVersionId(), rightVersion = rightModel?.getVersionId();
        // Saving untouched placeholders must not cancel the restore that will fill them.
        if (captured || (!leftEditor && !rightEditor)) ++readRequest;
        const current = () => {
            const [nextLeft, nextRight] = opts.getEditors();
            return enabled() && generation === currentGeneration && writeRequest === request && opts.tabId.value === tabId
                && state.diffDraftLeftText.value === left && state.diffDraftRightText.value === right
                && nextLeft === leftEditor && nextRight === rightEditor
                && nextLeft?.getModel() === leftModel && nextRight?.getModel() === rightModel
                && !leftModel?.isDisposed() && !rightModel?.isDisposed()
                && leftModel?.getVersionId() === leftVersion && rightModel?.getVersionId() === rightVersion;
        };
        const msgs = opts.getMessages?.();
        const leftSize = calculateByteSize(left), rightSize = calculateByteSize(right);
        if (leftSize > MAX_DIFF_SIDE_SIZE || rightSize > MAX_DIFF_SIDE_SIZE) {
            const leftMb = Math.round(leftSize / (1024 * 1024));
            const rightMb = Math.round(rightSize / (1024 * 1024));
            opts.onError(
                msgs?.msgDiffDraftTooLarge
                    ? msgs.msgDiffDraftTooLarge(leftMb, rightMb)
                    : `diff 草稿保存失败：左右任一侧内容大小不能超过 50MB（当前左 ${leftMb}MB，右 ${rightMb}MB）`,
            );
            return false;
        }
        try {
            const existing = await idbGet<DiffDraftRecord>(IDB_STORE_DIFF_DRAFTS, tabId);
            if (!current()) return true;
            if (!existing) {
                const count = await idbCount(IDB_STORE_DIFF_DRAFTS);
                if (!current()) return true;
                if (count >= MAX_DIFF_TAB_COUNT) {
                    opts.onError(
                        msgs?.msgDiffDraftTabLimit
                            ? msgs.msgDiffDraftTabLimit(MAX_DIFF_TAB_COUNT)
                            : `diff 草稿保存失败：已达到标签页数量上限（${MAX_DIFF_TAB_COUNT}个）`,
                    );
                    return false;
                }
            }
            // The other editor may still be a placeholder while its first restore is in flight.
            await idbPut(IDB_STORE_DIFF_DRAFTS, {
                tabId,
                leftText: leftReady ? left : existing?.leftText ?? '',
                rightText: rightReady ? right : existing?.rightText ?? '',
                updatedAt: Date.now(),
                version: 1,
            });
            return true;
        } catch (error) {
            const errorName = getErrorName(error);
            const errorMessage = getErrorMessage(error, String(error));
            if (errorName === 'AbortError' || errorName === 'IndexedDbUnavailableError') return true;
            if (current()) {
                opts.onError(
                    msgs?.msgDiffDraftSaveFail
                        ? msgs.msgDiffDraftSaveFail(reason, errorMessage)
                        : `diff 草稿保存失败（${reason}）：${errorMessage}`,
                );
                return false;
            }
            return true;
        }
    };
    const readSnapshot = async (restore: boolean, onlyIfMissing = false) => {
        if (!enabled()) return;
        const currentGeneration = generation;
        const request = ++readRequest;
        const tabId = opts.tabId.value;
        const leftText = state.diffDraftLeftText.value, rightText = state.diffDraftRightText.value;
        const hadLeft = leftReady, hadRight = rightReady;
        const [left, right] = opts.getEditors();
        if (restore && (!left || !right)) return;
        const leftModel = left?.getModel(), rightModel = right?.getModel();
        const leftVersion = leftModel?.getVersionId(), rightVersion = rightModel?.getVersionId();
        const current = () => enabled() && generation === currentGeneration && readRequest === request && opts.tabId.value === tabId
            && state.diffDraftLeftText.value === leftText && state.diffDraftRightText.value === rightText
            && leftReady === hadLeft && rightReady === hadRight;
        try {
            const record = await idbGet<DiffDraftRecord>(IDB_STORE_DIFF_DRAFTS, tabId);
            if (!current()) return;
            if (restore) {
                const [nextLeft, nextRight] = opts.getEditors();
                if (!record || nextLeft !== left || nextRight !== right || left?.getModel() !== leftModel || right?.getModel() !== rightModel
                    || leftModel?.isDisposed() || rightModel?.isDisposed()
                    || leftModel?.getVersionId() !== leftVersion || rightModel?.getVersionId() !== rightVersion) return;
            }
            if (!onlyIfMissing || !leftReady) state.diffDraftLeftText.value = record?.leftText ?? '';
            if (!onlyIfMissing || !rightReady) state.diffDraftRightText.value = record?.rightText ?? '';
            leftReady = rightReady = true;
            if (restore) {
                leftModel?.setValue(state.diffDraftLeftText.value);
                rightModel?.setValue(state.diffDraftRightText.value);
            }
        } catch (error) {
            const errorName = getErrorName(error);
            if (!current() || errorName === 'AbortError') return;
            if (errorName === 'IndexedDbUnavailableError') {
                leftReady = rightReady = true;
                return;
            }
            const msgs = opts.getMessages?.();
            const errorMessage = getErrorMessage(error, String(error));
            opts.onError(
                msgs?.msgDiffDraftLoadFail
                    ? msgs.msgDiffDraftLoadFail(restore, errorMessage)
                    : `diff 草稿${restore ? '恢复' : '加载'}失败：${errorMessage}`,
            );
        }
    };
    const loadDiffDraftSnapshot = async (onlyIfMissing = false) => {
        const currentGeneration = generation;
        if (!onlyIfMissing || !leftReady || !rightReady) await readSnapshot(false, onlyIfMissing);
        if (!onlyIfMissing || !leftReady || !rightReady || !enabled() || generation !== currentGeneration) return;
        // A page can freeze after model creation but before its first restore completes.
        // Refill only untouched placeholders; never replace edits, selections or undo history.
        const [left, right] = opts.getEditors();
        for (const [editor, text] of [[left, state.diffDraftLeftText.value], [right, state.diffDraftRightText.value]] as const) {
            if (editor && text && isEmptyPlaceholder(editor, editor.getValue() ?? '')) editor.getModel()?.setValue(text);
        }
    };
    return {
        captureDiffDraftFromEditors, saveDiffDraft,
        loadDiffDraftSnapshot,
        restoreDiffDraftIntoEditors: () => readSnapshot(true),
        invalidate,
        dispose: () => { disposed = true; invalidate(); },
    };
};
