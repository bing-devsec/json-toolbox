<template>
    <el-dialog
        :append-to="themeOverlayTarget"
        v-model="affixDialogVisible"
        width="460px"
        align-center
        :close-on-click-modal="false"
        :show-close="false"
        class="json-tool-dialog affix-dialog">
        <template #header="{ titleId }">
            <div class="dialog-header-with-close">
                <span :id="titleId" class="dialog-title-with-close">{{ settingsTxt.affixDialogTitle }}</span>
                <DialogCloseButton :aria-label="settingsTxt.affixCloseAria" @click="affixDialogVisible = false"></DialogCloseButton>
            </div>
        </template>

        <div class="affix-panel">
            <div class="affix-section">
                <div class="affix-row-head">
                    <label id="affix-prefix-label" for="affix-prefix-input" class="affix-row-label">{{ settingsTxt.affixPrefixSection }}</label>
                    <el-radio-group v-model="affixPrefixMode" class="switch-card-radio-group affix-mode-group" aria-labelledby="affix-prefix-label">
                        <el-radio value="none" border>{{ settingsTxt.affixModeNone }}</el-radio>
                        <el-radio value="add" border>{{ settingsTxt.affixModeAdd }}</el-radio>
                        <el-radio value="remove" border>{{ settingsTxt.affixModeRemove }}</el-radio>
                    </el-radio-group>
                </div>
                <el-input
                    id="affix-prefix-input"
                    ref="prefixInputRef"
                    v-model="affixPrefixValue"
                    class="affix-row-input"
                    size="default"
                    :disabled="affixPrefixMode === 'none'"
                    :placeholder="prefixPlaceholder"
                    clearable
                    @keydown.enter="handleApply">
                </el-input>
            </div>

            <div class="affix-section">
                <div class="affix-row-head">
                    <label id="affix-suffix-label" for="affix-suffix-input" class="affix-row-label">{{ settingsTxt.affixSuffixSection }}</label>
                    <el-radio-group v-model="affixSuffixMode" class="switch-card-radio-group affix-mode-group" aria-labelledby="affix-suffix-label">
                        <el-radio value="none" border>{{ settingsTxt.affixModeNone }}</el-radio>
                        <el-radio value="add" border>{{ settingsTxt.affixModeAdd }}</el-radio>
                        <el-radio value="remove" border>{{ settingsTxt.affixModeRemove }}</el-radio>
                    </el-radio-group>
                </div>
                <el-input
                    id="affix-suffix-input"
                    ref="suffixInputRef"
                    v-model="affixSuffixValue"
                    class="affix-row-input"
                    size="default"
                    :disabled="affixSuffixMode === 'none'"
                    :placeholder="suffixPlaceholder"
                    clearable
                    @keydown.enter="handleApply">
                </el-input>
            </div>
        </div>

        <template #footer>
            <el-button @click="affixDialogVisible = false">{{ settingsTxt.btnCancel }}</el-button>
            <el-button type="primary" :disabled="!canApply" @click="handleApply">{{ settingsTxt.affixApply }}</el-button>
        </template>
    </el-dialog>
</template>

<script setup lang="ts">
import { ElButton, ElDialog, ElInput, ElRadio, ElRadioGroup } from 'element-plus';
import { computed, nextTick, ref, watch, type Ref } from 'vue';

import 'element-plus/es/components/button/style/css';
import 'element-plus/es/components/dialog/style/css';
import 'element-plus/es/components/input/style/css';
import 'element-plus/es/components/radio/style/css';
import 'element-plus/es/components/radio-group/style/css';

import { useJsonToolOverlayTarget } from '../../themes/overlayTarget';
import type { SettingsTxt } from '../../utils/i18n';

import DialogCloseButton from './DialogCloseButton.vue';

import '../../styles/option-group.css';

const themeOverlayTarget = useJsonToolOverlayTarget();

type AffixMode = 'none' | 'add' | 'remove';
interface BatchAffixFormModel {
    prefixMode: Ref<AffixMode>;
    suffixMode: Ref<AffixMode>;
    prefixValue: Ref<string>;
    suffixValue: Ref<string>;
}
interface FocusableInput {
    focus: () => void;
}

const props = defineProps<{ form: BatchAffixFormModel; settingsTxt: SettingsTxt }>();
const emit = defineEmits<{ apply: [] }>();

const affixDialogVisible = defineModel<boolean>('visible', { required: true });
const {
    prefixMode: affixPrefixMode,
    suffixMode: affixSuffixMode,
    prefixValue: affixPrefixValue,
    suffixValue: affixSuffixValue,
} = props.form;

const prefixInputRef = ref<FocusableInput | null>(null);
const suffixInputRef = ref<FocusableInput | null>(null);

const prefixPlaceholder = computed(() => {
    if (affixPrefixMode.value === 'none') return props.settingsTxt.affixPrefixNonePlaceholder;
    return affixPrefixMode.value === 'remove'
        ? props.settingsTxt.affixPrefixRemovePlaceholder
        : props.settingsTxt.affixPrefixAddPlaceholder;
});

const suffixPlaceholder = computed(() => {
    if (affixSuffixMode.value === 'none') return props.settingsTxt.affixSuffixNonePlaceholder;
    return affixSuffixMode.value === 'remove'
        ? props.settingsTxt.affixSuffixRemovePlaceholder
        : props.settingsTxt.affixSuffixAddPlaceholder;
});

const hasPrefixOperation = computed(() => affixPrefixMode.value !== 'none' && affixPrefixValue.value !== '');
const hasSuffixOperation = computed(() => affixSuffixMode.value !== 'none' && affixSuffixValue.value !== '');
const canApply = computed(() => hasPrefixOperation.value || hasSuffixOperation.value);

const handleApply = () => {
    if (!canApply.value) return;
    emit('apply');
};

watch(affixPrefixMode, async (mode, prev) => {
    if (mode !== 'none' && prev === 'none') {
        await nextTick();
        prefixInputRef.value?.focus();
    }
});

watch(affixSuffixMode, async (mode, prev) => {
    if (mode !== 'none' && prev === 'none') {
        await nextTick();
        suffixInputRef.value?.focus();
    }
});
</script>

<style scoped>
@layer dialogs {
    .affix-panel {
        display: flex;
        flex-direction: column;
        gap: 12px;
        padding: 2px 0;
    }

    .affix-section {
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding: 12px 14px;
        box-sizing: border-box;
        background: var(--json-tool-surface-soft);
        border: 1px solid var(--json-tool-border);
        border-radius: 8px;
    }

    .affix-row-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 10px;
    }

    .affix-row-label {
        flex-shrink: 0;
        font-size: 14px;
        font-weight: 600;
        line-height: 1.2;
        color: var(--json-tool-text);
    }

    .affix-mode-group {
        justify-content: flex-end;
    }

    .affix-row-input.is-disabled :deep(.el-input__wrapper) {
        background-color: var(--json-tool-surface-soft);
    }
}
</style>
