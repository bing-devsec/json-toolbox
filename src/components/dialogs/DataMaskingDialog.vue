<template>
    <div>
        <!-- 数据脱敏对话框 -->
        <el-dialog
            append-to-body
            v-model="dialogVisible"
            class="data-masking-dialog-wrapper"
            :close-on-click-modal="false"
            :show-close="false"
            :align-center="false"
            top="43px"
            width="850px"
            @close="handleDialogClose">
            <template #header>
                <div class="dialog-header">
                    <span class="dialog-title">{{ maskTxt.title }}</span>
                    <DialogCloseButton :aria-label="maskTxt.closeAria" @click="dialogVisible = false" />
                </div>
            </template>
            <div class="data-masking-dialog">
                <!-- 使用说明 -->
                <el-alert class="path-help-alert" type="info" :closable="false" style="margin-bottom: 20px">
                    <template #title>
                        <div class="path-help-intro">
                            <p class="path-help-intro-text">
                                <strong>{{ maskTxt.introLabel }}</strong>
                                {{ maskTxt.introText }}
                            </p>
                            <div class="path-help-trigger-row">
                                <el-button
                                    class="path-help-toggle-btn"
                                    text
                                    size="small"
                                    @click="openPathHelpDialog">
                                    <el-icon class="path-help-trigger-icon"><QuestionFilled /></el-icon>
                                    {{ maskTxt.pathHelpToggle }}
                                </el-button>
                            </div>
                        </div>
                    </template>
                </el-alert>

                <!-- 脱敏规则配置 -->
                <div class="masking-rules-section">
                    <div class="section-header">
                        <span class="section-title">{{ maskTxt.sectionRules }}</span>
                        <div class="header-actions">
                            <el-button
                                size="small"
                                :disabled="isCurrentRuleBlank"
                                @click="resetCurrentRule">
                                <el-icon class="header-action-icon"><RefreshLeft /></el-icon>
                                {{ maskTxt.btnResetRule }}
                            </el-button>
                            <el-button
                                type="success"
                                size="small"
                                @click="saveCurrentRule"
                                :disabled="!canSaveNewRule"
                                :title="savedRulesList.length >= MAX_SAVED_RULES && !canSaveNewRule ? maskTxt.ruleLimitTitle : ''">
                                <el-icon class="header-action-icon"><DocumentAdd /></el-icon>
                                {{ maskTxt.btnSaveRule }}
                            </el-button>
                            <el-button type="info" size="small" @click="openManageRulesDialog" :disabled="savedRulesList.length === 0">
                                <el-icon class="header-action-icon"><FolderOpened /></el-icon>
                                {{ maskTxt.btnManageRules }}
                            </el-button>
                        </div>
                    </div>

                    <div class="rules-list">
                        <div class="rule-item">
                            <div class="rule-header">
                                <div class="rule-name-input-wrapper">
                                    <label class="rule-name-label" for="rule-name">{{ maskTxt.ruleNameLabel }}</label>
                                    <el-input
                                        id="rule-name"
                                        v-model="currentRule.name"
                                        :placeholder="maskTxt.ruleNamePlaceholder"
                                        clearable
                                        maxlength="30"
                                        show-word-limit
                                        style="flex: 1" />
                                </div>
                            </div>

                            <div class="rule-content">
                                <!-- 优先级提示 -->
                                <div class="priority-hint">
                                    <el-alert type="info" :closable="false">
                                        <template #title>
                                            <span class="priority-hint-text">{{ maskTxt.priorityHint }}</span>
                                        </template>
                                    </el-alert>
                                </div>

                                <!-- 字段路径配置列表（最多5个，支持拖拽调序） -->
                                <div
                                    class="field-paths-list"
                                    @dragover="onFieldPathsContainerDragOver"
                                    @drop="onFieldPathsContainerDrop">
                                    <template v-for="(fieldPathConfig, pathIndex) in currentRule.fieldPaths" :key="fieldPathConfig.id || pathIndex">
                                        <div v-if="dropIndicatorIndex === pathIndex" class="field-path-drop-indicator"></div>
                                        <div
                                            class="field-path-item"
                                            :draggable="dragReadyIndex === pathIndex && currentRule.fieldPaths.length > 1"
                                            :class="{
                                                'is-dragging': draggingIndex === pathIndex,
                                                'drag-ready': dragReadyIndex === pathIndex,
                                            }"
                                            @dragstart="onFieldPathDragStart(pathIndex, $event)"
                                            @dragover="onFieldPathDragOver(pathIndex, $event)"
                                            @drop="onFieldPathDrop(pathIndex, $event)"
                                            @dragend="onFieldPathDragEnd">
                                            <div class="field-path-header">
                                                <div class="field-path-header-left">
                                                    <button
                                                        v-if="currentRule.fieldPaths.length > 1"
                                                        type="button"
                                                        class="field-path-drag-handle"
                                                        :data-drag-handle-index="pathIndex"
                                                        :title="maskTxt.dragSortTooltip"
                                                        :aria-label="maskTxt.dragSortAria(pathIndex + 1)"
                                                        @mousedown="onDragHandlePressStart(pathIndex)"
                                                        @pointerdown="onDragHandlePressStart(pathIndex)"
                                                        @keydown="onDragHandleKeydown(pathIndex, $event)">
                                                        <el-icon><Rank /></el-icon>
                                                    </button>
                                                    <label class="field-path-label" :for="`mask-field-path-${pathIndex}`">{{ maskTxt.fieldPathLabel(pathIndex + 1) }}</label>
                                                </div>
                                                <div class="field-path-header-right">
                                                    <span class="field-path-priority">{{ maskTxt.priorityLabel(currentRule.fieldPaths.length - pathIndex) }}</span>
                                                    <el-button
                                                        v-if="currentRule.fieldPaths.length > 1"
                                                        type="danger"
                                                        size="small"
                                                        text
                                                        class="field-path-delete-btn"
                                                        @click="removeFieldPath(pathIndex)">
                                                        <el-icon><Delete /></el-icon>
                                                        {{ maskTxt.btnDelete }}
                                                    </el-button>
                                                </div>
                                            </div>

                                            <!-- 字段路径输入（带智能提示） -->
                                            <div class="rule-field">
                                                <el-autocomplete
                                                    ref="fieldPathAutocompleteRef"
                                                    :id="`mask-field-path-${pathIndex}`"
                                                    :aria-label="maskTxt.fieldPathLabel(pathIndex + 1)"
                                                    v-model="fieldPathConfig.fieldPath"
                                                    :fetch-suggestions="queryFieldPaths"
                                                    :placeholder="maskTxt.fieldPathPlaceholder"
                                                    clearable
                                                    maxlength="300"
                                                    show-word-limit
                                                    :trigger-on-focus="true"
                                                    :debounce="100"
                                                    :fit-input-width="true"
                                                    popper-class="field-path-autocomplete"
                                                    @select="(item: Record<string, unknown>) => handleFieldPathSelect(item, pathIndex)"
                                                    @input="(value: string | number) => handleFieldPathInput(String(value), pathIndex)"
                                                    @keyup.enter="(event: KeyboardEvent) => handleFieldPathEnter(event, pathIndex)">
                                                    <template #default="{ item }">
                                                        <div class="autocomplete-item">
                                                            <span class="path-text" :title="item.value">{{ item.value }}</span>
                                                            <span v-if="item.itemCount !== undefined" class="path-type">{{ item.itemCount }} items</span>
                                                            <span v-else-if="item.keyCount !== undefined" class="path-type">{{ item.keyCount }} keys</span>
                                                        </div>
                                                    </template>
                                                </el-autocomplete>
                                            </div>

                                            <!-- 脱敏策略 -->
                                            <div class="rule-field">
                                                <!-- 当策略为 fixed 时，策略和固定值并排显示 -->
                                                <div v-if="fieldPathConfig.strategy === 'fixed'" class="strategy-row">
                                                    <div class="strategy-item">
                                                        <label class="field-label" :for="'strategy-' + pathIndex">{{ maskTxt.strategyLabel }}</label>
                                                        <el-select
                                                            :id="'strategy-' + pathIndex"
                                                            v-model="fieldPathConfig.strategy"
                                                            style="width: 100%"
                                                            @change="handleStrategyChange(fieldPathConfig, pathIndex)">
                                                            <el-option :label="maskTxt.strategyRemove" value="remove" />
                                                            <el-option :label="maskTxt.strategyNull" value="null" />
                                                            <el-option :label="maskTxt.strategyFixed" value="fixed" />
                                                            <el-option :label="maskTxt.strategyPartial" value="partial" />
                                                        </el-select>
                                                    </div>
                                                    <div class="strategy-item">
                                                        <label class="field-label" :for="'fixed-value-' + pathIndex">{{ maskTxt.fixedValueLabel }}</label>
                                                        <el-input
                                                            :id="'fixed-value-' + pathIndex"
                                                            v-model="fieldPathConfig.fixedValue"
                                                            :placeholder="maskTxt.fixedValuePlaceholder"
                                                            clearable
                                                            maxlength="10"
                                                            show-word-limit />
                                                    </div>
                                                </div>

                                                <!-- 当策略为 partial 时，策略单独一行，参数配置在下一行 -->
                                                <template v-else-if="fieldPathConfig.strategy === 'partial'">
                                                    <div class="strategy-single">
                                                        <label class="field-label" :for="'strategy-single-' + pathIndex">{{ maskTxt.strategyLabel }}</label>
                                                        <el-select
                                                            :id="'strategy-single-' + pathIndex"
                                                            v-model="fieldPathConfig.strategy"
                                                            style="width: 100%"
                                                            @change="handleStrategyChange(fieldPathConfig, pathIndex)">
                                                            <el-option :label="maskTxt.strategyRemove" value="remove" />
                                                            <el-option :label="maskTxt.strategyNull" value="null" />
                                                            <el-option :label="maskTxt.strategyFixed" value="fixed" />
                                                            <el-option :label="maskTxt.strategyPartial" value="partial" />
                                                        </el-select>
                                                    </div>
                                                    <div class="partial-config">
                                                        <div class="partial-item">
                                                            <label class="field-label" :for="'prefix-length-' + pathIndex">{{ maskTxt.prefixLengthLabel }}</label>
                                                            <el-input-number
                                                                :id="'prefix-length-' + pathIndex"
                                                                v-model="fieldPathConfig.prefixLength"
                                                                :min="0"
                                                                :max="10"
                                                                :precision="0"
                                                                style="width: 100%" />
                                                        </div>
                                                        <div class="partial-item">
                                                            <label class="field-label" :for="'suffix-length-' + pathIndex">{{ maskTxt.suffixLengthLabel }}</label>
                                                            <el-input-number
                                                                :id="'suffix-length-' + pathIndex"
                                                                v-model="fieldPathConfig.suffixLength"
                                                                :min="0"
                                                                :max="10"
                                                                :precision="0"
                                                                style="width: 100%" />
                                                        </div>
                                                        <div class="partial-item">
                                                            <label class="field-label" :for="'mask-char-' + pathIndex">{{ maskTxt.maskCharLabel }}</label>
                                                            <el-input
                                                                :id="'mask-char-' + pathIndex"
                                                                v-model="fieldPathConfig.maskChar"
                                                                :placeholder="maskTxt.maskCharPlaceholder"
                                                                maxlength="1"
                                                                style="width: 100%" />
                                                        </div>
                                                    </div>
                                                </template>

                                                <!-- 其他策略（remove、null）时，只显示策略选择框 -->
                                                <div v-else class="strategy-single">
                                                    <label class="field-label" :for="'strategy-else-' + pathIndex">{{ maskTxt.strategyLabel }}</label>
                                                    <el-select
                                                        :id="'strategy-else-' + pathIndex"
                                                        v-model="fieldPathConfig.strategy"
                                                        style="width: 100%"
                                                        @change="handleStrategyChange(fieldPathConfig, pathIndex)">
                                                        <el-option :label="maskTxt.strategyRemove" value="remove" />
                                                        <el-option :label="maskTxt.strategyNull" value="null" />
                                                        <el-option :label="maskTxt.strategyFixed" value="fixed" />
                                                        <el-option :label="maskTxt.strategyPartial" value="partial" />
                                                    </el-select>
                                                </div>
                                            </div>
                                        </div>
                                    </template>
                                    <div v-if="dropIndicatorIndex === currentRule.fieldPaths.length" class="field-path-drop-indicator"></div>
                                </div>

                                <!-- 添加字段路径按钮和错误提示 -->
                                <div v-if="currentRule.fieldPaths.length < MAX_FIELD_PATHS" class="add-field-path-action">
                                    <el-button type="primary" size="small" text :disabled="!canAddFieldPath" @click="addFieldPath">
                                        <el-icon><Plus /></el-icon>
                                        {{ maskTxt.addFieldPath(currentRule.fieldPaths.length) }}
                                    </el-button>
                                    <div v-if="getAddFieldPathError" class="add-field-path-error">
                                        {{ getAddFieldPathError }}
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <template #footer>
                <div class="dialog-footer">
                    <el-button @click="handleDialogClose">{{ maskTxt.btnCancel }}</el-button>
                    <el-button type="primary" @click="confirmApply" :loading="applying">
                        {{ applying ? maskTxt.btnApplying : maskTxt.btnApply }}
                    </el-button>
                </div>
            </template>
        </el-dialog>

        <!-- 已保存规则管理对话框 -->
        <DataMaskingManageRulesDialog
            v-model="manageRulesDialogVisible"
            :saved-rules-list="savedRulesList"
            :mask-txt="maskTxt"
            @load="loadRule"
            @delete="executeDelete" />

        <!-- 字段路径匹配语法说明对话框 -->
        <DataMaskingPathHelpDialog v-model="pathHelpDialogVisible" :mask-txt="maskTxt" />
    </div>
