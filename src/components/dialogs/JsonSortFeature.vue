<template>
    <el-dialog
        :append-to="themeOverlayTarget"
        class="field-sort-dialog-wrapper"
        v-model="fieldSortDialogVisible"
        width="600px"
        align-center
        :close-on-click-modal="false"
        :show-close="false">
        <template #header="{ titleId }">
            <div class="dialog-header-with-close">
                <span :id="titleId" class="dialog-title-with-close">{{ settingsTxt.fieldSortTitle }}</span>
                <DialogCloseButton :aria-label="settingsTxt.fieldSortCloseAria" @click="fieldSortDialogVisible = false"></DialogCloseButton>
            </div>
        </template>
        <div class="form-item form-value-quote--compact sort-direction-control">
            <span id="sort-direction-label" class="sort-direction-label">{{ settingsTxt.sortOrderLabel }}</span>
            <el-radio-group v-model="sortOrder" class="switch-card-radio-group sort-direction-options" aria-labelledby="sort-direction-label">
                <el-radio value="asc" border>{{ settingsTxt.sortOrderAsc }}</el-radio>
                <el-radio value="desc" border>{{ settingsTxt.sortOrderDesc }}</el-radio>
            </el-radio-group>
        </div>

        <div class="form-item">
            <div id="sort-root-path-label" class="form-label">{{ settingsTxt.fieldSortRootPathLabel }}</div>
            <el-autocomplete
                :append-to="themeOverlayTarget"
                id="sort-root-path-input"
                aria-labelledby="sort-root-path-label"
                v-model="sortRootPath"
                :fetch-suggestions="queryRootPaths"
                popper-class="sort-path-autocomplete"
                fit-input-width
                :placeholder="settingsTxt.fieldSortRootPathPlaceholder"
                clearable
                highlight-first-item>
                <template #default="{ item }">
                    <div class="autocomplete-item">
                        <span class="path-text" :title="item.value">{{ item.value }}</span>
                        <span v-if="item.type" class="path-type">{{ getTypeLabel(item.type) }}</span>
                    </div>
                </template>
            </el-autocomplete>
            <div class="form-hint">{{ settingsTxt.fieldSortRootPathHint }}</div>
        </div>

        <div class="form-item">
            <div id="sort-field-name-label" class="form-label">{{ settingsTxt.fieldSortFieldLabel }}</div>
            <el-autocomplete
                :append-to="themeOverlayTarget"
                id="sort-field-name-input"
                aria-labelledby="sort-field-name-label"
                v-model="sortFieldName"
                :fetch-suggestions="queryFieldPathsFromScope"
                popper-class="sort-path-autocomplete"
                fit-input-width
                :trigger-on-focus="true"
                :placeholder="settingsTxt.fieldSortFieldPlaceholder"
                clearable
                highlight-first-item>
                <template #default="{ item }">
                    <div class="autocomplete-item">
                        <span class="path-text" :title="item.value">{{ item.value }}</span>
                        <span v-if="item.type" class="path-type">{{ getTypeLabel(item.type) }}</span>
                    </div>
                </template>
            </el-autocomplete>
            <div class="form-hint">{{ settingsTxt.fieldSortFieldHint }}</div>
        </div>

        <template #footer>
            <el-button @click="fieldSortDialogVisible = false">{{ settingsTxt.btnCancel }}</el-button>
            <el-button type="warning" @click="showFieldSortDemo">{{ settingsTxt.btnDemoExample }}</el-button>
            <el-button type="primary" @click="executeFieldSort">{{ settingsTxt.btnStartSort }}</el-button>
        </template>
    </el-dialog>

    <!-- 演示模式：Popover 贴边引导，不使用遮罩层 -->
    <el-popover
        :append-to="themeOverlayTarget"
        v-if="isDemoMode && demoGuideVisible && currentDemoStepData"
        :visible="true"
        :virtual-ref="demoPopoverAnchor"
        virtual-triggering
        :width="420"
        :placement="demoPopoverPlacement"
        :show-arrow="true"
        :teleported="true"
        popper-class="demo-guide-popover"
        :offset="12">
        <div class="demo-guide-inner" @keydown.esc.stop.prevent="endDemoMode">
            <div class="demo-guide-header">
                <h3>{{ currentDemoStepData.title }}</h3>
                <DialogCloseButton :aria-label="settingsTxt.demoCloseAria" @click="endDemoMode"></DialogCloseButton>
            </div>
            <div class="demo-guide-content">
                <p class="demo-guide-hint"><strong>{{ settingsTxt.demoExamplesHint }}</strong></p>
                <div class="demo-example-switcher" role="group" :aria-label="settingsTxt.demoExamplesTitle">
                    <button
                        v-for="(example, index) in currentDemoStepData.examples"
                        :key="index"
                        type="button"
                        class="demo-example-button"
                        :class="{ 'is-active': currentDemoStep === index }"
                        :aria-pressed="currentDemoStep === index"
                        @click="example.action()">
                        {{ example.text }}
                    </button>
                </div>
                <section class="demo-section">
                    <h4>{{ settingsTxt.demoGoalLabel }}</h4>
                    <p>{{ currentDemoStepData.goal }}</p>
                </section>
                <section class="demo-section">
                    <h4>{{ settingsTxt.demoParametersLabel }}</h4>
                    <dl class="demo-parameters">
                        <div>
                            <dt>{{ settingsTxt.demoRootPathLabel }}</dt>
                            <dd><code>{{ sortRootPath || settingsTxt.demoEmptyValue }}</code></dd>
                        </div>
                        <div>
                            <dt>{{ settingsTxt.demoFieldLabel }}</dt>
                            <dd><code>{{ sortFieldName || settingsTxt.demoUnsetValue }}</code></dd>
                        </div>
                    </dl>
                </section>
                <section class="demo-section demo-reason">
                    <h4>{{ settingsTxt.demoReasonLabel }}</h4>
                    <p>{{ currentDemoStepData.reason }}</p>
                    <p v-if="currentDemoStepData.transferHint" class="demo-transfer-hint"><strong>{{ settingsTxt.demoTransferLabel }}</strong>{{ currentDemoStepData.transferHint }}</p>
                </section>
                <p v-if="currentDemoStepData.completed" class="demo-result-status" role="status">{{ settingsTxt.demoResultReady }}</p>
            </div>
            <div class="demo-guide-footer">
                <span class="demo-direction-summary">{{ settingsTxt.demoDirectionLabel }} {{ sortOrder === 'asc' ? settingsTxt.sortOrderAsc : settingsTxt.sortOrderDesc }}</span>
                <div class="demo-footer-actions">
                    <el-button
                        v-for="(btn, index) in currentDemoStepData.buttons"
                        :key="index"
                        size="small"
                        :type="btn.type ?? 'default'"
                        @click="btn.action()">
                        {{ btn.text }}
                    </el-button>
                </div>
            </div>
        </div>
    </el-popover>
