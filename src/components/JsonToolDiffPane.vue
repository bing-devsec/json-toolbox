<template>
    <!-- 三列 flex = 左独立 Monaco + 35px 中间面板 + 右独立 Monaco -->
    <div class="editor-container diff-editor-container">
        <!-- 顶部 header 行 -->
        <div class="diff-row diff-header-row">
            <div class="diff-cell diff-cell-left diff-header-cell">
                <span v-if="comparison" class="repair-side-label">{{ settingsTxt.repairOriginal }}</span>
                <div class="panel-actions diff-panel-actions">
                    <el-button v-if="!comparison" class="diff-format-button" data-action-role="primary" @click="diffMode.diffFormatJSON('left')" size="small" type="primary" plain>
                        <span>{{ settingsTxt.diffPanelFormat }}</span>
                    </el-button>
                    <el-button v-if="!comparison" data-action-role="primary" @click="diffMode.diffSortJSON('left')" size="small" type="primary" plain>
                        <span>{{ settingsTxt.diffPanelSort }}</span>
                    </el-button>
                    <el-button data-action-role="success" @click="diffMode.diffCopy('left')" size="small" type="success" plain>
                        <span>{{ settingsTxt.diffPanelCopy }}</span>
                    </el-button>
                    <el-button v-if="!comparison" data-action-role="danger" @click="diffMode.diffClear('left')" size="small" type="danger" plain>
                        <span>{{ settingsTxt.diffPanelClear }}</span>
                    </el-button>
                    <el-upload v-if="!comparison" class="upload-json" accept=".json" :auto-upload="false" :show-file-list="false" :on-change="diffMode.diffHandleUpload('left')">
                        <el-button class="file-transfer-button" data-action-role="secondary" size="small" type="info" plain>
                            <span>{{ settingsTxt.diffPanelUpload }}</span>
                        </el-button>
                    </el-upload>
                    <el-button class="file-transfer-button" data-action-role="secondary" @click="diffMode.diffDownload('left')" size="small" type="info" plain>
                        <span>{{ settingsTxt.diffPanelDownload }}</span>
                    </el-button>
                </div>
            </div>
            <div class="diff-cell diff-cell-center diff-header-cell"></div>
            <div class="diff-cell diff-cell-right diff-header-cell">
                <span v-if="comparison" class="repair-side-label">{{ settingsTxt.repairResult }}</span>
                <div class="panel-actions diff-panel-actions">
                    <el-button v-if="!comparison" class="diff-format-button" data-action-role="primary" @click="diffMode.diffFormatJSON('right')" size="small" type="primary" plain>
                        <span>{{ settingsTxt.diffPanelFormat }}</span>
                    </el-button>
                    <el-button v-if="!comparison" data-action-role="primary" @click="diffMode.diffSortJSON('right')" size="small" type="primary" plain>
                        <span>{{ settingsTxt.diffPanelSort }}</span>
                    </el-button>
                    <el-button data-action-role="success" @click="diffMode.diffCopy('right')" size="small" type="success" plain>
                        <span>{{ settingsTxt.diffPanelCopy }}</span>
                    </el-button>
                    <el-button v-if="!comparison" data-action-role="danger" @click="diffMode.diffClear('right')" size="small" type="danger" plain>
                        <span>{{ settingsTxt.diffPanelClear }}</span>
                    </el-button>
                    <el-upload v-if="!comparison" class="upload-json" accept=".json" :auto-upload="false" :show-file-list="false" :on-change="diffMode.diffHandleUpload('right')">
                        <el-button class="file-transfer-button" data-action-role="secondary" size="small" type="info" plain>
                            <span>{{ settingsTxt.diffPanelUpload }}</span>
                        </el-button>
                    </el-upload>
                    <el-button class="file-transfer-button" data-action-role="secondary" @click="diffMode.diffDownload('right')" size="small" type="info" plain>
                        <span>{{ settingsTxt.diffPanelDownload }}</span>
                    </el-button>
                </div>
            </div>
        </div>

        <!-- 中部编辑器行：三列 flex，左右各挂独立 Monaco，中间是真实的同步面板 -->
        <div class="diff-row diff-editor-row">
            <div class="diff-cell diff-cell-left diff-editor-host">
                <div :ref="bindLeftHost" class="diff-editor-instance" @mousedown.capture="handleDiffLongLineMouseDown($event, 'left')"></div>
            </div>
            <div class="diff-cell diff-cell-center diff-sync-panel">
                <div
                    v-for="btn in (comparison ? [] : diffMode.diffSyncButtons.value)"
                    :key="btn.changeIndex"
                    class="diff-sync-btn-group"
                    :class="{ 'is-active': btn.changeIndex === diffMode.activeDiffIndex.value }"
                    :style="{ top: btn.top + 'px' }">
                    <button
                        class="diff-sync-btn diff-sync-btn-left"
                        :title="settingsTxt.diffSyncTitleLeft"
                        @click="diffMode.handleDiffSync(btn.changeIndex, 'left')">
                        ←
                    </button>
                    <button
                        class="diff-sync-btn diff-sync-btn-right"
                        :title="settingsTxt.diffSyncTitleRight"
                        @click="diffMode.handleDiffSync(btn.changeIndex, 'right')">
                        →
                    </button>
                </div>
            </div>
            <div class="diff-cell diff-cell-right diff-editor-host">
                <div :ref="bindRightHost" class="diff-editor-instance" @mousedown.capture="handleDiffLongLineMouseDown($event, 'right')"></div>
            </div>
        </div>

        <!-- 底部 status 行 -->
        <div class="diff-row diff-status-row">
            <div class="diff-cell diff-cell-left editor-status-bar diff-status-bar">
                <span v-if="diffMode.diffLeftEditorStatus.value" class="status-text">
                    {{ diffMode.diffLeftEditorStatus.value }}
                </span>
                <div v-if="leftLongLineWrapRequested || leftEditorErrors.length > 0" class="diff-status-actions">
                    <button
                        v-if="leftLongLineWrapRequested"
                        type="button"
                        class="diff-long-line-restore-btn"
                        @click="restoreDiffLongLinePreview('left')"
                        :title="settingsTxt.longLineRestorePreview"
                        :aria-label="settingsTxt.longLineRestorePreview">
                        {{ settingsTxt.longLineRestorePreview }}
                    </button>
                    <div v-if="leftEditorErrors.length > 0" class="error-nav-inline" role="group" :aria-label="settingsTxt.errorNavGroup">
                        <el-icon class="error-nav-icon error-warning-icon"><WarningFilled /></el-icon>
                        <span class="error-nav-count">{{ leftEditorErrors.length }}</span>
                        <button
                            type="button"
                            class="error-nav-btn"
                            @click="goToPrevDiffError('left')"
                            :aria-label="settingsTxt.errorNavPrev"
                            :title="settingsTxt.errorNavPrev">
                            <el-icon class="error-nav-icon error-nav-arrow"><ArrowUp /></el-icon>
                        </button>
                        <button
                            type="button"
                            class="error-nav-btn"
                            @click="goToNextDiffError('left')"
                            :aria-label="settingsTxt.errorNavNext"
                            :title="settingsTxt.errorNavNext">
                            <el-icon class="error-nav-icon error-nav-arrow"><ArrowDown /></el-icon>
                        </button>
                    </div>
                </div>
            </div>
            <div class="diff-cell diff-cell-center diff-status-center"></div>
            <div class="diff-cell diff-cell-right editor-status-bar diff-status-bar">
                <span v-if="diffMode.diffRightEditorStatus.value" class="status-text">
                    {{ diffMode.diffRightEditorStatus.value }}
                </span>
                <div v-if="rightLongLineWrapRequested || rightEditorErrors.length > 0" class="diff-status-actions">
                    <button
                        v-if="rightLongLineWrapRequested"
                        type="button"
                        class="diff-long-line-restore-btn"
                        @click="restoreDiffLongLinePreview('right')"
                        :title="settingsTxt.longLineRestorePreview"
                        :aria-label="settingsTxt.longLineRestorePreview">
                        {{ settingsTxt.longLineRestorePreview }}
                    </button>
                    <div v-if="rightEditorErrors.length > 0" class="error-nav-inline" role="group" :aria-label="settingsTxt.errorNavGroup">
                        <el-icon class="error-nav-icon error-warning-icon"><WarningFilled /></el-icon>
                        <span class="error-nav-count">{{ rightEditorErrors.length }}</span>
                        <button
                            type="button"
                            class="error-nav-btn"
                            @click="goToPrevDiffError('right')"
                            :aria-label="settingsTxt.errorNavPrev"
                            :title="settingsTxt.errorNavPrev">
                            <el-icon class="error-nav-icon error-nav-arrow"><ArrowUp /></el-icon>
                        </button>
                        <button
                            type="button"
                            class="error-nav-btn"
                            @click="goToNextDiffError('right')"
                            :aria-label="settingsTxt.errorNavNext"
                            :title="settingsTxt.errorNavNext">
                            <el-icon class="error-nav-icon error-nav-arrow"><ArrowDown /></el-icon>
                        </button>
                    </div>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { ElButton, ElIcon, ElUpload } from 'element-plus';