</template>

<script setup lang="ts">
import { Delete, DocumentAdd, FolderOpened, Plus, QuestionFilled, Rank, RefreshLeft } from '@element-plus/icons-vue';
import { ElAlert, ElAutocomplete, ElButton, ElDialog, ElIcon, ElInput, ElInputNumber, ElMessageBox, ElOption, ElSelect } from 'element-plus';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import 'element-plus/es/components/alert/style/css';
import 'element-plus/es/components/autocomplete/style/css';
import 'element-plus/es/components/button/style/css';
import 'element-plus/es/components/dialog/style/css';
import 'element-plus/es/components/icon/style/css';
import 'element-plus/es/components/input/style/css';
import 'element-plus/es/components/input-number/style/css';
import 'element-plus/es/components/message-box/style/css';
import 'element-plus/es/components/option/style/css';
import 'element-plus/es/components/select/style/css';

import { showMessageError, showMessageSuccess, showMessageWarning } from '@/utils/jsonToolMessage';

import { getErrorMessage } from '../utils/common';
import { getMaskTxt, type MaskTxt } from '../utils/i18n/dataMasking';
import { compareRuleContent, MaskingInvalidJsonError, validateMaskingRule, type FieldPathConfig, type MaskingRule, type SavedRule } from '../utils/masking/maskingEngine';
import { startMaskingTask, type MaskingTask } from '../utils/masking/maskingWorkerClient';
import { clearLastMaskingRule, cloneRuleWithIds, createBlankFieldPath, createBlankMaskingRule, isBlankMaskingRule, loadLastMaskingRule, loadSavedRules, MAX_FIELD_PATHS, MAX_SAVED_RULES, saveLastMaskingRule, saveSavedRules, stripRuleRuntimeFields } from '../utils/masking/ruleStorage';

