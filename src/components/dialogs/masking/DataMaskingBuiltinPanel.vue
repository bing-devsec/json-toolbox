<template>
    <div class="builtin-masking-panel">
        <div class="builtin-section">
            <div class="builtin-section-header">
                <div class="builtin-section-title-group">
                    <span class="builtin-section-title">{{ maskTxt.builtinFieldsSectionTitle }}</span>
                    <span class="builtin-section-hint">{{ maskTxt.builtinFieldsSectionHint }}</span>
                </div>
                <div class="builtin-header-actions">
                    <el-button size="small" :disabled="selectedCount === fieldMetaList.length" @click="selectAllFields">
                        {{ maskTxt.btnSelectAll }}
                    </el-button>
                    <el-button size="small" :disabled="selectedCount === 0" @click="clearAllFields">
                        {{ maskTxt.btnClearSelection }}
                    </el-button>
                </div>
            </div>

            <el-alert v-if="isScanning" class="builtin-large-alert" type="info" :closable="false">
                <template #title>
                    <span class="builtin-large-alert-text">{{ maskTxt.builtinScanRunning }}</span>
                </template>
            </el-alert>
            <el-alert v-else-if="isLargeInput" class="builtin-large-alert" type="info" :closable="false">
                <template #title>
                    <span class="builtin-large-alert-text">{{ maskTxt.builtinScanSkippedLarge }}</span>
                </template>
            </el-alert>

            <div class="builtin-fields-grid">
                <div
                    v-for="item in fieldMetaList"
                    :key="item.type"
                    role="checkbox"
                    tabindex="0"
                    :aria-checked="isFieldSelected(item.type)"
                    class="builtin-field-card"
                    :class="{
                        'is-selected': isFieldSelected(item.type),
                        'has-hits': scanCounts !== null && scanCounts[item.type] > 0,
                    }"
                    @click="toggleField(item.type)"
                    @keydown.space.prevent="toggleField(item.type)"
                    @keydown.enter.prevent="toggleField(item.type)">
                    <div class="builtin-field-top">
                        <div class="builtin-field-title-row">
                            <el-checkbox
                                :id="`mask-builtin-field-${item.type}`"
                                :name="`mask-builtin-field-${item.type}`"
                                :model-value="isFieldSelected(item.type)"
                                @click.stop
                                @change="toggleField(item.type)">
                            </el-checkbox>
                            <span class="builtin-field-name">{{ item.label }}</span>
                        </div>
                        <span v-if="scanCounts !== null" class="builtin-hit-badge" :class="{ 'is-active': scanCounts[item.type] > 0 }">
                            {{ scanCounts[item.type] > 0 ? maskTxt.builtinHitCount(scanCounts[item.type]) : maskTxt.builtinHitNone }}
                        </span>
                    </div>
                    <p class="builtin-field-desc">{{ item.desc }}</p>
                    <div class="builtin-field-example">
                        <code>{{ item.example }}</code>
                    </div>
                </div>
            </div>
        </div>

        <div class="builtin-section builtin-strategy-section">
            <div class="builtin-section-header">
                <span class="builtin-section-title">{{ maskTxt.builtinStrategySectionTitle }}</span>
            </div>
            <div class="builtin-strategy-grid">
                <div class="builtin-strategy-card">
                    <label class="builtin-strategy-label" for="builtin-string-strategy">
                        {{ maskTxt.builtinStringStrategyLabel }}
                    </label>
                    <el-select
                        id="builtin-string-strategy"
                        :append-to="themeOverlayTarget"
                        :model-value="modelValue.stringStrategy"
                        style="width: 100%"
                        @update:model-value="(val: BuiltinStringStrategy) => updateConfig({ stringStrategy: val })">
                        <el-option :label="maskTxt.builtinStrSmart" value="smart"></el-option>
                        <el-option :label="maskTxt.builtinStrFixed" value="fixed"></el-option>
                        <el-option :label="maskTxt.builtinStrNull" value="null"></el-option>
                        <el-option :label="maskTxt.builtinStrRemove" value="remove"></el-option>
                    </el-select>
                    <div v-if="modelValue.stringStrategy === 'fixed'" class="builtin-fixed-row">
                        <label class="builtin-strategy-label" for="builtin-string-fixed">
                            {{ maskTxt.builtinFixedValueLabel }}
                        </label>
                        <el-input
                            id="builtin-string-fixed"
                            :model-value="modelValue.stringFixedValue ?? ''"
                            :placeholder="maskTxt.builtinFixedValuePlaceholder"
                            clearable
                            maxlength="10"
                            show-word-limit
                            @update:model-value="(val: string) => updateConfig({ stringFixedValue: val })">
                        </el-input>
                    </div>
                </div>

                <div class="builtin-strategy-card">
                    <label class="builtin-strategy-label" for="builtin-integer-strategy">
                        {{ maskTxt.builtinIntegerStrategyLabel }}
                    </label>
                    <el-select
                        id="builtin-integer-strategy"
                        :append-to="themeOverlayTarget"
                        :model-value="modelValue.integerStrategy"
                        style="width: 100%"
                        @update:model-value="(val: BuiltinIntegerStrategy) => updateConfig({ integerStrategy: val })">
                        <el-option :label="maskTxt.builtinIntMaskString" value="maskString"></el-option>
                        <el-option :label="maskTxt.builtinIntZero" value="zero"></el-option>
                        <el-option :label="maskTxt.builtinIntNull" value="null"></el-option>
                        <el-option :label="maskTxt.builtinIntRemove" value="remove"></el-option>
                    </el-select>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { ElAlert, ElButton, ElCheckbox, ElInput, ElOption, ElSelect } from 'element-plus';