import 'element-plus/es/components/button/style/css';
import 'element-plus/es/components/upload/style/css';

import { ArrowDown, ArrowUp, WarningFilled } from '@element-plus/icons-vue';

import { computed, inject, onBeforeUnmount, onMounted, ref, watch, type ComponentPublicInstance } from 'vue';

import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

import { DIFF_MODE_INJECTION_KEY, type UseDiffModeReturn } from './composables/useDiffMode';
import type { SettingsTxt } from './utils/i18n';
import { JSON_TOOL_UNSAFE_LONG_LINE_THRESHOLD, getJsonToolLongLineViewOptions } from './utils/editorWordWrap';
import { monacoApi } from './utils/monacoRuntime';

const props = withDefaults(defineProps<{ settingsTxt: SettingsTxt; comparison?: boolean; wordWrap?: boolean; enableDiagnostics?: boolean }>(), {
    wordWrap: true,
    enableDiagnostics: true,
});
const settingsTxt = computed(() => props.settingsTxt);

const injected = inject(DIFF_MODE_INJECTION_KEY);
if (!injected) {
    throw new Error('JsonToolDiffPane: DIFF_MODE_INJECTION_KEY not provided');
}
const diffMode: UseDiffModeReturn = injected;

// Vue 函数 ref：DOM 挂载/卸载时直接同步到 composable 持有的容器 ref
const bindLeftHost = (el: Element | ComponentPublicInstance | null) => {
    diffMode.diffLeftEditorContainer.value = (el instanceof Element ? el : null) as HTMLElement | null;
};
const bindRightHost = (el: Element | ComponentPublicInstance | null) => {
    diffMode.diffRightEditorContainer.value = (el instanceof Element ? el : null) as HTMLElement | null;
};

