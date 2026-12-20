<template>
    <div ref="mainEditorContainer" class="editor-container" :class="{ 'is-resizing': isResizing }">
        <JsonToolArchiveSidebar v-if="!isArchiveSidebarCollapsed"></JsonToolArchiveSidebar>

        <div class="editor-panel editor-panel-input" :inert="!editorsInitialized || isOutputMaximized" :style="{ width: `${leftPanelWidth}%` }">
            <div
                class="panel-header"
                :class="{ 'panel-header--locked': isDemoMode }"
                :title="isDemoMode ? undefined : (isInputMaximized ? settingsTxt.panelHeaderDoubleClickRestore : settingsTxt.panelHeaderDoubleClickExpand)"
                @mousedown="handlePanelHeaderMouseDown"
                @click="handlePanelHeaderClick('input', $event)">
                <div class="panel-title">
                    <span>{{ settingsTxt.panelEditor }}</span>
                </div>
                <div class="panel-actions" title="">
                    <button
                        type="button"
                        data-action-role="danger"
                        class="el-button el-button--danger is-plain el-button--small"
                        :class="{ 'is-disabled': repair.repairing.value }"
                        :aria-label="settingsTxt.panelClear"
                        @click="clearInput(true)"
                        :disabled="repair.repairing.value">
                        <i class="el-icon" aria-hidden="true">
                            <WorkbenchIcon name="delete"></WorkbenchIcon>
                        </i>
                        <span>{{ settingsTxt.panelClear }}</span>
                    </button>
                    <div class="upload-json">
                        <div class="json-file-picker">
                            <button
                                type="button"
                                data-action-role="secondary"
                                class="el-button el-button--info is-plain el-button--small file-transfer-button"
                                :class="{ 'is-disabled': repair.repairing.value }"
                                :aria-label="settingsTxt.panelUpload"
                                :disabled="repair.repairing.value"
                                @click="openInputFilePicker">
                                <i class="el-icon" aria-hidden="true">
                                    <WorkbenchIcon name="upload"></WorkbenchIcon>
                                </i>
                                <span>{{ settingsTxt.panelUpload }}</span>
                            </button>
                            <input
                                id="json-file-upload-input"
                                name="json-file-upload"
                                ref="inputFilePicker"
                                type="file"
                                accept=".json"
                                hidden
                                :disabled="repair.repairing.value"
                                @change="handleFileUpload" />
                        </div>
                    </div>
                </div>
            </div>
            <div
                class="editor-wrapper"
                :class="{ 'editor-wrapper--drag-active': isInputDragActive }"
                @dragenter.prevent="handleInputDragEnter"
                @dragover.prevent="handleInputDragOver"
                @dragleave.prevent="handleInputDragLeave"
                @drop.prevent="handleInputFileDrop">
                <div class="monaco-editor-container" @mousedown.capture="handleUnsafeLongLineMouseDown($event, 'input')">
                    <div v-if="isInputDragActive" class="editor-drag-upload-overlay" aria-hidden="true">
                        <div class="editor-drag-upload-card">
                            <i class="el-icon editor-drag-upload-icon" aria-hidden="true">
                                <WorkbenchIcon name="upload"></WorkbenchIcon>
                            </i>
                            <span>{{ settingsTxt.panelDragUpload }}</span>
                        </div>
                    </div>
                    <div v-if="!editorsInitialized" class="editor-loading" role="status" :aria-label="settingsTxt.editorLoading">
                        <div class="editor-loading-gutter" aria-hidden="true"></div>
                        <div class="editor-loading-code" aria-hidden="true">
                            <span
                                v-for="n in 12"
                                :key="'il' + n"
                                class="editor-loading-line"
                                :style="{ width: loadingLineWidths[n % loadingLineWidths.length] }">
                            </span>
                        </div>
                    </div>
                    <div
                        ref="inputEditorContainer"
                        class="monaco-editor-instance"
                        @focusin="handleEditorFocusIn('input')"
                        @focusout="handleEditorFocusOut('input', $event)"
                        @pointerdown="handleEditorPointerDown('input')"
                        @keydown="handleEditorKeyDown('input')">
                    </div>
                </div>
                <!-- 编辑区域状态栏 -->
                <div class="editor-status-bar" @pointerdown="handleStatusBarPointerDown('input', $event)">
                    <span v-if="inputEditorStatus" class="status-text">{{ inputEditorStatus }}</span>
                    <div v-if="inputLongLineWrapRequested || inputEditorErrors.length > 0" class="editor-status-actions">
                        <button
                            v-if="inputLongLineWrapRequested"
                            type="button"
                            class="long-line-restore-btn"
                            @click="restoreLongLinePreview('input')"
                            :title="settingsTxt.longLineRestorePreview"
                            :aria-label="settingsTxt.longLineRestorePreview">
                            {{ settingsTxt.longLineRestorePreview }}
                        </button>
                        <div v-if="inputEditorErrors.length > 0" class="error-nav-inline" role="group" :aria-label="settingsTxt.errorNavGroup">
                            <i class="el-icon error-nav-icon error-warning-icon" aria-hidden="true"><WorkbenchIcon name="warning-filled"></WorkbenchIcon></i>
                            <span class="error-nav-count">{{ inputEditorErrors.length }}</span>
                            <button
                                type="button"
                                class="error-nav-btn"
                                @mousedown.prevent
                                @click="goToPrevError"
                                :aria-label="settingsTxt.errorNavPrev"
                                :title="settingsTxt.errorNavPrev">
                                <i class="el-icon error-nav-icon error-nav-arrow" aria-hidden="true"><WorkbenchIcon name="arrow-up"></WorkbenchIcon></i>
                            </button>
                            <button
                                type="button"
                                class="error-nav-btn"
                                @mousedown.prevent
                                @click="goToNextError"
                                :aria-label="settingsTxt.errorNavNext"
                                :title="settingsTxt.errorNavNext">
                                <i class="el-icon error-nav-icon error-nav-arrow" aria-hidden="true"><WorkbenchIcon name="arrow-down"></WorkbenchIcon></i>
                            </button>
                        </div>
                    </div>
                </div>
                <Transition name="editor-empty-fade">
                    <div v-if="showInputEmptyState" class="editor-empty-state editor-empty-state--input" aria-hidden="true">
                        <div class="editor-empty-state-content">
                            <div class="editor-empty-state-icon" aria-hidden="true">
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
                            <p class="editor-empty-state-title">{{ settingsTxt.emptyEditorTitle }}</p>
                            <p class="editor-empty-state-subtitle">{{ settingsTxt.emptyEditorSubtitle }}</p>
                        </div>
                    </div>
                </Transition>
            </div>
        </div>

        <!-- 添加可拖动分隔线 -->
        <div
            class="resizer"
            role="separator"
            aria-orientation="vertical"
            :aria-valuenow="Math.round(leftPanelWidth)"
            aria-valuemin="0"
            aria-valuemax="100"
            :class="{ 'resizer-locked-during-demo': isDemoMode }"
            @pointerdown.self="startResize">
            <button
                type="button"
                class="el-button el-button--primary transfer-button"
                :class="{ 'is-disabled': isDemoMode || repair.busy.value }"
                :disabled="isDemoMode || repair.busy.value"
                @pointerdown.stop
                @click.stop="transferToInput"
                :title="settingsTxt.transferToInput"
                :aria-label="settingsTxt.transferToInput">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-hidden="true" focusable="false">
                    <path d="M10 18L4 12L10 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></path>
                    <path d="M4 12H20" stroke="currentColor" stroke-width="2" stroke-linecap="round"></path>
                </svg>
            </button>
        </div>

        <div class="editor-panel editor-panel-output" :inert="!editorsInitialized || isInputMaximized" :style="{ width: `${100 - leftPanelWidth}%` }">
            <div
                class="panel-header"
                :class="{ 'panel-header--locked': isDemoMode }"
                :title="isDemoMode ? undefined : (isOutputMaximized ? settingsTxt.panelHeaderDoubleClickRestore : settingsTxt.panelHeaderDoubleClickExpand)"
                @mousedown="handlePanelHeaderMouseDown"
                @click="handlePanelHeaderClick('output', $event)">
                <div class="panel-title">{{ settingsTxt.panelPreview }}</div>
                <div class="panel-actions" title="">
                    <button
                        type="button"
                        data-action-role="success"
                        class="el-button el-button--success is-plain el-button--small"
                        :class="{ 'is-disabled': repair.repairing.value }"
                        :aria-label="settingsTxt.panelCopy"
                        @click="copyOutput"
                        :disabled="repair.repairing.value">
                        <i class="el-icon" aria-hidden="true">
                            <WorkbenchIcon name="copy-document"></WorkbenchIcon>
                        </i>
                        <span>{{ settingsTxt.panelCopy }}</span>
                    </button>
                    <button
                        type="button"
                        data-action-role="secondary"
                        class="el-button el-button--info is-plain el-button--small preview-download-button file-transfer-button"
                        :class="{ 'is-disabled': repair.repairing.value }"
                        :aria-label="settingsTxt.panelDownload"
                        @click="downloadOutput"
                        :disabled="repair.repairing.value">
                        <i class="el-icon" aria-hidden="true">
                            <WorkbenchIcon name="download"></WorkbenchIcon>
                        </i>
                        <span>{{ settingsTxt.panelDownload }}</span>
                    </button>
                </div>
            </div>
            <div class="editor-wrapper">
                <div class="monaco-editor-container" @mousedown.capture="handleUnsafeLongLineMouseDown($event, 'output')">
                    <div v-if="!editorsInitialized" class="editor-loading" role="status" :aria-label="settingsTxt.editorLoading">
                        <div class="editor-loading-gutter" aria-hidden="true"></div>
                        <div class="editor-loading-code" aria-hidden="true">
                            <span
                                v-for="n in 12"
                                :key="'ol' + n"
                                class="editor-loading-line"
                                :style="{ width: loadingLineWidths[(n + 3) % loadingLineWidths.length] }">
                            </span>
                        </div>
                    </div>
                    <div
                        ref="outputEditorContainer"
                        class="monaco-editor-instance"
                        @focusin="handleEditorFocusIn('output')"
                        @focusout="handleEditorFocusOut('output', $event)"
                        @pointerdown="handleEditorPointerDown('output')"
                        @keydown="handleEditorKeyDown('output')">
                    </div>
                </div>
                <!-- 预览区域状态栏 -->
                <div class="editor-status-bar editor-status-bar--output" @pointerdown="handleStatusBarPointerDown('output', $event)">
                    <span v-if="outputEditorStatus" class="status-text">{{ outputEditorStatus }}</span>
                    <div v-if="outputLongLineWrapRequested" class="editor-status-actions">
                        <button
                            type="button"
                            class="long-line-restore-btn"
                            @click="restoreLongLinePreview('output')"
                            :title="settingsTxt.longLineRestorePreview"
                            :aria-label="settingsTxt.longLineRestorePreview">
                            {{ settingsTxt.longLineRestorePreview }}
                        </button>
                    </div>
                </div>
                <Transition name="editor-empty-fade">
                    <div v-if="showOutputEmptyState" class="editor-empty-state editor-empty-state--output" aria-hidden="true">
                        <div class="editor-empty-state-content">
                            <div class="editor-empty-state-icon" aria-hidden="true">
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
                            <p class="editor-empty-state-title">{{ settingsTxt.emptyPreviewTitle }}</p>
                            <p class="editor-empty-state-subtitle">{{ settingsTxt.emptyPreviewSubtitle }}</p>
                        </div>
                    </div>
                </Transition>
            </div>
        </div>

    </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onUnmounted, ref } from 'vue';

