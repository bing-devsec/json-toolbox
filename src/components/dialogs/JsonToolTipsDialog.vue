<template>
    <el-dialog
        append-to-body
        :model-value="visible"
        class="json-tool-dialog json-tool-tips-dialog"
        width="680px"
        align-center
        :show-close="false"
        :close-on-click-modal="true"
        @update:model-value="onVisibilityChange">
        <template #header="{ titleId }">
            <div class="dialog-header">
                <span :id="titleId" class="dialog-title">{{ tipsTxt.dialogTitle }}</span>
                <DialogCloseButton :aria-label="tipsTxt.closeAria" @click="emit('close')"></DialogCloseButton>
            </div>
        </template>

        <div class="tips-carousel" role="region" :aria-label="tipsTxt.carouselAria">
            <div class="tips-stage-row">
                <button type="button" class="tips-nav-arrow" :aria-label="tipsTxt.prev" :title="tipsTxt.prev" @click="emit('prev')">
                    <svg class="tips-nav-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path d="M10 3.5L5.5 8L10 12.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path>
                    </svg>
                </button>

                <div class="tips-card">
                    <div class="tips-visual-stage">
                        <JsonToolTipIllustration :tip-id="currentTip.id" :locale="props.locale" :is-mac="isMac"></JsonToolTipIllustration>
                    </div>

                    <div class="tips-copy-block">
                        <div class="tips-card-head">
                            <span class="tips-category">{{ currentTip.category }}</span>
                            <h3 class="tips-card-title">{{ currentTip.title }}</h3>
                        </div>
                        <p class="tips-card-body">{{ currentTip.body }}</p>
                        <p v-if="currentTip.extensionExtra" class="tips-card-extra">{{ currentTip.extensionExtra }}</p>
                        <div class="tips-badges">
                            <div v-for="(badge, badgeIndex) in currentTip.badges" :key="badgeIndex" class="tips-badge-item">
                                <kbd class="tips-badge-key">{{ badge.key }}</kbd>
                                <span class="tips-badge-label">{{ badge.label }}</span>
                            </div>
                        </div>
                    </div>
                </div>

                <button type="button" class="tips-nav-arrow" :aria-label="tipsTxt.next" :title="tipsTxt.next" @click="emit('next')">
                    <svg class="tips-nav-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path d="M6 3.5L10.5 8L6 12.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path>
                    </svg>
                </button>
            </div>

            <div class="tips-dots">
                <button
                    v-for="(item, idx) in tipsList"
                    :key="item.id"
                    type="button"
                    class="tips-dot"
                    :class="{ 'is-active': idx === safeIndex }"
                    :aria-label="tipsTxt.dotAria(idx + 1, item.title)"
                    :aria-current="idx === safeIndex ? 'step' : undefined"
                    @click="emit('select', idx)">
                </button>
            </div>
        </div>

        <template #footer>
            <div class="dialog-footer tips-footer">
                <el-button type="primary" @click="emit('close')">{{ tipsTxt.gotIt }}</el-button>
            </div>
        </template>
    </el-dialog>
</template>

<script setup lang="ts">
import { ElButton, ElDialog } from 'element-plus';
import { computed, onBeforeUnmount, watch } from 'vue';

import 'element-plus/es/components/button/style/css';
import 'element-plus/es/components/dialog/style/css';

import { detectIsMacPlatform, getTipsDialogTxt, getUsageTips } from '../../utils/i18n/tips';

import DialogCloseButton from './DialogCloseButton.vue';
import JsonToolTipIllustration from './JsonToolTipIllustration.vue';

import '../../styles/dialogs.css';

const props = withDefaults(
    defineProps<{
        visible: boolean;
        activeIndex: number;
        locale?: 'zh' | 'en';
        extension?: boolean;
    }>(),
    {
        locale: 'zh',
        extension: true,
    },
);

const emit = defineEmits<{
    close: [];
    prev: [];
    next: [];
    select: [index: number];
}>();

const isMac = detectIsMacPlatform();
const tipsTxt = computed(() => getTipsDialogTxt(props.locale));
const tipsList = computed(() => getUsageTips(props.locale, props.extension, isMac));
const safeIndex = computed(() => {
    const len = tipsList.value.length;
    if (len <= 0) return 0;
    return ((Math.trunc(props.activeIndex) % len) + len) % len;
});
const currentTip = computed(() => tipsList.value[safeIndex.value]!);

const onVisibilityChange = (nextVisible: boolean) => {
    if (!nextVisible) emit('close');
};

const handleKeydown = (event: KeyboardEvent) => {
    if (!props.visible) return;
    if (event.key === 'ArrowLeft') {
        event.preventDefault();
        emit('prev');
    } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        emit('next');
    }
};

let keyListenerAttached = false;
const detachKeyListener = () => {
    if (!keyListenerAttached || typeof window === 'undefined') return;
    keyListenerAttached = false;
    window.removeEventListener('keydown', handleKeydown);
};

watch(
    () => props.visible,
    (isVisible) => {
        if (typeof window === 'undefined') return;
        if (isVisible && !keyListenerAttached) {
            keyListenerAttached = true;
            window.addEventListener('keydown', handleKeydown);
        } else if (!isVisible) {
            detachKeyListener();
        }
    },
    { immediate: true },
);

