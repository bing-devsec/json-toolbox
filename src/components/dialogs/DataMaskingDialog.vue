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
                <template v-else-if="viewMode === 'custom'">
                    <!-- 使用说明 -->
                    <el-alert class="path-help-alert" type="info" :closable="false" style="margin-bottom: 20px">
                        <template #title>
                            <div class="path-help-intro">
                                <p class="path-help-intro-text">
                                    <strong>{{ maskTxt.introLabel }}</strong>
                                    {{ maskTxt.introText }}
                                </p>
                                <div class="path-help-trigger-row">
                                    <el-button class="path-help-toggle-btn" text size="small" @click="openPathHelpDialog">
                                        <el-icon class="path-help-trigger-icon"><QuestionFilled></QuestionFilled></el-icon>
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
                                <el-button size="small" :disabled="isCurrentRuleBlank" @click="resetCurrentRule">
                                    <el-icon class="header-action-icon"><RefreshLeft></RefreshLeft></el-icon>
                                    {{ maskTxt.btnResetRule }}
                                </el-button>
                                <el-button
                                    type="success"
                                    size="small"
                                    @click="saveCurrentRule"
                                    :disabled="!canSaveNewRule"
                                    :title="savedRulesList.length >= MAX_SAVED_RULES && !canSaveNewRule ? maskTxt.ruleLimitTitle : ''">
                                    <el-icon class="header-action-icon"><DocumentAdd></DocumentAdd></el-icon>
                                    {{ maskTxt.btnSaveRule }}
                                </el-button>
                                <el-button type="info" size="small" @click="openManageRulesDialog" :disabled="savedRulesList.length === 0">
                                    <el-icon class="header-action-icon"><FolderOpened></FolderOpened></el-icon>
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
                                            style="flex: 1">
                                        </el-input>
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
                                    <div class="field-paths-list" @dragover="onFieldPathsContainerDragOver" @drop="onFieldPathsContainerDrop">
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
                                                            <el-icon><Rank></Rank></el-icon>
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
                                                            <el-icon><Delete></Delete></el-icon>
                                                            {{ maskTxt.btnDelete }}
                                                        </el-button>
                                                    </div>
                                                </div>

                                                <!-- 字段路径输入（带智能提示） -->
                                                <div class="rule-field">
                                                    <el-autocomplete
                                                        :ref="(el: unknown) => setFieldPathAutocompleteRef(fieldPathConfig.id || String(pathIndex), el)"
                                                        :id="`mask-field-path-${pathIndex}`"
                                                        :name="`mask-field-path-${pathIndex}`"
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
                                                    <div :class="fieldPathConfig.strategy === 'fixed' ? 'strategy-row' : 'strategy-single'">
                                                        <div class="strategy-item">
                                                            <label class="field-label" :for="'strategy-' + pathIndex">{{ maskTxt.strategyLabel }}</label>
                                                            <el-select
                                                                :id="'strategy-' + pathIndex"
                                                                v-model="fieldPathConfig.strategy"
                                                                style="width: 100%"
                                                                @change="handleStrategyChange(fieldPathConfig)">
                                                                <el-option :label="maskTxt.strategyRemove" value="remove"></el-option>
                                                                <el-option :label="maskTxt.strategyNull" value="null"></el-option>
                                                                <el-option :label="maskTxt.strategyFixed" value="fixed"></el-option>
                                                                <el-option :label="maskTxt.strategyPartial" value="partial"></el-option>
                                                            </el-select>
                                                        </div>
                                                        <div v-if="fieldPathConfig.strategy === 'fixed'" class="strategy-item">
                                                            <label class="field-label" :for="'fixed-value-' + pathIndex">{{ maskTxt.fixedValueLabel }}</label>
                                                            <el-input
                                                                :id="'fixed-value-' + pathIndex"
                                                                v-model="fieldPathConfig.fixedValue"
                                                                :placeholder="maskTxt.fixedValuePlaceholder"
                                                                clearable
                                                                maxlength="10"
                                                                show-word-limit>
                                                            </el-input>
                                                        </div>
                                                    </div>

                                                    <div v-if="fieldPathConfig.strategy === 'partial'" class="partial-config">
                                                        <div class="partial-item">
                                                            <label class="field-label" :for="'prefix-length-' + pathIndex">{{ maskTxt.prefixLengthLabel }}</label>
                                                            <el-input-number
                                                                :id="'prefix-length-' + pathIndex"
                                                                v-model="fieldPathConfig.prefixLength"
                                                                :min="0"
                                                                :max="10"
                                                                :precision="0"
                                                                style="width: 100%">
                                                            </el-input-number>
                                                        </div>
                                                        <div class="partial-item">
                                                            <label class="field-label" :for="'suffix-length-' + pathIndex">{{ maskTxt.suffixLengthLabel }}</label>
                                                            <el-input-number
                                                                :id="'suffix-length-' + pathIndex"
                                                                v-model="fieldPathConfig.suffixLength"
                                                                :min="0"
                                                                :max="10"
                                                                :precision="0"
                                                                style="width: 100%">
                                                            </el-input-number>
                                                        </div>
                                                        <div class="partial-item">
                                                            <label class="field-label" :for="'mask-char-' + pathIndex">{{ maskTxt.maskCharLabel }}</label>
                                                            <el-input
                                                                :id="'mask-char-' + pathIndex"
                                                                v-model="fieldPathConfig.maskChar"
                                                                :placeholder="maskTxt.maskCharPlaceholder"
                                                                maxlength="1"
                                                                style="width: 100%">
                                                            </el-input>
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                        </template>
                                        <div v-if="dropIndicatorIndex === currentRule.fieldPaths.length" class="field-path-drop-indicator"></div>
                                    </div>

                                    <!-- 添加字段路径按钮和错误提示 -->
                                    <div v-if="currentRule.fieldPaths.length < MAX_FIELD_PATHS" class="add-field-path-action">
                                        <el-button type="primary" size="small" text :disabled="!canAddFieldPath" @click="addFieldPath">
                                            <el-icon><Plus></Plus></el-icon>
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
                </template>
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
import { ArrowLeft, ArrowRight, Delete, DocumentAdd, FolderOpened, Hide, Operation, Plus, QuestionFilled, Rank, RefreshLeft } from '@element-plus/icons-vue';
import { ElAlert, ElAutocomplete, ElButton, ElDialog, ElIcon, ElInput, ElInputNumber, ElOption, ElSelect } from 'element-plus';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import 'element-plus/es/components/alert/style/css';
import 'element-plus/es/components/autocomplete/style/css';
import 'element-plus/es/components/button/style/css';
import 'element-plus/es/components/dialog/style/css';
import 'element-plus/es/components/icon/style/css';
import 'element-plus/es/components/input/style/css';
import 'element-plus/es/components/input-number/style/css';
import 'element-plus/es/components/option/style/css';
import 'element-plus/es/components/select/style/css';

