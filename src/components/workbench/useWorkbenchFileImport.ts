import { ref } from 'vue';

import { showMessageError, showMessageSuccess } from '@/utils/jsonToolMessage';

import { createLatestOperationGuard } from '../../utils/asyncOperationGuard';
import { getErrorMessage } from '../../utils/common';
import { captureEditorSnapshot } from '../../utils/monaco/editorSnapshot';

import type { WorkbenchCoreRefs, WorkbenchDocumentState, WorkbenchEngineServices } from './context';
import type { useWorkbenchEditors } from './editor/useWorkbenchEditors';

type EditorsApi = ReturnType<typeof useWorkbenchEditors>;

interface UseWorkbenchFileImportDeps {
    core: Pick<WorkbenchCoreRefs, 'runtime' | 'settingsTxt' | 'isTabPageClosing'>;
    document: Pick<
        WorkbenchDocumentState,
        'outputType' | 'maxLevel' | 'selectedLevel' | 'maxFoldableLevel' | 'isInputDragActive' | 'inputDragEnterDepth'
    >;
    engine: Pick<WorkbenchEngineServices, 'repair' | 'MAX_FILE_SIZE'>;
    editors: Pick<EditorsApi, 'setInputEditorValue' | 'setOutputEditorValue' | 'clearOutputFoldingInfo'>;
    onAfterImport?: () => void;
}

/**
 * 普通模式下本地 JSON 文件选择、读取与拖拽导入。
 */
