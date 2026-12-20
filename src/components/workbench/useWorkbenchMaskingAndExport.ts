import { shallowRef, watch } from 'vue';

import { showMessageError, showMessageSuccess, showMessageWarning } from '@/utils/jsonToolMessage';

import { getJsonToolOverlayTarget } from '../../themes/overlayTarget';
import { createLatestOperationGuard } from '../../utils/asyncOperationGuard';
import { calculateHash } from '../../utils/byteUtils';
import { getErrorMessage } from '../../utils/common';
import { getEffectiveLargeCharThreshold } from '../../utils/jsonComplexity';
import type { JsonToolOutputType } from '../../utils/jsonToolLocaleTransition';
import { loadJsonToolMessageBox } from '../../utils/loadJsonToolMessageBox';
import { captureEditorSnapshot } from '../../utils/monaco/editorSnapshot';
import { monacoApi } from '../../utils/monaco/monacoRuntime';

import type { WorkbenchCoreRefs, WorkbenchDialogsState, WorkbenchDocumentState, WorkbenchEngineServices } from './context';
import type { useWorkbenchEditors } from './editor/useWorkbenchEditors';

type EditorsApi = ReturnType<typeof useWorkbenchEditors>;

interface DataMaskingApplyMeta {
    originalJson: string;
    maskedCount: number;
    comparisonId?: string;
}

interface UseWorkbenchMaskingAndExportDeps {
    core: Pick<WorkbenchCoreRefs, 'runtime' | 'settingsTxt' | 'isTabPageClosing'>;
    document: Pick<WorkbenchDocumentState, 'outputType'>;
    dialogs: Pick<WorkbenchDialogsState, 'dataMaskingDialogVisible'>;
    engine: Pick<WorkbenchEngineServices, 'preprocessJSON'>;
    editors: Pick<EditorsApi, 'ensureProcessingFeatureAvailable' | 'writeProcessingResultToOutput'>;
    callbacks: {
        openMaskingComparisonById: (comparisonId: string) => boolean;
        deleteMaskingComparisonById?: (comparisonId: string) => Promise<void> | void;
    };
}

