<template>
    <div class="editor-skeleton" role="status" :aria-label="label">
        <div class="sk-toolbar" aria-hidden="true">
            <span class="sk-btn sk-btn--icon"></span>
            <span class="sk-btn sk-btn--icon"></span>
            <span class="sk-btn sk-btn--wide"></span>
            <span class="sk-btn"></span>
            <span class="sk-btn"></span>
            <span class="sk-btn"></span>
            <span class="sk-btn sk-btn--wide"></span>
        </div>
        <div class="sk-panes" aria-hidden="true">
            <div class="sk-sidebar">
                <div class="sk-sidebar-header">
                    <span class="sk-sidebar-title">
                        <span aria-hidden="true">+</span>
                        <span>{{ chromeTxt.archiveNewTab }}</span>
                    </span>
                </div>
                <div class="sk-sidebar-list">
                    <span class="sk-sidebar-item"></span>
                </div>
            </div>
            <div class="sk-sidebar-resizer"></div>
            <div class="sk-pane">
                <div class="sk-pane-header">
                    <span class="sk-pane-title-text">{{ chromeTxt.panelEditor }}</span>
                    <span class="sk-pane-actions">
                        <span class="sk-mini-btn"></span>
                        <span class="sk-mini-btn"></span>
                    </span>
                </div>
                <div class="sk-pane-stage">
                    <div class="sk-pane-body">
                        <div class="sk-gutter"></div>
                        <div class="sk-code">
                            <span v-for="n in 12" :key="'cl' + n" class="sk-codeline" :style="{ width: lineWidths[n % lineWidths.length] }"></span>
                        </div>
                    </div>
                    <div class="sk-status-bar"></div>
                    <div class="sk-empty-mask sk-empty-mask--input" aria-hidden="true">
                        <div class="sk-empty-mask-content">
                            <div class="sk-empty-mask-icon">
                                <svg
                                    width="22"
                                    height="22"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    stroke-width="1.7"
                                    stroke-linecap="round"
                                    stroke-linejoin="round"
                                    xmlns="http://www.w3.org/2000/svg">
                                    <path d="M9 4C7.3 4 6.5 4.8 6.5 6.5V9.5C6.5 10.8 5.6 11.7 4.5 12C5.6 12.3 6.5 13.2 6.5 14.5V17.5C6.5 19.2 7.3 20 9 20"></path>
                                    <path d="M15 4C16.7 4 17.5 4.8 17.5 6.5V9.5C17.5 10.8 18.4 11.7 19.5 12C18.4 12.3 17.5 13.2 17.5 14.5V17.5C17.5 19.2 16.7 20 15 20"></path>
                                </svg>
                            </div>
                            <p class="sk-empty-mask-title">{{ emptyStateTxt.emptyEditorTitle }}</p>
                            <p class="sk-empty-mask-subtitle">{{ emptyStateTxt.emptyEditorSubtitle }}</p>
                        </div>
                    </div>
                </div>
            </div>
            <div class="sk-divider">
                <span class="sk-divider-transfer"></span>
            </div>
            <div class="sk-pane">
                <div class="sk-pane-header">
                    <span class="sk-pane-title-text">{{ chromeTxt.panelPreview }}</span>
                    <span class="sk-pane-actions">
                        <span class="sk-mini-btn"></span>
                        <span class="sk-mini-btn"></span>
                    </span>
                </div>
                <div class="sk-pane-stage">
                    <div class="sk-pane-body">
                        <div class="sk-gutter"></div>
                        <div class="sk-code">
                            <span v-for="n in 12" :key="'cr' + n" class="sk-codeline" :style="{ width: lineWidths[(n + 3) % lineWidths.length] }"></span>
                        </div>
                    </div>
                    <div class="sk-status-bar"></div>
                    <div class="sk-empty-mask sk-empty-mask--output" aria-hidden="true">
                        <div class="sk-empty-mask-content">
                            <div class="sk-empty-mask-icon">
                                <svg
                                    width="22"
                                    height="22"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    stroke-width="1.7"
                                    stroke-linecap="round"
                                    stroke-linejoin="round"
                                    xmlns="http://www.w3.org/2000/svg">
                                    <path d="M5 7H19"></path>
                                    <path d="M8 12H19"></path>
                                    <path d="M8 17H15"></path>
                                    <path d="M5 12H5.01"></path>
                                    <path d="M5 17H5.01"></path>
                                </svg>
                            </div>
                            <p class="sk-empty-mask-title">{{ emptyStateTxt.emptyPreviewTitle }}</p>
                            <p class="sk-empty-mask-subtitle">{{ emptyStateTxt.emptyPreviewSubtitle }}</p>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

import { EMPTY_STATE_TXT_EN, EMPTY_STATE_TXT_ZH, SKELETON_CHROME_TXT_EN, SKELETON_CHROME_TXT_ZH } from '../utils/i18n/emptyState';

