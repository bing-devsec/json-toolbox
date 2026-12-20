<template>
    <div>
        <el-dialog
            :append-to="themeOverlayTarget"
            v-model="dialogVisible"
            class="data-masking-dialog-wrapper"
            :close-on-click-modal="false"
            :show-close="false"
            :align-center="false"
            top="43px"
            width="850px"
            @close="handleDialogClose">
            <template #header="{ titleId }">
                <div class="dialog-header">
                    <span :id="titleId" class="dialog-title">{{ maskTxt.title }}</span>
                    <DialogCloseButton :aria-label="maskTxt.closeAria" @click="dialogVisible = false"></DialogCloseButton>
                </div>
            </template>
            <div class="data-masking-dialog">
                <!-- 模式选择页（无默认进入模式） -->
                <div v-if="viewMode === 'select'" class="mode-selector-view">
                    <div class="mode-cards-grid">
                        <button type="button" class="mode-card" @click="enterBuiltinMode">
                            <div class="mode-card-header">
                                <span class="mode-card-icon"><Hide></Hide></span>
                                <span class="mode-card-title">{{ maskTxt.modeBuiltinTitle }}</span>
                            </div>
                            <p class="mode-card-desc">{{ maskTxt.modeBuiltinDesc }}</p>
                            <div class="mode-card-tags">{{ maskTxt.modeBuiltinTags }}</div>
                            <span class="mode-card-action">
                                {{ maskTxt.modeBuiltinAction }}
                                <el-icon><ArrowRight></ArrowRight></el-icon>
                            </span>
                        </button>

                        <button type="button" class="mode-card" @click="enterCustomMode">
                            <div class="mode-card-header">
                                <span class="mode-card-icon"><Operation></Operation></span>
                                <span class="mode-card-title">{{ maskTxt.modeCustomTitle }}</span>
                            </div>
                            <p class="mode-card-desc">{{ maskTxt.modeCustomDesc }}</p>
                            <div class="mode-card-tags">{{ maskTxt.modeCustomTags }}</div>
                            <span class="mode-card-action">
                                {{ maskTxt.modeCustomAction }}
                                <el-icon><ArrowRight></ArrowRight></el-icon>
                            </span>
                        </button>
                    </div>
                </div>

                <!-- 路径 1 & 2 公共返回栏 -->
                <div v-if="viewMode !== 'select'" class="mode-subview-nav">
                    <el-button size="small" :disabled="applying" @click="backToModeSelector">
                        <el-icon class="header-action-icon"><ArrowLeft></ArrowLeft></el-icon>
                        {{ maskTxt.btnBackToModes }}
                    </el-button>
                </div>

                <!-- 路径 1：内置脱敏 -->
                <DataMaskingBuiltinPanel
                    v-if="viewMode === 'builtin'"
                    :model-value="builtinConfig"
                    :scan-counts="builtinScanCounts"
                    :is-large-input="isLargeBuiltinScanSkipped"
                    :is-scanning="builtinScanLoading"
                    :mask-txt="maskTxt"
                    @update:model-value="handleBuiltinConfigUpdate">
                </DataMaskingBuiltinPanel>

                <!-- 路径 2：自定义规则脱敏 -->
                <DataMaskingCustomPanel
                    v-else-if="viewMode === 'custom'"
                    ref="customPanelRef"
                    :current-rule="currentRule"
                    :saved-rules-list="savedRulesList"
                    :json-data="props.jsonData"
                    :mask-txt="maskTxt"
                    @open-path-help="openPathHelpDialog"
                    @reset-rule="resetCurrentRule"
                    @save-rule="saveCurrentRule"
                    @open-manage-rules="openManageRulesDialog">
                </DataMaskingCustomPanel>
            </div>

            <template #footer>
                <div class="dialog-footer">
                    <el-button @click="handleDialogClose">{{ maskTxt.btnCancel }}</el-button>
                    <el-button
                        v-if="viewMode !== 'select'"
                        type="primary"
                        :loading="applying"
                        @click="viewMode === 'builtin' ? confirmBuiltinApply() : confirmApply()">
                        {{ applying ? maskTxt.btnApplying : maskTxt.btnApply }}
                    </el-button>
                </div>
            </template>
        </el-dialog>

        <DataMaskingManageRulesDialog
            v-model="manageRulesDialogVisible"
            :saved-rules-list="savedRulesList"
            :mask-txt="maskTxt"
            @load="loadRule"
            @delete="executeDelete">
        </DataMaskingManageRulesDialog>

        <DataMaskingPathHelpDialog v-model="pathHelpDialogVisible" :mask-txt="maskTxt"></DataMaskingPathHelpDialog>
    </div>
