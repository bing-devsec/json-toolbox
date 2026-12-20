import { showMessageError, showMessageSuccess } from '@/utils/jsonToolMessage';

import { createArchiveId, MAX_ARCHIVE_COUNT, type JsonArchive } from '../../composables/useJsonArchives';
import { createLatestOperationGuard } from '../../utils/asyncOperationGuard';
import { calculateByteSize, formatFileSize } from '../../utils/byteUtils';
import { ARCHIVE_NAME_MAX_LENGTH, detectInputLanguage, getErrorMessage, normalizeArchiveName } from '../../utils/common';
import { loadJsonToolMessageBox } from '../../utils/loadJsonToolMessageBox';
import { captureEditorSnapshot } from '../../utils/monaco/editorSnapshot';
import { MAX_SINGLE_ARCHIVE_SIZE, MAX_TAB_TOTAL_STORAGE_SIZE } from '../../utils/storage/idb';

import type { WorkbenchArchiveBridge, WorkbenchCoreRefs, WorkbenchDialogsState, WorkbenchDocumentState, WorkbenchEngineServices } from './context';
import type { useWorkbenchEditors } from './editor/useWorkbenchEditors';

type EditorsApi = ReturnType<typeof useWorkbenchEditors>;

interface UseWorkbenchArchiveActionsDeps {
    core: Pick<WorkbenchCoreRefs, 'runtime' | 'settingsTxt' | 'isTabPageClosing'>;
    document: Pick<WorkbenchDocumentState, 'outputType' | 'maxLevel' | 'selectedLevel' | 'maxFoldableLevel'>;
    dialogs: Pick<
        WorkbenchDialogsState,
        | 'archiveNameDialogVisible'
        | 'archiveNameDialogTitle'
        | 'archiveNameDialogInputValue'
        | 'archiveNameDialogPlaceholder'
        | 'archiveNameDialogExcludeId'
        | 'archiveNameDialogCallback'
    >;
    engine: Pick<WorkbenchEngineServices, 'repair'>;
    archives: WorkbenchArchiveBridge;
    editors: Pick<
        EditorsApi,
        | 'ensureProcessingFeatureAvailable'
        | 'setInputEditorValue'
        | 'setOutputEditorValue'
        | 'updateModelDisplayOptions'
        | 'updateEditorDisplayIndentOptions'
        | 'clearOutputFoldingInfo'
    >;
}

// 按 0.1 MB 向上取整展示超限大小，避免 200.1 MB 被四舍五入成 “200MB 超过 200MB”。
const formatOverLimitMb = (size: number): number => Math.ceil((size / (1024 * 1024)) * 10) / 10;

const AUTO_SAVE_DEBOUNCE_MS = 1000;

// 零拷贝扫描前 64 KB 检测首行缩进样式，避免对大文本 split('\n') 产生峰值数组。
const detectArchiveIndentStyle = (text: string): { size: number; insertSpaces: boolean } | null => {
    const scanLimit = Math.min(text.length, 64 * 1024);
    let start = 0;
    while (start < scanLimit) {
        const newline = text.indexOf('\n', start);
        const end = newline < 0 || newline > scanLimit ? scanLimit : newline;
        let cursor = start;
        let hasTab = false;
        while (cursor < end) {
            const code = text.charCodeAt(cursor);
            if (code === 32) { cursor++; continue; }
            if (code === 9) { hasTab = true; cursor++; continue; }
            break;
        }
        const indentLen = cursor - start;
        if (indentLen > 0 && cursor < end && text.charCodeAt(cursor) !== 13) {
            return hasTab ? { size: 4, insertSpaces: false } : { size: indentLen, insertSpaces: true };
        }
        if (newline < 0 || newline >= scanLimit) break;
        start = newline + 1;
    }
    return null;
};

/**
 * 工作台存档创建、加载、更新、重命名与删除动作。
 */