</template>

<script setup lang="ts">
import { ElAutocomplete, ElButton, ElDialog, ElPopover, ElRadio, ElRadioGroup } from 'element-plus';

import 'element-plus/es/components/autocomplete/style/css';
import 'element-plus/es/components/button/style/css';
import 'element-plus/es/components/dialog/style/css';
import 'element-plus/es/components/popover/style/css';
import 'element-plus/es/components/radio/style/css';
import 'element-plus/es/components/radio-group/style/css';

import type { JsonSortFeatureModel } from '../../composables/useJsonSort';
import { useJsonToolOverlayTarget } from '../../themes/overlayTarget';
import type { SettingsTxt } from '../../utils/i18n';

import DialogCloseButton from './DialogCloseButton.vue';

import '../../styles/option-group.css';

const themeOverlayTarget = useJsonToolOverlayTarget();

const props = defineProps<{ feature: JsonSortFeatureModel; settingsTxt: SettingsTxt }>();
const {
    fieldSortDialogVisible,
    sortRootPath,
    sortFieldName,
    sortOrder,
    isDemoMode,
    demoGuideVisible,
    currentDemoStepData,
    demoPopoverAnchor,
    demoPopoverPlacement,
    currentDemoStep,
    queryRootPaths,
    queryFieldPathsFromScope,
    getTypeLabel,
    showFieldSortDemo,
    executeFieldSort,
    endDemoMode,
} = props.feature;
</script>