const props = defineProps<{
    label: string;
    locale?: 'zh' | 'en';
}>();

const resolvedLocale = computed(() => props.locale ?? (/[\u4e00-\u9fff]/.test(props.label) ? 'zh' : 'en'));
const emptyStateTxt = computed(() => (resolvedLocale.value === 'en' ? EMPTY_STATE_TXT_EN : EMPTY_STATE_TXT_ZH));
const chromeTxt = computed(() => (resolvedLocale.value === 'en' ? SKELETON_CHROME_TXT_EN : SKELETON_CHROME_TXT_ZH));
const lineWidths = ['38%', '72%', '55%', '85%', '46%', '63%', '30%', '78%'];
</script>

<style scoped>
@layer base {
    .editor-skeleton {
        --sk-surface: var(--json-tool-surface, #ffffff);
        --sk-editor-bg: var(--json-tool-editor-bg, var(--json-tool-surface, #ffffff));
        --sk-toolbar-bg: var(--json-tool-surface, #ffffff);
        --sk-header-bg: var(--json-tool-surface-header, var(--json-tool-surface-soft, #f6f8fa));
        --sk-border: var(--json-tool-border, var(--el-border-color-lighter, #ebeef5));
        --sk-bar: color-mix(in srgb, var(--sk-border) 42%, transparent);
        --sk-gutter-bg: var(--json-tool-gutter-bg, var(--json-tool-surface-soft, #fafafa));
        --sk-lineno: var(--sk-border);
        --sk-code-bar: color-mix(in srgb, var(--sk-border) 62%, var(--sk-surface));
        --sk-text: var(--json-tool-text, #303133);
        --sk-muted: var(--json-tool-text-muted, #909399);
        --sk-radius: var(--theme-radius, 10px);
        isolation: isolate;
        display: flex;
        flex-direction: column;
        box-sizing: border-box;
        width: 100%;
        height: 100%;
        min-height: 420px;
        overflow: hidden;
        background: var(--sk-surface);
    }

    .sk-toolbar {
        flex: 0 0 auto;
        display: flex;
        align-items: center;
        gap: 10px;
        box-sizing: border-box;
        height: 43px;
        padding: 0 10px;
        border-bottom: 1px solid var(--sk-border);
        background: var(--sk-toolbar-bg);
    }

    .sk-btn {
        width: 30px;
        height: 24px;
        border-radius: 4px;
        background: var(--sk-bar);
    }

    .sk-btn--icon {
        width: 32px;
    }

    .sk-btn--wide {
        width: 64px;
    }

    .sk-panes {
        flex: 1;
        display: flex;
        min-height: 0;
    }

    .sk-sidebar {
        flex: 0 0 108px;
        display: flex;
        flex-direction: column;
        box-sizing: border-box;
        width: 108px;
        background: var(--sk-gutter-bg);
    }

    :global(body[data-early-sidebar-collapsed="1"] .editor-skeleton > .sk-panes > .sk-sidebar),
    :global(body[data-early-sidebar-collapsed="1"] .editor-skeleton > .sk-panes > .sk-sidebar-resizer) {
        display: none;
    }

    .sk-sidebar-header {
        flex: 0 0 35px;
        display: flex;
        align-items: center;
        justify-content: center;
        box-sizing: border-box;
        height: 35px;
        padding: 0 5px;
        margin-bottom: 4px;
        background: var(--sk-header-bg);
        border-bottom: 1px solid var(--sk-border);
    }

    .sk-sidebar-title {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        font-size: 12px;
        white-space: nowrap;
        color: var(--sk-muted);
        user-select: none;
    }

    .sk-sidebar-list {
        flex: 1;
        padding: 0 5px;
    }

    .sk-sidebar-item {
        display: block;
        width: 100%;
        height: 24px;
        border-radius: 2px;
        background: var(--sk-bar);
    }

    .sk-sidebar-resizer {
        flex: 0 0 3px;
        box-sizing: border-box;
        width: 3px;
        background: var(--sk-border);
    }

    .sk-pane {
        flex: 1;
        display: flex;
        flex-direction: column;
        min-width: 0;
        min-height: 0;
        overflow: hidden;
    }

    .sk-pane-header {
        flex: 0 0 35px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        box-sizing: border-box;
        height: 35px;
        padding: 0 15px;
        background: var(--sk-header-bg);
        border-bottom: 1px solid var(--sk-border);
    }

    .sk-pane-title-text {
        font-size: 15px;
        font-weight: 600;
        white-space: nowrap;
        color: var(--sk-text);
        user-select: none;
    }

    .sk-pane-actions {
        display: flex;
        gap: 10px;
    }

    .sk-mini-btn {
        width: 48px;
        height: 20px;
        border-radius: 4px;
        background: var(--sk-bar);
    }

    .sk-pane-body {
        flex: 1;
        display: flex;
        min-height: 0;
        overflow: hidden;
    }

    .sk-pane-stage {
        position: relative;
        flex: 1;
        display: flex;
        flex-direction: column;
        min-height: 0;
        overflow: hidden;
    }

    .sk-divider {
        position: relative;
        flex: 0 0 22px;
        box-sizing: border-box;
        width: 22px;
        background: var(--sk-gutter-bg);
        border-left: 1px solid var(--sk-border);
        border-right: 1px solid var(--sk-border);
    }

    .sk-divider::after {
        content: '';
        position: absolute;
        top: 50%;
        left: 50%;
        width: 4px;
        height: 40px;
        border-radius: 999px;
        background: var(--sk-border);
        transform: translate(-50%, -50%);
    }

    .sk-divider-transfer {
        position: absolute;
        top: 7px;
        left: 50%;
        width: 20px;
        height: 20px;
        border-radius: 4px;
        background: var(--sk-bar);
        transform: translateX(-50%);
    }

    :global(body[data-interface-style="glass"] .editor-skeleton) {
        background: var(--json-tool-bg);
        background-attachment: fixed;
    }

    :global(body[data-interface-style="glass"] .editor-skeleton .sk-divider) {
        background: transparent;
    }

    :global(body[data-interface-style="glass"] .editor-skeleton .sk-toolbar) {
        background: color-mix(in srgb, var(--sk-surface) 82%, transparent);
    }

    :global(body[data-interface-style="glass"] .editor-skeleton .sk-sidebar) {
        background: color-mix(in srgb, var(--sk-surface) 56%, transparent);
    }

    :global(body[data-interface-style="glass"] .editor-skeleton .sk-pane-header) {
        background: color-mix(in srgb, var(--sk-surface) 78%, transparent);
    }

    .sk-gutter {
        flex: 0 0 44px;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        padding: 12px 8px;
        background: var(--sk-gutter-bg);
    }

    .sk-gutter::before {
        content: '';
        flex: 1;
        width: 16px;
        border-radius: 2px;
        background: repeating-linear-gradient(to bottom, var(--sk-lineno) 0 12px, transparent 12px 22px);
    }

    .sk-code {
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding: 12px 14px;
        min-width: 0;
    }

    .sk-codeline {
        height: 12px;
        border-radius: 2px;
        background: var(--sk-code-bar);
    }

    .sk-status-bar {
        flex: 0 0 22px;
        box-sizing: border-box;
        height: 22px;
        background: var(--sk-toolbar-bg);
        border-top: 1px solid var(--sk-border);
    }

    /* 加载骨架置于不透明空状态蒙版背后，确保首屏与刷新阶段始终稳定展示蒙版。 */
    .sk-empty-mask {
        position: absolute;
        inset: 0;
        z-index: 2;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 20px;
        container-type: inline-size;
        background: color-mix(in srgb, var(--sk-gutter-bg) 88%, var(--sk-editor-bg) 12%);
        pointer-events: none;
        user-select: none;
    }

    .sk-empty-mask--output {
        background: color-mix(in srgb, var(--sk-gutter-bg) 76%, var(--sk-editor-bg) 24%);
    }

    .sk-empty-mask--output .sk-empty-mask-content {
        opacity: 0.78;
    }

    .sk-empty-mask-content {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 8px;
        max-width: 340px;
        text-align: center;
    }

    .sk-empty-mask-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 42px;
        height: 42px;
        margin-bottom: 2px;
        border-radius: var(--sk-radius);
        border: 1px solid var(--sk-border);
        background: var(--sk-surface);
        color: var(--sk-muted);
    }

    .sk-empty-mask-title {
        margin: 0;
        font-size: 13.5px;
        font-weight: 600;
        line-height: 1.45;
        color: var(--sk-text);
    }

    .sk-empty-mask-subtitle {
        margin: 0;
        font-size: 12px;
        line-height: 1.5;
        color: var(--sk-muted);
    }

    @container (max-width: 280px) {
        .sk-empty-mask {
            padding: 12px;
        }

        .sk-empty-mask-icon {
            width: 34px;
            height: 34px;
        }

        .sk-empty-mask-title {
            font-size: 12.5px;
        }

        .sk-empty-mask-subtitle {
            font-size: 11px;
        }
    }

    :global(body[data-interface-style="default"].json-tool-theme-dark .editor-skeleton) {
        --sk-surface: #1f1f1f;
        --sk-editor-bg: #1e1e1e;
        --sk-toolbar-bg: #181818;
        --sk-header-bg: #181818;
        --sk-border: #2b2b2b;
        --sk-bar: #2b2b2b;
        --sk-gutter-bg: #181818;
        --sk-lineno: #2b2b2b;
        --sk-code-bar: #2b2b2b;
        --sk-text: #e5eaf3;
        --sk-muted: #a3a6ad;
    }
}
</style>
