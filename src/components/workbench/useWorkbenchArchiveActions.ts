import { showMessageError, showMessageSuccess } from '@/utils/jsonToolMessage';

import { MAX_ARCHIVE_COUNT, type JsonArchive } from '../composables/useJsonArchives';
import { createLatestOperationGuard } from '../utils/asyncOperationGuard';
import { calculateByteSize } from '../utils/byteUtils';
import { detectInputLanguage, getErrorMessage, normalizeArchiveName } from '../utils/common';
import { loadJsonToolMessageBox } from '../utils/loadJsonToolMessageBox';
import { captureEditorSnapshot } from '../utils/monaco/editorSnapshot';
import { MAX_SINGLE_ARCHIVE_SIZE } from '../utils/storage/idb';

import type { WorkbenchArchiveBridge, WorkbenchCoreRefs, WorkbenchDialogsState, WorkbenchDocumentState, WorkbenchEngineServices } from './context';
import type { useWorkbenchEditors } from './useWorkbenchEditors';

type EditorsApi = ReturnType<typeof useWorkbenchEditors>;

export interface UseWorkbenchArchiveActionsDeps {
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

let archiveIdSeq = 0;
const createArchiveId = (): string => {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    return `${Date.now()}-${++archiveIdSeq}`;
};

// 按 0.1 MB 向上取整展示超限大小，避免 50.1 MB 被四舍五入成 “50MB 超过 50MB”。
const formatOverLimitMb = (size: number): number => Math.ceil((size / (1024 * 1024)) * 10) / 10;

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
        dragEnabledArchiveId,
        createArchive,
        updateArchiveContent,
        renameArchive,
        deleteArchive,
        readArchiveContent,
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

    const handleArchiveNameConfirm = (name: string) => {
        if (archiveNameDialogCallback.value) {
            archiveNameDialogCallback.value(name);
            archiveNameDialogCallback.value = null;
        }
    };

    const handleArchiveNameCancel = () => {
        archiveNameDialogCallback.value = null;
    };

    const getActiveArchive = (): JsonArchive | null => {
        if (!activeArchiveId.value) return null;
        return archives.value.find((item) => item.id === activeArchiveId.value) || null;
    };

    const handleSaveArchive = () => {
        if (repair?.busy?.value || !ensureProcessingFeatureAvailable()) return;
        if (!runtime.inputEditor) {
            showMessageError(settingsTxt.value.msgEditorNotInit);
            return;
        }

        let content = runtime.inputEditor.getValue() || '';
        if (!content.trim()) {
            showMessageError(settingsTxt.value.msgArchiveNoContent);
            return;
        }

        if (archives.value.length >= MAX_ARCHIVE_COUNT) {
            showMessageError(settingsTxt.value.msgArchiveCountReached(MAX_ARCHIVE_COUNT));
            return;
        }

        const size = calculateByteSize(content);
        if (size > MAX_SINGLE_ARCHIVE_SIZE) {
            showMessageError(settingsTxt.value.msgArchiveTooLarge(formatOverLimitMb(size)));
            return;
        }

        // Saving is direct: use the next number, then let the existing rename action edit it.
        const nextNum = findNextArchiveNumber();
        const name = normalizeArchiveName(`${nextNum}`) || '1';
        const archive: JsonArchive = { id: createArchiveId(), name, size };

        const savePromise = createArchive(archive, content);
        content = '';
        void savePromise.then((saveSuccess) => {
            if (saveSuccess && !isTabPageClosing.value) {
                showMessageSuccess(settingsTxt.value.msgArchiveSavedWithSize(getArchivesTotalSizeInfo()));
            }
        });
    };

    const archiveLoadGuard = createLatestOperationGuard();
    const handleArchiveCommand = async (command: string) => {
        if (repair?.busy?.value) return;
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

        const inputIsCurrent = captureEditorSnapshot(() => runtime.inputEditor);
        const isCurrent = archiveLoadGuard.begin(
            () => !isTabPageClosing.value && inputIsCurrent() && !(repair?.busy?.value),
        );

        let content: string | null = null;
        try {
            content = await readArchiveContent(archive.id);
        } catch (error: unknown) {
            if (!isCurrent()) return;
            showMessageError(settingsTxt.value.msgArchiveLoadFail(getErrorMessage(error, settingsTxt.value.msgArchiveStorageError)));
            return;
        }
        if (!isCurrent()) {
            content = null;
            return;
        }
        if (content === null) {
            await deleteArchive(archive.id);
            showMessageError(settingsTxt.value.msgArchiveNotFound);
            return;
        }

        const language = detectInputLanguage(content);
        maxLevel.value = 0;
        selectedLevel.value = 0;
        maxFoldableLevel.value = null;

        setInputEditorValue(content, language);

        const detectedIndent = detectArchiveIndentStyle(content);
        content = null;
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

        activeArchiveId.value = archive.id;
        showMessageSuccess(settingsTxt.value.msgArchiveLoaded(archive.name));
    };

    const handleRefreshArchive = async (item: JsonArchive) => {
        if (repair?.busy?.value) return;
        if (!runtime.inputEditor) {
            showMessageError(settingsTxt.value.msgEditorNotInit);
            return;
        }

        let newContent = runtime.inputEditor.getValue() || '';
        if (!newContent.trim()) {
            showMessageError(settingsTxt.value.msgArchiveRefreshNoContent);
            return;
        }

        const newSize = calculateByteSize(newContent);
        if (newSize > MAX_SINGLE_ARCHIVE_SIZE) {
            showMessageError(settingsTxt.value.msgArchiveRefreshTooLarge(formatOverLimitMb(newSize)));
            return;
        }

        if (!archives.value.some((archive) => archive.id === item.id)) {
            showMessageError(settingsTxt.value.msgArchiveNotFound);
            return;
        }

        try {
            const savePromise = updateArchiveContent(item.id, newContent, newSize);
            newContent = '';
            const saveSuccess = await savePromise;
            if (saveSuccess && !isTabPageClosing.value) {
                showMessageSuccess(settingsTxt.value.msgArchiveRefreshSuccess(getArchivesTotalSizeInfo()));
            }
        } catch (error: unknown) {
            showMessageError(settingsTxt.value.msgArchiveUpdateFail(getErrorMessage(error)));
        }
    };

    const handleDeleteArchive = async (item: JsonArchive) => {
        if (repair?.busy?.value) return;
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

        if (isTabPageClosing.value || repair?.busy?.value) return;
        const saveSuccess = await deleteArchive(item.id);
        if (saveSuccess && !isTabPageClosing.value) {
            showMessageSuccess(settingsTxt.value.msgArchiveDeletedWithSize(getArchivesTotalSizeInfo()));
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
