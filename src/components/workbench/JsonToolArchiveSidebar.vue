<template>
                    <div
                        class="archive-sidebar"
                        :inert="!editorsInitialized || walkthrough.active.value"
                        :class="{
                            collapsed: archiveSidebarWidth <= calculateArchiveMinWidth(),
                            resizing: isArchiveResizing,
                            'archive-dragging': !!draggingArchiveId,
                        }"
                        :style="{ width: archiveSidebarWidth + 'px' }">
                        <div class="archive-sidebar-header" :style="{ '--archive-header-gap': `${getArchiveHeaderGap()}px` }">
                            <span class="archive-header-action-wrap" :title="settingsTxt.dialogRenameArchive">
                                <button
                                    class="archive-header-action"
                                    type="button"
                                    :aria-label="settingsTxt.dialogRenameArchive"
                                    :disabled="!activeArchiveId || repair.repairing.value"
                                    @click.stop="handleRenameActiveArchive"
                                    @dblclick.stop>
                                    <i class="el-icon" aria-hidden="true">
                                        <WorkbenchIcon name="edit" />
                                    </i>
                                </button>
                            </span>
                            <span class="archive-header-action-wrap" :title="settingsTxt.archiveRefreshTip">
                                <button
                                    class="archive-header-action"
                                    type="button"
                                    :aria-label="settingsTxt.archiveRefreshTip"
                                    :disabled="!activeArchiveId || repair.repairing.value"
                                    @click.stop="handleRefreshActiveArchive"
                                    @dblclick.stop>
                                    <i class="el-icon" aria-hidden="true">
                                        <WorkbenchIcon name="refresh" />
                                    </i>
                                </button>
                            </span>
                            <span class="archive-header-action-wrap" :title="settingsTxt.confirmDeleteArchiveTitle">
                                <button
                                    class="archive-header-action danger"
                                    type="button"
                                    :aria-label="settingsTxt.confirmDeleteArchiveTitle"
                                    :disabled="!activeArchiveId || repair.repairing.value"
                                    @click.stop="handleDeleteActiveArchive"
                                    @dblclick.stop>
                                    <i class="el-icon" aria-hidden="true">
                                        <WorkbenchIcon name="delete" />
                                    </i>
                                </button>
                            </span>
                        </div>
                        <div class="archive-list" v-if="archives.length" ref="archiveListRef" @dragover="onArchiveListDragOver" @drop="onArchiveListDrop">
                            <template v-for="(item, idx) in archives" :key="item.id">
                                <div v-if="dropIndicatorIndex === idx" class="archive-drop-indicator"></div>
                                <div
                                    class="archive-item"
                                    :draggable="dragEnabledArchiveId === item.id"
                                    @click="handleArchiveCommand(item.id)"
                                    @mousedown="onArchivePressStart(item.id, $event)"
                                    @touchstart.passive="onArchivePressStart(item.id, $event)"
                                    @dragstart="onArchiveDragStart(item, $event)"
                                    @dragenter="onArchiveDragEnter(item.id)"
                                    @dragend="onArchiveDragEnd"
                                    :class="{
                                        dragging: draggingArchiveId === item.id,
                                        'drag-over': dragOverArchiveId === item.id,
                                        'drag-ready': dragEnabledArchiveId === item.id,
                                        'is-active': activeArchiveId === item.id,
                                    }">
                                    <span class="archive-name" :title="item.name">
                                        {{ archiveSidebarWidth <= calculateArchiveMinWidth() ? getCollapsedArchiveName(item.name) : item.name }}
                                    </span>
                                </div>
                            </template>
                            <div v-if="dropIndicatorIndex === archives.length" class="archive-drop-indicator"></div>
                        </div>
                    </div>
                    <!-- 分割线 -->
                    <div class="archive-resizer" @mousedown="startArchiveResize" @touchstart.passive="startArchiveResize"></div>
</template>

<script setup lang="ts">
import WorkbenchIcon from './WorkbenchIcon.vue';
import { useWorkbenchContext } from './context';

const {
    settingsTxt,
    repair,
    editorsInitialized,
    archives,
    activeArchiveId,
    draggingArchiveId,
    dragOverArchiveId,
    dragEnabledArchiveId,
    dropIndicatorIndex,
    archiveListRef,
    archiveSidebarWidth,
    isArchiveResizing,
    walkthrough,
    calculateArchiveMinWidth,
    getArchiveHeaderGap,
    getCollapsedArchiveName,
    handleRenameActiveArchive,
    handleRefreshActiveArchive,
    handleDeleteActiveArchive,
    startArchiveResize,
    handleArchiveCommand,
    onArchivePressStart,
    onArchiveDragStart,
    onArchiveDragEnter,
    onArchiveDragEnd,
    onArchiveListDragOver,
    onArchiveListDrop,
} = useWorkbenchContext();
</script>

<style scoped src="./styles/archive.css"></style>
