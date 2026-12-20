import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { computed, nextTick, onBeforeUnmount, onMounted, type Ref } from 'vue';

import { showMessageError, showMessageSuccess, showMessageWarning } from '@/utils/jsonToolMessage';

import type { JsonArchive } from '../../composables/useJsonArchives';
import { useTabId } from '../../composables/useTabId';
import { useTabLifecycle } from '../../composables/useTabLifecycle';
import { createLatestOperationGuard } from '../../utils/asyncOperationGuard';
import { detectInputLanguage, getErrorMessage, type EditorContentLanguage } from '../../utils/common';
import { scheduleIdleTask } from '../../utils/idleTask';
import { getEffectiveLargeCharThreshold } from '../../utils/jsonComplexity';
import { captureEditorSnapshot } from '../../utils/monaco/editorSnapshot';
import { captureTransferFolding, restoreTransferFolding, restoreTransferFoldingWhenReady } from '../../utils/monaco/editorTransferFolding';
import { reformatJsonIndentation } from '../../utils/monaco/indentUtils';
import { getCachedModelIndentSize } from '../../utils/monaco/modelIndentSize';
import { IDB_STORE_TAB_HEARTBEATS, idbDelete, resumeJsonToolDb, suspendJsonToolDb } from '../../utils/storage/idb';
import { releaseRetainedTabData, retainTabData } from '../../utils/storage/tabRetention';

import type { WorkbenchCoreRefs, WorkbenchDocumentState, WorkbenchLayoutDomState, WorkbenchSettingsState } from './context';
import type { useWorkbenchEditors } from './editor/useWorkbenchEditors';
import { useWorkbenchPaneResizer } from './useWorkbenchPaneResizer';

type EditorsApi = ReturnType<typeof useWorkbenchEditors>;

interface WorkbenchArchivesState {
    archives: Ref<JsonArchive[]>;
    hasPersistedArchives?: Ref<boolean>;
    archiveSidebarWidth: Ref<number>;
    isArchiveSidebarCollapsed?: Ref<boolean>;
    loadArchives: (onlyWhenMissing?: boolean) => Promise<void>;
    saveArchives: (onlyWhenLoaded?: boolean) => Promise<boolean>;
}

interface UseWorkbenchLayoutAndTabsDeps {
    core: Pick<WorkbenchCoreRefs, 'runtime' | 'settingsTxt' | 'diffMode'>;
    settings: Pick<WorkbenchSettingsState, 'indentSize'>;
    document: Pick<WorkbenchDocumentState, 'outputType' | 'inputContentLanguage'> & Partial<Pick<WorkbenchDocumentState, 'maxLevel'>>;
    layoutDom: WorkbenchLayoutDomState;
    getArchives: () => WorkbenchArchivesState;
    callbacks: {
        isComparisonMode: () => boolean;
        getIsDemoMode: () => boolean;
        isRepairBusy?: () => boolean;
        onExitComparisonMode: () => Promise<void>;
        onHandleResize: () => void;
        onUpdateEditorLayout: () => void;
        onSetInputEditorValue: EditorsApi['setInputEditorValue'];
        onSetOutputEditorValue: EditorsApi['setOutputEditorValue'];
        onRunWithoutSyncScroll?: <T>(callback: () => T) => T;
        onRefreshEditorStatus: EditorsApi['refreshEditorStatus'];
        inputEditorStatus: Ref<string>;
        onClearOutputFoldingInfo: () => void;
        onFlushActiveArchive?: () => Promise<boolean> | boolean;
        onArchivesRestored?: () => Promise<void> | void;
    };
}