import { computed } from 'vue';

import 'element-plus/es/components/alert/style/css';
import 'element-plus/es/components/button/style/css';
import 'element-plus/es/components/checkbox/style/css';
import 'element-plus/es/components/input/style/css';
import 'element-plus/es/components/option/style/css';
import 'element-plus/es/components/select/style/css';

import { useJsonToolOverlayTarget } from '../../../themes/overlayTarget';
import type { MaskTxt } from '../../../utils/i18n/dataMasking';
import { BUILTIN_FIELD_TYPES, type BuiltinFieldType, type BuiltinIntegerStrategy, type BuiltinMaskingConfig, type BuiltinScanCounts, type BuiltinStringStrategy } from '../../../utils/masking/builtinMasking';

const props = defineProps<{
    modelValue: BuiltinMaskingConfig;
    scanCounts: BuiltinScanCounts | null;
    isLargeInput: boolean;
    isScanning?: boolean;
    maskTxt: MaskTxt;
}>();

const emit = defineEmits<{
    'update:modelValue': [value: BuiltinMaskingConfig];
}>();

const themeOverlayTarget = useJsonToolOverlayTarget();

const fieldMetaList = computed(() => [
    { type: 'phone' as const, label: props.maskTxt.builtinFieldPhone, desc: props.maskTxt.builtinFieldPhoneDesc, example: props.maskTxt.builtinFieldPhoneExample },
    { type: 'email' as const, label: props.maskTxt.builtinFieldEmail, desc: props.maskTxt.builtinFieldEmailDesc, example: props.maskTxt.builtinFieldEmailExample },
    { type: 'idCard' as const, label: props.maskTxt.builtinFieldIdCard, desc: props.maskTxt.builtinFieldIdCardDesc, example: props.maskTxt.builtinFieldIdCardExample },
    { type: 'bankCard' as const, label: props.maskTxt.builtinFieldBankCard, desc: props.maskTxt.builtinFieldBankCardDesc, example: props.maskTxt.builtinFieldBankCardExample },
    { type: 'ip' as const, label: props.maskTxt.builtinFieldIp, desc: props.maskTxt.builtinFieldIpDesc, example: props.maskTxt.builtinFieldIpExample },
    { type: 'secret' as const, label: props.maskTxt.builtinFieldSecret, desc: props.maskTxt.builtinFieldSecretDesc, example: props.maskTxt.builtinFieldSecretExample },
    { type: 'token' as const, label: props.maskTxt.builtinFieldToken, desc: props.maskTxt.builtinFieldTokenDesc, example: props.maskTxt.builtinFieldTokenExample },
    { type: 'dsn' as const, label: props.maskTxt.builtinFieldDsn, desc: props.maskTxt.builtinFieldDsnDesc, example: props.maskTxt.builtinFieldDsnExample },
    { type: 'licensePlate' as const, label: props.maskTxt.builtinFieldLicensePlate, desc: props.maskTxt.builtinFieldLicensePlateDesc, example: props.maskTxt.builtinFieldLicensePlateExample },
    { type: 'creditCode' as const, label: props.maskTxt.builtinFieldCreditCode, desc: props.maskTxt.builtinFieldCreditCodeDesc, example: props.maskTxt.builtinFieldCreditCodeExample },
]);

const selectedSet = computed(() => new Set<BuiltinFieldType>(props.modelValue.fields));
const selectedCount = computed(() => selectedSet.value.size);

const isFieldSelected = (field: BuiltinFieldType): boolean => selectedSet.value.has(field);

const updateConfig = (patch: Partial<BuiltinMaskingConfig>) => {
    emit('update:modelValue', { ...props.modelValue, ...patch });
};

