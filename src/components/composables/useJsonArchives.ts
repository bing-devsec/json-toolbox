import { computed, nextTick, onBeforeUnmount, ref, watch, type ComputedRef, type Ref } from 'vue';

import { showMessageError } from '@/utils/jsonToolMessage';

import { formatFileSize } from '../utils/byteUtils';
import { getErrorMessage, getErrorName, measureTextWidth } from '../utils/common';
import type { SettingsTxt } from '../utils/i18n';
import { createPersistedTabLimitError, hasReachedPersistedTabLimit, IDB_STORE_ARCHIVE_CONTENTS, IDB_STORE_ARCHIVES, idbDelete, idbGet, idbPut, idbRunReadwriteTransaction, makeArchiveContentKey, MAX_PERSISTED_TAB_COUNT, PERSISTED_TAB_LIMIT_ERROR_NAME } from '../utils/storage/idb';

export const MAX_ARCHIVE_COUNT = 30;
export const DEFAULT_ARCHIVE_NAME = '1';
export const ARCHIVE_SIDEBAR_COLLAPSED_STORAGE_KEY = 'json-tool:archive-sidebar-collapsed';

let fallbackArchiveIdSeq = 0;
export const createArchiveId = (): string => {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    return `${Date.now()}-${++fallbackArchiveIdSeq}`;
};

export interface JsonArchive {
    id: string;
    name: string;
    size: number;
}

interface ArchiveBucketRecord {
    tabId: string;
    archives: JsonArchive[];
    activeArchiveId?: string;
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
    onPersistenceChange?: (hasData: boolean) => void;
}

const ARCHIVE_SIDEBAR_HORIZONTAL_PADDING = 10;
const ARCHIVE_ITEM_HORIZONTAL_PADDING = 12;
const ARCHIVE_ITEM_ACTION_RESERVE = 24;
const ARCHIVE_MAX_WIDTH_EXTRA_BUFFER = 4;

const createDefaultArchive = (): JsonArchive => ({
    id: createArchiveId(),
    name: DEFAULT_ARCHIVE_NAME,
    size: 0,
});

const readArchiveSidebarCollapsed = (): boolean => {
    if (typeof window === 'undefined' || typeof window.sessionStorage === 'undefined') return false;
    try {
        return window.sessionStorage.getItem(ARCHIVE_SIDEBAR_COLLAPSED_STORAGE_KEY) === '1';
    } catch {
        return false;
    }
};

const writeArchiveSidebarCollapsed = (collapsed: boolean): void => {
    if (typeof window === 'undefined' || typeof window.sessionStorage === 'undefined') return;
    try {
        if (collapsed) {
            window.sessionStorage.setItem(ARCHIVE_SIDEBAR_COLLAPSED_STORAGE_KEY, '1');
        } else if (typeof window.sessionStorage.removeItem === 'function') {
            window.sessionStorage.removeItem(ARCHIVE_SIDEBAR_COLLAPSED_STORAGE_KEY);
        } else {
            window.sessionStorage.setItem(ARCHIVE_SIDEBAR_COLLAPSED_STORAGE_KEY, '0');
        }
    } catch {
        // 隐私模式等场景忽略 sessionStorage 写异常
    }
};

/**
 * 管理 JSON 标签页（原存档）的页内隔离存储（元数据与正文分离）、串行持久化、选择/拖拽状态及侧边栏尺寸。
 * options 提供当前标签页、文案和布局回调；返回状态、原子持久化原语与侧栏交互方法。
 */