import DataMaskingManageRulesDialog from './DataMaskingManageRulesDialog.vue';
import DataMaskingPathHelpDialog from './DataMaskingPathHelpDialog.vue';
import DialogCloseButton from './DialogCloseButton.vue';
import { extractPromptInputValue, formatRuleSaveTime, resolveMaskingValidationErrorMessage } from './dataMaskingDialogHelpers';
import { useMaskingFieldPathAutocomplete } from './useMaskingFieldPathAutocomplete';
import { useMaskingRuleDrag } from './useMaskingRuleDrag';

interface Props {
    modelValue: boolean;
    jsonData: string;
    locale?: 'zh' | 'en';
}

const props = defineProps<Props>();

const emit = defineEmits<{
    'update:modelValue': [value: boolean];
    apply: [maskedJson: string, meta: { originalJson: string; maskedCount: number }];
}>();

const maskTxt = computed<MaskTxt>(() => getMaskTxt(props.locale));

const dialogVisible = computed({
    get: () => props.modelValue,
    set: (value) => emit('update:modelValue', value),
});

const suppressDirtyTracking = ref(false);
const currentRule = ref<MaskingRule>(loadLastMaskingRule());
const applying = ref(false);
const pathHelpDialogVisible = ref(false);
const savedRulesList = ref<SavedRule[]>([]);
const manageRulesDialogVisible = ref(false);

