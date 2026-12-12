import { nextTick, onBeforeUnmount, ref, watch, type ComputedRef, type Ref } from 'vue';

import { showMessageError } from '@/utils/jsonToolMessage';

import { formatFileSize } from '../utils/byteUtils';
import { getErrorMessage, getErrorName, measureTextWidth } from '../utils/common';
import type { SettingsTxt } from '../utils/i18n';
import { IDB_STORE_ARCHIVE_CONTENTS, IDB_STORE_ARCHIVES, idbGet, idbPut, idbRunReadwriteTransaction, makeArchiveContentKey } from '../utils/storage/idb';

export const MAX_ARCHIVE_COUNT = 30;

export interface JsonArchive {
    id: string;
    name: string;
    size: number;
}

interface LegacyJsonArchive extends JsonArchive {
    content?: string;
}

interface ArchiveBucketRecord {
    tabId: string;
    archives: LegacyJsonArchive[];
    updatedAt: number;
    version: number;
}

interface ArchiveContentRecord {
    key: string;
    tabId: string;
    id: string;
    content: string;
}

interface UseJsonArchivesOptions {
    tabId: Ref<string>;
    settingsTxt: ComputedRef<SettingsTxt>;
    updateEditorLayouts: (force?: boolean) => void;
}

const ARCHIVE_SIDEBAR_HORIZONTAL_PADDING = 10;
const ARCHIVE_ITEM_HORIZONTAL_PADDING = 8;
const ARCHIVE_COLLAPSED_NAME_MAX_CHARS = 5;

/**
 * 管理 JSON 存档的标签页隔离存储（元数据与正文分离）、串行持久化、选择/拖拽状态及侧边栏尺寸。
 * options 提供当前标签页、文案和布局回调；返回存档状态、原子持久化原语与侧栏交互方法。
 */