<style scoped>
@layer dialogs {
    /* 将 teleport 对话框的间距规则限定在局部，且优先级低于主题标题栏规则。 */
    :global(.el-dialog.field-sort-dialog-wrapper > :where(.el-dialog__header)) {
        padding: 12px 20px;
    }

    :global(.el-dialog.field-sort-dialog-wrapper > :where(.el-dialog__body)) {
        padding: 20px;
    }

    :global(.el-dialog.field-sort-dialog-wrapper > :where(.el-dialog__footer)) {
        padding: 12px 20px 16px;
    }

    .form-item {
        margin-bottom: 16px;
    }

    .form-item:last-child {
        margin-bottom: 0;
    }

    .form-label {
        display: block;
        margin-bottom: 6px;
        font-weight: 500;
        color: var(--json-tool-text-muted);
    }

    .form-value-quote--compact {
        padding: 12px 16px;
        box-sizing: border-box;
        background: var(--json-tool-surface-soft);
        border: 1px solid var(--json-tool-border);
    }

    .sort-direction-control {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 12px;
    }

    .sort-direction-label {
        font-weight: 600;
        color: var(--json-tool-text);
    }

    .sort-direction-control .sort-direction-options {
        flex-wrap: wrap;
        justify-content: flex-end;
    }

    .form-hint {
        margin-top: 6px;
        font-size: 12px;
        line-height: 1.5;
        color: var(--json-tool-text-muted);
    }

    .autocomplete-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        min-width: 0;
    }

    .path-text {
        flex: 1 1 auto;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .path-type {
        flex-shrink: 0;
        font-size: 12px;
        color: var(--json-tool-text-muted);
    }

    /* 演示模式样式 - Popover 贴边版本 */
    /* el-popover 会被 teleport 到 body，使用 popper-class 定位 */
    :global(.demo-guide-popover.el-popover) {
        padding: 0;
        max-width: calc(100vw - 24px);
        box-sizing: border-box;
        /* 原生箭头会超出该外壳容器，仅允许内部内容区域滚动。 */
        overflow: visible;
        background: var(--json-tool-surface);
        color: var(--json-tool-text);
        box-shadow: var(--json-tool-shadow);
        border: 1px solid var(--json-tool-border);
    }

    :global(.demo-guide-popover .el-popper__arrow::before) {
        background: var(--json-tool-surface);
        border-color: var(--json-tool-border);
    }

    .demo-guide-inner {
        display: flex;
        flex-direction: column;
        min-width: 0;
        max-height: calc(100dvh - 24px);
        animation: demoPopup 0.25s ease-out;
    }

    @keyframes demoPopup {
        from {
            opacity: 0;
            transform: scale(0.96);
        }

        to {
            opacity: 1;
            transform: scale(1);
        }
    }

    .demo-guide-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex: 0 0 auto;
        gap: 12px;
        padding: 10px 14px;
        background: var(--json-tool-surface-header);
    }

    .demo-guide-header h3 {
        margin: 0;
        font-size: 14px;
        font-weight: 600;
        color: var(--json-tool-text);
    }

    .demo-guide-content {
        min-height: 0;
        min-width: 0;
        padding: 12px 14px;
        overflow-y: auto;
        overflow-x: hidden;
        overscroll-behavior: contain;
        overflow-wrap: anywhere;
    }

    .demo-guide-content p {
        margin: 0;
        font-size: 13px;
        line-height: 1.6;
        color: var(--json-tool-text-muted);
    }

    .demo-guide-content .demo-guide-hint {
        margin-bottom: 12px;
        color: var(--json-tool-text);
    }

    .demo-guide-hint strong {
        font-weight: 600;
    }

    .demo-section + .demo-section {
        margin-top: 14px;
    }

    .demo-section h4 {
        margin: 0 0 6px;
        font-size: 13px;
        line-height: 1.5;
        font-weight: 600;
        color: var(--json-tool-text);
    }

    .demo-parameters {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
        margin: 0;
    }

    .demo-parameters > div {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 2px 4px;
        min-width: 0;
        padding: 6px 8px;
        font-size: 12px;
        line-height: 1.6;
        border: 1px solid var(--json-tool-border);
        background: var(--json-tool-surface-soft);
    }

    .demo-parameters dt {
        color: var(--json-tool-text-muted);
    }

    .demo-parameters dd {
        min-width: 0;
        margin: 0;
    }

    .demo-parameters code {
        font-family: var(--json-tool-font-code, monospace);
        font-size: 12px;
        font-weight: 600;
        white-space: normal;
        overflow-wrap: anywhere;
        color: var(--json-tool-text);
    }

    .demo-reason .demo-transfer-hint {
        margin-top: 8px;
        padding-left: 9px;
        font-size: 12px;
        border-left: 2px solid var(--json-tool-border);
    }

    .demo-transfer-hint strong {
        font-weight: 600;
    }

    .demo-guide-footer {
        flex: 0 0 auto;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 10px 14px;
    }

    .demo-direction-summary {
        font-size: 12px;
        line-height: 1.5;
        color: var(--json-tool-text-muted);
    }

    .demo-footer-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-left: auto;
    }

    .demo-guide-footer .el-button + .el-button {
        margin-left: 0;
    }

    .demo-example-switcher {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 6px;
        margin-bottom: 12px;
    }

    .demo-example-button {
        min-height: 34px;
        padding: 6px 8px;
        font: inherit;
        font-size: 12px;
        text-align: left;
        border: 1px solid var(--json-tool-border);
        border-radius: var(--theme-radius, 4px);
        background: var(--json-tool-surface-soft);
        color: var(--json-tool-text);
        cursor: pointer;
    }

    .demo-example-button:hover {
        border-color: var(--dialog-card-hover-border, var(--json-tool-hover-border));
        background: var(--dialog-card-hover-bg, var(--json-tool-hover-bg));
    }

    .demo-example-button.is-active {
        font-weight: 600;
        border-color: var(--dialog-card-selected-border, var(--json-tool-accent-soft-border, var(--json-tool-border)));
        background: var(--dialog-card-selected-bg, var(--json-tool-accent-soft-bg));
    }

    .demo-example-button:focus-visible {
        outline: 2px solid var(--theme-accent, #409eff);
        outline-offset: 2px;
    }

    .demo-guide-content .demo-result-status {
        margin-top: 12px;
        font-size: 12px;
        line-height: 1.6;
        color: var(--json-tool-text);
    }

    /* 仅对边框做动画，切勿缩放或偏移编辑器文本。 */
    :global(.demo-highlight-target::after) {
        content: '';
        position: absolute;
        inset: 0;
        z-index: 5;
        pointer-events: none;
        animation: demoHighlightWave 1.8s ease-out infinite;
    }

    @keyframes demoHighlightWave {
        0% {
            box-shadow: inset 0 0 0 2px rgba(64, 158, 255, .5);
        }

        65%, 100% {
            box-shadow: inset 0 0 0 8px rgba(64, 158, 255, 0);
        }
    }

    @media (prefers-reduced-motion: reduce) {
        .demo-guide-inner {
            animation: none;
        }

        :global(.demo-highlight-target::after) {
            animation: none;
        }
    }
}

@layer roles {
    /* 即使主题为其他浮动面板设置了圆角，也保持演示外壳为直角。 */
    :global(body[data-interface-style] .demo-guide-popover.el-popover.el-popper) {
        border-radius: 0;
    }
}
</style>
