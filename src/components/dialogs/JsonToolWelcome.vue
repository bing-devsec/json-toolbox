<template>
    <el-dialog
        append-to-body
        :model-value="visible"
        class="json-tool-welcome-dialog"
        :title="guideTxt.welcomeTitle"
        width="420px"
        align-center
        :close-on-click-modal="false"
        @update:model-value="onVisibilityChange">
        <p class="welcome-description">{{ guideTxt.welcomeDescription }}</p>
        <template #footer>
            <el-button @click="emit('skip')">{{ guideTxt.welcomeCancel }}</el-button>
            <el-button type="primary" @click="emit('start')">{{ guideTxt.welcomeStart }}</el-button>
        </template>
    </el-dialog>
</template>
<script setup lang="ts">
import { ElButton, ElDialog } from 'element-plus';
import { computed } from 'vue';

import 'element-plus/es/components/button/style/css';
import 'element-plus/es/components/dialog/style/css';

import { getGuideTxt } from '../utils/i18n/guide';

import '../styles/dialogs.css';

const props = defineProps<{ visible: boolean; locale?: 'zh' | 'en' }>();
const emit = defineEmits<{ start: []; skip: [] }>();
const guideTxt = computed(() => getGuideTxt(props.locale));
const onVisibilityChange = (visible: boolean) => { if (!visible) emit('skip'); };
</script>
<style scoped>
@layer dialogs {
.welcome-description { margin: 0; line-height: 1.8; color: var(--el-text-color-regular); }
:global(.el-dialog.json-tool-welcome-dialog) { max-width: calc(100vw - 32px); }
:global(.el-dialog.json-tool-welcome-dialog > .el-dialog__header) {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 0;
    padding: 0;
}
:global(.el-dialog.json-tool-welcome-dialog .el-dialog__title) {
    flex: 1;
    min-width: 0;
}
:global(.el-dialog.json-tool-welcome-dialog > .el-dialog__body) {
    padding: var(--el-dialog-padding-primary) 0 0;
}
:global(.el-dialog.json-tool-welcome-dialog > .el-dialog__footer) {
    padding: var(--el-dialog-padding-primary) 0 0;
}
}
</style>