export const useJsonArchives = (options: UseJsonArchivesOptions) => {
    const archives = ref<JsonArchive[]>([]);
    const activeArchiveId = ref<string | null>(null);
    const draggingArchiveId = ref<string | null>(null);
    const dragOverArchiveId = ref<string | null>(null);
    const dragEnabledArchiveId = ref<string | null>(null);
    const dropIndicatorIndex = ref<number | null>(null);
    const archiveListRef = ref<HTMLElement | null>(null);

    const archiveSidebarWidth = ref(150);
    const isArchiveResizing = ref(false);
    let resizeState: {
        initialX: number;
        initialWidth: number;
        minWidth: number;
        maxWidth: number;
    } | null = null;
    let layoutFrame: number | null = null;
    let cachedDragMetrics: { scrollTop: number; midpoints: number[] } | null = null;
    let cancelPendingDragEnable: (() => void) | null = null;

    let disposed = false;
    let snapshotReady = false;
    let loadedTabId: string | null = null;
    let loadSequence = 0;
    let moveSequence = 0;
    let pendingWriteSeq = 0;
    let tabGeneration = 0;
    let writeQueue: Promise<unknown> = Promise.resolve();
    const pendingContentWrites = new Map<string, { content: string; seq: number }>();
    const unmigratedLegacyContents = new Map<string, string>();
    const contentMutationVersions = new Map<string, number>();
    const renameMutationVersions = new Map<string, number>();

    watch(() => options.tabId.value, () => {
        tabGeneration++;
        snapshotReady = false;
        loadedTabId = null;
        pendingContentWrites.clear();
        unmigratedLegacyContents.clear();
    }, { flush: 'sync' });

    const enqueueWrite = <T>(task: () => Promise<T>): Promise<T> => {
        const next = writeQueue.then(task, task);
        writeQueue = next.catch(() => {});
        return next;
    };

    const buildPlainBucketRecord = (tabId: string): ArchiveBucketRecord => ({
        tabId,
        archives: archives.value.map(({ id, name, size }) => ({ id, name, size })),
        updatedAt: Date.now(),
        version: 2,
    });

    const handleSaveError = (error: unknown, tabId: string, generation: number, silentOnUnavailable: boolean = false): void => {
        const errorName = getErrorName(error);
        if (disposed || generation !== tabGeneration || tabId !== options.tabId.value || errorName === 'AbortError') return;
        if (errorName === 'IndexedDbUnavailableError') {
            if (!silentOnUnavailable) showMessageError(options.settingsTxt.value.msgArchiveSaveFail(options.settingsTxt.value.msgArchiveStorageError));
            return;
        }
        showMessageError(
            options.settingsTxt.value.msgArchiveSaveFail(
                getErrorMessage(error, options.settingsTxt.value.msgArchiveStorageError),
            ),
        );
    };

    /** 从当前标签页的 IndexedDB 存储桶读取存档元数据；兼容将旧版含正文记录原地迁移到 archiveContents。 */
    const loadArchives = async (onlyIfMissing: boolean = false): Promise<void> => {
        const tabId = options.tabId.value;
        if (onlyIfMissing && snapshotReady && loadedTabId === tabId) return;
        if (typeof window === 'undefined' || disposed) return;
        const generation = tabGeneration;
        const sequence = ++loadSequence;
        const isCurrent = () => !disposed && generation === tabGeneration && tabId === options.tabId.value && sequence === loadSequence;
        try {
            const record = await idbGet<ArchiveBucketRecord>(IDB_STORE_ARCHIVES, tabId);
            if (!isCurrent()) return;
            const rawArchives = Array.isArray(record?.archives) ? record.archives : [];
            const metaList: JsonArchive[] = rawArchives.map(({ id, name, size }) => ({ id, name, size }));
            const legacyItems = rawArchives.filter((item): item is LegacyJsonArchive & { content: string } => typeof item?.content === 'string');

            unmigratedLegacyContents.clear();
            if (legacyItems.length > 0) {
                const migratedBucket: ArchiveBucketRecord = {
                    tabId,
                    archives: metaList.map(({ id, name, size }) => ({ id, name, size })),
                    updatedAt: Date.now(),
                    version: 2,
                };
                const migrated = await enqueueWrite(async () => {
                    if (!isCurrent()) return false;
                    try {
                        await idbRunReadwriteTransaction([IDB_STORE_ARCHIVES, IDB_STORE_ARCHIVE_CONTENTS], (tx) => {
                            const contentStore = tx.objectStore(IDB_STORE_ARCHIVE_CONTENTS);
                            for (const item of legacyItems) {
                                contentStore.put({ key: makeArchiveContentKey(tabId, item.id), tabId, id: item.id, content: item.content } satisfies ArchiveContentRecord);
                            }
                            tx.objectStore(IDB_STORE_ARCHIVES).put(migratedBucket);
                        });
                        return true;
                    } catch {
                        return false;
                    }
                });
                if (!isCurrent()) return;
                if (!migrated) {
                    for (const item of legacyItems) {
                        unmigratedLegacyContents.set(makeArchiveContentKey(tabId, item.id), item.content);
                    }
                }
            }

            archives.value = metaList;
            snapshotReady = true;
            loadedTabId = tabId;
        } catch (error) {
            const errorName = getErrorName(error);
            if (!isCurrent() || errorName === 'AbortError') return;
            archives.value = [];
            if (errorName === 'IndexedDbUnavailableError') {
                snapshotReady = true;
                loadedTabId = tabId;
                return;
            }
            showMessageError(
                options.settingsTxt.value.msgArchiveLoadFail(
                    getErrorMessage(error, String(error)),
                ),
            );
        }
    };

    /** 把当前存档元数据桶串行写入 IndexedDB；成功返回 true，失败提示用户并返回 false。 */
    const saveArchives = async (onlyIfLoaded: boolean = false): Promise<boolean> => {
        const tabId = options.tabId.value;
        if (onlyIfLoaded && (!snapshotReady || loadedTabId !== tabId)) return false;
        if (typeof window === 'undefined') return true;
        if (disposed) return false;
        snapshotReady = true;
        loadedTabId = tabId;
        ++loadSequence; // An earlier read must not overwrite a user edit or a restored snapshot.
        const generation = tabGeneration;
        return enqueueWrite(async () => {
            if (disposed || generation !== tabGeneration || tabId !== options.tabId.value) return false;
            try {
                await idbPut(IDB_STORE_ARCHIVES, buildPlainBucketRecord(tabId));
                return true;
            } catch (error) {
                handleSaveError(error, tabId, generation, onlyIfLoaded);
                return false;
            }
        });
    };

    /** 新建存档：乐观插入元数据并将正文原子写入 archiveContents，失败时精确回滚本项。 */
    const createArchive = async (archive: JsonArchive, content: string): Promise<boolean> => {
        if (disposed) return false;
        const list = archives.value;
        list.unshift(archive);
        activeArchiveId.value = archive.id;
        if (typeof window === 'undefined') return true;

        const tabId = options.tabId.value;
        const generation = tabGeneration;
        const key = makeArchiveContentKey(tabId, archive.id);
        const seq = ++pendingWriteSeq;
        pendingContentWrites.set(key, { content, seq });
        snapshotReady = true;
        loadedTabId = tabId;
        ++loadSequence;

        return enqueueWrite(async () => {
            try {
                if (disposed || generation !== tabGeneration || tabId !== options.tabId.value || archives.value !== list) return false;
                await idbRunReadwriteTransaction([IDB_STORE_ARCHIVES, IDB_STORE_ARCHIVE_CONTENTS], (tx) => {
                    tx.objectStore(IDB_STORE_ARCHIVE_CONTENTS).put({ key, tabId, id: archive.id, content } satisfies ArchiveContentRecord);
                    tx.objectStore(IDB_STORE_ARCHIVES).put(buildPlainBucketRecord(tabId));
                });
                return true;
            } catch (error) {
                if (!disposed && generation === tabGeneration && tabId === options.tabId.value && archives.value === list) {
                    const failedIndex = list.indexOf(archive);
                    if (failedIndex >= 0) list.splice(failedIndex, 1);
                    if (activeArchiveId.value === archive.id) activeArchiveId.value = null;
                }
                handleSaveError(error, tabId, generation);
                return false;
            } finally {
                content = '';
                if (pendingContentWrites.get(key)?.seq === seq) pendingContentWrites.delete(key);
            }
        });
    };

    /** 更新已有存档正文与大小；带版本防并发覆盖与队列内回滚保护。 */
    const updateArchiveContent = async (archiveId: string, content: string, size: number): Promise<boolean> => {
        if (disposed) return false;
        const list = archives.value;
        const item = list.find((archive) => archive.id === archiveId);
        if (!item) return false;

        const oldSize = item.size;
        item.size = size;
        if (typeof window === 'undefined') return true;

        const tabId = options.tabId.value;
        const generation = tabGeneration;
        const key = makeArchiveContentKey(tabId, archiveId);
        const version = (contentMutationVersions.get(archiveId) ?? 0) + 1;
        contentMutationVersions.set(archiveId, version);
        const seq = ++pendingWriteSeq;
        pendingContentWrites.set(key, { content, seq });
        snapshotReady = true;
        loadedTabId = tabId;
        ++loadSequence;

        return enqueueWrite(async () => {
            try {
                if (disposed || generation !== tabGeneration || tabId !== options.tabId.value || archives.value !== list) return false;
                if (!list.includes(item)) return false;
                await idbRunReadwriteTransaction([IDB_STORE_ARCHIVES, IDB_STORE_ARCHIVE_CONTENTS], (tx) => {
                    tx.objectStore(IDB_STORE_ARCHIVE_CONTENTS).put({ key, tabId, id: archiveId, content } satisfies ArchiveContentRecord);
                    tx.objectStore(IDB_STORE_ARCHIVES).put(buildPlainBucketRecord(tabId));
                });
                unmigratedLegacyContents.delete(key);
                return true;
            } catch (error) {
                if (!disposed && generation === tabGeneration && tabId === options.tabId.value && archives.value === list
                    && contentMutationVersions.get(archiveId) === version && list.includes(item)) {
                    item.size = oldSize;
                }
                handleSaveError(error, tabId, generation);
                return false;
            } finally {
                content = '';
                if (pendingContentWrites.get(key)?.seq === seq) pendingContentWrites.delete(key);
            }
        });
    };

    /** 重命名存档：仅写轻量元数据桶（零正文读写），失败按版本回滚名称。 */
    const renameArchive = async (archiveId: string, name: string): Promise<boolean> => {
        if (disposed) return false;
        const list = archives.value;
        const item = list.find((archive) => archive.id === archiveId);
        if (!item) return false;

        const oldName = item.name;
        item.name = name;
        if (typeof window === 'undefined') return true;

        const tabId = options.tabId.value;
        const generation = tabGeneration;
        const version = (renameMutationVersions.get(archiveId) ?? 0) + 1;
        renameMutationVersions.set(archiveId, version);
        snapshotReady = true;
        loadedTabId = tabId;
        ++loadSequence;

        return enqueueWrite(async () => {
            try {
                if (disposed || generation !== tabGeneration || tabId !== options.tabId.value || archives.value !== list) return false;
                if (!list.includes(item)) return false;
                await idbPut(IDB_STORE_ARCHIVES, buildPlainBucketRecord(tabId));
                return true;
            } catch (error) {
                if (!disposed && generation === tabGeneration && tabId === options.tabId.value && archives.value === list
                    && renameMutationVersions.get(archiveId) === version && list.includes(item)) {
                    item.name = oldName;
                }
                handleSaveError(error, tabId, generation);
                return false;
            }
        });
    };

    /** 删除存档：单事务删除正文与更新元数据桶，失败按相邻项相对位置安全回插。 */
    const deleteArchive = async (archiveId: string): Promise<boolean> => {
        if (disposed) return false;
        const list = archives.value;
        const index = list.findIndex((archive) => archive.id === archiveId);
        if (index === -1) return false;

        const previous = list[index - 1];
        const next = list[index + 1];
        const [deletedArchive] = list.splice(index, 1);
        const tabId = options.tabId.value;
        const key = makeArchiveContentKey(tabId, archiveId);
        unmigratedLegacyContents.delete(key);
        if (typeof window === 'undefined') {
            if (activeArchiveId.value === archiveId) activeArchiveId.value = null;
            return true;
        }

        const generation = tabGeneration;
        snapshotReady = true;
        loadedTabId = tabId;
        ++loadSequence;

        return enqueueWrite(async () => {
            try {
                if (disposed || generation !== tabGeneration || tabId !== options.tabId.value || archives.value !== list) return false;
                await idbRunReadwriteTransaction([IDB_STORE_ARCHIVES, IDB_STORE_ARCHIVE_CONTENTS], (tx) => {
                    tx.objectStore(IDB_STORE_ARCHIVE_CONTENTS).delete(key);
                    tx.objectStore(IDB_STORE_ARCHIVES).put(buildPlainBucketRecord(tabId));
                });
                if (activeArchiveId.value === archiveId) activeArchiveId.value = null;
                return true;
            } catch (error) {
                if (!disposed && generation === tabGeneration && tabId === options.tabId.value && archives.value === list
                    && !list.some((archive) => archive.id === archiveId)) {
                    const nextIndex = next ? list.indexOf(next) : -1;
                    const previousIndex = previous ? list.indexOf(previous) : -1;
                    const restoreIndex = nextIndex >= 0 ? nextIndex : previousIndex >= 0 ? previousIndex + 1 : Math.min(index, list.length);
                    list.splice(restoreIndex, 0, deletedArchive);
                }
                handleSaveError(error, tabId, generation);
                return false;
            }
        });
    };

    /** 按需读取单条存档正文（优先命中在途写入或未迁移缓存，否则按复合键读取 IDB）。 */
    const readArchiveContent = async (archiveId: string): Promise<string | null> => {
        if (disposed) return null;
        const tabId = options.tabId.value;
        const generation = tabGeneration;
        const key = makeArchiveContentKey(tabId, archiveId);
        const pending = pendingContentWrites.get(key);
        if (pending !== undefined) return pending.content;
        const unmigrated = unmigratedLegacyContents.get(key);
        if (unmigrated !== undefined) return unmigrated;
        if (typeof window === 'undefined') return null;

        try {
            const record = await idbGet<ArchiveContentRecord>(IDB_STORE_ARCHIVE_CONTENTS, key);
            if (disposed || generation !== tabGeneration || tabId !== options.tabId.value) return null;
            return typeof record?.content === 'string' ? record.content : null;
        } catch (error) {
            if (getErrorName(error) === 'AbortError' || disposed || generation !== tabGeneration || tabId !== options.tabId.value) {
                return null;
            }
            throw error;
        }
    };

    /** 返回用于提示的存档总占用文案；无输入参数。 */
    const getArchivesTotalSizeInfo = (): string => {
        const totalSize = archives.value.reduce((sum, archive) => sum + archive.size, 0);
        return options.settingsTxt.value.archiveUsedSize(formatFileSize(totalSize));
    };

    /** 计算侧边栏允许的最小宽度；无输入参数，返回像素值。 */
    const calculateArchiveMinWidth = (): number => 84;

    /** 根据最长存档名估算侧栏最大宽度，并预留头部操作空间。 */
    const calculateArchiveMaxWidth = (): number => {
        if (archives.value.length === 0) return 100;
        const itemMargin = 4;
        let maxWidth = 0;
        for (const item of archives.value) {
            const totalWidth =
                ARCHIVE_SIDEBAR_HORIZONTAL_PADDING +
                ARCHIVE_ITEM_HORIZONTAL_PADDING +
                measureTextWidth(item.name || '') +
                itemMargin;
            maxWidth = Math.max(maxWidth, totalWidth);
        }
        return Math.ceil(maxWidth) + 8;
    };

    /** 计算侧栏头部按钮间距；无输入参数，返回像素值。 */
    const getArchiveHeaderGap = (): number => {
        const extraWidth = Math.max(0, archiveSidebarWidth.value - calculateArchiveMinWidth());
        return Math.min(12, Number((extraWidth * 0.3).toFixed(1)));
    };

    /** 根据当前侧栏宽度生成存档名缩略文本。 */
    const getCollapsedArchiveName = (name: string): string => {
        if (!name) return '##';
        const availableWidth = Math.max(
            16,
            archiveSidebarWidth.value -
                ARCHIVE_SIDEBAR_HORIZONTAL_PADDING -
                ARCHIVE_ITEM_HORIZONTAL_PADDING -
                2,
        );
        let display = '';
        let visibleChars = 0;
        for (const char of Array.from(name)) {
            const next = display + char;
            if (measureTextWidth(next) > availableWidth) break;
            display = next;
            visibleChars++;
            if (visibleChars >= ARCHIVE_COLLAPSED_NAME_MAX_CHARS) break;
        }
        return display || Array.from(name)[0] || '##';
    };

    const initializeSidebarWidth = () => {
        archiveSidebarWidth.value = archives.value.length === 0 ? 100 : calculateArchiveMinWidth();
    };

    watch(
        () => archives.value.length,
        (newLength, oldLength) => {
            if (newLength <= 0) return;
            if (!oldLength) {
                initializeSidebarWidth();
                return;
            }
            const minWidth = calculateArchiveMinWidth();
            const currentMax = Math.max(calculateArchiveMaxWidth(), minWidth);
            if (archiveSidebarWidth.value < minWidth) initializeSidebarWidth();
            if (archiveSidebarWidth.value > currentMax) archiveSidebarWidth.value = currentMax;
        },
        { immediate: true },
    );

    watch(
        () => archives.value.map((archive) => `${archive.id}:${archive.name}`).join('\n'),
        () => {
            if (activeArchiveId.value && !archives.value.some((item) => item.id === activeArchiveId.value)) {
                activeArchiveId.value = null;
            }
            if (archives.value.length === 0) return;
            const currentMax = Math.max(calculateArchiveMaxWidth(), calculateArchiveMinWidth());
            if (archiveSidebarWidth.value > currentMax) archiveSidebarWidth.value = currentMax;
        },
    );

    const handleArchiveResizeMove = (event: MouseEvent | TouchEvent) => {
        if (!isArchiveResizing.value || !resizeState) return;
        if ('touches' in event && !event.touches.length) return;
        const clientX = 'touches' in event ? event.touches[0].clientX : event.clientX;
        const newWidth = resizeState.initialWidth + clientX - resizeState.initialX;
        archiveSidebarWidth.value = Math.max(resizeState.minWidth, Math.min(newWidth, resizeState.maxWidth));
        if (layoutFrame === null && typeof requestAnimationFrame === 'function') {
            layoutFrame = requestAnimationFrame(() => {
                layoutFrame = null;
                options.updateEditorLayouts(true);
            });
        }
    };

    /** 停止侧边栏宽度拖动并清理全局监听；无输入参数，也不返回结果。 */
    const stopArchiveResize = () => {
        if (!isArchiveResizing.value) return;
        isArchiveResizing.value = false;
        document.body.style.userSelect = '';
        document.body.style.cursor = '';
        resizeState = null;

        if (layoutFrame !== null && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(layoutFrame);
            layoutFrame = null;
        }
        nextTick(() => options.updateEditorLayouts(true));
        document.removeEventListener('mousemove', handleArchiveResizeMove);
        document.removeEventListener('mouseup', stopArchiveResize);
        document.removeEventListener('touchmove', handleArchiveResizeMove);
        document.removeEventListener('touchend', stopArchiveResize);
        document.removeEventListener('touchcancel', stopArchiveResize);
        if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('blur', stopArchiveResize);
        }
    };

    /** 开始拖动存档侧边栏；设置上下界安全边界并绑定临时全局监听。 */
    const startArchiveResize = (event: MouseEvent | TouchEvent) => {
        if ('touches' in event && !event.touches.length) return;
        if (!('touches' in event)) event.preventDefault();
        event.stopPropagation();
        isArchiveResizing.value = true;
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'col-resize';

        const clientX = 'touches' in event ? event.touches[0].clientX : event.clientX;
        const minWidth = calculateArchiveMinWidth();
        resizeState = {
            initialX: clientX,
            initialWidth: archiveSidebarWidth.value,
            minWidth,
            maxWidth: Math.max(calculateArchiveMaxWidth(), minWidth),
        };
        document.addEventListener('mousemove', handleArchiveResizeMove);
        document.addEventListener('mouseup', stopArchiveResize);
        document.addEventListener('touchmove', handleArchiveResizeMove);
        document.addEventListener('touchend', stopArchiveResize);
        document.addEventListener('touchcancel', stopArchiveResize);
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            window.addEventListener('blur', stopArchiveResize);
        }
    };

    const clearPendingDragEnable = () => {
        if (cancelPendingDragEnable) {
            cancelPendingDragEnable();
            cancelPendingDragEnable = null;
        }
    };

    /** 允许指定存档从按下动作进入可拖动状态，并在未触发拖拽就松手时自动复位。 */
    const onArchivePressStart = (id: string, event: MouseEvent | TouchEvent) => {
        if ('button' in event && event.button !== 0) return;
        clearPendingDragEnable();
        dragEnabledArchiveId.value = id;
        if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
        const handlePressRelease = () => {
            clearPendingDragEnable();
            if (!draggingArchiveId.value && dragEnabledArchiveId.value === id) {
                dragEnabledArchiveId.value = null;
            }
        };
        window.addEventListener('mouseup', handlePressRelease, { once: true });
        window.addEventListener('touchend', handlePressRelease, { once: true });
        window.addEventListener('touchcancel', handlePressRelease, { once: true });
        cancelPendingDragEnable = () => {
            window.removeEventListener('mouseup', handlePressRelease);
            window.removeEventListener('touchend', handlePressRelease);
            window.removeEventListener('touchcancel', handlePressRelease);
        };
    };

    const resetArchiveDragState = () => {
        clearPendingDragEnable();
        cachedDragMetrics = null;
        draggingArchiveId.value = null;
        dragOverArchiveId.value = null;
        dragEnabledArchiveId.value = null;
        dropIndicatorIndex.value = null;
    };

    const captureDragMetrics = () => {
        const listElement = archiveListRef.value;
        if (!listElement || typeof listElement.querySelectorAll !== 'function') {
            cachedDragMetrics = null;
            return;
        }
        const items = Array.from(listElement.querySelectorAll<HTMLElement>('.archive-item'));
        const scrollTop = listElement.scrollTop || 0;
        cachedDragMetrics = {
            scrollTop,
            midpoints: items.map((el) => {
                const rect = el.getBoundingClientRect();
                return rect.top + rect.height / 2 + scrollTop;
            }),
        };
    };

    /** 启动存档排序拖拽；item 是源存档，event 用于写入拖拽效果并预采样项几何中点。 */
    const onArchiveDragStart = (item: JsonArchive, event: DragEvent) => {
        if (dragEnabledArchiveId.value !== item.id) {
            event.preventDefault();
            return;
        }
        clearPendingDragEnable();
        draggingArchiveId.value = item.id;
        dragOverArchiveId.value = null;
        event.dataTransfer?.setData('text/plain', item.id);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
        captureDragMetrics();
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'grabbing';
    };

    /** 标记当前进入的目标存档；targetId 是目标 ID。 */
    const onArchiveDragEnter = (targetId: string) => {
        if (!draggingArchiveId.value || draggingArchiveId.value === targetId) return;
        dragOverArchiveId.value = targetId;
    };

    const computeDropIndex = (clientY: number): number => {
        const listElement = archiveListRef.value;
        if (!listElement) return archives.value.length;
        if (cachedDragMetrics) {
            const scrollTop = listElement.scrollTop || 0;
            const { midpoints } = cachedDragMetrics;
            for (let index = 0; index < midpoints.length; index++) {
                if (clientY < midpoints[index] - scrollTop) return index;
            }
            return midpoints.length;
        }
        if (typeof listElement.querySelectorAll !== 'function') return archives.value.length;
        const items = Array.from(listElement.querySelectorAll<HTMLElement>('.archive-item'));
        if (!items.length) return 0;
        for (let index = 0; index < items.length; index++) {
            const rect = items[index].getBoundingClientRect();
            if (clientY < rect.top + rect.height / 2) return index;
        }
        return items.length;
    };

    /** 列表容器统一处理拖拽移动与插入指示线计算（免去全量 DOM 重排）。 */
    const onArchiveListDragOver = (event: DragEvent) => {
        if (!draggingArchiveId.value) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        dropIndicatorIndex.value = computeDropIndex(event.clientY);
    };

    /** 移动存档并串行持久化；保存失败时按相邻项位置回滚到原顺序。 */
    const moveArchive = async (sourceId: string, targetIndex: number) => {
        const list = archives.value;
        const sourceIndex = list.findIndex((archive) => archive.id === sourceId);
        if (sourceIndex === -1 || targetIndex < 0) return;

        let insertIndex = sourceIndex < targetIndex ? targetIndex - 1 : targetIndex;
        insertIndex = Math.max(0, Math.min(insertIndex, list.length - 1));
        if (insertIndex === sourceIndex) return;

        const tabId = options.tabId.value;
        const generation = tabGeneration;
        const sequence = ++moveSequence;
        const previous = list[sourceIndex - 1];
        const next = list[sourceIndex + 1];
        const [moved] = list.splice(sourceIndex, 1);
        list.splice(insertIndex, 0, moved);

        if (!(await saveArchives())) {
            if (disposed || sequence !== moveSequence || generation !== tabGeneration || tabId !== options.tabId.value || archives.value !== list) return;
            const currentIndex = list.indexOf(moved);
            if (currentIndex < 0) return;
            list.splice(currentIndex, 1);
            const nextIndex = next ? list.indexOf(next) : -1;
            const previousIndex = previous ? list.indexOf(previous) : -1;
            const restoreIndex = nextIndex >= 0 ? nextIndex : previousIndex >= 0 ? previousIndex + 1 : Math.min(sourceIndex, list.length);
            list.splice(restoreIndex, 0, moved);
        }
    };

    /** 在存档列表容器统一完成拖放：先复位拖拽态并阻断无效同位落盘，再异步提交排序。 */
    const onArchiveListDrop = async (event: DragEvent) => {
        const sourceId = draggingArchiveId.value;
        if (!sourceId) {
            resetArchiveDragState();
            return;
        }
        event.preventDefault();
        const targetIndex = dropIndicatorIndex.value ?? computeDropIndex(event.clientY);
        resetArchiveDragState();
        await moveArchive(sourceId, targetIndex);
    };

    /** 结束存档拖拽并恢复页面选择与鼠标样式；无输入参数。 */
    const onArchiveDragEnd = () => {
        resetArchiveDragState();
        document.body.style.userSelect = '';
        document.body.style.cursor = '';
    };

    onBeforeUnmount(() => {
        disposed = true;
        stopArchiveResize();
        onArchiveDragEnd();
    });

    return {
        archives,
        activeArchiveId,
        draggingArchiveId,
        dragOverArchiveId,
        dragEnabledArchiveId,
        dropIndicatorIndex,
        archiveListRef,
        archiveSidebarWidth,
        isArchiveResizing,
        loadArchives,
        saveArchives,
        createArchive,
        updateArchiveContent,
        renameArchive,
        deleteArchive,
        readArchiveContent,
        getArchivesTotalSizeInfo,
        calculateArchiveMinWidth,
        getArchiveHeaderGap,
        getCollapsedArchiveName,
        startArchiveResize,
        onArchivePressStart,
        onArchiveDragStart,
        onArchiveDragEnter,
        onArchiveListDragOver,
        onArchiveListDrop,
        onArchiveDragEnd,
    };
};