export function useWorkbenchMaskingAndExport(deps: UseWorkbenchMaskingAndExportDeps) {
    const { runtime, settingsTxt, isTabPageClosing } = deps.core;
    const { outputType } = deps.document;
    const { dataMaskingDialogVisible } = deps.dialogs;
    const { preprocessJSON } = deps.engine;
    const { ensureProcessingFeatureAvailable, writeProcessingResultToOutput } = deps.editors;
    const { openMaskingComparisonById, deleteMaskingComparisonById } = deps.callbacks;

    const maskingDialogInputSnapshot = shallowRef('');
    watch(dataMaskingDialogVisible, (visible) => {
        if (!visible) maskingDialogInputSnapshot.value = '';
    });

    // 打开数据脱敏对话框
    const openDataMaskingDialog = () => {
        if (!ensureProcessingFeatureAvailable()) return;
        if (!runtime.inputEditor) {
            showMessageWarning(settingsTxt.value.msgEditorNotInit);
            return;
        }

        const jsonData = runtime.inputEditor.getValue();
        if (!jsonData || !jsonData.trim()) {
            showMessageError(settingsTxt.value.msgInputJsonRequired);
            return;
        }

        // 大文件跳过主线程同步解析，交由 Worker 执行脱敏时再统一校验
        if (jsonData.length < getEffectiveLargeCharThreshold()) {
            try {
                JSON.parse(jsonData);
            } catch {
                try {
                    preprocessJSON(jsonData);
                } catch {
                    showMessageError(settingsTxt.value.msgMaskingInvalidJson);
                    return;
                }
            }
        }

        maskingDialogInputSnapshot.value = jsonData;
        dataMaskingDialogVisible.value = true;
    };

    // 处理数据脱敏应用：输出到预览区；脱敏字段大于 0 时提示是否查看脱敏前后 Diff
    const maskingApplyGuard = createLatestOperationGuard();
    const handleDataMaskingApply = async (maskedJson: string, meta?: DataMaskingApplyMeta) => {
        if (!ensureProcessingFeatureAvailable()) return;
        const inputIsCurrent = captureEditorSnapshot(() => runtime.inputEditor);
        const maskedCount = meta?.maskedCount ?? 0;
        const originalJson = meta?.originalJson ?? '';
        const preSavedComparisonId = meta?.comparisonId ?? '';
        const isNotClosingCurrent = maskingApplyGuard.begin(() => !isTabPageClosing.value);
        try {
            if (!writeProcessingResultToOutput(maskedJson, 'json')) return;
            const outputIsCurrent = captureEditorSnapshot(() => runtime.outputEditor);

            if (maskedCount <= 0) {
                showMessageSuccess(settingsTxt.value.msgMaskingSuccess(0));
                return;
            }

            const isCurrent = () => isNotClosingCurrent() && inputIsCurrent() && outputIsCurrent();

            let comparisonId = preSavedComparisonId;
            let messageBox: Awaited<ReturnType<typeof loadJsonToolMessageBox>>;
            try {
                if (comparisonId) {
                    messageBox = await loadJsonToolMessageBox();
                    if (!isCurrent()) {
                        if (typeof deleteMaskingComparisonById === 'function') void deleteMaskingComparisonById(comparisonId);
                        return;
                    }
                } else {
                    const [{ saveMaskingSnapshot }, loadedMessageBox] = await Promise.all([
                        import('../../utils/masking/maskingSnapshots'),
                        loadJsonToolMessageBox(),
                    ]);
                    if (!isCurrent()) return;
                    comparisonId = await saveMaskingSnapshot(originalJson, maskedJson);
                    messageBox = loadedMessageBox;
                }
            } catch {
                if (isCurrent()) showMessageSuccess(settingsTxt.value.msgMaskingSuccess(maskedCount));
                return;
            }

            if (!isCurrent()) {
                if (comparisonId && typeof deleteMaskingComparisonById === 'function') void deleteMaskingComparisonById(comparisonId);
                return;
            }
            void messageBox.confirm(
                settingsTxt.value.maskingSuccessPrompt(maskedCount),
                settingsTxt.value.maskingSuccessTitle,
                {
                    appendTo: getJsonToolOverlayTarget(),
                    confirmButtonText: settingsTxt.value.maskingViewDiff,
                    cancelButtonText: settingsTxt.value.maskingSkip,
                    closeOnClickModal: false,
                    customClass: 'json-repair-success-dialog',
                    modalClass: 'json-repair-success-overlay',
                    beforeClose: (action, _instance, done) => {
                        // 在退出动画开始前、仍处于点击手势上下文中同步打开对比标签页；若弹窗被拦截则保留该唯一 Diff 入口以便重试。
                        if (action === 'confirm' && !openMaskingComparisonById(comparisonId)) return;
                        if (action !== 'confirm' && typeof deleteMaskingComparisonById === 'function') void deleteMaskingComparisonById(comparisonId);
                        done();
                    },
                },
            ).catch(() => {});
        } catch (error: unknown) {
            if (isNotClosingCurrent()) {
                showMessageError(settingsTxt.value.msgMaskingApplyFail(getErrorMessage(error, settingsTxt.value.msgUnknownError)));
            }
        }
    };

    // 获取输入编辑器内容
    // 复制输出
    const copyOutput = async () => {
        try {
            const value = runtime.outputEditor?.getValue() || '';
            if (!value) {
                showMessageWarning(settingsTxt.value.msgNoCopyContent);
                return;
            }

            try {
                await navigator.clipboard.writeText(value);
                showMessageSuccess(settingsTxt.value.msgCopySuccess);
            } catch {
                showMessageError(settingsTxt.value.msgCopyFailManual);
                runtime.outputEditor?.focus();
                runtime.outputEditor?.getModel()?.getFullModelRange();
                runtime.outputEditor?.setSelection(runtime.outputEditor.getModel()?.getFullModelRange() || new monacoApi.Range(0, 0, 0, 0));
            }
        } catch {
            showMessageError(settingsTxt.value.msgCopyFailManual);
        }
    };

    // 下载内容
    const downloadOutput = async () => {
        const downloadType = outputType.value;
        const content = runtime.outputEditor?.getValue();
        if (!content) {
            showMessageWarning(settingsTxt.value.msgNoDownloadContent);
            return;
        }

        try {
            const fullHash = await calculateHash(content);
            const hash = fullHash.substring(0, 32);

            const fileExtensionMap: Record<JsonToolOutputType, string> = {
                json: '.json',
                yaml: '.yaml',
                toml: '.toml',
                xml: '.xml',
                go: '.go',
                typescript: '.ts',
                java: '.java',
                python: '.py',
                cpp: '.hpp',
                text: '.txt',
            };
            const fileExtension = fileExtensionMap[downloadType];

            const mimeTypeMap: Record<JsonToolOutputType, string> = {
                json: 'application/json',
                yaml: 'text/yaml',
                toml: 'text/plain',
                xml: 'application/xml',
                go: 'text/plain',
                typescript: 'text/typescript',
                java: 'text/x-java-source',
                python: 'text/x-python',
                cpp: 'text/x-c++hdr',
                text: 'text/plain',
            };
            const mimeType = mimeTypeMap[downloadType];

            const blob = new Blob([content], { type: mimeType });
            const url = URL.createObjectURL(blob);

            const link = document.createElement('a');
            link.href = url;
            link.download = `${hash}${fileExtension}`;
            document.body.appendChild(link);
            link.click();

            document.body.removeChild(link);
            URL.revokeObjectURL(url);

            showMessageSuccess(settingsTxt.value.msgDownloadSuccess);
        } catch (error: unknown) {
            showMessageError(settingsTxt.value.msgDownloadFailWithErr(getErrorMessage(error, settingsTxt.value.msgUnknownError)));
        }
    };

    return {
        maskingDialogInputSnapshot,
        openDataMaskingDialog,
        handleDataMaskingApply,
        copyOutput,
        downloadOutput,
    };
}
