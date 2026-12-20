<template>
    <el-dialog
        :append-to="themeOverlayTarget"
        v-model="dialogVisible"
        class="json-tool-dialog archive-name-dialog-wrapper"
        :title="title"
        :close-on-click-modal="false"
        :show-close="true"
        align-center
        width="450px"
        @close="handleClose">
        <div class="archive-name-dialog">
            <div class="form-item">
                <el-input
                    id="archive-name-input"
                    name="archive-name"
                    ref="inputRef"
                    v-model="archiveName"
                    :placeholder="placeholder"
                    :maxlength="ARCHIVE_NAME_MAX_LENGTH"
                    show-word-limit
                    clearable
                    @keyup.enter="handleConfirm"
                    @input="handleInput">
                </el-input>
                <div v-if="errorMessage" class="field-error">{{ errorMessage }}</div>
            </div>
        </div>
        <template #footer>
            <div class="dialog-footer">
                <el-button @click="handleCancel">{{ txt.archiveDialogBtnCancel }}</el-button>
                <el-button type="primary" @click="handleConfirm">{{ txt.archiveDialogBtnSave }}</el-button>
            </div>
        </template>
    </el-dialog>
</template>

<script setup lang="ts">
import { ElButton, ElDialog, ElInput } from 'element-plus';
import { computed, nextTick, ref, watch } from 'vue';

import 'element-plus/es/components/button/style/css';
import 'element-plus/es/components/dialog/style/css';
import 'element-plus/es/components/input/style/css';

import type { JsonArchive } from '../../composables/useJsonArchives';
import { useJsonToolOverlayTarget } from '../../themes/overlayTarget';
import { ARCHIVE_NAME_ALLOWED_CHAR_RE, ARCHIVE_NAME_MAX_LENGTH, ARCHIVE_NAME_PATTERN } from '../../utils/common';
import type { SettingsTxt } from '../../utils/i18n';

import '../../styles/dialogs.css';

const themeOverlayTarget = useJsonToolOverlayTarget();

interface Props {
    modelValue: boolean;
    settingsTxt: SettingsTxt;
    title?: string;
    inputValue?: string;
    placeholder?: string;
    existingArchives?: JsonArchive[];
    excludeArchiveId?: string; // 编辑时排除的存档ID
    locale?: 'zh' | 'en';
}

const props = withDefaults(defineProps<Props>(), {
    title: '',
    inputValue: '',
    placeholder: '',
    existingArchives: () => [],
    excludeArchiveId: '',
    locale: 'zh',
});

const txt = computed(() => props.settingsTxt);

const emit = defineEmits<{
    'update:modelValue': [value: boolean];
    confirm: [value: string];
    cancel: [];
}>();

const dialogVisible = ref(false);
const archiveName = ref('');
const errorMessage = ref('');
const inputRef = ref();

let settled = false;

// 检测非法字符
const checkInvalidChars = (value: string): string[] => {
    const invalidChars: string[] = [];
    for (let i = 0; i < value.length; i++) {
        const char = value[i];
        if (!ARCHIVE_NAME_ALLOWED_CHAR_RE.test(char)) {
            if (!invalidChars.includes(char)) {
                invalidChars.push(char);
            }
        }
    }
    return invalidChars;
};

// 检查名称是否重复
const checkNameDuplicate = (name: string): boolean => {
    if (!props.existingArchives || props.existingArchives.length === 0) {
        return false;
    }
    return props.existingArchives.some((archive) => archive.name === name && archive.id !== props.excludeArchiveId);
};

// 处理输入变化，实时校验（先去首尾空白再校字符）
const handleInput = () => {
    errorMessage.value = '';
    const trimmedName = archiveName.value.trim();
    if (!trimmedName) return;

    const invalidChars = checkInvalidChars(trimmedName);
    if (invalidChars.length > 0) {
        errorMessage.value = txt.value.archiveDialogErrCharLimit;
        return;
    }

    if (checkNameDuplicate(trimmedName)) {
        errorMessage.value = txt.value.archiveDialogErrNameDuplicate;
    }
};

// 监听 modelValue 变化
watch(
    () => props.modelValue,
    (newVal) => {
        dialogVisible.value = newVal;
        if (newVal) {
            settled = false;
            archiveName.value = props.inputValue || '';
            errorMessage.value = '';
            // 弹窗打开后聚焦输入框
            nextTick(() => {
                inputRef.value?.focus();
                // 如果初始值包含非法字符，也要提示
                if (archiveName.value) {
                    handleInput();
                }
            });
        }
    },
    { immediate: true },
);

// 监听 dialogVisible 变化，同步到父组件
watch(dialogVisible, (newVal) => {
    if (!newVal) {
        emit('update:modelValue', false);
    }
});

const validateInput = (): boolean => {
    errorMessage.value = '';
    const trimmedName = archiveName.value.trim();

    if (!trimmedName) {
        errorMessage.value = txt.value.archiveDialogErrNameEmpty;
        return false;
    }

    // 验证字符规则：去除首尾空白后长度 1-20，仅限白名单字符
    if (!ARCHIVE_NAME_PATTERN.test(trimmedName)) {
        errorMessage.value = txt.value.archiveDialogErrCharsAllowed;
        return false;
    }

    if (checkNameDuplicate(trimmedName)) {
        errorMessage.value = txt.value.archiveDialogErrNameDuplicate;
        return false;
    }

    return true;
};

const handleConfirm = () => {
    if (validateInput()) {
        settled = true;
        emit('confirm', archiveName.value.trim());
        dialogVisible.value = false;
    }
};

const handleCancel = () => {
    if (!settled) {
        settled = true;
        emit('cancel');
    }
    dialogVisible.value = false;
};

const handleClose = () => {
    if (!settled) {
        settled = true;
        emit('cancel');
    }
};
</script>

<style scoped>
@layer dialogs {
    :global(.el-dialog.archive-name-dialog-wrapper .el-dialog__title) {
        font-size: 16px;
        font-weight: 600;
    }

    .archive-name-dialog {
        padding: 0;
    }

    .form-item {
        margin-bottom: 0;
    }

    .field-error {
        margin-top: 8px;
        line-height: 1.4;
        font-size: 12px;
        color: var(--theme-danger, var(--el-color-danger, #f56c6c));
    }
}
</style>