let activeMaskingTask: MaskingTask | null = null;

const {
    fieldPathAutocompleteRef,
    clearFieldPathInputCaches,
    queryFieldPaths,
    handleFieldPathInput,
    handleFieldPathSelect,
    handleFieldPathEnter,
} = useMaskingFieldPathAutocomplete(() => props.jsonData, currentRule);

const {
    dragReadyIndex,
    draggingIndex,
    dropIndicatorIndex,
    clearDragReadyListeners,
    clearDragState,
    onDragHandlePressStart,
    onFieldPathDragStart,
    onFieldPathDragOver,
    onFieldPathsContainerDragOver,
    onFieldPathDrop,
    onFieldPathsContainerDrop,
    onFieldPathDragEnd,
    onDragHandleKeydown,
} = useMaskingRuleDrag(currentRule, clearFieldPathInputCaches);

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

const isCurrentRuleBlank = computed(() => isBlankMaskingRule(currentRule.value));

const hasUnsavedRule = computed(
    () => !currentRule.value.isSaved && currentRule.value.fieldPaths.some((fieldPath) => fieldPath.fieldPath.trim()),
);

const canSaveNewRule = computed(() => {
    if (!hasUnsavedRule.value) {
        return false;
    }

    const hasExistingRule =
        Boolean(currentRule.value.name) &&
        savedRulesList.value.some((savedRule) => savedRule.name === currentRule.value.name);

    if (savedRulesList.value.length >= MAX_SAVED_RULES && !hasExistingRule) {
        return false;
    }

    return true;
});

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
    clearFieldPathInputCaches();
    clearDragState();
    suppressDirtyTracking.value = false;
};