</template>

<script setup lang="ts">
import { ArrowLeft, ArrowRight, Hide, Operation } from '@element-plus/icons-vue';
import { ElButton, ElDialog, ElIcon } from 'element-plus';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import 'element-plus/es/components/button/style/css';
import 'element-plus/es/components/dialog/style/css';
import 'element-plus/es/components/icon/style/css';

import { showMessageError, showMessageSuccess, showMessageWarning } from '@/utils/jsonToolMessage';

import { getJsonToolOverlayTarget, useJsonToolOverlayTarget } from '../../../themes/overlayTarget';
import { getErrorMessage } from '../../../utils/common';
import { getMaskTxt, type MaskTxt } from '../../../utils/i18n/dataMasking';
import { JSON_MAX_FILE_SIZE } from '../../../utils/jsonComplexity';
import { loadJsonToolMessageBox } from '../../../utils/loadJsonToolMessageBox';
import { BUILTIN_FIELD_TYPES, BUILTIN_SCAN_SYNC_MAX_CHARS, scanBuiltinMaskingCounts, type BuiltinMaskingConfig, type BuiltinScanCounts } from '../../../utils/masking/builtinMasking';
import { compareRuleContent, MaskingInvalidJsonError, validateMaskingRule, type MaskingRule, type SavedRule } from '../../../utils/masking/maskingEngine';
import { startBuiltinMaskingTask, startBuiltinScanTask, startMaskingTask, type MaskingAuxTask, type MaskingTask } from '../../../utils/masking/maskingWorkerClient';
import { clearLastMaskingRule, cloneRuleWithIds, createBlankMaskingRule, loadLastMaskingRule, loadSavedRules, MAX_SAVED_RULES, saveLastMaskingRule, saveSavedRules, stripRuleRuntimeFields } from '../../../utils/masking/ruleStorage';
import DialogCloseButton from '../DialogCloseButton.vue';

import DataMaskingBuiltinPanel from './DataMaskingBuiltinPanel.vue';
import DataMaskingCustomPanel from './DataMaskingCustomPanel.vue';
import DataMaskingManageRulesDialog from './DataMaskingManageRulesDialog.vue';
import DataMaskingPathHelpDialog from './DataMaskingPathHelpDialog.vue';
import { extractPromptInputValue, formatRuleSaveTime, resolveMaskingValidationErrorMessage } from './dataMaskingDialogHelpers';

const themeOverlayTarget = useJsonToolOverlayTarget();

interface Props {
    modelValue: boolean;
    jsonData: string;
    locale?: 'zh' | 'en';
}

const props = defineProps<Props>();

const emit = defineEmits<{
    'update:modelValue': [value: boolean];
    apply: [maskedJson: string, meta: { originalJson: string; maskedCount: number; comparisonId?: string }];
}>();

const maskTxt = computed<MaskTxt>(() => getMaskTxt(props.locale));

const dialogVisible = computed({
    get: () => props.modelValue,
    set: (value) => emit('update:modelValue', value),
});

type MaskingDialogViewMode = 'select' | 'builtin' | 'custom';

