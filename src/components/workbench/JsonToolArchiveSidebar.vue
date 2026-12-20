<template>
    <div
        class="archive-sidebar"
        :inert="!editorsInitialized"
        :class="{
            collapsed: archiveSidebarWidth <= calculateArchiveMinWidth(),
            resizing: isArchiveResizing,
            'archive-dragging': !!draggingArchiveId,
        }"
        :style="{ width: archiveSidebarWidth + 'px' }">
        <div class="archive-sidebar-header">
            <button
                class="archive-header-action archive-new-tab-btn"
                type="button"
                :title="settingsTxt.archiveNewTabTitle"
                :aria-label="settingsTxt.archiveNewTabTitle"
                :disabled="archives.length >= MAX_ARCHIVE_COUNT || repair.repairing.value"
                @click.stop="handleCreateArchiveTab"
                @dblclick.stop>
                <i class="el-icon" aria-hidden="true">
                    <WorkbenchIcon name="plus"></WorkbenchIcon>
                </i>
                <span>{{ settingsTxt.archiveNewTab }}</span>
            </button>
        </div>
        <div class="archive-list" ref="archiveListRef" @dragover="onArchiveListDragOver" @drop="onArchiveListDrop">
            <template v-for="(item, idx) in archives" :key="item.id">
                <div v-if="dropIndicatorIndex === idx" class="archive-drop-indicator"></div>
                <div
                    class="archive-item"
                    :draggable="dragEnabledArchiveId === item.id"
                    @click="handleArchiveCommand(item.id)"
                    @dblclick.stop="handleRenameArchive(item)"
                    @contextmenu.prevent.stop="openContextMenu(item, $event)"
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
                        {{ item.name || '##' }}
                    </span>
                    <button
                        type="button"
                        class="archive-item-delete"
                        :aria-label="archives.length <= 1 ? settingsTxt.archiveCannotDeleteLast : settingsTxt.archiveCloseTab(item.name || '##')"
                        :title="archives.length <= 1 ? settingsTxt.archiveCannotDeleteLast : settingsTxt.archiveCloseTab(item.name || '##')"
                        :disabled="archives.length <= 1 || repair.repairing.value"
                        @mousedown.stop
                        @touchstart.stop
                        @click.stop="handleDeleteArchive(item)"
                        @dblclick.stop>
                        <i class="el-icon" aria-hidden="true">
                            <WorkbenchIcon name="delete"></WorkbenchIcon>
                        </i>
                    </button>
                </div>
            </template>
            <div v-if="dropIndicatorIndex === archives.length" class="archive-drop-indicator"></div>
        </div>
        <div
            v-if="tabStorageUsage.isHighWatermark"
            class="archive-storage-warning"
            role="status"
            :title="settingsTxt.archiveStorageHighWatermarkTitle(tabStorageUsage.usedLabel)">
            {{ settingsTxt.archiveStorageHighWatermark(tabStorageUsage.usedLabel) }}
        </div>
        <Teleport :to="themeOverlayTarget || 'body'">
            <div
                v-if="contextMenuArchive"
                ref="contextMenuRef"
                class="el-popper is-light is-pure el-dropdown__popper archive-context-menu"
                :style="{ left: `${contextMenuPos.x}px`, top: `${contextMenuPos.y}px` }"
                @contextmenu.prevent
                @keydown.esc.stop="closeContextMenu">
                <ul class="el-dropdown-menu" role="menu">
                    <li>
                        <button type="button" role="menuitem" class="el-dropdown-menu__item" @click="runContextAction('rename')">
                            <i class="el-icon archive-context-menu-item-icon" aria-hidden="true">
                                <WorkbenchIcon name="edit"></WorkbenchIcon>
                            </i>
                            <span>{{ settingsTxt.archiveMenuRename }}</span>
                        </button>
                    </li>
                    <li>
                        <button
                            type="button"
                            role="menuitem"
                            class="el-dropdown-menu__item"
                            :class="{ 'is-disabled': archives.length >= MAX_ARCHIVE_COUNT || repair.repairing.value }"
                            :disabled="archives.length >= MAX_ARCHIVE_COUNT || repair.repairing.value"
                            @click="runContextAction('duplicate')">
                            <i class="el-icon archive-context-menu-item-icon" aria-hidden="true">
                                <WorkbenchIcon name="copy-document"></WorkbenchIcon>
                            </i>
                            <span>{{ settingsTxt.archiveMenuDuplicate }}</span>
                        </button>
                    </li>
                    <li>
                        <button
                            type="button"
                            role="menuitem"
                            class="el-dropdown-menu__item is-danger"
                            :class="{ 'is-disabled': archives.length <= 1 || repair.repairing.value }"
                            :disabled="archives.length <= 1 || repair.repairing.value"
                            @click="runContextAction('delete')">
                            <i class="el-icon archive-context-menu-item-icon" aria-hidden="true">
                                <WorkbenchIcon name="delete"></WorkbenchIcon>
                            </i>
                            <span>{{ settingsTxt.archiveMenuDelete }}</span>
                        </button>
                    </li>
                </ul>
            </div>
        </Teleport>
    </div>
    <!-- 分割线 -->
    <div class="archive-resizer" @mousedown="startArchiveResize" @touchstart.passive="startArchiveResize"></div>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue';