const toggleField = (field: BuiltinFieldType) => {
    const next = new Set(props.modelValue.fields);
    if (next.has(field)) next.delete(field);
    else next.add(field);
    updateConfig({ fields: BUILTIN_FIELD_TYPES.filter((type) => next.has(type)) });
};

const selectAllFields = () => {
    updateConfig({ fields: [...BUILTIN_FIELD_TYPES] });
};

const clearAllFields = () => {
    updateConfig({ fields: [] });
};
</script>

<style scoped>
@layer dialogs {
    .builtin-masking-panel {
        display: flex;
        flex-direction: column;
        gap: 18px;
    }

    .builtin-section {
        display: flex;
        flex-direction: column;
        gap: 12px;
        padding: 14px 16px;
        border: 1px solid var(--json-tool-border);
        border-radius: 6px;
        background-color: var(--json-tool-surface-soft);
    }

    .builtin-section-header {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 12px;
        flex-wrap: wrap;
    }

    .builtin-section-title-group {
        display: flex;
        flex-direction: column;
        gap: 3px;
    }

    .builtin-section-title {
        font-size: 15px;
        font-weight: 600;
        color: var(--json-tool-text);
    }

    .builtin-section-hint {
        font-size: 12px;
        color: var(--json-tool-text-muted);
    }

    .builtin-header-actions {
        display: flex;
        gap: 8px;
    }

    .builtin-large-alert-text {
        font-size: 12px;
    }

    .builtin-fields-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
    }

    .builtin-field-card {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 12px;
        border-radius: var(--dialog-card-radius, 6px);
        border: 1px solid var(--dialog-card-border, var(--json-tool-border));
        background-color: var(--dialog-card-bg, var(--json-tool-surface-raised));
        cursor: pointer;
        transition: border-color 0.18s ease, background-color 0.18s ease, box-shadow 0.18s ease;
    }

    .builtin-field-card:hover {
        border-color: var(--dialog-card-hover-border, var(--json-tool-hover-border));
        background-color: var(--dialog-card-hover-bg, var(--json-tool-hover-bg));
        box-shadow: var(--dialog-card-hover-shadow, none);
    }

    .builtin-field-card:focus-visible {
        outline: var(--control-focus-width, 2px) solid var(--control-focus-color, var(--theme-accent));
        outline-offset: 2px;
    }

    .builtin-field-card.is-selected {
        border-color: var(--dialog-card-selected-border, var(--json-tool-accent-soft-border, var(--json-tool-border)));
        background-color: var(--dialog-card-selected-bg, var(--json-tool-accent-soft-bg));
    }

    .builtin-field-card.is-selected:hover {
        box-shadow: var(--dialog-card-hover-shadow, none);
    }

    .builtin-field-top {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
    }

    .builtin-field-title-row {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
    }

    .builtin-field-name {
        font-size: 13px;
        font-weight: 600;
        color: var(--json-tool-text);
    }

    .builtin-hit-badge {
        flex-shrink: 0;
        padding: 1px 7px;
        font-size: 11px;
        white-space: nowrap;
        border-radius: 999px;
        border: 1px solid var(--json-tool-border);
        color: var(--json-tool-text-muted);
        background-color: color-mix(in srgb, var(--json-tool-text) 5%, transparent);
    }

    .builtin-hit-badge.is-active {
        font-weight: 600;
        color: var(--json-tool-accent-soft-fg);
        background-color: var(--json-tool-accent-soft-bg);
        border-color: var(--json-tool-accent-soft-border, var(--theme-accent));
    }

    .builtin-field-desc {
        margin: 0;
        font-size: 12px;
        line-height: 1.45;
        color: var(--json-tool-text-muted);
    }

    .builtin-field-example {
        margin-top: auto;
        padding-top: 2px;
    }

    .builtin-field-example code {
        padding: 2px 6px;
        font-size: 11px;
        border-radius: 4px;
        background-color: color-mix(in srgb, var(--json-tool-text) 5%, transparent);
        border: 1px solid var(--json-tool-border);
        color: var(--json-tool-text);
    }

    .builtin-strategy-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 12px;
    }

    .builtin-strategy-card {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 12px;
        border-radius: 6px;
        border: 1px solid var(--json-tool-border);
        background-color: var(--json-tool-surface-raised);
    }

    .builtin-strategy-label {
        font-size: 13px;
        font-weight: 500;
        color: var(--json-tool-text);
    }

    .builtin-fixed-row {
        display: flex;
        flex-direction: column;
        gap: 6px;
        margin-top: 4px;
    }

    @media (max-width: 640px) {
        .builtin-fields-grid,
        .builtin-strategy-grid {
            grid-template-columns: 1fr;
        }
    }
}
</style>