onBeforeUnmount(() => {
    detachKeyListener();
});
</script>

<style scoped>
@layer dialogs {
    :global(body .el-dialog.json-tool-tips-dialog > .el-dialog__body) {
        padding: 16px 16px 12px;
    }

    .tips-carousel {
        display: flex;
        flex-direction: column;
        gap: 10px;
    }

    .tips-stage-row {
        display: flex;
        align-items: center;
        gap: 10px;
    }

    .tips-nav-arrow {
        flex: 0 0 32px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 32px;
        height: 32px;
        padding: 0;
        border-radius: var(--theme-radius, 6px);
        border: 1px solid var(--json-tool-border);
        background: var(--json-tool-surface-soft);
        color: var(--json-tool-text-muted);
        cursor: pointer;
        transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease;
    }

    .tips-nav-arrow:hover {
        background: var(--json-tool-accent-soft-bg);
        border-color: var(--json-tool-accent-soft-border);
        color: var(--json-tool-accent-soft-fg);
    }

    .tips-nav-arrow:focus-visible {
        outline: 2px solid var(--control-focus-color, var(--theme-accent, var(--el-color-primary)));
        outline-offset: 2px;
    }

    .tips-nav-icon {
        display: block;
        width: 16px;
        height: 16px;
    }

    .tips-card {
        flex: 1 1 auto;
        display: flex;
        flex-direction: column;
        min-width: 0;
        overflow: hidden;
        box-sizing: border-box;
        border-radius: var(--theme-radius, 6px);
        background: var(--json-tool-surface-soft);
        border: 1px solid var(--json-tool-border);
    }

    .tips-visual-stage {
        display: flex;
        align-items: center;
        justify-content: center;
        height: 150px;
        padding: 4px 10px;
        box-sizing: border-box;
        background: var(--json-tool-surface-raised, var(--json-tool-surface));
        border-bottom: 1px solid var(--json-tool-border);
    }

    .tips-copy-block {
        display: flex;
        flex-direction: column;
        gap: 8px;
        min-height: 108px;
        padding: 13px 18px;
        box-sizing: border-box;
    }

    .tips-card-head {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 4px;
    }

    .tips-category {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
        font-size: 12px;
        font-weight: 600;
        line-height: 1.3;
        letter-spacing: 0.02em;
        color: var(--json-tool-accent-soft-fg);
    }

    .tips-category::before {
        content: '';
        flex-shrink: 0;
        width: 3px;
        height: 12px;
        border-radius: 1px;
        background: currentColor;
    }

    .tips-card-title {
        margin: 0;
        font-size: 15px;
        font-weight: 600;
        line-height: 1.4;
        color: var(--json-tool-text);
    }

    .tips-card-body,
    .tips-card-extra {
        margin: 0;
        font-size: 13px;
        line-height: 1.6;
        color: var(--json-tool-text-muted);
    }

    .tips-card-extra {
        padding-top: 6px;
        font-size: 12.5px;
        border-top: 1px dashed var(--json-tool-border);
    }

    .tips-badges {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-top: auto;
        padding-top: 2px;
    }

    .tips-badge-item {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 3px 9px;
        font-size: 12px;
        line-height: 1.4;
        border-radius: var(--theme-radius, 4px);
        background: var(--json-tool-surface);
        border: 1px solid var(--json-tool-border);
    }

    .tips-badge-key {
        padding: 1px 6px;
        font-family: var(--json-tool-font-mono, monospace);
        font-size: 11.5px;
        font-weight: 600;
        border-radius: 4px;
        background: var(--json-tool-code-bg);
        border: 1px solid var(--json-tool-border);
        color: var(--json-tool-text);
    }

    .tips-badge-label {
        color: var(--json-tool-text-muted);
    }

    .tips-dots {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 0;
    }

    .tips-dot {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 24px;
        width: 24px;
        height: 24px;
        padding: 0;
        border: 0;
        border-radius: 999px;
        background: transparent;
        cursor: pointer;
        transition: width 160ms ease;
    }

    .tips-dot::after {
        content: '';
        width: 8px;
        height: 8px;
        border-radius: 999px;
        background: var(--json-tool-border-strong, var(--json-tool-border));
        transition: width 160ms ease, background-color 160ms ease;
    }

    .tips-dot:hover::after {
        background: var(--json-tool-text-muted);
    }

    .tips-dot.is-active {
        width: 34px;
    }

    .tips-dot.is-active::after {
        width: 22px;
        background: var(--theme-accent, var(--el-color-primary));
    }

    .tips-dot:focus-visible {
        outline: 2px solid var(--control-focus-color, var(--theme-accent, var(--el-color-primary)));
        outline-offset: -2px;
    }

    :global(body .el-dialog.json-tool-tips-dialog .dialog-footer.tips-footer) {
        display: flex;
        justify-content: flex-end;
        align-items: center;
        gap: 10px;
        width: 100%;
    }

    @media (max-width: 600px) {
        .tips-stage-row {
            gap: 6px;
        }

        .tips-nav-arrow {
            flex: 0 0 28px;
            width: 28px;
            height: 28px;
        }
    }

    @media (prefers-reduced-motion: reduce) {
        .tips-nav-arrow,
        .tips-dot,
        .tips-dot::after {
            transition: none;
        }
    }
}
</style>
