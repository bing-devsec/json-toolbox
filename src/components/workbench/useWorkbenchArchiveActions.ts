import { showMessageError, showMessageSuccess } from '@/utils/jsonToolMessage';

import { MAX_ARCHIVE_COUNT, type JsonArchive } from '../composables/useJsonArchives';
import { getDefaultFoldLevel } from '../composables/useJsonFoldingLevels';
import { calculateByteSize } from '../utils/byteUtils';
import { getErrorMessage, normalizeArchiveName } from '../utils/common';
import { loadJsonToolMessageBox } from '../utils/loadJsonToolMessageBox';
import { calculateMaxLevel } from '../utils/sort/jsonStructure';
import { MAX_SINGLE_ARCHIVE_SIZE } from '../utils/storage/idb';

import type { WorkbenchArchiveBridge, WorkbenchCoreRefs, WorkbenchDialogsState, WorkbenchDocumentState } from './context';
import type { useWorkbenchEditors } from './useWorkbenchEditors';

type EditorsApi = ReturnType<typeof useWorkbenchEditors>;

export interface UseWorkbenchArchiveActionsDeps {
    core: Pick<WorkbenchCoreRefs, 'runtime' | 'settingsTxt' | 'isTabPageClosing'>;
    document: Pick<WorkbenchDocumentState, 'maxLevel' | 'selectedLevel'>;
    dialogs: Pick<
        WorkbenchDialogsState,
        | 'archiveNameDialogVisible'
        | 'archiveNameDialogTitle'
        | 'archiveNameDialogInputValue'
        | 'archiveNameDialogPlaceholder'
        | 'archiveNameDialogExcludeId'
        | 'archiveNameDialogCallback'
    >;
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

/**
 * 工作台存档创建、加载、更新、重命名与删除动作。
 */
export function useWorkbenchArchiveActions(deps: UseWorkbenchArchiveActionsDeps) {
    const { runtime, settingsTxt, isTabPageClosing } = deps.core;
    const { maxLevel, selectedLevel } = deps.document;
    const {
        archiveNameDialogVisible,
        archiveNameDialogTitle,
        archiveNameDialogInputValue,
        archiveNameDialogPlaceholder,
        archiveNameDialogExcludeId,
        archiveNameDialogCallback,
    } = deps.dialogs;
    const {
        archives,
        activeArchiveId,
        dragEnabledArchiveId,
        saveArchives,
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
        archives.value.forEach((archive) => {
            const name = archive.name.trim();
            if (/^\d+$/.test(name)) {
                const num = parseInt(name, 10);
                if (!isNaN(num)) {
                    usedNumbers.add(num);
                }
            }
        });

        let nextNum = 1;
        while (usedNumbers.has(nextNum) && nextNum <= MAX_ARCHIVE_COUNT) {
            nextNum++;
        }

        return nextNum;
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

    const calculateArchiveSize = (content: string): number => {
        return calculateByteSize(content);
    };

    const getActiveArchive = (): JsonArchive | null => {
        if (!activeArchiveId.value) return null;
        return archives.value.find((item) => item.id === activeArchiveId.value) || null;
    };

    const handleSaveArchive = () => {
        if (!ensureProcessingFeatureAvailable()) return;
        if (!runtime.inputEditor) {
            showMessageError(settingsTxt.value.msgEditorNotInit);
            return;
        }

        const content = runtime.inputEditor.getValue() || '';
        if (!content.trim()) {
            showMessageError(settingsTxt.value.msgArchiveNoContent);
            return;
        }

        if (archives.value.length >= MAX_ARCHIVE_COUNT) {
            showMessageError(settingsTxt.value.msgArchiveCountReached(MAX_ARCHIVE_COUNT));
            return;
        }

        const size = calculateArchiveSize(content);
        if (size > MAX_SINGLE_ARCHIVE_SIZE) {
            showMessageError(settingsTxt.value.msgArchiveTooLarge(Math.round(size / (1024 * 1024))));
            return;
        }

        // Saving is direct: use the next number, then let the existing rename action edit it.
        const nextNum = findNextArchiveNumber();
        let name = normalizeArchiveName(`${nextNum}`);
        if (!name) name = '1';

        const id = `${Date.now()}-${archives.value.length + 1}`;
        const archive: JsonArchive = {
            id,
            name,
            size,
            content,
        };

        archives.value.unshift(archive);
        activeArchiveId.value = archive.id;
        void (async () => {
            const saveSuccess = await saveArchives();
            if (saveSuccess) {
                showMessageSuccess(settingsTxt.value.msgArchiveSavedWithSize(getArchivesTotalSizeInfo()));
            } else {
                const failedIndex = archives.value.indexOf(archive);
                if (failedIndex >= 0) archives.value.splice(failedIndex, 1);
                if (activeArchiveId.value === archive.id) {
                    activeArchiveId.value = null;
                }
            }
        })();
    };

    const handleArchiveCommand = async (command: string) => {
        dragEnabledArchiveId.value = null;
        const archive = archives.value.find((item) => item.id === command);
        if (!archive) {
            showMessageError(settingsTxt.value.msgArchiveNotFound);
            return;
        }

        if (!runtime.inputEditor) {
            showMessageError(settingsTxt.value.msgEditorNotInit);
            return;
        }

        setInputEditorValue(archive.content, 'json');

        const detectArchiveIndentStyle = (text: string): { size: number; insertSpaces: boolean } => {
            const lines = text.split('\n');
            for (const line of lines) {
                const match = line.match(/^[ \t]+(?=\S)/);
                if (match) {
                    const indentStr = match[0];
                    if (indentStr.includes('\t')) {
                        return { size: 4, insertSpaces: false };
                    }
                    return { size: indentStr.length || 2, insertSpaces: true };
                }
            }
            return { size: 2, insertSpaces: true };
        };

        const detectedIndent = detectArchiveIndentStyle(archive.content);
        const model = runtime.inputEditor.getModel();
        if (model) {
            updateModelDisplayOptions(model, detectedIndent.size, detectedIndent.insertSpaces);
        }
        updateEditorDisplayIndentOptions(runtime.inputEditor, detectedIndent.size);

        if (runtime.outputEditor) {
            clearOutputFoldingInfo();
            setOutputEditorValue('', 'json', true);
        }

        selectedLevel.value = 0;

        try {
            const parsed = JSON.parse(archive.content);
            maxLevel.value = calculateMaxLevel(parsed);
            selectedLevel.value = getDefaultFoldLevel(maxLevel.value);
        } catch {
            maxLevel.value = 0;
        }

        activeArchiveId.value = archive.id;
        showMessageSuccess(settingsTxt.value.msgArchiveLoaded(archive.name));
    };

    const handleRefreshArchive = async (item: JsonArchive) => {
        if (!runtime.inputEditor) {
            showMessageError(settingsTxt.value.msgEditorNotInit);
            return;
        }

        const newContent = runtime.inputEditor.getValue() || '';
        if (!newContent.trim()) {
            showMessageError(settingsTxt.value.msgArchiveRefreshNoContent);
            return;
        }

        const newSize = calculateArchiveSize(newContent);
        if (newSize > MAX_SINGLE_ARCHIVE_SIZE) {
            showMessageError(settingsTxt.value.msgArchiveRefreshTooLarge(Math.round(newSize / (1024 * 1024))));
            return;
        }

        try {
            const index = archives.value.findIndex((a) => a.id === item.id);
            if (index !== -1) {
                const oldContent = archives.value[index].content;
                const oldSize = archives.value[index].size;

                archives.value[index].content = newContent;
                archives.value[index].size = newSize;

                const saveSuccess = await saveArchives();
                if (saveSuccess) {
                    showMessageSuccess(settingsTxt.value.msgArchiveRefreshSuccess(getArchivesTotalSizeInfo()));
                } else {
                    const currentIndex = archives.value.findIndex((a) => a.id === item.id);
                    if (currentIndex !== -1) {
                        archives.value[currentIndex].content = oldContent;
                        archives.value[currentIndex].size = oldSize;
                    }
                }
            } else {
                showMessageError(settingsTxt.value.msgArchiveNotFound);
            }
        } catch (error: unknown) {
            showMessageError(settingsTxt.value.msgArchiveUpdateFail(getErrorMessage(error)));
        }
    };

    const handleDeleteArchive = async (item: JsonArchive) => {
        let messageBox: Awaited<ReturnType<typeof loadJsonToolMessageBox>>;
        try {
            messageBox = await loadJsonToolMessageBox();
        } catch (error: unknown) {
            if (!isTabPageClosing.value) {
                showMessageError(settingsTxt.value.msgArchiveUpdateFail(error instanceof Error ? error.message : settingsTxt.value.msgUnknownError));
            }
            return;
        }
        if (isTabPageClosing.value || !archives.value.some((archive) => archive.id === item.id)) return;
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

        if (isTabPageClosing.value) return;
        const index = archives.value.findIndex((a) => a.id === item.id);
        if (index !== -1) {
            const deletedArchive = archives.value.splice(index, 1)[0];
            const saveSuccess = await saveArchives();
            if (saveSuccess) {
                if (activeArchiveId.value === item.id) {
                    activeArchiveId.value = null;
                }
                showMessageSuccess(settingsTxt.value.msgArchiveDeletedWithSize(getArchivesTotalSizeInfo()));
            } else {
                archives.value.splice(index, 0, deletedArchive);
            }
        }
    };

    const handleRenameArchive = (item: JsonArchive) => {
        archiveNameDialogTitle.value = settingsTxt.value.dialogRenameArchive;
        archiveNameDialogInputValue.value = item.name;
        archiveNameDialogPlaceholder.value = settingsTxt.value.placeholderArchiveName;
        archiveNameDialogExcludeId.value = item.id;
        archiveNameDialogCallback.value = (name: string) => {
            void (async () => {
                const normalizedName = normalizeArchiveName(name);
                if (!normalizedName) {
                    showMessageError(settingsTxt.value.msgArchiveNameEmpty);
                    return;
                }

                const oldName = item.name;
                item.name = normalizedName;
                const saveSuccess = await saveArchives();
                if (saveSuccess) {
                    showMessageSuccess(settingsTxt.value.msgArchiveRenameSuccess);
                } else {
                    item.name = oldName;
                }
            })();
        };
        archiveNameDialogVisible.value = true;
    };

    const handleRenameActiveArchive = () => {
        const archive = getActiveArchive();
        if (!archive) return;
        handleRenameArchive(archive);
    };

    const handleRefreshActiveArchive = async () => {
        const archive = getActiveArchive();
        if (!archive) return;
        await handleRefreshArchive(archive);
    };

    const handleDeleteActiveArchive = async () => {
        const archive = getActiveArchive();
        if (!archive) return;
        await handleDeleteArchive(archive);
    };

    return {
        handleArchiveNameConfirm,
        handleArchiveNameCancel,
        handleSaveArchive,
        handleArchiveCommand,
        handleRenameActiveArchive,
        handleRefreshActiveArchive,
        handleDeleteActiveArchive,
    };
}