const viewMode = ref<MaskingDialogViewMode>('select');
const customPanelRef = ref<InstanceType<typeof DataMaskingCustomPanel> | null>(null);
const builtinConfig = ref<BuiltinMaskingConfig>({
    fields: [...BUILTIN_FIELD_TYPES],
    stringStrategy: 'smart',
    stringFixedValue: '***',
    integerStrategy: 'maskString',
});
const builtinScanCounts = ref<BuiltinScanCounts | null>(null);
const builtinScanLoading = ref(false);
const isLargeBuiltinScanSkipped = computed(() => props.jsonData.length > JSON_MAX_FILE_SIZE);
let scannedBuiltinSource: string | null = null;
let activeBuiltinScanTask: MaskingAuxTask<BuiltinScanCounts | null> | null = null;
let userEditedBuiltinFields = false;

const suppressDirtyTracking = ref(false);
const currentRule = ref<MaskingRule>(loadLastMaskingRule());
const applying = ref(false);
const pathHelpDialogVisible = ref(false);
const savedRulesList = ref<SavedRule[]>([]);
const manageRulesDialogVisible = ref(false);

let activeMaskingTask: MaskingTask | null = null;
let isUnmounted = false;

const openPathHelpDialog = () => {
    pathHelpDialogVisible.value = true;
};

const loadSavedRulesList = () => {
    savedRulesList.value = loadSavedRules();
};

const persistSavedRulesList = () => {
    if (!saveSavedRules(savedRulesList.value)) {
        showMessageError(maskTxt.value.msgSaveRulesFail);
    }
};

onMounted(() => {
    loadSavedRulesList();
});

watch(
    currentRule,
    () => {
        if (suppressDirtyTracking.value) return;
        if (currentRule.value.isSaved) {
            suppressDirtyTracking.value = true;
            currentRule.value.isSaved = false;
            suppressDirtyTracking.value = false;
        }
        saveLastMaskingRule(currentRule.value);
    },
    { deep: true, flush: 'sync' },
);

const markRuleAsSaved = (ruleName: string) => {
    suppressDirtyTracking.value = true;
    currentRule.value.isSaved = true;
    currentRule.value.name = ruleName;
    saveLastMaskingRule(currentRule.value);
    suppressDirtyTracking.value = false;
};

const resetCurrentRule = () => {
    suppressDirtyTracking.value = true;
    currentRule.value = createBlankMaskingRule();
    clearLastMaskingRule();
    customPanelRef.value?.clearInputAndDragState();
    suppressDirtyTracking.value = false;
};