import { MAX_ARCHIVE_COUNT, type JsonArchive } from '../../composables/useJsonArchives';
import { useJsonToolOverlayTarget } from '../../themes/overlayTarget';

import WorkbenchIcon from './WorkbenchIcon.vue';
import { useWorkbenchContext } from './context';

const themeOverlayTarget = useJsonToolOverlayTarget();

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
    tabStorageUsage,
    calculateArchiveMinWidth,
    handleCreateArchiveTab,
    handleRenameArchive,
    handleDuplicateArchive,
    handleDeleteArchive,
    startArchiveResize,
    handleArchiveCommand,
    onArchivePressStart,
    onArchiveDragStart,
    onArchiveDragEnter,
    onArchiveDragEnd,
    onArchiveListDragOver,
    onArchiveListDrop,
} = useWorkbenchContext();

const contextMenuArchive = ref<JsonArchive | null>(null);
const contextMenuRef = ref<HTMLElement | null>(null);
const contextMenuPos = reactive({ x: 0, y: 0 });
let menuListenersAttached = false;

const detachMenuListeners = () => {
    if (!menuListenersAttached || typeof window === 'undefined') return;
    menuListenersAttached = false;
    window.removeEventListener('pointerdown', handleWindowPointerDown, true);
    window.removeEventListener('keydown', handleWindowKeydown, true);
    window.removeEventListener('scroll', closeContextMenu, true);
    window.removeEventListener('resize', closeContextMenu);
    window.removeEventListener('blur', closeContextMenu);
};

const closeContextMenu = () => {
    contextMenuArchive.value = null;
    detachMenuListeners();
};

const handleWindowPointerDown = (event: PointerEvent) => {
    const target = event.target;
    if (target instanceof Node && contextMenuRef.value?.contains(target)) return;
    closeContextMenu();
};

const handleWindowKeydown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') closeContextMenu();
};

const attachMenuListeners = () => {
    if (menuListenersAttached || typeof window === 'undefined') return;
    menuListenersAttached = true;
    window.addEventListener('pointerdown', handleWindowPointerDown, true);
    window.addEventListener('keydown', handleWindowKeydown, true);
    window.addEventListener('scroll', closeContextMenu, true);
    window.addEventListener('resize', closeContextMenu);
    window.addEventListener('blur', closeContextMenu);
};

const openContextMenu = async (item: JsonArchive, event: MouseEvent) => {
    if (repair.repairing.value) return;
    dragEnabledArchiveId.value = null;
    contextMenuArchive.value = item;
    contextMenuPos.x = event.clientX;
    contextMenuPos.y = event.clientY;
    attachMenuListeners();
    await nextTick();
    const menuEl = contextMenuRef.value;
    if (!menuEl || typeof window === 'undefined') return;
    const rect = menuEl.getBoundingClientRect();
    const margin = 8;
    contextMenuPos.x = Math.max(margin, Math.min(event.clientX, window.innerWidth - rect.width - margin));
    contextMenuPos.y = Math.max(margin, Math.min(event.clientY, window.innerHeight - rect.height - margin));
};

const runContextAction = (action: 'rename' | 'duplicate' | 'delete') => {
    const target = contextMenuArchive.value;
    closeContextMenu();
    if (!target) return;
    if (action === 'rename') handleRenameArchive(target);
    else if (action === 'duplicate') handleDuplicateArchive(target);
    else if (action === 'delete') handleDeleteArchive(target);
};

watch(() => archives.value.length, (nextLen, prevLen) => {
    if (nextLen > (prevLen ?? 0)) {
        void nextTick(() => {
            const listEl = archiveListRef.value;
            if (!listEl) return;
            const activeEl = listEl.querySelector('.archive-item.is-active') as HTMLElement | null;
            if (activeEl && typeof activeEl.scrollIntoView === 'function') {
                activeEl.scrollIntoView({ block: 'nearest' });
            }
        });
    }
});

onBeforeUnmount(() => {
    detachMenuListeners();
});
</script>

<style scoped src="./styles/archive.css"></style>
