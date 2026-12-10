<template>
            <div ref="mainEditorContainer" class="editor-container">
                <JsonToolArchiveSidebar v-if="archives.length" />

                <div class="editor-panel editor-panel-input" :inert="!editorsInitialized" :style="{ width: `${leftPanelWidth}%` }">
                    <div class="panel-header" @dblclick="toggleInputMaximize">
                        <div class="panel-title">
                            <span>{{ settingsTxt.panelEditor }}</span>
                        </div>
                        <div
                            class="panel-actions" :inert="walkthrough.active.value"
                            @dblclick.stop
                            :style="{
                                '--panel-actions-opacity': showInputActions ? 1 : 0,
                                '--panel-actions-pointer-events': showInputActions ? 'auto' : 'none',
                            }">
                            <el-button data-action-role="danger" @click="clearInput(true)" size="small" type="danger" plain :disabled="repair.repairing.value">
                                <el-icon>
                                    <Delete />
                                </el-icon>
                                <span>{{ settingsTxt.panelClear }}</span>
                            </el-button>
                            <div class="upload-json">
                                <div class="json-file-picker">
                                    <el-button data-action-role="secondary" class="file-transfer-button" size="small" type="info" plain :disabled="repair.repairing.value" @click="openInputFilePicker">
                                        <el-icon>
                                            <Upload />
                                        </el-icon>
                                        <span>{{ settingsTxt.panelUpload }}</span>
                                    </el-button>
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
                                    <el-icon class="editor-drag-upload-icon">
                                        <Upload />
                                    </el-icon>
                                    <span>{{ settingsTxt.panelDragUpload }}</span>
                                </div>
                            </div>
                            <div v-if="!editorsInitialized" class="editor-loading">
                                <el-icon class="loading-icon">
                                    <Loading />
                                </el-icon>
                                <span>{{ settingsTxt.editorLoading }}</span>
                            </div>
                            <div ref="inputEditorContainer" class="monaco-editor-instance"></div>
                        </div>
                        <!-- 编辑区域状态栏 -->
                        <div class="editor-status-bar" v-if="inputEditorStatus || inputEditorErrors.length > 0 || inputLongLineWrapRequested">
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
                                    <el-icon class="error-nav-icon error-warning-icon"><WarningFilled /></el-icon>
                                    <span class="error-nav-count">{{ inputEditorErrors.length }}</span>
                                    <button
                                        type="button"
                                        class="error-nav-btn"
                                        @mousedown.prevent
                                        @click="goToPrevError"
                                        :aria-label="settingsTxt.errorNavPrev"
                                        :title="settingsTxt.errorNavPrev">
                                        <el-icon class="error-nav-icon error-nav-arrow"><ArrowUp /></el-icon>
                                    </button>
                                    <button
                                        type="button"
                                        class="error-nav-btn"
                                        @mousedown.prevent
                                        @click="goToNextError"
                                        :aria-label="settingsTxt.errorNavNext"
                                        :title="settingsTxt.errorNavNext">
                                        <el-icon class="error-nav-icon error-nav-arrow"><ArrowDown /></el-icon>
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- 添加可拖动分隔线 -->
                <div class="resizer" :class="{ 'resizer-locked-during-demo': isDemoMode }" @pointerdown.self="startResize">
                    <el-button
                        class="transfer-button" data-guide-tool="transfer"
                        type="primary"
                        :disabled="isDemoMode || repair.repairing.value"
                        @pointerdown.stop
                        @click.stop="transferToInput"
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
                    </el-button>
                </div>

                <div class="editor-panel editor-panel-output" :inert="!editorsInitialized" :style="{ width: `${100 - leftPanelWidth}%` }">
                    <div class="panel-header" @dblclick="toggleOutputMaximize">
                        <div class="panel-title">{{ settingsTxt.panelPreview }}</div>
                        <div
                            class="panel-actions" :inert="walkthrough.active.value"
                            @dblclick.stop
                            :style="{
                                '--panel-actions-opacity': showOutputActions ? 1 : 0,
                                '--panel-actions-pointer-events': showOutputActions ? 'auto' : 'none',
                            }">
                            <el-button data-action-role="success" @click="copyOutput" size="small" type="success" plain :disabled="repair.repairing.value">
                                <el-icon>
                                    <CopyDocument />
                                </el-icon>
                                <span>{{ settingsTxt.panelCopy }}</span>
                            </el-button>
                            <el-button
                                data-action-role="secondary"
                                class="preview-download-button file-transfer-button"
                                @click="downloadOutput"
                                :disabled="repair.repairing.value"
                                size="small"
                                type="info"
                                plain>
                                <el-icon>
                                    <Download />
                                </el-icon>
                                <span>{{ settingsTxt.panelDownload }}</span>
                            </el-button>
                        </div>
                    </div>
                    <div class="editor-wrapper">
                        <div class="monaco-editor-container" @mousedown.capture="handleUnsafeLongLineMouseDown($event, 'output')">
                            <div v-if="!editorsInitialized" class="editor-loading">
                                <el-icon class="loading-icon">
                                    <Loading />
                                </el-icon>
                                <span>{{ settingsTxt.editorLoading }}</span>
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
import { ArrowDown, ArrowUp, CopyDocument, Delete, Download, Loading, Upload, WarningFilled } from '@element-plus/icons-vue';
import { ElButton, ElIcon } from 'element-plus';
import { onBeforeUnmount, onUnmounted } from 'vue';

import { detachFormControlsForUnmount } from '../utils/dom/detachFormControls';

import JsonToolArchiveSidebar from './JsonToolArchiveSidebar.vue';
import { useWorkbenchContext } from './context';

const {
    settingsTxt,
    repair,
    editorsInitialized,
    leftPanelWidth,
    isInputDragActive,
    inputEditorErrors,
    inputEditorStatus,
    outputEditorStatus,
    inputLongLineWrapRequested,
    outputLongLineWrapRequested,
    showInputActions,
    showOutputActions,
    inputEditorContainer,
    outputEditorContainer,
    mainEditorContainer,
    inputFilePicker,
    archives,
    isDemoMode,
    walkthrough,
    toggleInputMaximize,
    toggleOutputMaximize,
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
