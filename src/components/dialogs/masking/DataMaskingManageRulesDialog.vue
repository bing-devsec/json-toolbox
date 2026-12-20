<template>
    <el-dialog
        :append-to="themeOverlayTarget"
        v-model="visible"
        class="json-tool-dialog"
        :title="maskTxt.manageRulesTitle"
        width="600px"
        :close-on-click-modal="false"
        align-center
        @close="handleClose">
        <div class="select-rule-dialog">
            <div v-if="savedRulesList.length === 0" class="empty-saved-rules">
                <el-empty :description="maskTxt.emptySavedRules" :image-size="80"></el-empty>
            </div>
            <div v-else class="saved-rules-list">
                <div v-for="(savedRule, index) in savedRulesList" :key="`${savedRule.name}-${index}`" class="saved-rule-item-wrapper">
                    <div class="saved-rule-item" @click="emit('load', index)">
                        <div class="saved-rule-info">
                            <div class="saved-rule-name">{{ savedRule.name }}</div>
                            <div class="saved-rule-meta">
                                {{ maskTxt.fieldPathsLabel
                                }}{{
                                    savedRule.fieldPaths?.map((fp, idx) => `${idx + 1}. ${fp.fieldPath || maskTxt.emptyFieldPath}`).join('; ') ||
                                    maskTxt.noneFieldPath
                                }}
                            </div>
                        </div>
                        <el-button size="small" type="danger" @click.stop="confirmDelete(index)" :disabled="confirmingDeleteIndex === index">
                            {{ maskTxt.btnDelete }}
                        </el-button>
                    </div>
                    <!-- 内联确认删除提示 -->
                    <div v-if="confirmingDeleteIndex === index" class="delete-confirm">
                        <div class="delete-confirm-content">
                            <el-icon class="delete-warning-icon"><Warning></Warning></el-icon>
                            <span class="delete-confirm-text">{{ maskTxt.deleteConfirm(savedRule.name) }}</span>
                        </div>
                        <div class="delete-confirm-actions">
                            <el-button size="small" @click="cancelDelete">{{ maskTxt.btnCancel }}</el-button>
                            <el-button size="small" type="danger" @click="executeDelete(index)">{{ maskTxt.btnConfirmDelete }}</el-button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
        <template #footer>
            <div class="dialog-footer">
                <el-button @click="visible = false">{{ maskTxt.btnCancel }}</el-button>
            </div>
        </template>
    </el-dialog>
</template>

<script setup lang="ts">
import { Warning } from '@element-plus/icons-vue';
import { ElButton, ElDialog, ElEmpty, ElIcon } from 'element-plus';
import { computed, ref } from 'vue';

import 'element-plus/es/components/button/style/css';
import 'element-plus/es/components/dialog/style/css';
import 'element-plus/es/components/empty/style/css';
import 'element-plus/es/components/icon/style/css';

import { useJsonToolOverlayTarget } from '../../../themes/overlayTarget';
import type { MaskTxt } from '../../../utils/i18n/dataMasking';
import type { SavedRule } from '../../../utils/masking/maskingEngine';

const props = defineProps<{
    modelValue: boolean;
    savedRulesList: SavedRule[];
    maskTxt: MaskTxt;
}>();

const emit = defineEmits<{
    'update:modelValue': [value: boolean];
    load: [index: number];
    delete: [index: number];
}>();

const themeOverlayTarget = useJsonToolOverlayTarget();

const visible = computed({
    get: () => props.modelValue,
    set: (value: boolean) => emit('update:modelValue', value),
});

const confirmingDeleteIndex = ref<number | null>(null);

const handleClose = () => {
    confirmingDeleteIndex.value = null;
};

const confirmDelete = (index: number) => {
    confirmingDeleteIndex.value = index;
};

const cancelDelete = () => {
    confirmingDeleteIndex.value = null;
};

const executeDelete = (index: number) => {
    confirmingDeleteIndex.value = null;
    emit('delete', index);
};
</script>

<style scoped>
@layer dialogs {
    .select-rule-dialog {
        padding: 0;
    }

    .empty-saved-rules {
        padding: 40px 0;
    }

    .saved-rules-list {
        display: flex;
        flex-direction: column;
        gap: 12px;
        max-height: 400px;
        overflow-y: auto;
    }

    .saved-rule-item-wrapper {
        display: flex;
        flex-direction: column;
    }

    .saved-rule-item {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 12px 16px;
        border: 1px solid var(--json-tool-border);
        border-radius: 4px;
        background-color: var(--json-tool-surface-raised);
        color: var(--json-tool-text);
        transition: background-color 0.2s ease, border-color 0.2s ease;
        cursor: pointer;
    }

    .saved-rule-item:hover {
        background-color: var(--json-tool-hover-bg);
        border-color: var(--json-tool-border-strong);
    }

    .saved-rule-info {
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: 6px;
    }

    .saved-rule-name {
        font-size: 14px;
        font-weight: 600;
        color: var(--json-tool-text);
    }

    .saved-rule-meta {
        font-size: 12px;
        color: var(--json-tool-text-muted);
    }

    .delete-confirm {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-top: 12px;
        padding: 12px 16px;
        background-color: var(--json-tool-danger-soft-bg);
        border: 1px solid var(--json-tool-danger-soft-border);
        border-radius: 4px;
        animation: slideDown 0.2s ease-out;
    }

    @keyframes slideDown {
        from {
            opacity: 0;
            transform: translateY(-10px);
        }

        to {
            opacity: 1;
            transform: translateY(0);
        }
    }

    .delete-confirm-content {
        display: flex;
        align-items: center;
        gap: 8px;
        flex: 1;
    }

    .delete-warning-icon {
        font-size: 18px;
        color: var(--theme-danger, #f56c6c);
    }

    .delete-confirm-text {
        font-size: 14px;
        color: var(--json-tool-text-muted);
    }

    .delete-confirm-actions {
        display: flex;
        gap: 8px;
        margin-left: 16px;
    }

    @media (max-width: 768px) {
        .delete-confirm {
            flex-direction: column;
            align-items: stretch;
            gap: 12px;
        }

        .delete-confirm-actions {
            margin-left: 0;
            width: 100%;
        }

        .delete-confirm-actions :deep(.el-button) {
            flex: 1;
        }
    }
}
</style>