const saveCurrentRule = async () => {
    if (!currentRule.value.fieldPaths.some((fieldPath) => fieldPath.fieldPath.trim())) {
        showMessageWarning(maskTxt.value.msgFieldPathRequired);
        return;
    }

    let messageBox: Awaited<ReturnType<typeof loadJsonToolMessageBox>> | null = null;
    const ensureMessageBox = async () => {
        if (!messageBox) messageBox = await loadJsonToolMessageBox();
        return messageBox;
    };

    let ruleName = currentRule.value.name?.trim() || '';
    if (!ruleName) {
        try {
            const box = await ensureMessageBox();
            if (isUnmounted) return;
            const promptResult: unknown = await box.prompt('', maskTxt.value.promptRuleNameTitle, {
                appendTo: getJsonToolOverlayTarget(),
                confirmButtonText: maskTxt.value.btnConfirm,
                cancelButtonText: maskTxt.value.btnCancel,
                inputPlaceholder: maskTxt.value.promptRuleNameMessage,
                inputValidator: (value) => {
                    if (!value || !value.trim()) {
                        return maskTxt.value.msgRuleNameEmpty;
                    }
                    if (value.length > 30) {
                        return maskTxt.value.msgRuleNameTooLong;
                    }
                    return true;
                },
            });
            if (isUnmounted) return;
            const inputName = extractPromptInputValue(promptResult);
            if (inputName && inputName.trim()) {
                ruleName = inputName.trim();
                currentRule.value.name = ruleName;
            } else {
                return;
            }
        } catch {
            return;
        }
    }

    const validation = validateMaskingRule(currentRule.value, { requireName: true });
    if (!validation.valid) {
        showMessageError(resolveMaskingValidationErrorMessage(validation.error, maskTxt.value) || maskTxt.value.msgRuleValidateFail);
        return;
    }

    const newRuleContent: MaskingRule = {
        ...stripRuleRuntimeFields(currentRule.value),
        name: ruleName,
    };

    const defaultMaskedValue = maskTxt.value.defaultMaskedValue;
    const existingSameNameIndex = savedRulesList.value.findIndex((r) => r.name === ruleName);
    const existingSameContentIndex = savedRulesList.value.findIndex((r) => compareRuleContent(r, newRuleContent, defaultMaskedValue));
    const existingSameContentRule = existingSameContentIndex !== -1 ? savedRulesList.value[existingSameContentIndex] : null;

    if (existingSameNameIndex !== -1) {
        const existingRule = savedRulesList.value[existingSameNameIndex];
        if (compareRuleContent(existingRule, newRuleContent, defaultMaskedValue)) {
            showMessageSuccess(maskTxt.value.msgRuleSavedSame(ruleName));
            markRuleAsSaved(ruleName);
            return;
        }

        try {
            const box = await ensureMessageBox();
            if (isUnmounted) return;
            await box.confirm(maskTxt.value.overwriteMessage(ruleName), maskTxt.value.overwriteTitle, {
                appendTo: getJsonToolOverlayTarget(),
                confirmButtonText: maskTxt.value.btnOverwrite,
                cancelButtonText: maskTxt.value.btnCancel,
            });
            if (isUnmounted) return;

            savedRulesList.value[existingSameNameIndex] = {
                ...newRuleContent,
                saveTime: formatRuleSaveTime(),
            };
            persistSavedRulesList();
            showMessageSuccess(maskTxt.value.msgRuleOverwriteSaved(ruleName));
            markRuleAsSaved(ruleName);
        } catch {
            return;
        }
        return;
    }

    if (existingSameContentIndex !== -1 && existingSameContentRule) {
        try {
            const box = await ensureMessageBox();
            if (isUnmounted) return;
            await box.confirm(maskTxt.value.duplicateMessage(existingSameContentRule.name), maskTxt.value.duplicateTitle, {
                appendTo: getJsonToolOverlayTarget(),
                confirmButtonText: maskTxt.value.btnSaveAndDeleteOld,
                cancelButtonText: maskTxt.value.btnCancel,
            });
            if (isUnmounted) return;

            savedRulesList.value.splice(existingSameContentIndex, 1);
            savedRulesList.value.push({
                ...newRuleContent,
                saveTime: formatRuleSaveTime(),
            });
            persistSavedRulesList();
            showMessageSuccess(maskTxt.value.msgRuleSavedOldDeleted(ruleName, existingSameContentRule.name));
            markRuleAsSaved(ruleName);
        } catch {
            return;
        }
        return;
    }

    if (savedRulesList.value.length >= MAX_SAVED_RULES) {
        showMessageWarning(maskTxt.value.msgRuleLimitReached);
        return;
    }

    savedRulesList.value.push({
        ...newRuleContent,
        saveTime: formatRuleSaveTime(),
    });
    persistSavedRulesList();
    showMessageSuccess(maskTxt.value.msgRuleSaved(ruleName));
    markRuleAsSaved(ruleName);
};

const openManageRulesDialog = () => {
    loadSavedRulesList();
    manageRulesDialogVisible.value = true;
};

const loadRule = (index: number) => {
    if (index < 0 || index >= savedRulesList.value.length) {
        showMessageError(maskTxt.value.msgRuleIndexInvalid);
        return;
    }

    const savedRule = savedRulesList.value[index];
    suppressDirtyTracking.value = true;
    currentRule.value = cloneRuleWithIds(savedRule, { isSaved: true });
    customPanelRef.value?.clearInputAndDragState();
    saveLastMaskingRule(currentRule.value);
    suppressDirtyTracking.value = false;
    manageRulesDialogVisible.value = false;
};