export const useJsonArchives = (options: UseJsonArchivesOptions) => {
    const initialDefaultArchive = createDefaultArchive();
    const archives = ref<JsonArchive[]>([initialDefaultArchive]);
    const activeArchiveId = ref<string | null>(initialDefaultArchive.id);
    const hasPersistedArchives = ref(false);
    const pendingRestoreArchiveId = ref<string | null>(null);
    const draggingArchiveId = ref<string | null>(null);
    const dragOverArchiveId = ref<string | null>(null);
    const dragEnabledArchiveId = ref<string | null>(null);
    const dropIndicatorIndex = ref<number | null>(null);
    const archiveListRef = ref<HTMLElement | null>(null);

    const archiveSidebarWidth = ref(108);
    const isArchiveSidebarCollapsed = ref(readArchiveSidebarCollapsed());
    const isArchiveResizing = ref(false);

    const toggleArchiveSidebar = () => {
        isArchiveSidebarCollapsed.value = !isArchiveSidebarCollapsed.value;
        writeArchiveSidebarCollapsed(isArchiveSidebarCollapsed.value);
        nextTick(() => options.updateEditorLayouts(true));
    };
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
    let hasPersistedBucket = false;
    let loadedTabId: string | null = null;
    let loadSequence = 0;
    let moveSequence = 0;
    let pendingWriteSeq = 0;
    let tabGeneration = 0;
    let writeQueue: Promise<unknown> = Promise.resolve();
    const pendingContentWrites = new Map<string, { content: string; seq: number }>();
    const contentMutationVersions = new Map<string, number>();
    const renameMutationVersions = new Map<string, number>();

    watch(() => options.tabId.value, (nextTabId, prevTabId) => {
        tabGeneration++;
        snapshotReady = false;
        hasPersistedBucket = false;
        loadedTabId = null;
        pendingContentWrites.clear();
        // 仅当浏览器标签页因冲突重分配新 tabId 时复位侧栏折叠状态，避免继承旧页状态。
        if (prevTabId && nextTabId && prevTabId !== nextTabId) {
            isArchiveSidebarCollapsed.value = false;
            writeArchiveSidebarCollapsed(false);
        }
    }, { flush: 'sync' });

    const ensureDefaultArchive = () => {
        if (archives.value.length === 0) {
            const fallback = createDefaultArchive();
            archives.value = [fallback];
            activeArchiveId.value = fallback.id;
            return;
        }
        if (!activeArchiveId.value || !archives.value.some((archive) => archive.id === activeArchiveId.value)) {
            activeArchiveId.value = archives.value[0].id;
        }
    };

    const enqueueWrite = <T>(task: () => Promise<T>): Promise<T> => {
        const next = writeQueue.then(task, task);
        writeQueue = next.catch(() => {});
        return next;
    };

    const buildPlainBucketRecord = (tabId: string): ArchiveBucketRecord => ({
        tabId,
        archives: archives.value.map(({ id, name, size }) => ({ id, name, size })),
        activeArchiveId: activeArchiveId.value ?? undefined,
        updatedAt: Date.now(),
        version: 2,
    });

    const handleSaveError = (error: unknown, tabId: string, generation: number, silentOnUnavailable: boolean = false): void => {
        const errorName = getErrorName(error);
        if (disposed || generation !== tabGeneration || tabId !== options.tabId.value || errorName === 'AbortError') return;
        if (errorName === PERSISTED_TAB_LIMIT_ERROR_NAME) {
            showMessageError(options.settingsTxt.value.msgArchiveTabLimit(MAX_PERSISTED_TAB_COUNT));
            return;
        }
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

    /** 从当前标签页的 IndexedDB 存储桶读取标签页元数据；无记录时保持纯内存默认标签页。 */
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
            if (rawArchives.length > 0) {
                const loaded = rawArchives.map(({ id, name, size }) => ({ id, name, size }));
                archives.value = loaded;
                const restoredActiveId = record?.activeArchiveId && loaded.some((item) => item.id === record.activeArchiveId)
                    ? record.activeArchiveId
                    : loaded[0].id;
                activeArchiveId.value = restoredActiveId;
                pendingRestoreArchiveId.value = restoredActiveId;
                hasPersistedBucket = true;
                hasPersistedArchives.value = true;
                snapshotReady = true;
                loadedTabId = tabId;
                options.onPersistenceChange?.(true);
                return;
            }
            ensureDefaultArchive();
            pendingRestoreArchiveId.value = null;
            hasPersistedBucket = false;
            hasPersistedArchives.value = false;
            snapshotReady = true;
            loadedTabId = tabId;
            options.onPersistenceChange?.(false);
        } catch (error) {
            const errorName = getErrorName(error);
            if (!isCurrent() || errorName === 'AbortError') return;
            ensureDefaultArchive();
            pendingRestoreArchiveId.value = null;
            hasPersistedBucket = false;
            hasPersistedArchives.value = false;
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

    /** 把当前标签页元数据桶串行写入 IndexedDB；未产生真实修改的默认空标签页不触发落盘。 */
    const saveArchives = async (onlyIfLoaded: boolean = false): Promise<boolean> => {
        const tabId = options.tabId.value;
        if (onlyIfLoaded && (!snapshotReady || loadedTabId !== tabId)) return false;
        if (!hasPersistedArchives.value && !hasPersistedBucket && archives.value.length <= 1) return true;
        if (typeof window === 'undefined') return true;
        if (disposed) return false;
        snapshotReady = true;
        loadedTabId = tabId;
        ++loadSequence; // 较早完成的读取不得覆盖用户编辑或已恢复的快照。
        const generation = tabGeneration;
        return enqueueWrite(async () => {
            if (disposed || generation !== tabGeneration || tabId !== options.tabId.value) return false;
            try {
                if (archives.value.length === 0) {
                    if (hasPersistedBucket) {
                        await idbDelete(IDB_STORE_ARCHIVES, tabId);
                        hasPersistedBucket = false;
                    }
                    hasPersistedArchives.value = false;
                    options.onPersistenceChange?.(false);
                    return true;
                }
                if (!hasPersistedBucket && await hasReachedPersistedTabLimit(tabId)) {
                    throw createPersistedTabLimitError();
                }
                await idbPut(IDB_STORE_ARCHIVES, buildPlainBucketRecord(tabId));
                hasPersistedBucket = true;
                hasPersistedArchives.value = true;
                options.onPersistenceChange?.(true);
                return true;
            } catch (error) {
                handleSaveError(error, tabId, generation, onlyIfLoaded);
                return false;
            }
        });
    };

    /** 仅更新当前激活项的元数据记录，供切换标签页后保留激活态（未落盘时不写入 IDB）。 */
    const persistActiveArchiveSelection = async (): Promise<boolean> => {
        if (disposed || typeof window === 'undefined' || (!hasPersistedBucket && !hasPersistedArchives.value)) return true;
        return saveArchives(false);
    };

    /** 新建或复制标签页：支持指定插入位置并原子写入正文，首次落盘时补写已有未持久化空标签正文。 */
    const createArchive = async (archive: JsonArchive, content: string, insertIndex?: number): Promise<boolean> => {
        if (disposed) return false;
        const list = archives.value;
        const tabId = options.tabId.value;
        const unpersistedEmptyTabs = !hasPersistedBucket
            ? list
                .filter((item) => item.size === 0)
                .map((item) => ({ id: item.id, key: makeArchiveContentKey(tabId, item.id) }))
            : [];
        const wasPersistedBefore = hasPersistedBucket || hasPersistedArchives.value;
        const targetIndex = typeof insertIndex === 'number' && insertIndex >= 0 && insertIndex <= list.length ? insertIndex : list.length;
        list.splice(targetIndex, 0, archive);
        activeArchiveId.value = archive.id;
        if (typeof window === 'undefined') return true;

        const generation = tabGeneration;
        const key = makeArchiveContentKey(tabId, archive.id);
        const seq = ++pendingWriteSeq;
        pendingContentWrites.set(key, { content, seq });
        hasPersistedArchives.value = true;
        snapshotReady = true;
        loadedTabId = tabId;
        ++loadSequence;

        return enqueueWrite(async () => {
            try {
                if (disposed || generation !== tabGeneration || tabId !== options.tabId.value || archives.value !== list) return false;
                if (!hasPersistedBucket && await hasReachedPersistedTabLimit(tabId)) {
                    throw createPersistedTabLimitError();
                }
                await idbRunReadwriteTransaction([IDB_STORE_ARCHIVES, IDB_STORE_ARCHIVE_CONTENTS], (tx) => {
                    const contentsStore = tx.objectStore(IDB_STORE_ARCHIVE_CONTENTS);
                    for (const existing of unpersistedEmptyTabs) {
                        if (!pendingContentWrites.has(existing.key)) {
                            contentsStore.put({ key: existing.key, tabId, id: existing.id, content: '' } satisfies ArchiveContentRecord);
                        }
                    }
                    contentsStore.put({ key, tabId, id: archive.id, content } satisfies ArchiveContentRecord);
                    tx.objectStore(IDB_STORE_ARCHIVES).put(buildPlainBucketRecord(tabId));
                });
                hasPersistedBucket = true;
                hasPersistedArchives.value = true;
                options.onPersistenceChange?.(true);
                return true;
            } catch (error) {
                if (!disposed && generation === tabGeneration && tabId === options.tabId.value && archives.value === list) {
                    const failedIndex = list.indexOf(archive);
                    if (failedIndex >= 0) list.splice(failedIndex, 1);
                    if (activeArchiveId.value === archive.id) activeArchiveId.value = list[0]?.id ?? null;
                    if (!wasPersistedBefore && !hasPersistedBucket && list.length === 1 && list[0].size === 0) {
                        hasPersistedArchives.value = false;
                    }
                }
                handleSaveError(error, tabId, generation);
                return false;
            } finally {
                content = '';
                if (pendingContentWrites.get(key)?.seq === seq) pendingContentWrites.delete(key);
            }
        });
    };

    /** 更新已有标签页正文与大小；带版本防并发覆盖、队列内回滚与静默后台自动保存保护。 */
    const updateArchiveContent = async (archiveId: string, content: string, size: number, updateOptions?: { silent?: boolean }): Promise<boolean> => {
        if (disposed) return false;
        const list = archives.value;
        const item = list.find((archive) => archive.id === archiveId);
        if (!item) return false;
        const wasPersistedBefore = hasPersistedBucket || hasPersistedArchives.value;
        if (!wasPersistedBefore && size === 0 && list.length === 1 && item.size === 0 && item.name === DEFAULT_ARCHIVE_NAME) {
            return true;
        }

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
        hasPersistedArchives.value = true;
        snapshotReady = true;
        loadedTabId = tabId;
        ++loadSequence;

        return enqueueWrite(async () => {
            try {
                if (disposed || generation !== tabGeneration || tabId !== options.tabId.value || archives.value !== list) return false;
                if (!list.includes(item)) return false;
                if (!hasPersistedBucket && await hasReachedPersistedTabLimit(tabId)) {
                    throw createPersistedTabLimitError();
                }
                await idbRunReadwriteTransaction([IDB_STORE_ARCHIVES, IDB_STORE_ARCHIVE_CONTENTS], (tx) => {
                    tx.objectStore(IDB_STORE_ARCHIVE_CONTENTS).put({ key, tabId, id: archiveId, content } satisfies ArchiveContentRecord);
                    tx.objectStore(IDB_STORE_ARCHIVES).put(buildPlainBucketRecord(tabId));
                });
                hasPersistedBucket = true;
                hasPersistedArchives.value = true;
                options.onPersistenceChange?.(true);
                return true;
            } catch (error) {
                if (!disposed && generation === tabGeneration && tabId === options.tabId.value && archives.value === list
                    && contentMutationVersions.get(archiveId) === version && list.includes(item)) {
                    item.size = oldSize;
                }
                if (!wasPersistedBefore && !hasPersistedBucket) {
                    hasPersistedArchives.value = false;
                }
                handleSaveError(error, tabId, generation, Boolean(updateOptions?.silent));
                return false;
            } finally {
                content = '';
                if (pendingContentWrites.get(key)?.seq === seq) pendingContentWrites.delete(key);
            }
        });
    };

    /** 重命名标签页：已落盘时仅写元数据桶，首次落盘时补写空正文，失败按版本回滚名称。 */
    const renameArchive = async (archiveId: string, name: string): Promise<boolean> => {
        if (disposed) return false;
        const list = archives.value;
        const item = list.find((archive) => archive.id === archiveId);
        if (!item) return false;

        const wasPersistedBefore = hasPersistedBucket || hasPersistedArchives.value;
        const oldName = item.name;
        item.name = name;
        if (typeof window === 'undefined') return true;

        const tabId = options.tabId.value;
        const generation = tabGeneration;
        const key = makeArchiveContentKey(tabId, archiveId);
        const version = (renameMutationVersions.get(archiveId) ?? 0) + 1;
        renameMutationVersions.set(archiveId, version);
        hasPersistedArchives.value = true;
        snapshotReady = true;
        loadedTabId = tabId;
        ++loadSequence;

        return enqueueWrite(async () => {
            try {
                if (disposed || generation !== tabGeneration || tabId !== options.tabId.value || archives.value !== list) return false;
                if (!list.includes(item)) return false;
                if (!hasPersistedBucket) {
                    if (await hasReachedPersistedTabLimit(tabId)) {
                        throw createPersistedTabLimitError();
                    }
                    await idbRunReadwriteTransaction([IDB_STORE_ARCHIVES, IDB_STORE_ARCHIVE_CONTENTS], (tx) => {
                        if (!pendingContentWrites.has(key)) {
                            tx.objectStore(IDB_STORE_ARCHIVE_CONTENTS).put({ key, tabId, id: archiveId, content: '' } satisfies ArchiveContentRecord);
                        }
                        tx.objectStore(IDB_STORE_ARCHIVES).put(buildPlainBucketRecord(tabId));
                    });
                } else {
                    if (!hasPersistedBucket && await hasReachedPersistedTabLimit(tabId)) {
                    throw createPersistedTabLimitError();
                }
                await idbPut(IDB_STORE_ARCHIVES, buildPlainBucketRecord(tabId));
                }
                hasPersistedBucket = true;
                hasPersistedArchives.value = true;
                options.onPersistenceChange?.(true);
                return true;
            } catch (error) {
                if (!disposed && generation === tabGeneration && tabId === options.tabId.value && archives.value === list
                    && renameMutationVersions.get(archiveId) === version && list.includes(item)) {
                    item.name = oldName;
                }
                if (!wasPersistedBefore && !hasPersistedBucket) {
                    hasPersistedArchives.value = false;
                }
                handleSaveError(error, tabId, generation);
                return false;
            }
        });
    };

    /** 删除标签页：至少保留 1 个标签页；单事务删除正文与更新元数据桶，失败按相邻项位置回插。 */
    const deleteArchive = async (archiveId: string): Promise<boolean> => {
        if (disposed) return false;
        const list = archives.value;
        if (list.length <= 1) return false;
        const index = list.findIndex((archive) => archive.id === archiveId);
        if (index === -1) return false;

        const previous = list[index - 1];
        const next = list[index + 1];
        const [deletedArchive] = list.splice(index, 1);
        const tabId = options.tabId.value;
        const key = makeArchiveContentKey(tabId, archiveId);
        if (typeof window === 'undefined') {
            if (activeArchiveId.value === archiveId) activeArchiveId.value = list[index]?.id ?? list[index - 1]?.id ?? null;
            return true;
        }

        const generation = tabGeneration;
        snapshotReady = true;
        loadedTabId = tabId;
        ++loadSequence;

        return enqueueWrite(async () => {
            try {
                if (disposed || generation !== tabGeneration || tabId !== options.tabId.value || archives.value !== list) return false;
                if (!hasPersistedBucket && await hasReachedPersistedTabLimit(tabId)) {
                    throw createPersistedTabLimitError();
                }
                await idbRunReadwriteTransaction([IDB_STORE_ARCHIVES, IDB_STORE_ARCHIVE_CONTENTS], (tx) => {
                    tx.objectStore(IDB_STORE_ARCHIVE_CONTENTS).delete(key);
                    tx.objectStore(IDB_STORE_ARCHIVES).put(buildPlainBucketRecord(tabId));
                });
                hasPersistedBucket = true;
                hasPersistedArchives.value = true;
                if (activeArchiveId.value === archiveId) {
                    activeArchiveId.value = list[Math.min(index, list.length - 1)]?.id ?? null;
                }
                options.onPersistenceChange?.(true);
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

    /** 按需读取单个标签页正文（优先命中在途写入缓存，空标签安全兜底返回空字符串）。 */
    const readArchiveContent = async (archiveId: string): Promise<string | null> => {
        if (disposed) return null;
        const tabId = options.tabId.value;
        const generation = tabGeneration;
        const key = makeArchiveContentKey(tabId, archiveId);
        const pending = pendingContentWrites.get(key);
        if (pending !== undefined) return pending.content;
        const currentItem = archives.value.find((archive) => archive.id === archiveId);
        if (typeof window === 'undefined') return currentItem?.size === 0 ? '' : null;

        try {
            const record = await idbGet<ArchiveContentRecord>(IDB_STORE_ARCHIVE_CONTENTS, key);
            if (disposed || generation !== tabGeneration || tabId !== options.tabId.value) return null;
            if (typeof record?.content === 'string') return record.content;
            const liveItem = archives.value.find((archive) => archive.id === archiveId);
            return liveItem?.size === 0 ? '' : null;
        } catch (error) {
            if (getErrorName(error) === 'AbortError' || disposed || generation !== tabGeneration || tabId !== options.tabId.value) {
                return null;
            }
            throw error;
        }
    };

    const archivesTotalSize = computed(() => archives.value.reduce((sum, archive) => sum + archive.size, 0));

    /** 返回用于提示的存档总占用文案；无输入参数。 */
    const getArchivesTotalSizeInfo = (): string => {
        return options.settingsTxt.value.archiveUsedSize(formatFileSize(archivesTotalSize.value));
    };

    /** 计算侧边栏允许的最小宽度；无输入参数，返回像素值。 */
    const calculateArchiveMinWidth = (): number => 108;

    /** 根据最长存档名估算侧栏最大宽度，仅保留贴合文本的左右内边距与微小裕量。 */
    const calculateArchiveMaxWidth = (): number => {
        if (archives.value.length === 0) return 108;
        let maxWidth = 0;
        for (const item of archives.value) {
            const textWidth = Math.ceil(measureTextWidth(item.name || ''));
            const totalWidth =
                ARCHIVE_SIDEBAR_HORIZONTAL_PADDING +
                ARCHIVE_ITEM_HORIZONTAL_PADDING +
                ARCHIVE_ITEM_ACTION_RESERVE +
                textWidth +
                ARCHIVE_MAX_WIDTH_EXTRA_BUFFER;
            maxWidth = Math.max(maxWidth, totalWidth);
        }
        return Math.ceil(maxWidth);
    };

    const initializeSidebarWidth = () => {
        archiveSidebarWidth.value = archives.value.length === 0 ? 108 : calculateArchiveMinWidth();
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
            if (archives.value.length === 0) return;
            if (!activeArchiveId.value || !archives.value.some((item) => item.id === activeArchiveId.value)) {
                activeArchiveId.value = archives.value[0].id;
            }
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
        const wasPersistedBefore = hasPersistedBucket || hasPersistedArchives.value;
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
            if (!wasPersistedBefore && !hasPersistedBucket) hasPersistedArchives.value = false;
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
        archivesTotalSize,
        activeArchiveId,
        hasPersistedArchives,
        pendingRestoreArchiveId,
        draggingArchiveId,
        dragOverArchiveId,
        dragEnabledArchiveId,
        dropIndicatorIndex,
        archiveListRef,
        archiveSidebarWidth,
        isArchiveSidebarCollapsed,
        isArchiveResizing,
        toggleArchiveSidebar,
        loadArchives,
        saveArchives,
        persistActiveArchiveSelection,
        createArchive,
        updateArchiveContent,
        renameArchive,
        deleteArchive,
        readArchiveContent,
        getArchivesTotalSizeInfo,
        calculateArchiveMinWidth,
        startArchiveResize,
        onArchivePressStart,
        onArchiveDragStart,
        onArchiveDragEnter,
        onArchiveListDragOver,
        onArchiveListDrop,
        onArchiveDragEnd,
    };
};
