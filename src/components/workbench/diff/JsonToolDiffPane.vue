<template>
    <!-- 三列 flex = 左独立 Monaco + 35px 中间面板 + 右独立 Monaco -->
    <div ref="diffRootRef" class="editor-container diff-editor-container">
        <!-- 顶部 header 行 -->
        <div class="diff-row diff-header-row">
            <div class="diff-cell diff-cell-left diff-header-cell">
                <span v-if="comparison" class="repair-side-label">{{ comparisonKind === 'masking' ? settingsTxt.maskingOriginal : settingsTxt.repairOriginal }}</span>
                <div class="panel-actions diff-panel-actions">
                    <el-button
                        v-if="!comparison"
                        class="diff-format-button"
                        data-action-role="primary"
                        @click="diffMode.diffFormatJSON('left')"
                        size="small"
                        type="primary"
                        plain>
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
                    <div v-if="!comparison" class="upload-json">
                        <div class="json-file-picker">
                            <el-button
                                class="file-transfer-button"
                                data-action-role="secondary"
                                size="small"
                                type="info"
                                plain
                                @click="openDiffFilePicker('left')">
                                <span>{{ settingsTxt.diffPanelUpload }}</span>
                            </el-button>
                            <input
                                id="diff-left-file-upload-input"
                                name="diff-left-file-upload"
                                ref="leftFilePicker"
                                type="file"
                                accept=".json"
                                hidden
                                @change="handleDiffFileChange('left', $event)" />
                        </div>
                    </div>
                    <el-button class="file-transfer-button" data-action-role="secondary" @click="diffMode.diffDownload('left')" size="small" type="info" plain>
                        <span>{{ settingsTxt.diffPanelDownload }}</span>
                    </el-button>
                </div>
            </div>
            <div class="diff-cell diff-cell-center diff-header-cell"></div>
            <div class="diff-cell diff-cell-right diff-header-cell">
                <span v-if="comparison" class="repair-side-label">{{ comparisonKind === 'masking' ? settingsTxt.maskingResult : settingsTxt.repairResult }}</span>
                <div class="panel-actions diff-panel-actions">
                    <el-button
                        v-if="!comparison"
                        class="diff-format-button"
                        data-action-role="primary"
                        @click="diffMode.diffFormatJSON('right')"
                        size="small"
                        type="primary"
                        plain>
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
                    <div v-if="!comparison" class="upload-json">
                        <div class="json-file-picker">
                            <el-button
                                class="file-transfer-button"
                                data-action-role="secondary"
                                size="small"
                                type="info"
                                plain
                                @click="openDiffFilePicker('right')">
                                <span>{{ settingsTxt.diffPanelUpload }}</span>
                            </el-button>
                            <input
                                id="diff-right-file-upload-input"
                                name="diff-right-file-upload"
                                ref="rightFilePicker"
                                type="file"
                                accept=".json"
                                hidden
                                @change="handleDiffFileChange('right', $event)" />
                        </div>
                    </div>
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
                        type="button"
                        class="diff-sync-btn diff-sync-btn-left"
                        :title="settingsTxt.diffSyncTitleLeft"
                        :aria-label="settingsTxt.diffSyncTitleLeft"
                        @click="diffMode.handleDiffSync(btn.changeIndex, 'left')">
                        ←
                    </button>
                    <button
                        type="button"
                        class="diff-sync-btn diff-sync-btn-right"
                        :title="settingsTxt.diffSyncTitleRight"
                        :aria-label="settingsTxt.diffSyncTitleRight"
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
                <div v-if="leftLongLineWrapRequested || leftEditorErrors.length > 0" class="editor-status-actions diff-status-actions">
                    <button
                        v-if="leftLongLineWrapRequested"
                        type="button"
                        class="long-line-restore-btn"
                        @click="restoreDiffLongLinePreview('left')"
                        :title="settingsTxt.longLineRestorePreview"
                        :aria-label="settingsTxt.longLineRestorePreview">
                        {{ settingsTxt.longLineRestorePreview }}
                    </button>
                    <div v-if="leftEditorErrors.length > 0" class="error-nav-inline" role="group" :aria-label="settingsTxt.errorNavGroup">
                        <i class="el-icon error-nav-icon error-warning-icon" aria-hidden="true"><WorkbenchIcon name="warning-filled"></WorkbenchIcon></i>
                        <span class="error-nav-count">{{ leftEditorErrors.length }}</span>
                        <button
                            type="button"
                            class="error-nav-btn"
                            @mousedown.prevent
                            @click="goToPrevDiffError('left')"
                            :aria-label="settingsTxt.errorNavPrev"
                            :title="settingsTxt.errorNavPrev">
                            <i class="el-icon error-nav-icon error-nav-arrow" aria-hidden="true"><WorkbenchIcon name="arrow-up"></WorkbenchIcon></i>
                        </button>
                        <button
                            type="button"
                            class="error-nav-btn"
                            @mousedown.prevent
                            @click="goToNextDiffError('left')"
                            :aria-label="settingsTxt.errorNavNext"
                            :title="settingsTxt.errorNavNext">
                            <i class="el-icon error-nav-icon error-nav-arrow" aria-hidden="true"><WorkbenchIcon name="arrow-down"></WorkbenchIcon></i>
                        </button>
                    </div>
                </div>
            </div>
            <div class="diff-cell diff-cell-center diff-status-center"></div>
            <div class="diff-cell diff-cell-right editor-status-bar diff-status-bar">
                <span v-if="diffMode.diffRightEditorStatus.value" class="status-text">
                    {{ diffMode.diffRightEditorStatus.value }}
                </span>
                <div v-if="rightLongLineWrapRequested || rightEditorErrors.length > 0" class="editor-status-actions diff-status-actions">
                    <button
                        v-if="rightLongLineWrapRequested"
                        type="button"
                        class="long-line-restore-btn"
                        @click="restoreDiffLongLinePreview('right')"
                        :title="settingsTxt.longLineRestorePreview"
                        :aria-label="settingsTxt.longLineRestorePreview">
                        {{ settingsTxt.longLineRestorePreview }}
                    </button>
                    <div v-if="rightEditorErrors.length > 0" class="error-nav-inline" role="group" :aria-label="settingsTxt.errorNavGroup">
                        <i class="el-icon error-nav-icon error-warning-icon" aria-hidden="true"><WorkbenchIcon name="warning-filled"></WorkbenchIcon></i>
                        <span class="error-nav-count">{{ rightEditorErrors.length }}</span>
                        <button
                            type="button"
                            class="error-nav-btn"
                            @mousedown.prevent
                            @click="goToPrevDiffError('right')"
                            :aria-label="settingsTxt.errorNavPrev"
                            :title="settingsTxt.errorNavPrev">
                            <i class="el-icon error-nav-icon error-nav-arrow" aria-hidden="true"><WorkbenchIcon name="arrow-up"></WorkbenchIcon></i>
                        </button>
                        <button
                            type="button"
                            class="error-nav-btn"
                            @mousedown.prevent
                            @click="goToNextDiffError('right')"
                            :aria-label="settingsTxt.errorNavNext"
                            :title="settingsTxt.errorNavNext">
                            <i class="el-icon error-nav-icon error-nav-arrow" aria-hidden="true"><WorkbenchIcon name="arrow-down"></WorkbenchIcon></i>
                        </button>
                    </div>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { ElButton } from 'element-plus';
