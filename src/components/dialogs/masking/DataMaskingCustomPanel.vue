<template>
    <div class="data-masking-custom-panel">
        <!-- 使用说明 -->
        <el-alert class="path-help-alert" type="info" :closable="false" style="margin-bottom: 20px">
            <template #title>
                <div class="path-help-intro">
                    <p class="path-help-intro-text">
                        <strong>{{ maskTxt.introLabel }}</strong>
                        {{ maskTxt.introText }}
                    </p>
                    <div class="path-help-trigger-row">
                        <el-button class="path-help-toggle-btn" text size="small" @click="emit('openPathHelp')">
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
                    <el-button size="small" :disabled="isCurrentRuleBlank" @click="emit('resetRule')">
                        <el-icon class="header-action-icon"><RefreshLeft></RefreshLeft></el-icon>
                        {{ maskTxt.btnResetRule }}
                    </el-button>
                    <el-button
                        type="success"
                        size="small"
                        @click="emit('saveRule')"
                        :disabled="!canSaveNewRule"
                        :title="savedRulesList.length >= MAX_SAVED_RULES && !canSaveNewRule ? maskTxt.ruleLimitTitle : ''">
                        <el-icon class="header-action-icon"><DocumentAdd></DocumentAdd></el-icon>
                        {{ maskTxt.btnSaveRule }}
                    </el-button>
                    <el-button type="info" size="small" @click="emit('openManageRules')" :disabled="savedRulesList.length === 0">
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
                                            :append-to="themeOverlayTarget"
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
                                                    :append-to="themeOverlayTarget"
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
    </div>
</template>

<script setup lang="ts">
import { Delete, DocumentAdd, FolderOpened, Plus, QuestionFilled, Rank, RefreshLeft } from '@element-plus/icons-vue';
import { ElAlert, ElAutocomplete, ElButton, ElIcon, ElInput, ElInputNumber, ElOption, ElSelect } from 'element-plus';
import { computed, onBeforeUnmount, onMounted, toRef } from 'vue';

import 'element-plus/es/components/alert/style/css';
import 'element-plus/es/components/autocomplete/style/css';
import 'element-plus/es/components/button/style/css';
import 'element-plus/es/components/icon/style/css';
import 'element-plus/es/components/input/style/css';
import 'element-plus/es/components/input-number/style/css';
import 'element-plus/es/components/option/style/css';
import 'element-plus/es/components/select/style/css';

import { useJsonToolOverlayTarget } from '../../../themes/overlayTarget';
import type { MaskTxt } from '../../../utils/i18n/dataMasking';
import type { FieldPathConfig, MaskingRule, SavedRule } from '../../../utils/masking/maskingEngine';
import { createBlankFieldPath, isBlankMaskingRule, MAX_FIELD_PATHS, MAX_SAVED_RULES } from '../../../utils/masking/ruleStorage';

import { useMaskingFieldPathAutocomplete } from './useMaskingFieldPathAutocomplete';
import { useMaskingRuleDrag } from './useMaskingRuleDrag';

const themeOverlayTarget = useJsonToolOverlayTarget();

interface Props {
    currentRule: MaskingRule;
    savedRulesList: SavedRule[];
    jsonData: string;
    maskTxt: MaskTxt;
}

const props = defineProps<Props>();

const emit = defineEmits<{
    openPathHelp: [];
    resetRule: [];
    saveRule: [];
    openManageRules: [];
}>();

const currentRuleRef = toRef(props, 'currentRule');

const {
    setFieldPathAutocompleteRef,
    clearFieldPathInputCaches,
    disposeAutocompleteCache,
    prefetchAutocompleteSchema,
    queryFieldPaths,
    handleFieldPathInput,
    handleFieldPathSelect,
    handleFieldPathEnter,
} = useMaskingFieldPathAutocomplete(() => props.jsonData, currentRuleRef);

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
} = useMaskingRuleDrag(currentRuleRef, clearFieldPathInputCaches);

onMounted(() => {
    prefetchAutocompleteSchema();
});

onBeforeUnmount(() => {
    clearDragState();
    clearDragReadyListeners();
    disposeAutocompleteCache();
});

const isCurrentRuleBlank = computed(() => isBlankMaskingRule(props.currentRule));

const hasUnsavedRule = computed(
    () => !props.currentRule.isSaved && props.currentRule.fieldPaths.some((fieldPath) => fieldPath.fieldPath.trim()),
);

const canSaveNewRule = computed(() => {
    if (!hasUnsavedRule.value) {
        return false;
    }

    const hasExistingRule =
        Boolean(props.currentRule.name) &&
        props.savedRulesList.some((savedRule) => savedRule.name === props.currentRule.name);

    if (props.savedRulesList.length >= MAX_SAVED_RULES && !hasExistingRule) {
        return false;
    }

    return true;
});

const canAddFieldPath = computed(() => {
    if (props.currentRule.fieldPaths.length >= MAX_FIELD_PATHS) {
        return false;
    }
    return props.currentRule.fieldPaths.every((fieldPathConfig) => fieldPathConfig.fieldPath.trim() !== '');
});

const getAddFieldPathError = computed(() => {
    if (props.currentRule.fieldPaths.length >= MAX_FIELD_PATHS) {
        return '';
    }
    const emptyIndex = props.currentRule.fieldPaths.findIndex((fieldPathConfig) => fieldPathConfig.fieldPath.trim() === '');
    if (emptyIndex !== -1) {
        return props.maskTxt.msgAddFieldPathFirst(emptyIndex + 1);
    }
    return '';
});

const addFieldPath = () => {
    if (props.currentRule.fieldPaths.length < MAX_FIELD_PATHS && canAddFieldPath.value) {
        props.currentRule.fieldPaths.push(createBlankFieldPath(true));
    }
};

const removeFieldPath = (pathIndex: number) => {
    if (props.currentRule.fieldPaths.length > 1) {
        props.currentRule.fieldPaths.splice(pathIndex, 1);
        clearFieldPathInputCaches();
        clearDragState();
    }
};

const handleStrategyChange = (fieldPathConfig: FieldPathConfig) => {
    if (fieldPathConfig.strategy === 'partial') {
        if (fieldPathConfig.prefixLength === undefined) fieldPathConfig.prefixLength = 3;
        if (fieldPathConfig.suffixLength === undefined) fieldPathConfig.suffixLength = 4;
        if (!fieldPathConfig.maskChar) fieldPathConfig.maskChar = '*';
    } else if (fieldPathConfig.strategy === 'fixed' && !fieldPathConfig.fixedValue) {
        fieldPathConfig.fixedValue = props.maskTxt.defaultMaskedValue;
    }
};

const clearInputAndDragState = () => {
    clearFieldPathInputCaches();
    clearDragState();
};

defineExpose({
    clearInputAndDragState,
});
</script>

<style scoped>
@layer dialogs {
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
