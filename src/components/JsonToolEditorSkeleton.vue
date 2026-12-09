<template>
    <div class="editor-skeleton" role="status" :aria-label="label">
        <div class="sk-toolbar" aria-hidden="true">
            <span class="sk-btn sk-btn--wide"></span>
            <span class="sk-btn"></span>
            <span class="sk-btn"></span>
            <span class="sk-btn"></span>
            <span class="sk-btn"></span>
            <span class="sk-btn sk-btn--wide"></span>
            <span class="sk-spacer"></span>
            <span class="sk-btn"></span>
        </div>
        <div class="sk-panes" aria-hidden="true">
            <div class="sk-pane">
                <div class="sk-gutter"></div>
                <div class="sk-code">
                    <span v-for="n in 12" :key="'cl' + n" class="sk-codeline" :style="{ width: lineWidths[n % lineWidths.length] }"></span>
                </div>
            </div>
            <div class="sk-divider"></div>
            <div class="sk-pane">
                <div class="sk-gutter"></div>
                <div class="sk-code">
                    <span v-for="n in 12" :key="'cr' + n" class="sk-codeline" :style="{ width: lineWidths[(n + 3) % lineWidths.length] }"></span>
                </div>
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
.editor-skeleton {
    --sk-surface: var(--json-tool-surface, #fff);
    --sk-toolbar-bg: var(--json-tool-surface-soft, var(--el-fill-color-light, #f5f7fa));
    --sk-border: var(--json-tool-border, var(--el-border-color-lighter, #ebeef5));
    --sk-bar: var(--json-tool-border, #e8eaed);
    --sk-shimmer-mid: var(--json-tool-surface-soft, #f2f4f6);
    --sk-gutter-bg: var(--json-tool-surface-soft, var(--el-fill-color-lighter, #fafafa));
    --sk-lineno: var(--json-tool-border, #eef0f2);
    --sk-code-bar: var(--json-tool-border, #eef0f2);
    --sk-code-mid: var(--json-tool-surface-soft, #f6f8fa);
    /* Keep the border inside the shell during SSR and lazy workbench loading. */
    box-sizing: border-box;
    width: 100%;
    height: 100%;
    min-height: 480px;
    background: var(--sk-surface);
    border: 1px solid var(--sk-border);
    border-radius: var(--theme-radius, 6px);
    display: flex;
    flex-direction: column;
    overflow: hidden;
}

.sk-toolbar {
    flex: 0 0 auto;
    height: 48px;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 14px;
    border-bottom: 1px solid var(--sk-border);
    background: var(--sk-toolbar-bg);
}

.sk-btn {
    width: 30px;
    height: 22px;
    border-radius: 4px;
    background: linear-gradient(90deg, var(--sk-bar) 25%, var(--sk-shimmer-mid) 50%, var(--sk-bar) 75%);
    background-size: 200% 100%;
    animation: skeleton-loading 1.4s infinite;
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

.sk-pane {
    flex: 1;
    display: flex;
    min-width: 0;
    overflow: hidden;
}

.sk-divider {
    width: 1px;
    background: var(--sk-border);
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
    --sk-border: #2b2b2b;
    --sk-bar: #2b2b2b;
    --sk-shimmer-mid: #333;
    --sk-gutter-bg: #181818;
    --sk-lineno: #2b2b2b;
    --sk-code-bar: #2b2b2b;
    --sk-code-mid: #333;
}
</style>