import { showMessageError, showMessageSuccess, showMessageWarning } from '@/utils/jsonToolMessage';

import { getErrorMessage } from '../utils/common';
import { getMaskTxt, type MaskTxt } from '../utils/i18n/dataMasking';
import { JSON_MAX_FILE_SIZE } from '../utils/jsonComplexity';
import { loadJsonToolMessageBox } from '../utils/loadJsonToolMessageBox';
import { BUILTIN_FIELD_TYPES, BUILTIN_SCAN_SYNC_MAX_CHARS, scanBuiltinMaskingCounts, type BuiltinMaskingConfig, type BuiltinScanCounts } from '../utils/masking/builtinMasking';
import { compareRuleContent, MaskingInvalidJsonError, validateMaskingRule, type FieldPathConfig, type MaskingRule, type SavedRule } from '../utils/masking/maskingEngine';
import { startBuiltinMaskingTask, startBuiltinScanTask, startMaskingTask, type MaskingAuxTask, type MaskingTask } from '../utils/masking/maskingWorkerClient';
import { clearLastMaskingRule, cloneRuleWithIds, createBlankFieldPath, createBlankMaskingRule, isBlankMaskingRule, loadLastMaskingRule, loadSavedRules, MAX_FIELD_PATHS, MAX_SAVED_RULES, saveLastMaskingRule, saveSavedRules, stripRuleRuntimeFields } from '../utils/masking/ruleStorage';