const executeDelete = (index: number) => {
    if (index < 0 || index >= savedRulesList.value.length) {
        showMessageError(maskTxt.value.msgRuleIndexInvalid);
        return;
    }

    savedRulesList.value.splice(index, 1);
    persistSavedRulesList();

    if (savedRulesList.value.length === 0) {
        manageRulesDialogVisible.value = false;
    }
};

const cancelActiveBuiltinScanTask = () => {
    if (activeBuiltinScanTask) {
        activeBuiltinScanTask.cancel();
        activeBuiltinScanTask = null;
    }
    builtinScanLoading.value = false;
};

const handleBuiltinConfigUpdate = (nextConfig: BuiltinMaskingConfig) => {
    if (
        nextConfig.fields.length !== builtinConfig.value.fields.length ||
        nextConfig.fields.some((field, idx) => field !== builtinConfig.value.fields[idx])
    ) {
        userEditedBuiltinFields = true;
    }
    builtinConfig.value = nextConfig;
};

const applyBuiltinScanCounts = (counts: BuiltinScanCounts | null) => {
    if (counts) {
        const hitFields = BUILTIN_FIELD_TYPES.filter((type) => counts[type] > 0);
        builtinConfig.value = {
            ...builtinConfig.value,
            fields: hitFields.length > 0 ? hitFields : [...BUILTIN_FIELD_TYPES],
        };
    } else {
        builtinConfig.value = {
            ...builtinConfig.value,
            fields: [...BUILTIN_FIELD_TYPES],
        };
    }
};

const backToModeSelector = () => {
    cancelActiveBuiltinScanTask();
    viewMode.value = 'select';
};

const enterCustomMode = () => {
    cancelActiveBuiltinScanTask();
    viewMode.value = 'custom';
};

const enterBuiltinMode = () => {
    viewMode.value = 'builtin';
    const source = props.jsonData;
    if (scannedBuiltinSource === source) return;

    cancelActiveBuiltinScanTask();
    scannedBuiltinSource = source;
    userEditedBuiltinFields = false;

    if (!source || !source.trim() || source.length > JSON_MAX_FILE_SIZE) {
        builtinScanCounts.value = null;
        applyBuiltinScanCounts(null);
        return;
    }

    if (source.length <= BUILTIN_SCAN_SYNC_MAX_CHARS) {
        const counts = scanBuiltinMaskingCounts(source, JSON_MAX_FILE_SIZE);
        builtinScanCounts.value = counts;
        applyBuiltinScanCounts(counts);
        return;
    }

    builtinScanCounts.value = null;
    applyBuiltinScanCounts(null);
    builtinScanLoading.value = true;
    const task = startBuiltinScanTask(source);
    activeBuiltinScanTask = task;
    void task.promise
        .then((counts) => {
            if (activeBuiltinScanTask !== task || isUnmounted || props.jsonData !== source) return;
            activeBuiltinScanTask = null;
            builtinScanLoading.value = false;
            builtinScanCounts.value = counts;
            if (!userEditedBuiltinFields) {
                applyBuiltinScanCounts(counts);
            }
        })
        .catch(() => {
            if (activeBuiltinScanTask === task) {
                activeBuiltinScanTask = null;
                builtinScanLoading.value = false;
            }
        });
};

const cancelActiveMaskingTask = () => {
    if (activeMaskingTask) {
        activeMaskingTask.cancel();
        activeMaskingTask = null;
    }
};