type DiffSide = 'left' | 'right';
const leftEditorErrors = ref<monaco.editor.IMarker[]>([]);
const rightEditorErrors = ref<monaco.editor.IMarker[]>([]);
const leftErrorIndex = ref(-1);
const rightErrorIndex = ref(-1);
const leftLongLineUnsafe = ref(false);
const rightLongLineUnsafe = ref(false);
const leftLongLineWrapRequested = ref(false);
const rightLongLineWrapRequested = ref(false);
const scanTokens: Record<DiffSide, number> = { left: 0, right: 0 };
const boundEditors: Record<DiffSide, monaco.editor.IStandaloneCodeEditor | null> = { left: null, right: null };
const disposables: Array<{ dispose: () => void }> = [];
let readyPoll: number | undefined;
let readyPollTimeout: number | undefined;

const applyDiffLongLineWrap = (side: DiffSide, forced: boolean) => {
    const editor = diffMode.getDiffSideEditor(side);
    if (!editor) return;
    editor.updateOptions(getJsonToolLongLineViewOptions(forced ? false : props.wordWrap));
    diffMode.scheduleDiffEditorLayout();
};

const setDiffLongLineUnsafe = (side: DiffSide, unsafe: boolean) => {
    const target = side === 'left' ? leftLongLineUnsafe : rightLongLineUnsafe;
    const requested = side === 'left' ? leftLongLineWrapRequested : rightLongLineWrapRequested;
    if (target.value === unsafe) return;
    target.value = unsafe;
    if (!unsafe && requested.value) {
        // The line was removed or shortened: leave protection automatically.
        requested.value = false;
        applyDiffLongLineWrap(side, false);
    }
};