const saveCurrentRule = async () => {
    if (!currentRule.value.fieldPaths.some((fieldPath) => fieldPath.fieldPath.trim())) {
        showMessageWarning(maskTxt.value.msgFieldPathRequired);
        return;
    }

    let ruleName = currentRule.value.name?.trim() || '';
    if (!ruleName) {
        try {
            const promptResult: unknown = await ElMessageBox.prompt('', maskTxt.value.promptRuleNameTitle, {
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

    const existingSameNameIndex = savedRulesList.value.findIndex((r) => r.name === ruleName);
    const existingSameContentIndex = savedRulesList.value.findIndex((r) => compareRuleContent(r, newRuleContent));
    const existingSameContentRule = existingSameContentIndex !== -1 ? savedRulesList.value[existingSameContentIndex] : null;

    if (existingSameNameIndex !== -1) {
        const existingRule = savedRulesList.value[existingSameNameIndex];
        if (compareRuleContent(existingRule, newRuleContent)) {
            showMessageSuccess(maskTxt.value.msgRuleSavedSame(ruleName));
            markRuleAsSaved(ruleName);
            return;
        }

        try {
            await ElMessageBox.confirm(maskTxt.value.overwriteMessage(ruleName), maskTxt.value.overwriteTitle, {
                confirmButtonText: maskTxt.value.btnOverwrite,
                cancelButtonText: maskTxt.value.btnCancel,
            });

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
            await ElMessageBox.confirm(maskTxt.value.duplicateMessage(existingSameContentRule.name), maskTxt.value.duplicateTitle, {
                confirmButtonText: maskTxt.value.btnSaveAndDeleteOld,
                cancelButtonText: maskTxt.value.btnCancel,
            });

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
    currentRule.value = cloneRuleWithIds(savedRule, { isSaved: false });
    clearFieldPathInputCaches();
    clearDragState();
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

const canAddFieldPath = computed(() => {
    if (currentRule.value.fieldPaths.length >= MAX_FIELD_PATHS) {
        return false;
    }
    return currentRule.value.fieldPaths.every((fieldPathConfig) => fieldPathConfig.fieldPath.trim() !== '');
});

const getAddFieldPathError = computed(() => {
    if (currentRule.value.fieldPaths.length >= MAX_FIELD_PATHS) {
        return '';
    }
    const emptyIndex = currentRule.value.fieldPaths.findIndex((fieldPathConfig) => fieldPathConfig.fieldPath.trim() === '');
    if (emptyIndex !== -1) {
        return maskTxt.value.msgAddFieldPathFirst(emptyIndex + 1);
    }
    return '';
});

const addFieldPath = () => {
    if (currentRule.value.fieldPaths.length < MAX_FIELD_PATHS && canAddFieldPath.value) {
        currentRule.value.fieldPaths.push(createBlankFieldPath(true));
    }
};

const removeFieldPath = (pathIndex: number) => {
    if (currentRule.value.fieldPaths.length > 1) {
        currentRule.value.fieldPaths.splice(pathIndex, 1);
        clearFieldPathInputCaches();
        clearDragState();
    }
};

const handleStrategyChange = (fieldPathConfig: FieldPathConfig, _pathIndex: number) => {
    if (fieldPathConfig.strategy === 'partial') {
        if (fieldPathConfig.prefixLength === undefined) fieldPathConfig.prefixLength = 3;
        if (fieldPathConfig.suffixLength === undefined) fieldPathConfig.suffixLength = 4;
        if (!fieldPathConfig.maskChar) fieldPathConfig.maskChar = '*';
    } else if (fieldPathConfig.strategy === 'fixed' && !fieldPathConfig.fixedValue) {
        fieldPathConfig.fixedValue = maskTxt.value.defaultMaskedValue;
    }
};

const cancelActiveMaskingTask = () => {
    if (activeMaskingTask) {
        activeMaskingTask.cancel();
        activeMaskingTask = null;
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
        const { maskedJson, originalJson, maskedCount } = await task.promise;
        if (activeMaskingTask !== task) return;
        activeMaskingTask = null;

        emit('apply', maskedJson, { originalJson, maskedCount });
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
    cancelActiveMaskingTask();
    applying.value = false;
    pathHelpDialogVisible.value = false;
    manageRulesDialogVisible.value = false;
    clearDragState();
    saveLastMaskingRule(currentRule.value);
    dialogVisible.value = false;
};

onBeforeUnmount(() => {
    cancelActiveMaskingTask();
    clearDragReadyListeners();
});
</script>

<style scoped>
@layer dialogs {
:global(.el-dialog.data-masking-dialog-wrapper) {
    max-width: calc(100vw - 32px);
    max-height: calc(100vh - 67px);
    max-height: calc(100dvh - 67px);
    margin: 43px auto 24px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
}

/* Element creates the teleported dialog shell without this component scope id.
   Target only our dialog class; keep specificity below themed title bars. */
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

.section-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 16px;
    flex-wrap: wrap;
    gap: 10px;
}

.section-title {
    font-size: 16px;
    font-weight: 600;
    color: var(--json-tool-text);
}

.header-actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
}

.header-action-icon {
    margin-right: 3px;
}

.masking-rules-section {
    margin-bottom: 24px;
}

.rules-list {
    display: flex;
    flex-direction: column;
    gap: 16px;
}

.rule-item {
    border: 1px solid var(--json-tool-border);
    border-radius: 4px;
    padding: 16px;
    background-color: var(--json-tool-surface-soft);
}

.rule-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 12px;
}

.rule-name-input-wrapper {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
}

.rule-name-label {
    font-size: 13px;
    color: var(--json-tool-text-muted);
    font-weight: 500;
    white-space: nowrap;
    flex-shrink: 0;
}

.rule-content {
    display: flex;
    flex-direction: column;
    gap: 16px;
}

.priority-hint {
    margin-bottom: 4px;
}

.priority-hint-text {
    font-size: 12px;
}

.field-paths-list {
    display: flex;
    flex-direction: column;
    gap: 16px;
}

.field-path-drop-indicator {
    height: 3px;
    border-radius: 2px;
    background-color: var(--theme-accent, #409eff);
    margin: -10px 0;
    pointer-events: none;
}

.field-path-item {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px;
    background-color: var(--json-tool-surface-raised);
    border: 1px solid var(--json-tool-border);
    border-radius: 4px;
    position: relative;
    transition: border-color 0.15s ease, opacity 0.15s ease;
}

.field-path-item.drag-ready {
    border-color: var(--theme-accent, #409eff);
}

.field-path-item.is-dragging {
    opacity: 0.55;
}

.field-path-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 4px;
}

.field-path-header-left {
    display: flex;
    align-items: center;
    gap: 6px;
}

.field-path-drag-handle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 4px;
    background: transparent;
    color: var(--json-tool-text-muted);
    cursor: grab;
    transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}

.field-path-drag-handle:hover,
.field-path-drag-handle:focus-visible {
    color: var(--theme-accent, #409eff);
    background-color: var(--json-tool-hover-bg);
    border-color: var(--json-tool-border);
    outline: none;
}

.field-path-drag-handle:active {
    cursor: grabbing;
}

.field-path-label {
    font-size: 13px;
    font-weight: 600;
    color: var(--json-tool-text);
}

.field-path-header-right {
    display: flex;
    align-items: center;
    gap: 8px;
}

.field-path-priority {
    font-size: 12px;
    color: var(--json-tool-accent-soft-fg);
    font-weight: 500;
    padding: 2px 8px;
    background-color: var(--json-tool-accent-soft-bg);
    border: 1px solid var(--json-tool-accent-soft-border, transparent);
    border-radius: 4px;
}

.field-path-delete-btn {
    padding: 2px 8px;
    background-color: var(--json-tool-danger-soft-bg);
    border-radius: 4px;
    color: var(--theme-danger, #f56c6c);
    font-weight: 500;
    transition: background-color 0.2s;
    border: none;
}

.field-path-delete-btn:hover {
    background-color: var(--json-tool-danger-soft-hover-bg);
    color: var(--theme-danger, #f56c6c);
}

.field-path-delete-btn:active {
    background-color: var(--json-tool-danger-soft-active-bg);
}

.add-field-path-action {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 8px 0;
    margin-top: 4px;
}

.add-field-path-error {
    font-size: 12px;
    color: var(--theme-danger, #f56c6c);
    text-align: center;
}

.rule-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
}

.field-label {
    font-size: 13px;
    color: var(--json-tool-text-muted);
    font-weight: 500;
    white-space: nowrap;
    flex-shrink: 0;
}

.strategy-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    align-items: start;
}

.strategy-item {
    display: flex;
    flex-direction: column;
    gap: 6px;
}

.strategy-single {
    display: flex;
    flex-direction: column;
    gap: 6px;
}

.partial-config {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 12px;
    margin-top: 8px;
}

@media (max-width: 768px) {
    .partial-config {
        grid-template-columns: 1fr;
    }

    .strategy-row {
        grid-template-columns: 1fr;
        gap: 12px;
    }

    .header-actions {
        width: 100%;
    }

    .section-header {
        flex-direction: column;
        align-items: flex-start;
    }
}

.path-help-intro {
    font-size: 12px;
    line-height: 1.6;
}

.path-help-intro-text {
    margin: 0 0 8px 0;
}

.path-help-trigger-row {
    margin-top: 8px;
}

.path-help-trigger-icon {
    margin-right: 4px;
}

.path-help-toggle-btn {
    padding: 0;
    font-size: 12px;
    height: auto;
    color: var(--theme-accent, #409eff);
    background-color: transparent;
    border-color: transparent;
}

.path-help-toggle-btn:hover,
.path-help-toggle-btn:focus,
.path-help-toggle-btn:active {
    background-color: var(--json-tool-hover-bg);
    color: var(--theme-accent, #409eff);
}

.path-help-alert.el-alert--info {
    background-color: var(--json-tool-surface-soft);
    border: 1px solid var(--json-tool-border);
}

:deep(.el-alert__title) {
    width: 100%;
}

.autocomplete-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    width: 100%;
}

.path-text {
    flex: 1;
    min-width: 0;
    font-size: 13px;
    color: var(--json-tool-text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.path-type {
    font-size: 11px;
    color: var(--json-tool-text-muted);
    padding: 2px 6px;
    margin-left: 8px;
    white-space: nowrap;
}
}
</style>
