import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import type { Ref } from 'vue';

import { calculateByteSize } from '../byteUtils';
import { getErrorMessage, getErrorName } from '../common';
import type { SettingsTxt } from '../i18n';
import type { DiffLocaleState } from '../jsonToolLocaleTransition';
import { hasReachedPersistedTabLimit, IDB_STORE_DIFF_DRAFTS, idbDelete, idbGet, idbPut, MAX_DIFF_SIDE_SIZE, MAX_DIFF_TAB_COUNT } from '../storage/idb';

import type { DiffEditorState } from './diffEditorState';

interface DiffDraftRecord {
    tabId: string;
    leftText: string;
    rightText: string;
    updatedAt: number;
    version: number;
}

export interface SaveDiffDraftOptions {
    force?: boolean;
}

type DiffDraftMessages = Pick<SettingsTxt, 'msgDiffDraftTooLarge' | 'msgDiffDraftTabLimit' | 'msgDiffDraftSaveFail' | 'msgDiffDraftLoadFail'>;
type Editor = monaco.editor.IStandaloneCodeEditor;
interface Options {
    tabId: Ref<string>;
    exactComparison?: Ref<boolean>;
    localeState?: DiffLocaleState;
    hasPersistedTabData?: Ref<boolean>;
    onPersistenceChange?: (hasData: boolean) => void;
    onError: (message: string) => void;
    getEditors: () => readonly [Editor | null, Editor | null];
    getMessages?: () => DiffDraftMessages | undefined;
}