export function useWorkbenchLayoutAndTabs(deps: UseWorkbenchLayoutAndTabsDeps) {
    const { runtime, settingsTxt, diffMode } = deps.core;
    const { indentSize } = deps.settings;
    const { outputType, inputContentLanguage, maxLevel } = deps.document;
    const { leftPanelWidth } = deps.layoutDom;
    const { getArchives } = deps;
    const {
        isComparisonMode,
        getIsDemoMode,
        isRepairBusy: onIsRepairBusy,
        onExitComparisonMode,
        onHandleResize,
        onUpdateEditorLayout,
        onSetInputEditorValue,
        onSetOutputEditorValue,
        onRunWithoutSyncScroll,
        onRefreshEditorStatus,
        inputEditorStatus,
        onClearOutputFoldingInfo,
        onFlushActiveArchive,
        onArchivesRestored,
    } = deps.callbacks;

    const comparisonMode = {
        get value() {
            return isComparisonMode();
        },
    };
    const isDemoMode = {
        get value() {
            return getIsDemoMode();
        },
    };
    const loadArchives = (onlyWhenMissing?: boolean) => getArchives().loadArchives(onlyWhenMissing);
    const saveArchives = (onlyWhenLoaded?: boolean) => getArchives().saveArchives(onlyWhenLoaded);
    const exitComparisonMode = () => onExitComparisonMode();
    const isRepairBusy = () => onIsRepairBusy?.() ?? false;
    const handleResize = () => onHandleResize();
    const updateEditorLayout = () => onUpdateEditorLayout();
    const setInputEditorValue: EditorsApi['setInputEditorValue'] = (value, language, beforeWrite, options) =>
        onSetInputEditorValue(value, language, beforeWrite, options);
    const setOutputEditorValue: EditorsApi['setOutputEditorValue'] = (value, language, forcePlainText) =>
        onSetOutputEditorValue(value, language, forcePlainText);
    const runWithoutSyncScroll = <T>(callback: () => T): T =>
        (onRunWithoutSyncScroll ? onRunWithoutSyncScroll(callback) : callback());
    const refreshEditorStatus: EditorsApi['refreshEditorStatus'] = (editor, statusRef) =>
        onRefreshEditorStatus(editor, statusRef);
    const clearOutputFoldingInfo = () => onClearOutputFoldingInfo();

    const PANEL_COLLAPSE_EPSILON = 0.1;
    const isInputMaximized = computed(() => leftPanelWidth.value >= 100 - PANEL_COLLAPSE_EPSILON);
    const isOutputMaximized = computed(() => leftPanelWidth.value <= PANEL_COLLAPSE_EPSILON);

    let panelLayoutRaf: number | null = null;
    let pendingPanelFocus: 'input' | 'output' | null = null;

    const flushPanelLayout = () => {
        if (pageLifecycleDisposed) {
            pendingPanelFocus = null;
            return;
        }
        const focusSide = pendingPanelFocus;
        pendingPanelFocus = null;
        updateEditorLayout();
        if (focusSide) {
            (focusSide === 'input' ? runtime.inputEditor : runtime.outputEditor)?.focus?.();
        }
    };

    const schedulePanelLayout = (focusSide: 'input' | 'output' | null = null) => {
        pendingPanelFocus = focusSide;
        if (typeof requestAnimationFrame === 'function') {
            if (panelLayoutRaf !== null) return;
            panelLayoutRaf = requestAnimationFrame(() => {
                panelLayoutRaf = null;
                void nextTick(flushPanelLayout);
            });
            return;
        }
        void nextTick(flushPanelLayout);
    };

    const isSingleEditorFocused = (editor: monaco.editor.IStandaloneCodeEditor | null): boolean => {
        if (!editor) return false;
        if (editor.hasTextFocus?.() || editor.hasWidgetFocus?.()) return true;
        const domNode = editor.getContainerDomNode?.() ?? editor.getDomNode?.();
        const active = typeof document !== 'undefined' ? document.activeElement : null;
        return Boolean(active && typeof Node !== 'undefined' && domNode instanceof Node && domNode.contains(active));
    };

    const getFocusedEditorSide = (): 'input' | 'output' | null => {
        if (isSingleEditorFocused(runtime.inputEditor)) return 'input';
        if (isSingleEditorFocused(runtime.outputEditor)) return 'output';
        return null;
    };

    const togglePanelMaximize = (side: 'input' | 'output') => {
        // 演示模式下禁用面板最大化（双击/偶次连击面板头），避免 Popover 锚点突变导致引导错位
        if (isDemoMode.value) return;
        const alreadyMaximized = side === 'input' ? isInputMaximized.value : isOutputMaximized.value;
        const focusedSide = getFocusedEditorSide();
        // 未获焦的初始空态下仅切换布局宽度，不主动抢焦点（保持空态蒙版一致存在）；已获焦时保留或转移至可见面板
        const nextFocusSide = focusedSide === null ? null : (alreadyMaximized ? focusedSide : side);
        leftPanelWidth.value = alreadyMaximized ? 50 : side === 'input' ? 100 : 0;
        if (nextFocusSide && nextFocusSide !== focusedSide) {
            void nextTick(() => {
                if (pageLifecycleDisposed) return;
                (nextFocusSide === 'input' ? runtime.inputEditor : runtime.outputEditor)?.focus?.();
            });
        }
        schedulePanelLayout(nextFocusSide);
    };

    // 监听 ESC 键退出 Diff 模式
    const handleEscapeKey = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && diffMode.isDiffMode.value) {
            void exitComparisonMode();
        }
    };

    // Tab/Storage（IndexedDB + 标签页隔离）
    const { tabId, runtimeInstanceId, isTabPageClosing, hasPersistedTabData, markTabHasPersistedData, setupTabIdChannel, ensureUniqueTabIdForThisPage, disposeTabIdChannel } = useTabId();

    const { setupTabGcChannel, startTabHeartbeat, stopTabHeartbeat, refreshTabHeartbeat, suspendTabLifecycle, garbageCollectClosedTabs, disposeTabGcChannel } = useTabLifecycle({
        tabId,
        runtimeInstanceId,
        isTabPageClosing,
    });

    const hasTabPersistedContent = () =>
        Boolean(getArchives().hasPersistedArchives?.value) || Boolean(diffMode.diffDraftLeftText?.value || diffMode.diffDraftRightText?.value);

    let tabInitialization: Promise<void> | null = null;
    let startupGcScheduled = false;
    let cancelStartupGc: (() => void) | null = null;
    let pageSuspended = false;
    const pageLifecycleGuard = createLatestOperationGuard();
    let pageLifecycleDisposed = false;
    let tabPersistenceActive = false;

    const isPageActive = () => !pageLifecycleDisposed && !pageSuspended && !isTabPageClosing.value;
    const activateTabPersistence = () => {
        if (comparisonMode.value || !isPageActive()) return;
        markTabHasPersistedData(true);
        if (tabPersistenceActive) return;
        tabPersistenceActive = true;
        retainTabData(tabId.value, runtimeInstanceId);
        startTabHeartbeat();
    };
    const deactivateTabPersistence = () => {
        const wasActive = tabPersistenceActive || hasPersistedTabData.value;
        tabPersistenceActive = false;
        markTabHasPersistedData(false);
        if (!wasActive) return;
        stopTabHeartbeat();
        releaseRetainedTabData(runtimeInstanceId);
        if (tabId.value) void idbDelete(IDB_STORE_TAB_HEARTBEATS, tabId.value).catch(() => {});
    };
    const syncTabPersistence = () => {
        if (comparisonMode.value) return;
        if (hasTabPersistedContent()) activateTabPersistence();
        else deactivateTabPersistence();
    };
    const scheduleStartupGc = () => {
        if (startupGcScheduled || !isPageActive()) return;
        startupGcScheduled = true;
        cancelStartupGc = scheduleIdleTask(() => {
            cancelStartupGc = null;
            void tabInitialization?.then(async () => {
                if (!isPageActive()) return;
                await garbageCollectClosedTabs();
                if (!isPageActive()) return;
                const [{ pruneExpiredRepairSnapshots }, { pruneExpiredMaskingSnapshots }] = await Promise.all([
                    import('../../utils/repair/repairSnapshots'),
                    import('../../utils/masking/maskingSnapshots'),
                ]);
                if (!isPageActive()) return;
                await Promise.allSettled([pruneExpiredRepairSnapshots(), pruneExpiredMaskingSnapshots()]);
            }).catch(() => {
                // 非关键清理不阻塞编辑
            });
        });
    };

    // 在不支持 beforeunload 的平台上，关闭标签页也会触发 hidden。
    // 此处仅保存草稿：被取消的页面跳转不得让工作台进入禁用状态。
    const persistPageDraft = () => {
        if (!isPageActive()) return;
        if (typeof onFlushActiveArchive === 'function') void onFlushActiveArchive();
        diffMode.captureDiffDraftFromEditors();
        void diffMode.saveDiffDraft('页面隐藏');
    };
    const handlePageVisibility = () => {
        if (document.visibilityState === 'hidden') persistPageDraft();
    };
    const handlePageHide = (event: PageTransitionEvent) => {
        pageLifecycleGuard.cancel();
        if (!event.persisted && typeof onFlushActiveArchive === 'function') void onFlushActiveArchive();
        diffMode.captureDiffDraftFromEditors();
        if (cancelStartupGc) {
            cancelStartupGc();
            cancelStartupGc = null;
            startupGcScheduled = false;
        }
        suspendTabLifecycle();
        disposeTabIdChannel();
        pageSuspended = event.persisted;
        isTabPageClosing.value = !event.persisted;
        const hasContent = !comparisonMode.value && hasTabPersistedContent();
        const wasPersisted = tabPersistenceActive || hasPersistedTabData.value;
        if (hasContent) markTabHasPersistedData(true);
        else if (!comparisonMode.value && !event.persisted) markTabHasPersistedData(false);
        if (event.persisted) {
            if (wasPersisted || hasContent) retainTabData(tabId.value, runtimeInstanceId);
            // 将编辑器模型、撤销栈和快照保留在缓存的 JS 堆内存中。
            // 切勿把挂起进入往返缓存的文档标记为永久关闭的标签页。
            suspendJsonToolDb();
        } else {
            tabPersistenceActive = false;
            if (wasPersisted) releaseRetainedTabData(runtimeInstanceId);
            void diffMode.saveDiffDraft('页面离开');
            if (wasPersisted && tabId.value) void idbDelete(IDB_STORE_TAB_HEARTBEATS, tabId.value).catch(() => {});
        }
    };
    const handlePageShow = (event: PageTransitionEvent) => {
        if (!event.persisted || pageLifecycleDisposed) return;
        const current = pageLifecycleGuard.begin(isPageActive);
        pageSuspended = false;
        isTabPageClosing.value = false;
        const initiallyPersisted = !comparisonMode.value && (hasPersistedTabData.value || hasTabPersistedContent());
        if (initiallyPersisted) retainTabData(tabId.value, runtimeInstanceId);
        resumeJsonToolDb();
        setupTabIdChannel();
        setupTabGcChannel();
        void (async () => {
            // 在异步探测标签页身份之前，立即刷新心跳以保护现有 ID。
            if (initiallyPersisted) {
                await refreshTabHeartbeat();
                if (!current()) return;
            }
            await tabInitialization?.catch(() => {});
            if (!current()) return;
            // 若首次加载曾被中断，读取任何存储桶前都必须校验归属权；
            // 复制出的标签页绝不能接管另一个存活标签页的存档。
            await ensureUniqueTabIdForThisPage();
            if (!current()) return;
            const needsPersistence = !comparisonMode.value && (hasPersistedTabData.value || hasTabPersistedContent());
            if (!needsPersistence) {
                tabPersistenceActive = false;
                if (initiallyPersisted) releaseRetainedTabData(runtimeInstanceId);
                if (current()) scheduleStartupGc();
                return;
            }
            tabPersistenceActive = true;
            markTabHasPersistedData(true);
            retainTabData(tabId.value, runtimeInstanceId);
            await refreshTabHeartbeat();
            if (!current()) return;
            startTabHeartbeat();
            await diffMode.loadDiffDraftSnapshot(true);
            if (!current()) return;
            await loadArchives(true);
            if (!current()) return;
            if (typeof onArchivesRestored === 'function') await onArchivesRestored();
            if (!current()) return;
            // 长时间冻结的页面可能已被回收持久化存储桶；
            // 请在已校验的 ID 下写回内存快照，绝不能从存储重新加载并覆盖当前编辑器。
            await saveArchives(true);
            if (!current()) return;
            await diffMode.saveDiffDraft('往返缓存恢复', { force: true });
            if (!current()) return;
            if (!hasTabPersistedContent()) deactivateTabPersistence();
            if (current()) scheduleStartupGc();
        })().catch(() => {
            // 存储不可用时仍保留内存中的编辑内容
        });
    };

    onMounted(() => {
        const initiallyPersisted = !comparisonMode.value && (hasPersistedTabData.value || hasTabPersistedContent());
        if (initiallyPersisted) retainTabData(tabId.value, runtimeInstanceId);
        window.addEventListener('pagehide', handlePageHide);
        window.addEventListener('pageshow', handlePageShow);
        document.addEventListener('visibilitychange', handlePageVisibility);
        setupTabIdChannel();
        setupTabGcChannel();
        const initializationIsCurrent = pageLifecycleGuard.begin(isPageActive);
        tabInitialization = (async () => {
            await ensureUniqueTabIdForThisPage();
            if (!initializationIsCurrent()) return;
            const needsPersistence = !comparisonMode.value && (hasPersistedTabData.value || hasTabPersistedContent());
            if (!needsPersistence) {
                if (initiallyPersisted) releaseRetainedTabData(runtimeInstanceId);
                return;
            }
            tabPersistenceActive = true;
            markTabHasPersistedData(true);
            retainTabData(tabId.value, runtimeInstanceId);
            startTabHeartbeat();
            if (!runtime.restoringLocaleDiff) await diffMode.loadDiffDraftSnapshot();
            if (initializationIsCurrent()) await loadArchives();
            if (!initializationIsCurrent()) return;
            if (typeof onArchivesRestored === 'function') await onArchivesRestored();
            if (!initializationIsCurrent()) return;
            if (!hasTabPersistedContent()) deactivateTabPersistence();
        })();
        void tabInitialization.catch(() => {
            // 存储不可用时仍允许编辑
        });
    });

    onBeforeUnmount(() => {
        pageLifecycleDisposed = true;
        pageLifecycleGuard.cancel();
        const wasPersisted = tabPersistenceActive || hasPersistedTabData.value;
        tabPersistenceActive = false;
        if (wasPersisted) releaseRetainedTabData(runtimeInstanceId);
        isTabPageClosing.value = true;
        window.removeEventListener('pagehide', handlePageHide);
        window.removeEventListener('pageshow', handlePageShow);
        document.removeEventListener('visibilitychange', handlePageVisibility);
        cancelStartupGc?.();
        cancelStartupGc = null;
        stopTabHeartbeat();
        if (wasPersisted && tabId.value) void idbDelete(IDB_STORE_TAB_HEARTBEATS, tabId.value).catch(() => {});
        disposeTabIdChannel();
        disposeTabGcChannel();
    });

    // 页面生命周期结束
    const {
        getMainEditorContainer,
        isUsableLayoutSize,
        setupWindowResizeListener,
        checkToolBarScroll,
        handleToolBarScroll,
        scrollToolBar,
        initToolbarScrollObserver,
        relayoutVisibleEditors,
        stopResize,
        startResize,
    } = useWorkbenchPaneResizer({
        runtime,
        maxLevel,
        layoutDom: deps.layoutDom,
        getIsDemoMode: () => isDemoMode.value,
        getArchiveLayoutState: () => {
            const state = getArchives();
            return {
                count: state.archives.value.length,
                width: state.archiveSidebarWidth.value,
                collapsed: Boolean(state.isArchiveSidebarCollapsed?.value),
            };
        },
        onHandleResize: handleResize,
    });

    // 添加将预览区域内容转移到编辑区域的方法
    const transferRequestGuard = createLatestOperationGuard();
    onBeforeUnmount(() => { transferRequestGuard.cancel(); });
    const hasNonWhitespace = (text: string): boolean => {
        for (let i = 0; i < text.length; i++) {
            const code = text.charCodeAt(i);
            if (code !== 32 && (code < 9 || code > 13) && (code <= 127 || /\S/.test(text[i]!))) return true;
        }
        return false;
    };
    const resolveTransferInputLanguage = (type: typeof outputType.value, content: string): EditorContentLanguage => {
        if (type === 'json') return 'json';
        if (type === 'yaml' || type === 'toml' || type === 'xml' || type === 'typescript') return type;
        if (type === 'text') return detectInputLanguage(content);
        return 'plaintext';
    };
    const transferToInput = (e: MouseEvent) => {
        // 阻止事件冒泡，防止触发分割线的拖动
        e.stopPropagation();
        if (isDemoMode?.value || isRepairBusy?.()) return;
        const isTransferSequenceCurrent = transferRequestGuard.begin(
            () => !isTabPageClosing.value && !runtime.normalEditorsDisposed && !diffMode.isDiffMode.value && !comparisonMode.value,
        );
        const largeTransferThreshold = getEffectiveLargeCharThreshold();

        try {
            const sourceEditor = runtime.outputEditor, targetEditor = runtime.inputEditor;
            if (!sourceEditor || !targetEditor) return;
            const sourceModel = sourceEditor.getModel();
            if (!sourceModel || sourceModel.isDisposed?.() || sourceModel.getValueLength?.() === 0) {
                showMessageWarning(settingsTxt.value.msgTransferOutputEmpty);
                return;
            }
            let outputContent = sourceEditor.getValue();
            if (!hasNonWhitespace(outputContent)) {
                showMessageWarning(settingsTxt.value.msgTransferOutputEmpty);
                return;
            }

            const previousOutputType = outputType.value;
            const releaseOutputBeforeWrite = outputContent.length > largeTransferThreshold;
            const sourceIsCurrent = captureEditorSnapshot(() => runtime.outputEditor);
            const previousInputModel = targetEditor.getModel();
            const previousInputVersion = previousInputModel?.getVersionId();
            const sourceLanguage = sourceModel.getLanguageId();
            const restoreLanguage = previousOutputType === 'text' ? 'plaintext' : previousOutputType;
            const targetIndentSize = indentSize.value;
            const shouldReformatOnTransfer = previousOutputType === 'json';
            const cachedSourceIndent = shouldReformatOnTransfer && typeof getCachedModelIndentSize === 'function'
                ? getCachedModelIndentSize(sourceModel)
                : null;
            const needsReformat = shouldReformatOnTransfer && cachedSourceIndent !== targetIndentSize;
            const deferLargeReformat = releaseOutputBeforeWrite && needsReformat && cachedSourceIndent !== null;
            let formattedContent = outputContent;
            const targetInputLanguage: EditorContentLanguage = resolveTransferInputLanguage(previousOutputType, outputContent);

            if (needsReformat && !deferLargeReformat) {
                try {
                    // 仅重排缩进空白，不解析或改写字符串内转义序列
                    formattedContent = reformatJsonIndentation(outputContent, targetIndentSize);
                } catch {
                    formattedContent = outputContent;
                }
            }

            let unchangedText = !deferLargeReformat && formattedContent === outputContent;
            if (!deferLargeReformat && !unchangedText) outputContent = '';
            const viewState = sourceEditor.saveViewState();
            const foldingSnapshot = captureTransferFolding(sourceEditor, viewState, unchangedText);
            if (!sourceIsCurrent() || sourceEditor.getModel()?.getLanguageId() !== sourceLanguage
                || runtime.inputEditor !== targetEditor || targetEditor.getModel() !== previousInputModel
                || previousInputModel?.getVersionId() !== previousInputVersion || isTabPageClosing.value) return;

            const restoreLargeOutput = (contentToRestore: string) => {
                if (releaseOutputBeforeWrite && runtime.outputEditor === sourceEditor && !isTabPageClosing.value) {
                    outputType.value = previousOutputType;
                    setOutputEditorValue(contentToRestore, restoreLanguage, previousOutputType === 'json');
                }
            };

            if (releaseOutputBeforeWrite) {
                clearOutputFoldingInfo();
                outputType.value = 'json';
                setOutputEditorValue('', 'json', true);
                if (deferLargeReformat) {
                    try {
                        formattedContent = reformatJsonIndentation(outputContent, targetIndentSize);
                    } catch {
                        formattedContent = outputContent;
                    }
                    unchangedText = formattedContent === outputContent;
                }
                outputContent = '';
            }

            let transferredModel: monaco.editor.ITextModel | null = null;
            let transferredVersion = -1;
            let inputWritten = false;
            try {
                inputWritten = setInputEditorValue(formattedContent, targetInputLanguage, (model, version) => {
                    transferredModel = model;
                    transferredVersion = version;
                }, { preserveFolding: true });
            } catch (writeError) {
                restoreLargeOutput(formattedContent);
                formattedContent = '';
                throw writeError;
            }
            if (!inputWritten) {
                restoreLargeOutput(formattedContent);
                formattedContent = '';
                return;
            }
            // 原生 setValue 会递增一次版本号；预构建小模型分支从 version 1 开始。
            // 拒绝在同步内容监听器中被修改或替换过文本的回传操作。
            const isCurrent = () => isTransferSequenceCurrent() && runtime.inputEditor === targetEditor
                && targetEditor.getModel() === transferredModel && Boolean(transferredModel && !transferredModel.isDisposed()
                    && transferredModel.getVersionId() === transferredVersion) && inputContentLanguage.value === targetInputLanguage;
            if (!isCurrent()) {
                restoreLargeOutput(formattedContent);
                formattedContent = '';
                return;
            }
            const restoreView = runWithoutSyncScroll ?? (<T>(callback: () => T): T => callback());
            const restored = viewState && restoreTransferFolding(targetEditor, foldingSnapshot, viewState, unchangedText, isCurrent, restoreView);
            if (viewState && !restored) {
                nextTick(() => {
                    if (!isCurrent()) return;
                    void restoreTransferFoldingWhenReady(targetEditor, foldingSnapshot, viewState, unchangedText, isCurrent, restoreView).then(() => {
                        if (isCurrent()) refreshEditorStatus(targetEditor, inputEditorStatus);
                    }, (error: unknown) => {
                        if (isCurrent()) showMessageError(settingsTxt.value.msgTransferFail(error instanceof Error ? error.message : String(error)));
                    });
                });
            }
            if (!isCurrent() || (!releaseOutputBeforeWrite && !sourceIsCurrent())) {
                if (!isCurrent()) restoreLargeOutput(formattedContent);
                formattedContent = '';
                return;
            }
            formattedContent = '';

            // 清空预览区域
            if (!releaseOutputBeforeWrite && runtime.outputEditor === sourceEditor) {
                clearOutputFoldingInfo();
                outputType.value = 'json';
                setOutputEditorValue('', 'json', true);
            }

            showMessageSuccess(settingsTxt.value.msgTransferSuccess);
        } catch (error: unknown) {
            showMessageError(settingsTxt.value.msgTransferFail(getErrorMessage(error)));
        }
    };

    // transferToInput 结束

    onBeforeUnmount(() => {
        if (panelLayoutRaf !== null) {
            cancelAnimationFrame(panelLayoutRaf);
            panelLayoutRaf = null;
        }
        pendingPanelFocus = null;
        window.removeEventListener('keydown', handleEscapeKey);
    });

    return {
        tabId,
        runtimeInstanceId,
        isTabPageClosing,
        hasPersistedTabData,
        syncTabPersistence,
        scheduleStartupGc,
        isInputMaximized,
        isOutputMaximized,
        togglePanelMaximize,
        handleEscapeKey,
        getMainEditorContainer,
        isUsableLayoutSize,
        setupWindowResizeListener,
        checkToolBarScroll,
        handleToolBarScroll,
        scrollToolBar,
        initToolbarScrollObserver,
        relayoutVisibleEditors,
        stopResize,
        startResize,
        transferToInput,
    };
}