const confirmBuiltinApply = async () => {
    if (!props.jsonData || !props.jsonData.trim()) {
        showMessageWarning(maskTxt.value.msgJsonEmpty);
        return;
    }
    if (builtinConfig.value.fields.length === 0) {
        showMessageWarning(maskTxt.value.msgBuiltinFieldRequired);
        return;
    }
    if (
        (builtinConfig.value.stringStrategy === 'fixed' || builtinConfig.value.integerStrategy === 'maskString') &&
        (builtinConfig.value.stringFixedValue?.length ?? 0) > 10
    ) {
        showMessageWarning(maskTxt.value.msgBuiltinFixedValueTooLong);
        return;
    }

    cancelActiveBuiltinScanTask();
    cancelActiveMaskingTask();
    applying.value = true;

    const task = startBuiltinMaskingTask(props.jsonData, builtinConfig.value, {
        defaultMaskedValue: maskTxt.value.defaultMaskedValue,
    });
    activeMaskingTask = task;

    try {
        const { maskedJson, originalJson, maskedCount, comparisonId } = await task.promise;
        if (activeMaskingTask !== task) return;
        activeMaskingTask = null;

        emit('apply', maskedJson, { originalJson, maskedCount, comparisonId });
        handleDialogClose();
    } catch (error: unknown) {
        const errorName = error instanceof Error
            ? error.name
            : typeof error === 'object' && error !== null && 'name' in error
                ? String((error as { name?: unknown }).name)
                : '';
        if (errorName === 'AbortError') return;
        if (activeMaskingTask === task) {
            activeMaskingTask = null;
        }
        if (error instanceof MaskingInvalidJsonError || errorName === 'MaskingInvalidJsonError') {
            showMessageError(maskTxt.value.msgInvalidJson);
        } else {
            showMessageError(maskTxt.value.msgMaskFail(getErrorMessage(error, maskTxt.value.msgUnknownError)));
        }
    } finally {
        if (activeMaskingTask === null || activeMaskingTask === task) {
            applying.value = false;
        }
    }
};

const confirmApply = async () => {
    if (!props.jsonData || !props.jsonData.trim()) {
        showMessageWarning(maskTxt.value.msgJsonEmpty);
        return;
    }

    const validation = validateMaskingRule(currentRule.value, { requireName: false });
    if (!validation.valid) {
        showMessageWarning(resolveMaskingValidationErrorMessage(validation.error, maskTxt.value));
        return;
    }

    saveLastMaskingRule(currentRule.value);
    cancelActiveMaskingTask();
    applying.value = true;

    const task = startMaskingTask(props.jsonData, [currentRule.value], {
        defaultMaskedValue: maskTxt.value.defaultMaskedValue,
    });
    activeMaskingTask = task;

    try {
        const { maskedJson, originalJson, maskedCount, comparisonId } = await task.promise;
        if (activeMaskingTask !== task) return;
        activeMaskingTask = null;

        emit('apply', maskedJson, { originalJson, maskedCount, comparisonId });
        handleDialogClose();
    } catch (error: unknown) {
        const errorName = error instanceof Error
            ? error.name
            : typeof error === 'object' && error !== null && 'name' in error
                ? String((error as { name?: unknown }).name)
                : '';
        if (errorName === 'AbortError') return;
        if (activeMaskingTask === task) {
            activeMaskingTask = null;
        }
        if (error instanceof MaskingInvalidJsonError || errorName === 'MaskingInvalidJsonError') {
            showMessageError(maskTxt.value.msgInvalidJson);
        } else {
            showMessageError(maskTxt.value.msgMaskFail(getErrorMessage(error, maskTxt.value.msgUnknownError)));
        }
    } finally {
        if (activeMaskingTask === null || activeMaskingTask === task) {
            applying.value = false;
        }
    }
};

const handleDialogClose = () => {
    cancelActiveBuiltinScanTask();
    cancelActiveMaskingTask();
    applying.value = false;
    viewMode.value = 'select';
    scannedBuiltinSource = null;
    builtinScanCounts.value = null;
    userEditedBuiltinFields = false;
    pathHelpDialogVisible.value = false;
    manageRulesDialogVisible.value = false;
    customPanelRef.value?.clearInputAndDragState();
    saveLastMaskingRule(currentRule.value);
    dialogVisible.value = false;
};