/** 普通模式下仍保持草稿读写可用，无需下载 Diff 渲染模块。 */
export const createDiffDrafts = (state: DiffEditorState, opts: Options) => {
    let generation = 0;
    let readRequest = 0;
    let writeRequest = 0;
    let disposed = false;
    // 语言切换接力传入的状态具有最高权威性，即便用户刻意清空了两侧内容也是如此。
    let leftReady = Boolean(opts.localeState);
    let rightReady = Boolean(opts.localeState);
    let lastSaved: { tabId: string; left: string; right: string } | null = null;
    let mayHaveStoredRecord = Boolean(opts.localeState);
    const invalidate = () => { generation++; readRequest++; writeRequest++; };
    const enabled = () => !disposed && !opts.exactComparison?.value && typeof window !== 'undefined' && Boolean(opts.tabId.value);
    // 在异步草稿恢复完成前，Monaco 创建的空模型版本号为 1。
    // 任何用户编辑（包括输入后再清空或撤销）都会推进该版本号。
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
    const saveDiffDraft = async (reason: string, saveOptions?: SaveDiffDraftOptions): Promise<boolean> => {
        if (!enabled()) return true;
        const request = ++writeRequest;
        const currentGeneration = generation;
        const captured = captureDiffDraftFromEditors();
        const tabId = opts.tabId.value;
        const left = state.diffDraftLeftText.value ?? '';
        const right = state.diffDraftRightText.value ?? '';
        // 导航切换期间不要将未读取的默认空状态持久化写入。
        leftReady ||= left !== '';
        rightReady ||= right !== '';
        if (!leftReady && !rightReady) return true;
        const [leftEditor, rightEditor] = opts.getEditors();
        const leftModel = leftEditor?.getModel(), rightModel = rightEditor?.getModel();
        const leftVersion = leftModel?.getVersionId(), rightVersion = rightModel?.getVersionId();
        // 保存未修改的空占位符时，不得取消即将填充它们的恢复请求。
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
        if (leftReady && rightReady) {
            if (!saveOptions?.force && lastSaved && lastSaved.tabId === tabId && lastSaved.left === left && lastSaved.right === right) {
                return true;
            }
            if (left === '' && right === '') {
                if (!saveOptions?.force && !mayHaveStoredRecord && !opts.hasPersistedTabData?.value) {
                    lastSaved = { tabId, left: '', right: '' };
                    opts.onPersistenceChange?.(false);
                    return true;
                }
                try {
                    await idbDelete(IDB_STORE_DIFF_DRAFTS, tabId);
                    if (enabled() && generation === currentGeneration && writeRequest === request && opts.tabId.value === tabId) {
                        lastSaved = { tabId, left: '', right: '' };
                        mayHaveStoredRecord = false;
                        opts.onPersistenceChange?.(false);
                    }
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
            }
        }
        const leftSize = calculateByteSize(left), rightSize = calculateByteSize(right);
        if (leftSize > MAX_DIFF_SIDE_SIZE || rightSize > MAX_DIFF_SIDE_SIZE) {
            const leftMb = Math.round(leftSize / (1024 * 1024));
            const rightMb = Math.round(rightSize / (1024 * 1024));
            opts.onError(
                msgs?.msgDiffDraftTooLarge
                    ? msgs.msgDiffDraftTooLarge(leftMb, rightMb)
                    : `diff 草稿保存失败：左右任一侧内容大小不能超过 200MB（当前左 ${leftMb}MB，右 ${rightMb}MB）`,
            );
            return false;
        }
        try {
            const existing = await idbGet<DiffDraftRecord>(IDB_STORE_DIFF_DRAFTS, tabId);
            if (!current()) return true;
            // 在首次恢复仍在进行时，另一侧编辑器可能仍处于空占位状态。
            const effectiveLeft = leftReady ? left : existing?.leftText ?? '';
            const effectiveRight = rightReady ? right : existing?.rightText ?? '';
            if (effectiveLeft === '' && effectiveRight === '') {
                if (existing) await idbDelete(IDB_STORE_DIFF_DRAFTS, tabId);
                if (enabled() && generation === currentGeneration && writeRequest === request && opts.tabId.value === tabId) {
                    lastSaved = { tabId, left: '', right: '' };
                    mayHaveStoredRecord = false;
                    opts.onPersistenceChange?.(false);
                }
                return true;
            }
            if (!saveOptions?.force && existing && existing.leftText === effectiveLeft && existing.rightText === effectiveRight) {
                lastSaved = { tabId, left: effectiveLeft, right: effectiveRight };
                mayHaveStoredRecord = true;
                return true;
            }
            if (!existing) {
                const reachedLimit = await hasReachedPersistedTabLimit(tabId);
                if (!current()) return true;
                if (reachedLimit) {
                    opts.onError(
                        msgs?.msgDiffDraftTabLimit
                            ? msgs.msgDiffDraftTabLimit(MAX_DIFF_TAB_COUNT)
                            : `diff 草稿保存失败：已达到标签页数量上限（${MAX_DIFF_TAB_COUNT}个）`,
                    );
                    return false;
                }
            }
            await idbPut(IDB_STORE_DIFF_DRAFTS, {
                tabId,
                leftText: effectiveLeft,
                rightText: effectiveRight,
                updatedAt: Date.now(),
                version: 1,
            });
            if (enabled() && generation === currentGeneration && writeRequest === request && opts.tabId.value === tabId) {
                lastSaved = { tabId, left: effectiveLeft, right: effectiveRight };
                mayHaveStoredRecord = true;
                opts.onPersistenceChange?.(true);
            }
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
            lastSaved = { tabId, left: record?.leftText ?? '', right: record?.rightText ?? '' };
            mayHaveStoredRecord = Boolean(record);
            if (!onlyIfMissing || !leftReady) state.diffDraftLeftText.value = record?.leftText ?? '';
            if (!onlyIfMissing || !rightReady) state.diffDraftRightText.value = record?.rightText ?? '';
            leftReady = rightReady = true;
            opts.onPersistenceChange?.(Boolean(state.diffDraftLeftText.value || state.diffDraftRightText.value));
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
        // 页面可能在模型创建后、首次恢复完成前发生冻结。
        // 仅回填未触碰的空占位符，绝不覆盖已有编辑、选区或撤销历史。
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
