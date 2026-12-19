<template>
    <div class="switch-card capture-switch" :aria-busy="busy">
        <div class="switch-card-head">
            <span :id="`${labelId}-title`" class="switch-card-title">{{ txt.title }}</span>
            <el-switch
                class="switch-card-toggle"
                :model-value="enabled"
                :disabled="!available || busy"
                :aria-labelledby="`${labelId}-title`"
                :aria-describedby="`${labelId}-description`"
                size="default"
                @change="change">
            </el-switch>
        </div>
        <span :id="`${labelId}-description`" class="switch-card-desc">{{ available ? txt.description : txt.unavailable }}</span>
        <span v-if="errorMessage" class="capture-error" role="alert">{{ errorMessage }}</span>
    </div>
</template>

<script setup lang="ts">
import { ElSwitch } from 'element-plus';
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';

import 'element-plus/es/components/switch/style/css';

import { captureErrorMessage, getCaptureStatus, isCaptureAvailable, setCaptureEnabled } from '../extension/captureClient';

const props = withDefaults(defineProps<{ locale?: 'zh' | 'en'; active?: boolean }>(), { locale: 'zh', active: false });
const labelId = useId();
const available = isCaptureAvailable();
const enabled = ref(false);
const confirmedEnabled = ref(false);
const loading = ref(available);
const saving = ref(false);
const busy = computed(() => loading.value || saving.value);
const error = ref<unknown>(null);
const errorMessage = computed(() => error.value ? captureErrorMessage(error.value, props.locale) : '');
const txt = computed(() => props.locale === 'en' ? {
    title: enabled.value ? 'Auto-open JSON pages enabled' : 'Auto-open JSON pages disabled',
    description: 'Automatically open JSON pages in this toolbox when visiting a JSON URL. Turning this on requests optional browser website access; data stays local, and when off you can still click the extension icon to import the current JSON page.',
    unavailable: 'Available in the installed extension. Local editing remains available in this preview.',
} : {
    title: enabled.value ? '已开启自动打开 JSON 页面' : '已关闭自动打开 JSON 页面',
    description: '在浏览器直接打开返回 JSON 的网页时，自动用本工具打开并查看。首次开启会向浏览器按需申请网站访问权限；数据仅在本地处理，关闭后仍可点击扩展图标手动导入当前 JSON 页面。',
    unavailable: '请在已安装的浏览器插件中使用此功能，此预览仍可正常进行本地编辑。',
});
let alive = true;
onBeforeUnmount(() => { alive = false; });
const setConfirmed = (value: boolean) => { enabled.value = value; confirmedEnabled.value = value; };
const change = async (next: string | number | boolean) => {
    if (!alive || !available || busy.value || typeof next !== 'boolean' || next === confirmedEnabled.value) return;
    saving.value = true; enabled.value = next; error.value = null;
    try {
        const status = await setCaptureEnabled(next);
        if (alive) setConfirmed(status.enabled);
    } catch (failure) {
        if (!alive) return;
        enabled.value = confirmedEnabled.value; error.value = failure;
        try {
            const status = await getCaptureStatus();
            if (alive) setConfirmed(status.enabled);
        } catch {
            // 保留上次已确认的值与可操作的保存错误提示。
        }
    } finally { if (alive) saving.value = false; }
};
const refreshStatus = async (silent = false) => {
    try {
        const status = await getCaptureStatus();
        if (alive && !saving.value) {
            setConfirmed(status.enabled);
            if (!silent) error.value = null;
        }
    } catch (failure) {
        if (alive && !silent) error.value = failure;
    } finally {
        if (alive && !silent) loading.value = false;
    }
};
onMounted(() => {
    if (!available) return;
    return refreshStatus(false);
});
watch(() => props.active, (isActive) => {
    if (isActive && available && !loading.value && !saving.value) {
        void refreshStatus(true);
    }
});
</script>

<style scoped>
@layer dialogs {
    .switch-card-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        min-width: 0;
    }

    .switch-card-toggle {
        flex-shrink: 0;
    }

    .switch-card-title {
        flex: 1;
        overflow: hidden;
        min-width: 0;
        font-size: 14px;
        font-weight: 600;
        line-height: 1.35;
        white-space: nowrap;
        text-overflow: ellipsis;
        color: var(--json-tool-text, #303133);
    }

    .switch-card-desc {
        display: block;
        min-height: calc(12px * 1.55 * 2);
        font-size: 12px;
        line-height: 1.55;
        white-space: normal;
        overflow-wrap: anywhere;
        color: var(--json-tool-text-muted, #606266);
    }

    .capture-error {
        font-size: 12px;
        line-height: 1.55;
        overflow-wrap: anywhere;
        color: var(--el-color-danger, #f56c6c);
    }
}
</style>