const errorsForSide = (side: DiffSide) => (side === 'left' ? leftEditorErrors : rightEditorErrors);
const errorIndexForSide = (side: DiffSide) => (side === 'left' ? leftErrorIndex : rightErrorIndex);

const refreshDiffErrors = (side: DiffSide) => {
    const editor = diffMode.getDiffSideEditor(side);
    const model = editor?.getModel();
    const errors = errorsForSide(side);
    const index = errorIndexForSide(side);
    if (!model || !props.enableDiagnostics || model.getLanguageId() !== 'json') {
        errors.value = [];
        index.value = -1;
        return;
    }
    const markers = monacoApi.editor.getModelMarkers({ resource: model.uri })
        .filter(marker => marker.severity === monacoApi.MarkerSeverity.Error)
        .sort((a, b) => a.startLineNumber - b.startLineNumber || a.startColumn - b.startColumn);
    errors.value = markers;
    if (!markers.length) {
        index.value = -1;
    } else if (index.value < 0 || index.value >= markers.length) {
        index.value = 0;
    }
};

const jumpToDiffError = (side: DiffSide, error: monaco.editor.IMarker) => {
    const editor = diffMode.getDiffSideEditor(side);
    if (!editor) return;
    const range = new monacoApi.Range(error.startLineNumber, error.startColumn, error.endLineNumber, error.endColumn);
    editor.setSelection(range);
    editor.revealRangeInCenter(range);
    editor.focus();
};

const goToPrevDiffError = (side: DiffSide) => {
    const errors = errorsForSide(side).value;
    const index = errorIndexForSide(side);
    if (!errors.length) return;
    index.value = index.value <= 0 ? errors.length - 1 : index.value - 1;
    jumpToDiffError(side, errors[index.value]);
};

const goToNextDiffError = (side: DiffSide) => {
    const errors = errorsForSide(side).value;
    const index = errorIndexForSide(side);
    if (!errors.length) return;
    index.value = index.value >= errors.length - 1 ? 0 : index.value + 1;
    jumpToDiffError(side, errors[index.value]);
};

const scanDiffLongLine = (side: DiffSide) => {
    const token = ++scanTokens[side];
    const editor = diffMode.getDiffSideEditor(side);
    const model = editor?.getModel();
    if (!editor || !model || model.isDisposed()) {
        setDiffLongLineUnsafe(side, false);
        return;
    }
    const lineCount = model.getLineCount();
    let lineNumber = 1;
    const scan = () => {
        if (scanTokens[side] !== token || editor.getModel() !== model || model.isDisposed()) return;
        const startedAt = performance.now();
        let inspected = 0;
        while (lineNumber <= lineCount && inspected < 20000) {
            if (model.getLineLength(lineNumber) > JSON_TOOL_UNSAFE_LONG_LINE_THRESHOLD) {
                setDiffLongLineUnsafe(side, true);
                return;
            }
            lineNumber++;
            inspected++;
            if ((inspected & 1023) === 0 && performance.now() - startedAt >= 8) break;
        }
        if (lineNumber > lineCount) {
            setDiffLongLineUnsafe(side, false);
            return;
        }
        window.setTimeout(scan, 0);
    };
    scan();
};

const setupDiffLongLineSide = (side: DiffSide) => {
    const editor = diffMode.getDiffSideEditor(side);
    if (!editor || boundEditors[side] === editor) return Boolean(editor);
    boundEditors[side] = editor;
    disposables.push(editor.onDidChangeModelContent(() => {
        scanDiffLongLine(side);
        refreshDiffErrors(side);
    }));
    disposables.push(editor.onDidChangeModel(() => {
        scanDiffLongLine(side);
        refreshDiffErrors(side);
    }));
    disposables.push(monacoApi.editor.onDidChangeMarkers(() => refreshDiffErrors(side)));
    scanDiffLongLine(side);
    refreshDiffErrors(side);
    return true;
};