import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { computed, inject, onBeforeUnmount, onMounted, onUnmounted, ref, shallowRef, watch, type ComponentPublicInstance } from 'vue';

import 'element-plus/es/components/button/style/css';

import { showMessageError } from '@/utils/jsonToolMessage';

import { detachFormControlsForUnmount } from '../../../utils/dom/detachFormControls';
import type { SettingsTxt } from '../../../utils/i18n';
import { getJsonToolLongLineViewOptions, JSON_TOOL_UNSAFE_LONG_LINE_THRESHOLD } from '../../../utils/monaco/editorWordWrap';
import { monacoApi } from '../../../utils/monaco/monacoRuntime';
import WorkbenchIcon from '../WorkbenchIcon.vue';
import type { ComparisonKind } from '../context';

import { useDiffDepthGuard } from './useDiffDepthGuard';
import { DIFF_MODE_INJECTION_KEY, type UseDiffModeReturn } from './useDiffMode';

const props = withDefaults(defineProps<{ settingsTxt: SettingsTxt; comparison?: boolean; comparisonKind?: ComparisonKind | null; wordWrap?: boolean; enableDiagnostics?: boolean }>(), {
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
const diffRootRef = ref<HTMLElement | null>(null);
const leftFilePicker = ref<HTMLInputElement | null>(null);
const rightFilePicker = ref<HTMLInputElement | null>(null);
const leftEditorErrors = shallowRef<monaco.editor.IMarker[]>([]);
const rightEditorErrors = shallowRef<monaco.editor.IMarker[]>([]);
const leftErrorIndex = ref(-1);
const rightErrorIndex = ref(-1);
const leftLongLineUnsafe = ref(false);
const rightLongLineUnsafe = ref(false);
const leftLongLineWrapRequested = ref(false);
const rightLongLineWrapRequested = ref(false);
const scanTokens: Record<DiffSide, number> = { left: 0, right: 0 };
const scanTimers: Record<DiffSide, number | undefined> = { left: undefined, right: undefined };
const scanDebounceTimers: Record<DiffSide, number | undefined> = { left: undefined, right: undefined };
const boundEditors: Record<DiffSide, monaco.editor.IStandaloneCodeEditor | null> = { left: null, right: null };
const disposables: Array<{ dispose: () => void }> = [];
let markersListenerDisposable: { dispose: () => void } | null = null;
const diffUploadHandlers: Record<DiffSide, (input: File) => void> = {
    left: diffMode.diffHandleUpload('left'),
    right: diffMode.diffHandleUpload('right'),
};
const diffDepthGuard = useDiffDepthGuard({
    getEditor: (side) => diffMode.getDiffSideEditor(side),
    isDisabled: () => Boolean(props.comparison),
    showDepthLimitError: () => showMessageError(settingsTxt.value.msgJsonLevelTooDeep),
});
let unmounted = false;

const openDiffFilePicker = (side: DiffSide) => {
    if (props.comparison) return;
    const input = side === 'left' ? leftFilePicker.value : rightFilePicker.value;
    if (!input) return;
    input.value = '';
    input.click();
};

const handleDiffFileChange = (side: DiffSide, event: Event) => {
    const input = event.currentTarget as HTMLInputElement | null;
    const file = input?.files?.[0];
    if (input) input.value = '';
    if (!file || props.comparison || unmounted) return;
    diffUploadHandlers[side](file);
};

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
        // 该行已被移除或缩短：自动退出长行保护。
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
    editor.focus();
    editor.setSelection(range);
    editor.revealRangeInCenter(range);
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

const clearScanDebounce = (side: DiffSide) => {
    if (scanDebounceTimers[side] !== undefined) {
        window.clearTimeout(scanDebounceTimers[side]);
        scanDebounceTimers[side] = undefined;
    }
};

const scanDiffLongLine = (side: DiffSide) => {
    clearScanDebounce(side);
    const token = ++scanTokens[side];
    if (scanTimers[side] !== undefined) {
        window.clearTimeout(scanTimers[side]);
        scanTimers[side] = undefined;
    }
    const editor = diffMode.getDiffSideEditor(side);
    const model = editor?.getModel();
    if (!editor || !model || model.isDisposed()) {
        setDiffLongLineUnsafe(side, false);
        return;
    }
    let lineNumber = 1;
    const scan = () => {
        scanTimers[side] = undefined;
        if (unmounted || scanTokens[side] !== token || editor.getModel() !== model || model.isDisposed()) return;
        const currentLineCount = model.getLineCount();
        const startedAt = performance.now();
        let inspected = 0;
        while (lineNumber <= currentLineCount && inspected < 20000) {
            if (model.getLineLength(lineNumber) > JSON_TOOL_UNSAFE_LONG_LINE_THRESHOLD) {
                setDiffLongLineUnsafe(side, true);
                return;
            }
            lineNumber++;
            inspected++;
            if (inspected % 1024 === 0 && performance.now() - startedAt >= 8) break;
        }
        if (lineNumber > currentLineCount) {
            setDiffLongLineUnsafe(side, false);
            return;
        }
        scanTimers[side] = window.setTimeout(scan, 0);
    };
    scan();
};

const scheduleDiffLongLineScan = (side: DiffSide) => {
    clearScanDebounce(side);
    scanTokens[side]++;
    if (scanTimers[side] !== undefined) {
        window.clearTimeout(scanTimers[side]);
        scanTimers[side] = undefined;
    }
    scanDebounceTimers[side] = window.setTimeout(() => {
        scanDebounceTimers[side] = undefined;
        if (!unmounted) scanDiffLongLine(side);
    }, 120);
};

const bindDiffMarkersListener = () => {
    if (markersListenerDisposable) return;
    markersListenerDisposable = monacoApi.editor.onDidChangeMarkers((uris) => {
        if (unmounted) return;
        const leftUri = diffMode.getDiffSideEditor('left')?.getModel()?.uri?.toString();
        const rightUri = diffMode.getDiffSideEditor('right')?.getModel()?.uri?.toString();
        let updateLeft = false;
        let updateRight = false;
        if (Array.isArray(uris) && uris.length > 0) {
            for (const uri of uris) {
                const value = uri.toString();
                if (leftUri && value === leftUri) updateLeft = true;
                if (rightUri && value === rightUri) updateRight = true;
            }
        } else {
            updateLeft = Boolean(leftUri);
            updateRight = Boolean(rightUri);
        }
        if (updateLeft) refreshDiffErrors('left');
        if (updateRight) refreshDiffErrors('right');
    });
};

const setupDiffLongLineSide = (side: DiffSide) => {
    const editor = diffMode.getDiffSideEditor(side);
    if (!editor || boundEditors[side] === editor) return Boolean(editor);
    boundEditors[side] = editor;
    disposables.push(editor.onDidChangeModelContent(() => {
        scheduleDiffLongLineScan(side);
        diffDepthGuard.schedule(side);
        refreshDiffErrors(side);
    }));
    disposables.push(editor.onDidChangeModel(() => {
        scanDiffLongLine(side);
        diffDepthGuard.schedule(side);
        refreshDiffErrors(side);
    }));
    scanDiffLongLine(side);
    diffDepthGuard.schedule(side);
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
    const lineLength = lineNumber && lineNumber >= 1 && lineNumber <= model.getLineCount()
        ? model.getLineLength(lineNumber)
        : model.getValueLength();
    const hasUnsafeLine = side === 'left' ? leftLongLineUnsafe.value : rightLongLineUnsafe.value;
    // 点击任意 Show more 时 Monaco 都会展开编辑器内的所有超长行。
    // 只要当前侧存在任意不安全长行，即使点击的是较短行的按钮也必须拦截。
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
    leftLongLineWrapRequested.value = false;
    rightLongLineWrapRequested.value = false;
});

watch(() => props.enableDiagnostics, () => {
    refreshDiffErrors('left');
    refreshDiffErrors('right');
});

onMounted(() => {
    // v-if 渲染 .diff-editor-instance 后，bind* 已把容器 ref 设置好；等待编辑器就绪后立即绑定守卫与事件
    void diffMode.handleDiffPaneMounted().then((ready) => {
        if (!ready || unmounted) return;
        setupDiffLongLineSide('left');
        setupDiffLongLineSide('right');
        bindDiffMarkersListener();
    });
});

let unmountingDiffRootEl: HTMLElement | null = null;
onBeforeUnmount(() => {
    unmounted = true;
    unmountingDiffRootEl = diffRootRef.value;
    scanTokens.left++;
    scanTokens.right++;
    clearScanDebounce('left');
    clearScanDebounce('right');
    if (scanTimers.left !== undefined) { window.clearTimeout(scanTimers.left); scanTimers.left = undefined; }
    if (scanTimers.right !== undefined) { window.clearTimeout(scanTimers.right); scanTimers.right = undefined; }
    boundEditors.left = null;
    boundEditors.right = null;
    diffDepthGuard.dispose();
    markersListenerDisposable?.dispose();
    markersListenerDisposable = null;
    disposables.forEach((disposable) => disposable.dispose());
    disposables.length = 0;
});
onUnmounted(() => {
    detachFormControlsForUnmount(unmountingDiffRootEl);
    unmountingDiffRootEl = null;
});
</script>

<style scoped>
@layer workbench {
    .repair-side-label {
        margin-right: auto;
        padding: 0 12px;
        font-weight: 600;
        white-space: nowrap;
    }

    /* Diff 颜色变量：亮色保持清晰语义，暗色收敛到石墨灰体系内，避免占位块像浅色贴片。 */
    :global(body[data-interface-style="default"] .json-tool-root) {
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

    :global(body[data-interface-style="default"] .json-tool-root.theme-dark) {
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

    /* Diff 模式样式 */
    .diff-editor-container {
        position: relative;
        display: flex;
        flex-direction: column;
        flex: 1;
        min-height: 0;
        overflow: hidden;
        background: var(--json-tool-surface, #fff);
        border-radius: 0 0 4px 4px;
    }

    .upload-json {
        display: inline-flex;
    }

    .json-file-picker {
        display: inline-flex;
        align-items: center;
        justify-content: center;
    }

    .diff-row {
        display: flex;
        min-width: 0;
    }

    .diff-cell {
        display: flex;
        flex-direction: column;
        box-sizing: border-box;
        min-width: 0;
    }

    .diff-cell-left,
    .diff-cell-right {
        flex: 1 1 0;
        min-width: 0;
    }

    .diff-cell-center {
        position: relative;
        flex: 0 0 35px;
        width: 35px;
        background: var(--json-tool-diff-center-bg, #f7f8fa);
        border-left: 1px solid var(--json-tool-diff-center-border, var(--json-tool-border, #e4e7ed));
        border-right: 1px solid var(--json-tool-diff-center-border, var(--json-tool-border, #e4e7ed));
    }

    /* 顶部 header 行 */
    .diff-header-row {
        flex: 0 0 35px;
        height: 35px;
        box-sizing: border-box;
        background: var(--json-tool-surface-header, linear-gradient(to bottom, #fafbfc, #f6f8fa));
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

    /* 中部编辑器行 */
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
        z-index: 1;
        display: flex;
        flex-direction: row;
        gap: 0;
        transform: translate(-50%, -50%);
        pointer-events: auto;
    }

    .diff-sync-btn {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 16px;
        height: 18px;
        padding: 0;
        font-size: 14px;
        font-weight: bold;
        line-height: 1;
        border: none;
        background: transparent;
        color: var(--json-tool-diff-sync-btn-color, #909399);
        cursor: pointer;
        transition: color 0.15s, opacity 0.15s;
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

    .diff-editor-row :deep(.diff-line-delete) {
        background: var(--json-tool-diff-delete-bg);
    }

    .diff-editor-row :deep(.diff-line-insert) {
        background: var(--json-tool-diff-insert-bg);
    }

    /* 当前差异定位标记 */
    .diff-editor-row :deep(.diff-navigation-marker) {
        width: 4px;
        overflow: hidden;
        pointer-events: none;
    }

    .diff-editor-row :deep(.diff-navigation-marker-bar) {
        width: 100%;
        height: 100%;
        background: var(--theme-accent, #409eff);
        border-radius: 2px;
    }

    :global(body[data-interface-style="default"] .json-tool-root.theme-dark .diff-navigation-marker-bar) {
        background: var(--theme-accent, #79b8ff);
    }

    .diff-editor-row :deep(.diff-navigation-marker[data-side='left'] .diff-navigation-marker-bar) {
        background: var(--theme-danger, #f56c6c);
    }

    :global(body[data-interface-style="default"] .json-tool-root.theme-dark .diff-navigation-marker[data-side='left'] .diff-navigation-marker-bar) {
        background: #ff8a8a;
    }

    /* 行内字符级差异高亮 */
    .diff-editor-row :deep(.diff-inline-delete) {
        background: var(--json-tool-diff-inline-delete);
        border-radius: 2px;
    }

    .diff-editor-row :deep(.diff-inline-insert) {
        background: var(--json-tool-diff-inline-insert);
        border-radius: 2px;
    }

    /* 缺失行占位区 */
    .diff-editor-row :deep(.diff-view-zone-spacer) {
        width: 100%;
        box-sizing: border-box;
        box-shadow: var(--json-tool-diff-spacer-shadow);
        /* 内容区保留斜线阴影纹理，滚动条轨道下方保持纯色差异底色。 */
        background-size: calc(100% - var(--json-tool-diff-scrollbar-width, 0px)) 100%, calc(100% - var(--json-tool-diff-scrollbar-width, 0px)) 100%, var(--json-tool-diff-scrollbar-width, 0px) 100%;
        background-position: left top, left top, right top;
        background-repeat: no-repeat;
    }

    .diff-editor-row :deep(.diff-view-zone-spacer-left) {
        background-image: repeating-linear-gradient( -45deg, var(--json-tool-diff-spacer-delete-stripe) 0, var(--json-tool-diff-spacer-delete-stripe) 2px, transparent 2px, transparent 9px ), linear-gradient(var(--json-tool-diff-spacer-delete-bg), var(--json-tool-diff-spacer-delete-bg)), linear-gradient(var(--json-tool-diff-delete-bg), var(--json-tool-diff-delete-bg));
    }

    .diff-editor-row :deep(.diff-view-zone-spacer-right) {
        background-image: repeating-linear-gradient( -45deg, var(--json-tool-diff-spacer-insert-stripe) 0, var(--json-tool-diff-spacer-insert-stripe) 2px, transparent 2px, transparent 9px ), linear-gradient(var(--json-tool-diff-spacer-insert-bg), var(--json-tool-diff-spacer-insert-bg)), linear-gradient(var(--json-tool-diff-insert-bg), var(--json-tool-diff-insert-bg));
    }

    /* 底部 status 行 */
    .diff-status-row {
        flex: 0 0 22px;
        min-height: 22px;
    }

    .diff-status-center {
        border-top: none;
        box-shadow: none;
    }

    .diff-status-bar {
        flex-direction: row;
        align-items: center;
        height: 22px;
        box-sizing: border-box;
        min-width: 0;
        overflow: hidden;
    }

    .diff-editor-row :deep(.monaco-editor .overflow-guard::before) {
        content: '';
        position: absolute;
        top: 0;
        left: 0;
        bottom: 0;
        width: var(--json-tool-diff-gutter-width, 0px);
        background-color: var(--json-tool-gutter-bg, var(--json-tool-surface-soft));
        pointer-events: none;
    }
}

@layer roles {
    .diff-panel-actions :deep(.el-button) {
        transition: none;
        animation: none;
    }

    .diff-panel-actions :deep(.el-button + .el-button) {
        margin-left: 0;
    }
}
</style>
