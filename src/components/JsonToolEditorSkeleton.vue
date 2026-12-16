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
            <span class="sk-spacer"></span>
            <span class="sk-btn"></span>
        </div>
        <div class="sk-panes" aria-hidden="true">
            <div class="sk-sidebar">
                <div class="sk-sidebar-header">
                    <span class="sk-sidebar-btn"></span>
                </div>
                <div class="sk-sidebar-list">
                    <span class="sk-sidebar-item"></span>
                </div>
            </div>
            <div class="sk-sidebar-resizer"></div>
            <div class="sk-pane">
                <div class="sk-pane-header">
                    <span class="sk-pane-title"></span>
                    <span class="sk-pane-actions">
                        <span class="sk-mini-btn"></span>
                        <span class="sk-mini-btn"></span>
                    </span>
                </div>
                <div class="sk-pane-body">
                    <div class="sk-gutter"></div>
                    <div class="sk-code">
                        <span v-for="n in 12" :key="'cl' + n" class="sk-codeline" :style="{ width: lineWidths[n % lineWidths.length] }"></span>
                    </div>
                </div>
                <div class="sk-status-bar"></div>
            </div>
            <div class="sk-divider"></div>
            <div class="sk-pane">
                <div class="sk-pane-header">
                    <span class="sk-pane-title"></span>
                    <span class="sk-pane-actions">
                        <span class="sk-mini-btn"></span>
                        <span class="sk-mini-btn"></span>
                    </span>
                </div>
                <div class="sk-pane-body">
                    <div class="sk-gutter"></div>
                    <div class="sk-code">
                        <span v-for="n in 12" :key="'cr' + n" class="sk-codeline" :style="{ width: lineWidths[(n + 3) % lineWidths.length] }"></span>
                    </div>
                </div>
                <div class="sk-status-bar"></div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
defineProps<{
    label: string;
}>();

const lineWidths = ['38%', '72%', '55%', '85%', '46%', '63%', '30%', '78%'];
</script>

<style scoped>
@layer base {
.editor-skeleton {
    --sk-surface: var(--json-tool-surface, #ffffff);
    --sk-toolbar-bg: var(--json-tool-surface-soft, var(--el-fill-color-light, #f5f7fa));
    --sk-header-bg: var(--json-tool-surface-soft, #f6f8fa);
    --sk-border: var(--json-tool-border, var(--el-border-color-lighter, #ebeef5));
    --sk-bar: color-mix(in srgb, var(--json-tool-border, #e4e7ed) 82%, var(--json-tool-surface, #ffffff));
    --sk-shimmer-mid: var(--json-tool-surface-soft, #f2f4f6);
    --sk-gutter-bg: var(--json-tool-surface-soft, var(--el-fill-color-lighter, #fafafa));
    --sk-lineno: var(--json-tool-border, #e8eaed);
    --sk-code-bar: color-mix(in srgb, var(--json-tool-border, #e4e7ed) 78%, var(--json-tool-surface, #ffffff));
    --sk-code-mid: var(--json-tool-surface-soft, #f6f8fa);
    /* 在工作台懒加载期间将边框保留在外壳尺寸内部。 */
    box-sizing: border-box;
    width: 100%;
    height: 100%;
    min-height: 420px;
    background: var(--sk-surface);
    border: 1px solid var(--sk-border);
    border-radius: var(--theme-radius, 6px);
    display: flex;
    flex-direction: column;
    overflow: hidden;
}

.sk-toolbar {
    box-sizing: border-box;
    flex: 0 0 auto;
    height: 43px;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 10px;
    border-bottom: 1px solid var(--sk-border);
    background: var(--sk-toolbar-bg);
}

.sk-btn {
    width: 30px;
    height: 24px;
    border-radius: 4px;
    background: linear-gradient(90deg, var(--sk-bar) 25%, var(--sk-shimmer-mid) 50%, var(--sk-bar) 75%);
    background-size: 200% 100%;
    animation: skeleton-loading 1.4s infinite;
}

.sk-btn--icon {
    width: 32px;
}

.sk-btn--wide {
    width: 64px;
}

.sk-spacer {
    flex: 1;
}

.sk-panes {
    flex: 1;
    display: flex;
    min-height: 0;
}

.sk-sidebar {
    box-sizing: border-box;
    flex: 0 0 108px;
    width: 108px;
    display: flex;
    flex-direction: column;
    background: var(--sk-gutter-bg);
}

.sk-sidebar-header {
    box-sizing: border-box;
    flex: 0 0 35px;
    height: 35px;
    padding: 0 5px;
    margin-bottom: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--sk-header-bg);
    border-bottom: 1px solid var(--sk-border);
}

.sk-sidebar-btn {
    width: 100%;
    height: 26px;
    border-radius: 4px;
    background: var(--sk-bar);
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
    box-sizing: border-box;
    flex: 0 0 3px;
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
    box-sizing: border-box;
    flex: 0 0 35px;
    height: 35px;
    padding: 0 15px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    background: var(--sk-header-bg);
    border-bottom: 1px solid var(--sk-border);
}

.sk-pane-title {
    width: 64px;
    height: 14px;
    border-radius: 3px;
    background: var(--sk-bar);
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

.sk-divider {
    box-sizing: border-box;
    flex: 0 0 22px;
    width: 22px;
    background: var(--sk-gutter-bg);
    border-left: 1px solid var(--sk-border);
    border-right: 1px solid var(--sk-border);
}

.sk-gutter {
    flex: 0 0 44px;
    display: flex;
    flex-direction: column;
    padding: 12px 8px;
    background: var(--sk-gutter-bg);
    align-items: flex-end;
}

.sk-gutter::before {
    content: '';
    width: 16px;
    flex: 1;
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
    background: linear-gradient(90deg, var(--sk-code-bar) 25%, var(--sk-code-mid) 50%, var(--sk-code-bar) 75%);
    background-size: 200% 100%;
    animation: skeleton-loading 1.6s infinite;
}

.sk-status-bar {
    box-sizing: border-box;
    flex: 0 0 22px;
    height: 22px;
    background: var(--sk-toolbar-bg);
    border-top: 1px solid var(--sk-border);
}

@keyframes skeleton-loading {
    0% {
        background-position: 200% 0;
    }
    100% {
        background-position: -200% 0;
    }
}

@media (prefers-reduced-motion: reduce) {
    .sk-btn,
    .sk-codeline {
        animation: none;
    }
}

body[data-interface-style="default"].json-tool-theme-dark .editor-skeleton {
    --sk-surface: #1f1f1f;
    --sk-toolbar-bg: #181818;
    --sk-header-bg: #181818;
    --sk-border: #2b2b2b;
    --sk-bar: #2b2b2b;
    --sk-shimmer-mid: #333;
    --sk-gutter-bg: #181818;
    --sk-lineno: #2b2b2b;
    --sk-code-bar: #2b2b2b;
    --sk-code-mid: #333;
}
}
</style>