import DataMaskingBuiltinPanel from './DataMaskingBuiltinPanel.vue';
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
    apply: [maskedJson: string, meta: { originalJson: string; maskedCount: number; comparisonId?: string }];
}>();

const maskTxt = computed<MaskTxt>(() => getMaskTxt(props.locale));

const dialogVisible = computed({
    get: () => props.modelValue,
    set: (value) => emit('update:modelValue', value),
});

type MaskingDialogViewMode = 'select' | 'builtin' | 'custom';

const viewMode = ref<MaskingDialogViewMode>('select');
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

const {
    setFieldPathAutocompleteRef,
    clearFieldPathInputCaches,
    disposeAutocompleteCache,
    prefetchAutocompleteSchema,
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
    prefetchAutocompleteSchema();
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

const handleStrategyChange = (fieldPathConfig: FieldPathConfig) => {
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
    clearDragState();
    disposeAutocompleteCache();
    saveLastMaskingRule(currentRule.value);
    dialogVisible.value = false;
};

onBeforeUnmount(() => {
    isUnmounted = true;
    cancelActiveBuiltinScanTask();
    cancelActiveMaskingTask();
    clearDragReadyListeners();
    disposeAutocompleteCache();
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

    /* Element 创建的 teleport 弹窗外壳不带当前组件作用域 ID。
     * 仅针对当前弹窗类名设置样式，并保持选择器权重低于主题标题栏规则。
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

    @media (max-width: 640px) {
        .mode-cards-grid {
            grid-template-columns: 1fr;
        }
    }

    .section-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 10px;
        margin-bottom: 16px;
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
        padding: 16px;
        border: 1px solid var(--json-tool-border);
        border-radius: 4px;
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
        flex-shrink: 0;
        font-size: 13px;
        font-weight: 500;
        white-space: nowrap;
        color: var(--json-tool-text-muted);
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
        margin: -10px 0;
        border-radius: 2px;
        background-color: var(--theme-accent, #409eff);
        pointer-events: none;
    }

    .field-path-item {
        position: relative;
        display: flex;
        flex-direction: column;
        gap: 12px;
        padding: 16px;
        background-color: var(--json-tool-surface-raised);
        border: 1px solid var(--json-tool-border);
        border-radius: 4px;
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
        padding: 2px 8px;
        font-size: 12px;
        font-weight: 500;
        color: var(--json-tool-accent-soft-fg);
        background-color: var(--json-tool-accent-soft-bg);
        border: 1px solid var(--json-tool-accent-soft-border, transparent);
        border-radius: 4px;
    }

    .field-path-delete-btn {
        padding: 2px 8px;
        font-weight: 500;
        background-color: var(--json-tool-danger-soft-bg);
        border-radius: 4px;
        color: var(--theme-danger, #f56c6c);
        border: none;
        transition: background-color 0.2s;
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
        text-align: center;
        color: var(--theme-danger, #f56c6c);
    }

    .rule-field {
        display: flex;
        flex-direction: column;
        gap: 6px;
    }

    .field-label {
        flex-shrink: 0;
        font-size: 13px;
        font-weight: 500;
        white-space: nowrap;
        color: var(--json-tool-text-muted);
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
        height: auto;
        font-size: 12px;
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
        overflow: hidden;
        font-size: 13px;
        text-overflow: ellipsis;
        white-space: nowrap;
        color: var(--json-tool-text);
    }

    .path-type {
        padding: 2px 6px;
        margin-left: 8px;
        font-size: 11px;
        white-space: nowrap;
        color: var(--json-tool-text-muted);
    }
}
</style>