onBeforeUnmount(() => {
    isUnmounted = true;
    cancelActiveBuiltinScanTask();
    cancelActiveMaskingTask();
    scannedBuiltinSource = null;
    builtinScanCounts.value = null;
});
</script>

<style scoped>
@layer dialogs {
    :global(.el-dialog.data-masking-dialog-wrapper) {
        display: flex;
        flex-direction: column;
        max-width: calc(100vw - 32px);
        max-height: calc(100vh - 67px);
        max-height: calc(100dvh - 67px);
        margin: 43px auto 24px;
        overflow: hidden;
    }

    /* Element Plus 创建的 teleport 对话框外壳不带当前组件的 scope id。
     * 此处仅针对当前对话框类名设置样式，并保持选择器优先级低于主题标题栏。
     */
    :global(.el-dialog.data-masking-dialog-wrapper > :where(.el-dialog__header, .el-dialog__footer)) {
        flex: 0 0 auto;
    }

    :global(.el-dialog.data-masking-dialog-wrapper > :where(.el-dialog__header)) {
        padding: 12px 20px;
    }

    :global(.el-dialog.data-masking-dialog-wrapper > :where(.el-dialog__body)) {
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
        overscroll-behavior: contain;
        padding: 20px;
    }

    :global(.el-dialog.data-masking-dialog-wrapper > :where(.el-dialog__footer)) {
        padding: 12px 20px 16px;
    }

    .data-masking-dialog {
        padding: 0;
    }

    .mode-selector-view {
        display: flex;
        flex-direction: column;
        gap: 16px;
    }

    .mode-cards-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 16px;
    }

    .mode-card {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 10px;
        padding: 20px;
        text-align: left;
        border-radius: var(--dialog-card-radius, 8px);
        border: 1px solid var(--dialog-card-border, var(--json-tool-border));
        background-color: var(--dialog-card-bg, var(--json-tool-surface-soft));
        color: var(--json-tool-text);
        cursor: pointer;
        transition: border-color 0.18s ease, background-color 0.18s ease, box-shadow 0.18s ease;
    }

    .mode-card:hover {
        border-color: var(--dialog-card-hover-border, var(--json-tool-hover-border));
        background-color: var(--dialog-card-hover-bg, var(--json-tool-hover-bg));
        box-shadow: var(--dialog-card-hover-shadow, none);
    }

    .mode-card:focus-visible {
        outline: var(--control-focus-width, 2px) solid var(--control-focus-color, var(--theme-accent));
        outline-offset: 2px;
    }

    .mode-card-header {
        display: flex;
        align-items: center;
        gap: 10px;
    }

    .mode-card-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        width: 34px;
        height: 34px;
        font-size: 18px;
        border-radius: 8px;
        background-color: var(--json-tool-accent-soft-bg);
        color: var(--json-tool-accent-soft-fg);
        border: 1px solid var(--json-tool-accent-soft-border, var(--json-tool-border));
    }

    .mode-card-icon :deep(svg) {
        width: 18px;
        height: 18px;
    }

    .mode-card-title {
        font-size: 16px;
        font-weight: 600;
        color: var(--json-tool-text);
    }

    .mode-card-desc {
        margin: 0;
        font-size: 13px;
        line-height: 1.55;
        color: var(--json-tool-text-muted);
    }

    .mode-card-tags {
        padding: 4px 10px;
        font-size: 12px;
        border-radius: 4px;
        background-color: color-mix(in srgb, var(--json-tool-text) 4%, transparent);
        border: 1px solid var(--json-tool-border);
        color: var(--json-tool-text);
    }

    .mode-card-action {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        margin-top: auto;
        padding-top: 4px;
        font-size: 13px;
        font-weight: 600;
        color: var(--theme-accent);
    }

    .mode-subview-nav {
        display: flex;
        align-items: center;
        margin-bottom: 14px;
    }

    .header-action-icon {
        margin-right: 3px;
    }

    @media (max-width: 640px) {
        .mode-cards-grid {
            grid-template-columns: 1fr;
        }
    }
}
</style>
