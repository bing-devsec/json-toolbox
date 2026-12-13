<template>
            <div ref="mainEditorContainer" class="editor-container" :class="{ 'is-resizing': isResizing }">
                <JsonToolArchiveSidebar v-if="archives.length" />

                <div class="editor-panel editor-panel-input" :inert="!editorsInitialized || isOutputMaximized" :style="{ width: `${leftPanelWidth}%` }">
                    <div
                        class="panel-header"
                        :class="{ 'panel-header--locked': isDemoMode || walkthrough.active.value }"
                        :title="isDemoMode || walkthrough.active.value ? undefined : (isInputMaximized ? settingsTxt.panelHeaderDoubleClickRestore : settingsTxt.panelHeaderDoubleClickExpand)"
                        @click="handlePanelHeaderClick('input', $event)">
                        <div class="panel-title">
                            <span>{{ settingsTxt.panelEditor }}</span>
                        </div>
                        <div
                            class="panel-actions"
                            :inert="walkthrough.active.value">
                            <button
                                type="button"
                                data-action-role="danger"
                                class="el-button el-button--danger is-plain el-button--small"
                                :class="{ 'is-disabled': repair.repairing.value }"
                                :title="settingsTxt.panelClear"
                                :aria-label="settingsTxt.panelClear"
                                @click="clearInput(true)"
                                :disabled="repair.repairing.value">
                                <i class="el-icon" aria-hidden="true">
                                    <WorkbenchIcon name="delete" />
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
                                        :title="settingsTxt.panelUpload"
                                        :aria-label="settingsTxt.panelUpload"
                                        :disabled="repair.repairing.value"
                                        @click="openInputFilePicker">
                                        <i class="el-icon" aria-hidden="true">
                                            <WorkbenchIcon name="upload" />
                                        </i>
                                        <span>{{ settingsTxt.panelUpload }}</span>
                                    </button>
                                    <input id="json-file-upload-input" name="json-file-upload" ref="inputFilePicker" type="file" accept=".json" hidden :disabled="repair.repairing.value" @change="handleFileUpload" />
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
                                        <WorkbenchIcon name="upload" />
                                    </i>
                                    <span>{{ settingsTxt.panelDragUpload }}</span>
                                </div>
                            </div>
                            <div v-if="!editorsInitialized" class="editor-loading" role="status" :aria-label="settingsTxt.editorLoading">
                                <div class="editor-loading-gutter" aria-hidden="true"></div>
                                <div class="editor-loading-code" aria-hidden="true">
                                    <span v-for="n in 12" :key="'il' + n" class="editor-loading-line" :style="{ width: loadingLineWidths[n % loadingLineWidths.length] }"></span>
                                </div>
                            </div>
                            <div ref="inputEditorContainer" class="monaco-editor-instance"></div>
                        </div>
                        <!-- 编辑区域状态栏 -->
                        <div class="editor-status-bar">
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
                                    <i class="el-icon error-nav-icon error-warning-icon" aria-hidden="true"><WorkbenchIcon name="warning-filled" /></i>
                                    <span class="error-nav-count">{{ inputEditorErrors.length }}</span>
                                    <button
                                        type="button"
                                        class="error-nav-btn"
                                        @mousedown.prevent
                                        @click="goToPrevError"
                                        :aria-label="settingsTxt.errorNavPrev"
                                        :title="settingsTxt.errorNavPrev">
                                        <i class="el-icon error-nav-icon error-nav-arrow" aria-hidden="true"><WorkbenchIcon name="arrow-up" /></i>
                                    </button>
                                    <button
                                        type="button"
                                        class="error-nav-btn"
                                        @mousedown.prevent
                                        @click="goToNextError"
                                        :aria-label="settingsTxt.errorNavNext"
                                        :title="settingsTxt.errorNavNext">
                                        <i class="el-icon error-nav-icon error-nav-arrow" aria-hidden="true"><WorkbenchIcon name="arrow-down" /></i>
                                    </button>
                                </div>
                            </div>
                        </div>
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
                    @pointerdown.self="startResize"
                    @dblclick.self="resetSplitRatio">
                    <button
                        type="button"
                        class="el-button el-button--primary transfer-button"
                        :class="{ 'is-disabled': isDemoMode || repair.busy.value }"
                        data-guide-tool="transfer"
                        :disabled="isDemoMode || repair.busy.value"
                        @pointerdown.stop
                        @click.stop="transferToInput"
                        :title="settingsTxt.transferToInput"
                        :aria-label="settingsTxt.transferToInput">
                        <svg
                            width="18"
                            height="18"
                            viewBox="0 0 24 24"
                            fill="none"
                            xmlns="http://www.w3.org/2000/svg"
                            role="img"
                            aria-hidden="true"
                            focusable="false">
                            <path d="M10 18L4 12L10 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                            <path d="M4 12H20" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
                        </svg>
                    </button>
                </div>

                <div class="editor-panel editor-panel-output" :inert="!editorsInitialized || isInputMaximized" :style="{ width: `${100 - leftPanelWidth}%` }">
                    <div
                        class="panel-header"
                        :class="{ 'panel-header--locked': isDemoMode || walkthrough.active.value }"
                        :title="isDemoMode || walkthrough.active.value ? undefined : (isOutputMaximized ? settingsTxt.panelHeaderDoubleClickRestore : settingsTxt.panelHeaderDoubleClickExpand)"
                        @click="handlePanelHeaderClick('output', $event)">
                        <div class="panel-title">{{ settingsTxt.panelPreview }}</div>
                        <div
                            class="panel-actions"
                            :inert="walkthrough.active.value">
                            <button
                                type="button"
                                data-action-role="success"
                                class="el-button el-button--success is-plain el-button--small"
                                :class="{ 'is-disabled': repair.repairing.value }"
                                :title="settingsTxt.panelCopy"
                                :aria-label="settingsTxt.panelCopy"
                                @click="copyOutput"
                                :disabled="repair.repairing.value">
                                <i class="el-icon" aria-hidden="true">
                                    <WorkbenchIcon name="copy-document" />
                                </i>
                                <span>{{ settingsTxt.panelCopy }}</span>
                            </button>
                            <button
                                type="button"
                                data-action-role="secondary"
                                class="el-button el-button--info is-plain el-button--small preview-download-button file-transfer-button"
                                :class="{ 'is-disabled': repair.repairing.value }"
                                :title="settingsTxt.panelDownload"
                                :aria-label="settingsTxt.panelDownload"
                                @click="downloadOutput"
                                :disabled="repair.repairing.value">
                                <i class="el-icon" aria-hidden="true">
                                    <WorkbenchIcon name="download" />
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
                                    <span v-for="n in 12" :key="'ol' + n" class="editor-loading-line" :style="{ width: loadingLineWidths[(n + 3) % loadingLineWidths.length] }"></span>
                                </div>
                            </div>
                            <div ref="outputEditorContainer" class="monaco-editor-instance"></div>
                        </div>
                        <!-- 预览区域状态栏 -->
                        <div class="editor-status-bar editor-status-bar--output">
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
                    </div>
                </div>

            </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onUnmounted } from 'vue';

import { detachFormControlsForUnmount } from '../utils/dom/detachFormControls';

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
    isResizing,
    inputLongLineWrapRequested,
    outputLongLineWrapRequested,
    inputEditorContainer,
    outputEditorContainer,
    mainEditorContainer,
    inputFilePicker,
    archives,
    isDemoMode,
    walkthrough,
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
    resetSplitRatio,
    transferToInput,
    copyOutput,
    downloadOutput,
} = useWorkbenchContext();

const loadingLineWidths = ['38%', '72%', '55%', '85%', '46%', '63%', '30%', '78%'];

const handlePanelHeaderClick = (side: 'input' | 'output', event: MouseEvent) => {
    if (event.button !== 0 || event.detail < 2 || event.detail % 2 !== 0) return;
    if (event.target instanceof Element && event.target.closest('.panel-actions')) return;
    togglePanelMaximize(side);
};

let unmountingNormalContainer: HTMLElement | null = null;
onBeforeUnmount(() => {
    unmountingNormalContainer = mainEditorContainer.value;
});
onUnmounted(() => {
    detachFormControlsForUnmount(unmountingNormalContainer);
    unmountingNormalContainer = null;
});
</script>

<style scoped src="./styles/normalPane.css"></style>