export function useWorkbenchArchiveActions(deps: UseWorkbenchArchiveActionsDeps) {
    const { runtime, settingsTxt, isTabPageClosing } = deps.core;
    const { outputType, maxLevel, selectedLevel, maxFoldableLevel } = deps.document;
    const {
        archiveNameDialogVisible,
        archiveNameDialogTitle,
        archiveNameDialogInputValue,
        archiveNameDialogPlaceholder,
        archiveNameDialogExcludeId,
        archiveNameDialogCallback,
    } = deps.dialogs;
    const { repair } = deps.engine;
    const {
        archives,
        activeArchiveId,
        pendingRestoreArchiveId,
        dragEnabledArchiveId,
        createArchive,
        updateArchiveContent,
        renameArchive,
        deleteArchive,
        readArchiveContent,
        persistActiveArchiveSelection,
        getArchivesTotalSizeInfo,
    } = deps.archives;
    const {
        ensureProcessingFeatureAvailable,
        setInputEditorValue,
        setOutputEditorValue,
        updateModelDisplayOptions,
        updateEditorDisplayIndentOptions,
        clearOutputFoldingInfo,
    } = deps.editors;

    const findNextArchiveNumber = (): number => {
        const usedNumbers = new Set<number>();
        const usedNames = new Set<string>();
        archives.value.forEach((archive) => {
            const name = archive.name.trim();
            usedNames.add(name);
            if (/^\d+$/.test(name)) {
                const num = parseInt(name, 10);
                if (!isNaN(num)) usedNumbers.add(num);
            }
        });

        let nextNum = 1;
        while ((usedNumbers.has(nextNum) || usedNames.has(String(nextNum))) && nextNum <= MAX_ARCHIVE_COUNT) {
            nextNum++;
        }
        return nextNum;
    };

    const findDuplicateArchiveName = (sourceName: string): string => {
        const usedNames = new Set(archives.value.map((archive) => archive.name));
        const suffix = settingsTxt.value.archiveDuplicateSuffix || '副本';
        const base = normalizeArchiveName(sourceName) || '1';
        const buildCandidate = (tag: string): string => {
            const maxBaseLength = Math.max(1, ARCHIVE_NAME_MAX_LENGTH - tag.length);
            return normalizeArchiveName(`${base.slice(0, maxBaseLength)}${tag}`);
        };
        const directCandidate = buildCandidate(`_${suffix}`);
        if (directCandidate && !usedNames.has(directCandidate)) return directCandidate;
        for (let idx = 2; idx <= MAX_ARCHIVE_COUNT + 2; idx++) {
            const indexedCandidate = buildCandidate(`_${suffix}${idx}`);
            if (indexedCandidate && !usedNames.has(indexedCandidate)) return indexedCandidate;
        }
        return normalizeArchiveName(String(findNextArchiveNumber())) || '1';
    };

    const handleArchiveNameConfirm = (name: string) => {
        if (archiveNameDialogCallback.value) {
            archiveNameDialogCallback.value(name);
            archiveNameDialogCallback.value = null;
        }
    };

    const handleArchiveNameCancel = () => {
        archiveNameDialogCallback.value = null;
    };

    let syncedArchiveId: string | null = activeArchiveId.value;
    let syncedModelVersionId: number | null = null;
    let syncedModelRef: unknown = null;
    let isApplyingArchiveContent = false;
    let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
    let oversizeAlertedForArchiveId: string | null = null;

    const cancelPendingAutoSave = () => {
        if (autoSaveTimer !== null) {
            clearTimeout(autoSaveTimer);
            autoSaveTimer = null;
        }
    };

    const markEditorSyncedWithActiveArchive = () => {
        const model = runtime.inputEditor?.getModel() ?? null;
        syncedArchiveId = activeArchiveId.value;
        syncedModelRef = model;
        syncedModelVersionId = model ? model.getAlternativeVersionId() : null;
        oversizeAlertedForArchiveId = null;
    };

    const isActiveArchiveDirty = (): boolean => {
        const currentId = activeArchiveId.value;
        const model = runtime.inputEditor?.getModel() ?? null;
        if (!currentId || !model) return false;
        if (syncedArchiveId !== currentId || syncedModelRef !== model) {
            return model.getValueLength() > 0;
        }
        return syncedModelVersionId !== model.getAlternativeVersionId();
    };

    const getProjectedTabTotalOverflowMsg = (otherArchivesSize: number, nextArchiveSize: number): string | null => {
        const projectedTotal = otherArchivesSize + nextArchiveSize;
        if (projectedTotal <= MAX_TAB_TOTAL_STORAGE_SIZE) return null;
        return settingsTxt.value.msgTabStorageTotalTooLarge(formatFileSize(projectedTotal));
    };

    const flushActiveArchive = async (flushOptions?: { silent?: boolean }): Promise<boolean> => {
        cancelPendingAutoSave();
        const currentId = activeArchiveId.value;
        if (!currentId || !runtime.inputEditor || !isActiveArchiveDirty()) return true;

        let content = runtime.inputEditor.getValue() || '';
        const size = calculateByteSize(content);
        if (size > MAX_SINGLE_ARCHIVE_SIZE) {
            if (!flushOptions?.silent || oversizeAlertedForArchiveId !== currentId) {
                oversizeAlertedForArchiveId = currentId;
                showMessageError(settingsTxt.value.msgArchiveTooLarge(formatOverLimitMb(size)));
            }
            return false;
        }
        const otherArchivesSize = archives.value.reduce((sum, item) => sum + (item.id === currentId ? 0 : item.size), 0);
        const totalOverflowMsg = getProjectedTabTotalOverflowMsg(otherArchivesSize, size);
        if (totalOverflowMsg) {
            if (!flushOptions?.silent || oversizeAlertedForArchiveId !== currentId) {
                oversizeAlertedForArchiveId = currentId;
                showMessageError(totalOverflowMsg);
            }
            return false;
        }

        oversizeAlertedForArchiveId = null;
        try {
            const ok = await updateArchiveContent(currentId, content, size, { silent: Boolean(flushOptions?.silent) });
            content = '';
            if (ok && activeArchiveId.value === currentId) {
                markEditorSyncedWithActiveArchive();
            }
            return ok;
        } catch (error: unknown) {
            content = '';
            if (!flushOptions?.silent) {
                showMessageError(settingsTxt.value.msgArchiveUpdateFail(getErrorMessage(error)));
            }
            return false;
        }
    };

    const scheduleActiveArchiveAutoSave = () => {
        if (isApplyingArchiveContent || repair?.busy?.value || isTabPageClosing.value) return;
        if (!activeArchiveId.value || !runtime.inputEditor) return;
        cancelPendingAutoSave();
        autoSaveTimer = setTimeout(() => {
            autoSaveTimer = null;
            if (!isTabPageClosing.value) {
                void flushActiveArchive({ silent: true });
            }
        }, AUTO_SAVE_DEBOUNCE_MS);
    };

    const archiveLoadGuard = createLatestOperationGuard();
    const applyArchiveContentToEditors = (content: string) => {
        if (!runtime.inputEditor) return;
        const language = detectInputLanguage(content);
        const detectedIndent = detectArchiveIndentStyle(content);
        maxLevel.value = 0;
        selectedLevel.value = 0;
        maxFoldableLevel.value = null;

        isApplyingArchiveContent = true;
        try {
            setInputEditorValue(content, language);
            if (detectedIndent) {
                const model = runtime.inputEditor.getModel();
                if (model) {
                    updateModelDisplayOptions(model, detectedIndent.size, detectedIndent.insertSpaces);
                }
                updateEditorDisplayIndentOptions(runtime.inputEditor, detectedIndent.size);
            }
            if (runtime.outputEditor) {
                clearOutputFoldingInfo();
                outputType.value = 'json';
                setOutputEditorValue('', 'json', true);
            }
            markEditorSyncedWithActiveArchive();
        } finally {
            isApplyingArchiveContent = false;
        }
    };

    const loadArchiveIntoEditors = async (targetId: string, loadOptions?: { focusInput?: boolean }): Promise<boolean> => {
        if (repair?.busy?.value) return false;
        dragEnabledArchiveId.value = null;
        const archive = archives.value.find((item) => item.id === targetId);
        if (!archive) {
            showMessageError(settingsTxt.value.msgArchiveNotFound);
            return false;
        }
        if (!runtime.inputEditor) {
            showMessageError(settingsTxt.value.msgEditorNotInit);
            return false;
        }

        const inputIsCurrent = captureEditorSnapshot(() => runtime.inputEditor);
        const isCurrent = archiveLoadGuard.begin(
            () => !isTabPageClosing.value && inputIsCurrent() && !(repair?.busy?.value),
        );

        let content: string | null = null;
        try {
            content = await readArchiveContent(archive.id);
        } catch (error: unknown) {
            if (!isCurrent()) return false;
            showMessageError(settingsTxt.value.msgArchiveLoadFail(getErrorMessage(error, settingsTxt.value.msgArchiveStorageError)));
            return false;
        }
        if (!isCurrent()) {
            content = null;
            return false;
        }
        if (content === null) {
            if (archive.size === 0) {
                content = '';
            } else {
                await deleteArchive(archive.id);
                showMessageError(settingsTxt.value.msgArchiveNotFound);
                return false;
            }
        }

        activeArchiveId.value = archive.id;
        applyArchiveContentToEditors(content);
        content = null;
        if (loadOptions?.focusInput) runtime.inputEditor?.focus?.();
        return true;
    };

    const restorePendingArchiveIfNeeded = async () => {
        const targetId = pendingRestoreArchiveId?.value ?? null;
        if (!targetId) return;
        pendingRestoreArchiveId!.value = null;
        if (!runtime.inputEditor) return;
        const model = runtime.inputEditor.getModel();
        if (model && model.getValueLength() > 0) return;
        await loadArchiveIntoEditors(targetId);
    };

    const handleArchiveCommand = async (command: string) => {
        if (repair?.busy?.value) return;
        dragEnabledArchiveId.value = null;
        if (command === activeArchiveId.value) return;
        if (!(await flushActiveArchive())) return;
        const loaded = await loadArchiveIntoEditors(command);
        if (loaded) void persistActiveArchiveSelection?.();
    };

    const handleCreateArchiveTab = async () => {
        if (repair?.busy?.value || !ensureProcessingFeatureAvailable()) return;
        if (!runtime.inputEditor) {
            showMessageError(settingsTxt.value.msgEditorNotInit);
            return;
        }
        if (archives.value.length >= MAX_ARCHIVE_COUNT) {
            showMessageError(settingsTxt.value.msgArchiveCountReached(MAX_ARCHIVE_COUNT));
            return;
        }
        if (!(await flushActiveArchive())) return;
        if (archives.value.length >= MAX_ARCHIVE_COUNT) {
            showMessageError(settingsTxt.value.msgArchiveCountReached(MAX_ARCHIVE_COUNT));
            return;
        }

        archiveLoadGuard.cancel();
        const nextNum = findNextArchiveNumber();
        const name = normalizeArchiveName(`${nextNum}`) || '1';
        const archive: JsonArchive = { id: createArchiveId(), name, size: 0 };

        const createPromise = createArchive(archive, '');
        applyArchiveContentToEditors('');
        runtime.inputEditor?.focus?.();
        void createPromise;
    };

    const handleDuplicateArchive = async (item: JsonArchive) => {
        if (repair?.busy?.value || !ensureProcessingFeatureAvailable()) return;
        if (!runtime.inputEditor) {
            showMessageError(settingsTxt.value.msgEditorNotInit);
            return;
        }
        if (archives.value.length >= MAX_ARCHIVE_COUNT) {
            showMessageError(settingsTxt.value.msgArchiveCountReached(MAX_ARCHIVE_COUNT));
            return;
        }

        const isSourceActive = item.id === activeArchiveId.value;
        if (!(await flushActiveArchive())) return;
        if (archives.value.length >= MAX_ARCHIVE_COUNT) {
            showMessageError(settingsTxt.value.msgArchiveCountReached(MAX_ARCHIVE_COUNT));
            return;
        }

        const sourceIndex = archives.value.findIndex((archive) => archive.id === item.id);
        if (sourceIndex === -1) {
            showMessageError(settingsTxt.value.msgArchiveNotFound);
            return;
        }

        let content: string | null = isSourceActive
            ? (runtime.inputEditor.getValue() || '')
            : await readArchiveContent(item.id);
        if (content === null) {
            if (item.size === 0) content = '';
            else {
                showMessageError(settingsTxt.value.msgArchiveNotFound);
                return;
            }
        }
        const size = calculateByteSize(content);
        if (size > MAX_SINGLE_ARCHIVE_SIZE) {
            showMessageError(settingsTxt.value.msgArchiveTooLarge(formatOverLimitMb(size)));
            return;
        }
        const currentArchivesSize = archives.value.reduce((sum, archive) => sum + archive.size, 0);
        const totalOverflowMsg = getProjectedTabTotalOverflowMsg(currentArchivesSize, size);
        if (totalOverflowMsg) {
            showMessageError(totalOverflowMsg);
            return;
        }

        archiveLoadGuard.cancel();
        const name = findDuplicateArchiveName(item.name);
        const duplicate: JsonArchive = { id: createArchiveId(), name, size };
        const createPromise = createArchive(duplicate, content, sourceIndex + 1);
        applyArchiveContentToEditors(content);
        content = null;
        runtime.inputEditor?.focus?.();
        void createPromise;
    };

    const handleDeleteArchive = async (item: JsonArchive) => {
        if (repair?.busy?.value || archives.value.length <= 1) return;
        const isTargetActive = item.id === activeArchiveId.value;
        const isNonEmpty = isTargetActive
            ? Boolean((runtime.inputEditor?.getModel()?.getValueLength() ?? runtime.inputEditor?.getValue()?.length ?? 0) > 0)
            : item.size > 0;

        if (isNonEmpty) {
            let messageBox: Awaited<ReturnType<typeof loadJsonToolMessageBox>>;
            try {
                messageBox = await loadJsonToolMessageBox();
            } catch (error: unknown) {
                if (!isTabPageClosing.value) {
                    showMessageError(settingsTxt.value.msgArchiveUpdateFail(error instanceof Error ? error.message : settingsTxt.value.msgUnknownError));
                }
                return;
            }
            if (isTabPageClosing.value || archives.value.length <= 1 || !archives.value.some((archive) => archive.id === item.id)) return;
            try {
                await messageBox.confirm(settingsTxt.value.confirmDeleteArchiveContent(item.name), settingsTxt.value.confirmDeleteArchiveTitle, {
                    confirmButtonText: settingsTxt.value.confirmDeleteArchiveBtn,
                    cancelButtonText: settingsTxt.value.confirmDeleteArchiveCancelBtn,
                    customClass: 'delete-archive-message-box',
                    dangerouslyUseHTMLString: false,
                });
            } catch {
                return;
            }
        }

        if (isTabPageClosing.value || repair?.busy?.value || archives.value.length <= 1) return;
        const deleteIndex = archives.value.findIndex((archive) => archive.id === item.id);
        if (deleteIndex === -1) return;
        const nextActiveCandidate = isTargetActive
            ? (archives.value[deleteIndex + 1] ?? archives.value[deleteIndex - 1] ?? null)
            : null;
        if (isTargetActive) {
            cancelPendingAutoSave();
            archiveLoadGuard.cancel();
        }

        const deleteSuccess = await deleteArchive(item.id);
        if (!deleteSuccess || isTabPageClosing.value) return;
        if (isNonEmpty) {
            showMessageSuccess(settingsTxt.value.msgArchiveDeletedWithSize(getArchivesTotalSizeInfo()));
        }

        if (isTargetActive && nextActiveCandidate) {
            await loadArchiveIntoEditors(nextActiveCandidate.id);
            void persistActiveArchiveSelection?.();
        }
    };

    const handleRenameArchive = (item: JsonArchive) => {
        if (repair?.busy?.value) return;
        archiveNameDialogTitle.value = settingsTxt.value.dialogRenameArchive;
        archiveNameDialogInputValue.value = item.name;
        archiveNameDialogPlaceholder.value = settingsTxt.value.placeholderArchiveName;
        archiveNameDialogExcludeId.value = item.id;
        archiveNameDialogCallback.value = (name: string) => {
            void (async () => {
                const normalizedName = normalizeArchiveName(name.trim());
                if (!normalizedName) {
                    showMessageError(settingsTxt.value.msgArchiveNameEmpty);
                    return;
                }
                if (archives.value.some((archive) => archive.id !== item.id && archive.name === normalizedName)) {
                    showMessageError(settingsTxt.value.archiveDialogErrNameDuplicate);
                    return;
                }
                const saveSuccess = await renameArchive(item.id, normalizedName);
                if (saveSuccess && !isTabPageClosing.value) {
                    showMessageSuccess(settingsTxt.value.msgArchiveRenameSuccess);
                }
            })();
        };
        archiveNameDialogVisible.value = true;
    };

    return {
        handleArchiveNameConfirm,
        handleArchiveNameCancel,
        handleCreateArchiveTab,
        handleDuplicateArchive,
        handleArchiveCommand,
        handleRenameArchive,
        handleDeleteArchive,
        scheduleActiveArchiveAutoSave,
        flushActiveArchive,
        markEditorSyncedWithActiveArchive,
        restorePendingArchiveIfNeeded,
        disposeArchiveAutoSave: cancelPendingAutoSave,
    };
}