import { detachFormControlsForUnmount } from '../../utils/dom/detachFormControls';

import JsonToolArchiveSidebar from './JsonToolArchiveSidebar.vue';
import WorkbenchIcon from './WorkbenchIcon.vue';
import { useWorkbenchContext } from './context';

const {
    settingsTxt,
    repair,
    editorsInitialized,
    leftPanelWidth,
    isInputMaximized,
    isOutputMaximized,
    isInputDragActive,
    inputEditorErrors,
    inputEditorStatus,
    outputEditorStatus,
    inputHasContent,
    outputHasContent,
    isResizing,
    inputLongLineWrapRequested,
    outputLongLineWrapRequested,
    inputEditorContainer,
    outputEditorContainer,
    mainEditorContainer,
    inputFilePicker,
    isArchiveSidebarCollapsed,
    isDemoMode,
    togglePanelMaximize,
    clearInput,
    openInputFilePicker,
    handleFileUpload,
    handleInputDragEnter,
    handleInputDragOver,
    handleInputDragLeave,
    handleInputFileDrop,
    handleUnsafeLongLineMouseDown,
    restoreLongLinePreview,
    goToPrevError,
    goToNextError,
    startResize,
    transferToInput,
    copyOutput,
    downloadOutput,
} = useWorkbenchContext();