const handleDiffLongLineMouseDown = (event: MouseEvent, side: DiffSide) => {
    const element = event.target instanceof Element ? event.target : null;
    if (!element?.closest('.mtkoverflow')) return;
    const editor = diffMode.getDiffSideEditor(side);
    const model = editor?.getModel();
    if (!editor || !model || model.isDisposed()) return;
    const mouseTarget = editor.getTargetAtClientPoint(event.clientX, event.clientY);
    const lineNumber = mouseTarget?.position?.lineNumber;
    const lineLength = lineNumber ? model.getLineLength(lineNumber) : model.getValueLength();
    const hasUnsafeLine = side === 'left' ? leftLongLineUnsafe.value : rightLongLineUnsafe.value;
    // Monaco expands all lines in the editor on any Show more click. Intercept
    // when this side has any unsafe line, even if the clicked line is short.
    if (!hasUnsafeLine && lineLength <= JSON_TOOL_UNSAFE_LONG_LINE_THRESHOLD) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    setDiffLongLineUnsafe(side, true);
    const requested = side === 'left' ? leftLongLineWrapRequested : rightLongLineWrapRequested;
    requested.value = true;
    applyDiffLongLineWrap(side, true);
};

const restoreDiffLongLinePreview = (side: DiffSide) => {
    const requested = side === 'left' ? leftLongLineWrapRequested : rightLongLineWrapRequested;
    if (!requested.value) return;
    requested.value = false;
    applyDiffLongLineWrap(side, false);
};

watch(() => props.wordWrap, () => {
    if (leftLongLineWrapRequested.value) applyDiffLongLineWrap('left', true);
    if (rightLongLineWrapRequested.value) applyDiffLongLineWrap('right', true);
});

watch(() => props.enableDiagnostics, () => {
    refreshDiffErrors('left');
    refreshDiffErrors('right');
});

onMounted(() => {
    // v-if 渲染 .diff-editor-instance 后，bind* 已把容器 ref 设置好；此时安全创建 Monaco
    diffMode.handleDiffPaneMounted();
    // Monaco creates the two editors asynchronously after handleDiffPaneMounted.
    readyPoll = window.setInterval(() => {
        const leftReady = setupDiffLongLineSide('left');
        const rightReady = setupDiffLongLineSide('right');
        if (leftReady && rightReady && readyPoll !== undefined) {
            window.clearInterval(readyPoll);
            readyPoll = undefined;
            if (readyPollTimeout !== undefined) {
                window.clearTimeout(readyPollTimeout);
                readyPollTimeout = undefined;
            }
        }
    }, 100);
    readyPollTimeout = window.setTimeout(() => {
        if (readyPoll !== undefined) window.clearInterval(readyPoll);
        readyPoll = undefined;
        readyPollTimeout = undefined;
    }, 10000);
});

onBeforeUnmount(() => {
    scanTokens.left++;
    scanTokens.right++;
    if (readyPoll !== undefined) window.clearInterval(readyPoll);
    if (readyPollTimeout !== undefined) window.clearTimeout(readyPollTimeout);
    disposables.forEach((disposable) => disposable.dispose());
    disposables.length = 0;
});
</script>

<style>
.diff-status-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 0 0 auto;
    margin-left: auto;
}

.diff-status-actions .diff-long-line-restore-btn {
    margin-left: 0;
}

.diff-status-actions .error-nav-inline {
    margin-left: 0;
    padding-left: 0;
}