export function useWorkbenchFileImport(deps: UseWorkbenchFileImportDeps) {
    const { runtime, settingsTxt, isTabPageClosing } = deps.core;
    const { outputType, maxLevel, selectedLevel, maxFoldableLevel, isInputDragActive, inputDragEnterDepth } = deps.document;
    const { repair, MAX_FILE_SIZE } = deps.engine;
    const { setInputEditorValue, setOutputEditorValue, clearOutputFoldingInfo } = deps.editors;
    const { onAfterImport } = deps;

    const resetInputDragState = () => {
        inputDragEnterDepth.value = 0;
        isInputDragActive.value = false;
    };

    const isFileDragEvent = (event: DragEvent): boolean => {
        const types = event.dataTransfer?.types;
        if (!types) return false;
        return Array.from(types).includes('Files');
    };

    const inputFileGuard = createLatestOperationGuard();
    const processInputFileUpload = async (file: File | null | undefined) => {
        const inputIsCurrent = captureEditorSnapshot(() => runtime.inputEditor);
        const outputIsCurrent = captureEditorSnapshot(() => runtime.outputEditor);
        const isCurrent = inputFileGuard.begin(
            () => !isTabPageClosing.value && inputIsCurrent() && outputIsCurrent(),
        );
        if (!file) {
            showMessageError(settingsTxt.value.msgFileGetFail);
            return;
        }

        try {
            if (file.name.length > 255) {
                showMessageError(settingsTxt.value.msgFileNameTooLong);
                return;
            }

            if (!file.name.toLowerCase().endsWith('.json')) {
                showMessageError(settingsTxt.value.msgFileOnlyJson);
                return;
            }

            if (file.size > MAX_FILE_SIZE) {
                showMessageError(settingsTxt.value.msgFileTooLarge);
                return;
            }

            if (file.type && !['application/json', 'text/plain'].includes(file.type)) {
                showMessageError(settingsTxt.value.msgFileWrongType);
                return;
            }

            // 读取文件内容（优先 Blob/File.text，兼容 Safari 锁定模式禁掉 FileReader 的环境）
            let content: string;
            if (typeof file.text === 'function') {
                try {
                    content = await file.text();
                } catch {
                    throw new Error(settingsTxt.value.msgFileReadError);
                }
            } else if (typeof FileReader !== 'undefined') {
                content = await new Promise<string>((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = (e) => {
                        if (e.target?.result) {
                            resolve(e.target.result as string);
                        } else {
                            reject(new Error(settingsTxt.value.msgFileReadFail));
                        }
                    };
                    reader.onerror = () => reject(new Error(settingsTxt.value.msgFileReadError));
                    reader.readAsText(file, 'utf-8');
                });
            } else if (typeof Response !== 'undefined') {
                try {
                    content = await new Response(file).text();
                } catch {
                    throw new Error(settingsTxt.value.msgFileReadError);
                }
            } else {
                throw new Error(settingsTxt.value.msgFileReadError);
            }
            if (!content) {
                throw new Error(settingsTxt.value.msgFileReadFail);
            }

            if (!isCurrent()) return;
            // 切换为新上传文件时先重置旧文件的层级状态，待新文件层级分析完成后再应用默认层级
            maxLevel.value = 0;
            selectedLevel.value = 0;
            maxFoldableLevel.value = null;

            const formattedContent = content;

            if (runtime.inputEditor) {
                setInputEditorValue(formattedContent, 'json');
                if (typeof onAfterImport === 'function') onAfterImport();
            }

            if (runtime.outputEditor) {
                clearOutputFoldingInfo();
                outputType.value = 'json';
                setOutputEditorValue('', 'json', true);
            }

            showMessageSuccess(settingsTxt.value.msgFileUploadSuccessLoaded);
        } catch (error: unknown) {
            if (isCurrent()) showMessageError(settingsTxt.value.msgFileProcessFail(getErrorMessage(error)));
        }
    };

    // 文件上传
    const inputFilePicker = ref<HTMLInputElement | null>(null);
    const openInputFilePicker = () => {
        const input = inputFilePicker.value;
        if (!input || repair.repairing.value || isTabPageClosing.value) return;
        // 在弹出系统文件选择框前先让当前触发按钮失焦，避免弹窗关闭后焦点残留。
        if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
        }
        // 在原始点击或键盘激活手势中打开浏览器文件选择器。
        input.value = '';
        input.click();
    };
    const handleFileUpload = async (event: Event) => {
        const input = event.currentTarget as HTMLInputElement | null;
        const file = input?.files?.[0];
        // 释放 FileList 引用，并允许在导入成功或失败后再次选择同一文件。
        if (input) input.value = '';
        if (!file || repair.repairing.value || isTabPageClosing.value) return;
        await processInputFileUpload(file);
    };

    const handleInputDragEnter = (event: DragEvent) => {
        if (!isFileDragEvent(event)) return;
        inputDragEnterDepth.value += 1;
        isInputDragActive.value = true;
        if (event.dataTransfer) {
            event.dataTransfer.dropEffect = 'copy';
        }
    };

    const handleInputDragOver = (event: DragEvent) => {
        if (!isFileDragEvent(event)) return;
        isInputDragActive.value = true;
        if (event.dataTransfer) {
            event.dataTransfer.dropEffect = 'copy';
        }
    };

    const handleInputDragLeave = (event: DragEvent) => {
        if (!isFileDragEvent(event)) return;
        const currentTarget = event.currentTarget as HTMLElement | null;
        const relatedTarget = event.relatedTarget as Node | null;
        if (currentTarget && relatedTarget && currentTarget.contains(relatedTarget)) {
            return;
        }
        inputDragEnterDepth.value = Math.max(0, inputDragEnterDepth.value - 1);
        if (inputDragEnterDepth.value === 0) {
            isInputDragActive.value = false;
        }
    };

    const handleInputFileDrop = async (event: DragEvent) => {
        if (!isFileDragEvent(event)) return;
        const files = event.dataTransfer?.files;
        resetInputDragState();
        if (!files || files.length === 0) {
            showMessageError(settingsTxt.value.msgFileGetFail);
            return;
        }
        await processInputFileUpload(files[0] ?? null);
    };

    return {
        inputFilePicker,
        openInputFilePicker,
        handleFileUpload,
        handleInputDragEnter,
        handleInputDragOver,
        handleInputDragLeave,
        handleInputFileDrop,
    };
}