const loadingLineWidths = ['38%', '72%', '55%', '85%', '46%', '63%', '30%', '78%'];

const isInputFocused = ref(false);
const isOutputFocused = ref(false);
const hasAnyEditorFocus = computed(() => isInputFocused.value || isOutputFocused.value);
const hasAnyEditorContent = computed(() => inputHasContent.value || outputHasContent.value);
const showWorkspaceEmptyState = computed(
    () => !hasAnyEditorContent.value && !hasAnyEditorFocus.value && !isDemoMode.value,
);
const showInputEmptyState = computed(() => !isInputDragActive.value && showWorkspaceEmptyState.value);
const showOutputEmptyState = computed(() => showWorkspaceEmptyState.value);

const pendingFocusSyncRafIds: { input: number | null; output: number | null } = {
    input: null,
    output: null,
};

const cancelPendingFocusSync = (side: 'input' | 'output') => {
    const rafId = pendingFocusSyncRafIds[side];
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
    }
    pendingFocusSyncRafIds[side] = null;
};

const setSideFocused = (side: 'input' | 'output', focused: boolean) => {
    if (side === 'input') {
        isInputFocused.value = focused;
    } else {
        isOutputFocused.value = focused;
    }
};

const handleEditorFocusIn = (side: 'input' | 'output') => {
    cancelPendingFocusSync(side);
    setSideFocused(side, true);
};