.diff-long-line-restore-btn {
    flex: 0 0 auto;
    margin-left: 0;
    height: 18px;
    padding: 0 6px;
    border: 1px solid transparent;
    border-radius: 4px;
    background: transparent;
    color: var(--json-tool-text-muted, #606266);
    font: inherit;
    font-size: 12px;
    line-height: 1;
    white-space: nowrap;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition:
        background-color 120ms ease,
        border-color 120ms ease,
        transform 60ms ease;
}

.diff-long-line-restore-btn:hover {
    background: rgba(0, 0, 0, 0.05);
    border-color: rgba(0, 0, 0, 0.08);
    color: var(--json-tool-text, #303133);
}

.diff-long-line-restore-btn:active {
    background: rgba(0, 0, 0, 0.1);
    border-color: rgba(0, 0, 0, 0.12);
    transform: translateY(0.5px);
}

.diff-long-line-restore-btn:focus-visible {
    outline: 2px solid rgba(245, 108, 108, 0.35);
    outline-offset: 1px;
}

.error-nav-inline {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-left: auto;
    padding-left: 8px;
    user-select: none;
    line-height: 1;
}

.error-nav-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    line-height: 1;
}

.error-warning-icon {
    color: #f56c6c;
    font-size: 13px;
}

.error-nav-count {
    min-width: 14px;
    font-size: 12px;
    font-weight: 600;
    color: #f56c6c;
    text-align: left;
}

.error-nav-btn {
    width: 18px;
    height: 18px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 4px;
    background: transparent;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition:
        background-color 120ms ease,
        border-color 120ms ease,
        transform 60ms ease;
}

.error-nav-btn:hover {
    background: rgba(0, 0, 0, 0.05);
    border-color: rgba(0, 0, 0, 0.08);
}

.error-nav-btn:active {
    background: rgba(0, 0, 0, 0.1);
    border-color: rgba(0, 0, 0, 0.12);
    transform: translateY(0.5px);
}

.error-nav-btn:focus-visible {
    outline: 2px solid rgba(245, 108, 108, 0.35);
    outline-offset: 1px;
}

.error-nav-arrow {
    color: var(--json-tool-text-muted, #606266);
    font-size: 12px;
}

.error-nav-btn:hover .error-nav-arrow {
    color: var(--json-tool-text, #303133);
}

.error-nav-arrow svg {
    width: 12px;
    height: 12px;
}

.error-nav-arrow svg path,
.error-nav-arrow svg polyline,
.error-nav-arrow svg line {
    stroke-width: 2.6;
}

.repair-side-label { margin-right: auto; padding: 0 12px; font-weight: 600; white-space: nowrap; }

/* Diff 颜色变量：亮色保持清晰语义，暗色收敛到石墨灰体系内，避免占位块像浅色贴片。 */
body[data-interface-style="default"] .json-tool-root {
    --json-tool-diff-delete-bg: rgba(215, 58, 73, 0.11);
    --json-tool-diff-insert-bg: rgba(102, 184, 255, 0.16);
    --json-tool-diff-inline-delete: rgba(215, 58, 73, 0.26);
    --json-tool-diff-inline-insert: rgba(102, 184, 255, 0.34);
    --json-tool-diff-spacer-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.78);
    --json-tool-diff-spacer-delete-bg: rgba(252, 239, 241, 0.94);
    --json-tool-diff-spacer-delete-stripe: rgba(215, 58, 73, 0.18);
    --json-tool-diff-spacer-insert-bg: rgba(237, 248, 255, 0.96);
    --json-tool-diff-spacer-insert-stripe: rgba(84, 165, 240, 0.16);
    --json-tool-diff-center-bg: #f2f4f7;
    --json-tool-diff-center-border: #dde3ea;
    --json-tool-diff-sync-btn-color: #7b8491;
    --json-tool-diff-sync-btn-hover-color: #4b5563;
    --json-tool-diff-sync-btn-active-color: #d48a12;
}

body[data-interface-style="default"] .json-tool-root.theme-dark {
    --json-tool-diff-delete-bg: rgba(102, 58, 60, 0.26);
    --json-tool-diff-insert-bg: rgba(56, 88, 132, 0.24);
    --json-tool-diff-inline-delete: rgba(134, 68, 72, 0.48);
    --json-tool-diff-inline-insert: rgba(63, 106, 164, 0.5);
    --json-tool-diff-spacer-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03);
    --json-tool-diff-spacer-delete-bg: rgba(57, 40, 42, 0.92);
    --json-tool-diff-spacer-delete-stripe: rgba(168, 88, 92, 0.2);
    --json-tool-diff-spacer-insert-bg: rgba(38, 48, 63, 0.92);
    --json-tool-diff-spacer-insert-stripe: rgba(97, 145, 209, 0.22);
    --json-tool-diff-center-bg: #20242b;
    --json-tool-diff-center-border: #303743;
    --json-tool-diff-sync-btn-color: #9aa3af;
    --json-tool-diff-sync-btn-hover-color: #d1d5db;
    --json-tool-diff-sync-btn-active-color: #f0b84a;
}

/* ==================== Diff 模式样式 ==================== */
.diff-editor-container {
    display: flex;
    flex-direction: column;
    position: relative;
    overflow: hidden;
    background: var(--json-tool-surface, #fff);
    border-radius: 0 0 4px 4px;
}

.diff-row {
    display: flex;
    min-width: 0;
}

.diff-cell {
    box-sizing: border-box;
    min-width: 0;
    display: flex;
    flex-direction: column;
}

.diff-cell-left,
.diff-cell-right {
    flex: 1 1 0;
    min-width: 0;
}

.diff-cell-center {
    flex: 0 0 35px;
    width: 35px;
    background: var(--json-tool-diff-center-bg, #f7f8fa);
    border-left: 1px solid var(--json-tool-diff-center-border, var(--json-tool-border, #e4e7ed));
    border-right: 1px solid var(--json-tool-diff-center-border, var(--json-tool-border, #e4e7ed));
    position: relative;
}

/* ---------------- 顶部 header 行 ---------------- */
.diff-header-row {
    flex: 0 0 35px;
    height: 35px;
    background: var(--json-tool-surface-header, linear-gradient(to bottom, #fafbfc, #f6f8fa));
    box-sizing: border-box;
}

.diff-header-cell {
    flex-direction: row;
    align-items: center;
    justify-content: center;
    padding: 5px 15px;
    border-bottom: 1px solid var(--json-tool-border, #e4e7ed);
}

.diff-header-cell.diff-cell-center {
    padding: 0;
    border-bottom: none;
}

.diff-panel-actions {
    display: flex;
    gap: 8px;
    opacity: 1;
    pointer-events: auto;
}

.diff-panel-actions .el-button {
    transition: none !important;
    animation: none !important;
}

.diff-panel-actions .el-button + .el-button {
    margin-left: 0 !important;
}

/* ---------------- 中部编辑器行 ---------------- */
.diff-editor-row {
    flex: 1;
    min-height: 0;
    overflow: hidden;
}

.diff-editor-host {
    position: relative;
    overflow: hidden;
}

.diff-editor-instance {
    width: 100%;
    height: 100%;
}

.diff-editor-row .diff-cell-center {
    pointer-events: none;
}

.diff-editor-row .diff-sync-btn-group {
    position: absolute;
    left: 50%;
    transform: translate(-50%, -50%);
    display: flex;
    flex-direction: row;
    gap: 0;
    pointer-events: auto;
    z-index: 1;
}

.diff-sync-btn {
    width: 16px;
    height: 18px;
    border: none;
    background: transparent;
    color: var(--json-tool-diff-sync-btn-color, #909399);
    font-size: 14px;
    font-weight: bold;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    line-height: 1;
    transition:
        color 0.15s,
        opacity 0.15s;
}

.diff-sync-btn-left,
.diff-sync-btn-right {
    border-radius: 0;
}

.diff-sync-btn:hover {
    color: var(--json-tool-diff-sync-btn-hover-color, #606266);
}

.diff-sync-btn-group.is-active .diff-sync-btn {
    color: var(--json-tool-diff-sync-btn-active-color, #f59e0b);
}

.diff-sync-btn:active {
    opacity: 0.7;
}

.diff-editor-row .diff-line-delete {
    background: var(--json-tool-diff-delete-bg);
}

.diff-editor-row .diff-line-insert {
    background: var(--json-tool-diff-insert-bg);
}

/* ---------------- 当前差异定位标记 ---------------- */
.diff-editor-row .diff-navigation-marker {
    width: 4px;
    pointer-events: none;
    overflow: hidden;
}

.diff-editor-row .diff-navigation-marker-bar {
    width: 100%;
    height: 100%;
    background: var(--theme-accent, #409eff);
    border-radius: 2px;
}

body[data-interface-style="default"] .json-tool-root.theme-dark .diff-navigation-marker-bar {
    background: var(--theme-accent, #79b8ff);
}

.diff-editor-row .diff-navigation-marker[data-side='left'] .diff-navigation-marker-bar {
    background: var(--theme-danger, #f56c6c);
}

body[data-interface-style="default"] .json-tool-root.theme-dark .diff-navigation-marker[data-side='left'] .diff-navigation-marker-bar {
    background: #ff8a8a;
}

/* ---------------- 行内字符级差异高亮 ---------------- */
/* 背景色加深一档，使其在整行底色之上仍清晰可见；不用下划线/删除线，
   避免 JSON 中本身包含的转义字符或路径出现视觉干扰。 */
.diff-editor-row .diff-inline-delete {
    background: var(--json-tool-diff-inline-delete);
    border-radius: 2px;
}

.diff-editor-row .diff-inline-insert {
    background: var(--json-tool-diff-inline-insert);
    border-radius: 2px;
}

/* ---------------- 缺失行占位区 ---------------- */
.diff-editor-row .diff-view-zone-spacer {
    width: 100%;
    box-sizing: border-box;
    box-shadow: var(--json-tool-diff-spacer-shadow);
    /* Keep the hatch in the content area and a plain diff color under the track. */
    background-size:
        calc(100% - var(--json-tool-diff-scrollbar-width, 0px)) 100%,
        calc(100% - var(--json-tool-diff-scrollbar-width, 0px)) 100%,
        var(--json-tool-diff-scrollbar-width, 0px) 100%;
    background-position: left top, left top, right top;
    background-repeat: no-repeat;
}

.diff-editor-row .diff-view-zone-spacer-left {
    background-image: repeating-linear-gradient(
        -45deg,
        var(--json-tool-diff-spacer-delete-stripe) 0,
        var(--json-tool-diff-spacer-delete-stripe) 2px,
        transparent 2px,
        transparent 9px
    ),
    linear-gradient(var(--json-tool-diff-spacer-delete-bg), var(--json-tool-diff-spacer-delete-bg)),
    linear-gradient(var(--json-tool-diff-delete-bg), var(--json-tool-diff-delete-bg));
}

.diff-editor-row .diff-view-zone-spacer-right {
    background-image: repeating-linear-gradient(
        -45deg,
        var(--json-tool-diff-spacer-insert-stripe) 0,
        var(--json-tool-diff-spacer-insert-stripe) 2px,
        transparent 2px,
        transparent 9px
    ),
    linear-gradient(var(--json-tool-diff-spacer-insert-bg), var(--json-tool-diff-spacer-insert-bg)),
    linear-gradient(var(--json-tool-diff-insert-bg), var(--json-tool-diff-insert-bg));
}

/* ---------------- 底部 status 行 ---------------- */
.diff-status-row {
    flex: 0 0 22px;
    min-height: 22px;
}

.diff-status-center {
    border-top: none;
    box-shadow: none;
}

.editor-status-bar {
    height: 22px;
    background: var(--json-tool-surface-status, linear-gradient(to bottom, #fafbfc, #f5f7fa));
    border-top: 1px solid var(--json-tool-border, #e4e7ed);
    display: flex;
    align-items: center;
    padding: 0 10px;
    flex-shrink: 0;
    font-size: 12px;
    color: var(--json-tool-text-muted, #606266);
    box-shadow: 0 -1px 2px rgba(0, 0, 0, 0.02);
}

.editor-status-bar .status-text {
    user-select: none;
    white-space: nowrap;
    font-family: var(--json-tool-font-code);
}

.diff-status-bar {
    box-sizing: border-box;
    min-width: 0;
    overflow: hidden;
    flex-direction: row;
    align-items: center;
}
</style>