const handleEditorFocusOut = (side: 'input' | 'output', event: FocusEvent) => {
    cancelPendingFocusSync(side);
    const container = side === 'input' ? inputEditorContainer.value : outputEditorContainer.value;
    const nextTarget = event.relatedTarget as Node | null;
    if (container && nextTarget && container.contains(nextTarget)) return;
    setSideFocused(side, false);
};

const handleEditorPointerDown = (side: 'input' | 'output') => {
    cancelPendingFocusSync(side);
    setSideFocused(side, true);
    if (typeof requestAnimationFrame !== 'function') return;
    pendingFocusSyncRafIds[side] = requestAnimationFrame(() => {
        pendingFocusSyncRafIds[side] = null;
        const container = side === 'input' ? inputEditorContainer.value : outputEditorContainer.value;
        const active = typeof document !== 'undefined' ? document.activeElement : null;
        if (container && (!active || !container.contains(active))) {
            setSideFocused(side, false);
        }
    });
};

const handleEditorKeyDown = (side: 'input' | 'output') => {
    cancelPendingFocusSync(side);
    setSideFocused(side, true);
};

const handleStatusBarPointerDown = (side: 'input' | 'output', event: PointerEvent) => {
    const isCoveredByMask = side === 'input' ? showInputEmptyState.value : showOutputEmptyState.value;
    if (!isCoveredByMask) return;
    event.preventDefault();
    const container = side === 'input' ? inputEditorContainer.value : outputEditorContainer.value;
    container?.querySelector<HTMLTextAreaElement>('textarea.inputarea')?.focus();
    handleEditorPointerDown(side);
};

const handlePanelHeaderMouseDown = (event: MouseEvent) => {
    if (event.button !== 0 || !hasAnyEditorFocus.value) return;
    if (event.target instanceof Element && event.target.closest('.panel-actions')) return;
    // 编辑器已获焦时点击或双击标题栏空白区不剥夺焦点，避免空态蒙版在切换宽度时闪回
    event.preventDefault();
};

const handlePanelHeaderClick = (side: 'input' | 'output', event: MouseEvent) => {
    if (event.button !== 0 || event.detail < 2 || event.detail % 2 !== 0) return;
    if (event.target instanceof Element && event.target.closest('.panel-actions')) return;
    togglePanelMaximize(side);
};

let unmountingNormalContainer: HTMLElement | null = null;
onBeforeUnmount(() => {
    cancelPendingFocusSync('input');
    cancelPendingFocusSync('output');
    unmountingNormalContainer = mainEditorContainer.value;
});
onUnmounted(() => {
    detachFormControlsForUnmount(unmountingNormalContainer);
    unmountingNormalContainer = null;
});
</script>

<style scoped src="./styles/normalPane.css"></style>
