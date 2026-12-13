import { onBeforeUnmount } from 'vue';

import { getEffectiveLargeCharThreshold } from '../utils/jsonComplexity';
import { buildJsonFoldingSummaryIndex, createEmptyJsonFoldingSummaryIndex, type JsonFoldingSummaryIndex } from '../utils/monaco/foldingInfo';
import { clearFoldingInfoDisplay, refreshFoldingInfoDisplay } from '../utils/monaco/foldingInfoDisplayRegistry';
import JsonFoldingInfoWorker from '../workers/jsonFoldingInfo.worker?worker';

const FOLDING_PRECOMPUTE_MAX_CHARS = 256 * 1024 * 1024;

interface FoldingInfoModel {
    getVersionId: () => number;
    getValueLength: () => number;
    getValue: () => string;
    isDisposed: () => boolean;
}

interface FoldingInfoSnapshot {
    model: FoldingInfoModel;
    version: number;
}

interface FoldingInfoRequest {
    id: number;
    snapshot: FoldingInfoSnapshot | null;
    cacheable: boolean;
    promise: Promise<boolean>;
    resolve: (result: boolean) => void;
}

interface FoldingInfoEditorTarget {
    getModel?: () => FoldingInfoModel | null;
}

interface UseJsonFoldingSummaryPrecomputeOptions {
    getOutputEditor: () => FoldingInfoEditorTarget | null | undefined;
    onRefreshDisplay?: () => void;
}

/** 超过 256MB 的文本不构建折叠统计，避免预计算本身拖垮页面。 */
const shouldPrecomputeJsonFoldingInfo = (charCount: number) => charCount <= FOLDING_PRECOMPUTE_MAX_CHARS;

/** 按文本大小返回折叠统计的防抖延迟，大文件延后到主线程空闲。 */
const getJsonFoldingInfoPrecomputeDelay = (charCount: number) => {
    if (charCount >= 128 * 1024 * 1024) return 1200;
    if (charCount >= 64 * 1024 * 1024) return 800;
    if (charCount >= getEffectiveLargeCharThreshold()) return 300;
    return 0;
};

/**
 * 预计算折叠后可展示的 n keys/n items 摘要。
 * 使用模型版本快照复用缓存；超过 10MB 在 Worker 中构建，旧请求会被取消。
 */
export const useJsonFoldingSummaryPrecompute = (options: UseJsonFoldingSummaryPrecomputeOptions) => {
    let disposed = false;
    let scheduledTimer: ReturnType<typeof setTimeout> | null = null;
    let foldingInfoWorker: Worker | null = null;
    let resolveFoldingInfoWorker: ((result: JsonFoldingSummaryIndex | null) => void) | null = null;
    let precomputedFoldingInfoIndex = createEmptyJsonFoldingSummaryIndex();
    let foldingInfoBuildRequestId = 0;
    let pendingRequest: FoldingInfoRequest | null = null;
    let precomputedSnapshot: FoldingInfoSnapshot | null = null;
    let precomputedIsReusable = false;
    const emptyIndex = createEmptyJsonFoldingSummaryIndex();

    const captureSnapshot = (): FoldingInfoSnapshot | null => {
        const model = options.getOutputEditor()?.getModel?.();
        return model && !model.isDisposed() ? { model, version: model.getVersionId() } : null;
    };
    const isSnapshotCurrent = (snapshot: FoldingInfoSnapshot | null) => {
        const model = options.getOutputEditor()?.getModel?.() ?? null;
        return snapshot ? model === snapshot.model && !model.isDisposed() && model.getVersionId() === snapshot.version : model === null;
    };
    const sameSnapshot = (a: FoldingInfoSnapshot | null, b: FoldingInfoSnapshot | null) =>
        a !== null && b !== null && a.model === b.model && a.version === b.version;
    const getFoldingSummaryIndex = () => isSnapshotCurrent(precomputedSnapshot) ? precomputedFoldingInfoIndex : emptyIndex;

    const detachAndTerminateWorker = (worker: Worker) => {
        worker.onmessage = null;
        worker.onerror = null;
        worker.onmessageerror = null;
        worker.terminate();
    };

    const stopWorker = () => {
        if (foldingInfoWorker) {
            detachAndTerminateWorker(foldingInfoWorker);
            foldingInfoWorker = null;
        }
        if (resolveFoldingInfoWorker) {
            resolveFoldingInfoWorker(null);
            resolveFoldingInfoWorker = null;
        }
    };

    const cancelFoldingInfoWorker = () => {
        foldingInfoBuildRequestId++;
        if (scheduledTimer !== null) clearTimeout(scheduledTimer);
        scheduledTimer = null;
        pendingRequest?.resolve(false);
        pendingRequest = null;
        stopWorker();
    };
    onBeforeUnmount(() => {
        disposed = true;
        resetPrecomputedFoldingInfo();
    });

    const resetPrecomputedFoldingInfo = () => {
        cancelFoldingInfoWorker();
        precomputedFoldingInfoIndex = emptyIndex;
        precomputedSnapshot = null;
        precomputedIsReusable = false;
    };

    const clearOutputFoldingInfo = () => {
        resetPrecomputedFoldingInfo();
        clearFoldingInfoDisplay(options.getOutputEditor());
    };

    /** 在独立 Worker 中构建摘要；超时/取消/旧请求统一 resolve null，不抛出。 */
    const buildFoldingInfoInWorker = (formattedText: string, requestId: number): Promise<JsonFoldingSummaryIndex | null> => {
        stopWorker();

        return new Promise((resolve) => {
            resolveFoldingInfoWorker = resolve;
            let worker: Worker;
            try {
                worker = new JsonFoldingInfoWorker();
                foldingInfoWorker = worker;
            } catch {
                resolveFoldingInfoWorker = null;
                resolve(null);
                return;
            }

            const cleanup = () => {
                if (foldingInfoWorker === worker) {
                    detachAndTerminateWorker(worker);
                    foldingInfoWorker = null;
                }
                if (resolveFoldingInfoWorker === resolve) {
                    resolveFoldingInfoWorker = null;
                }
            };

            worker.onmessage = (event: MessageEvent<{ id: number; startLines?: Uint32Array; counts?: Uint32Array; types?: Uint8Array; error?: string }>) => {
                const { id, startLines, counts, types, error } = event.data;
                cleanup();

                if (id !== requestId || error || !startLines || !counts || !types) {
                    resolve(null);
                    return;
                }

                resolve({
                    startLines,
                    counts,
                    types,
                });
            };

            const fail = () => { cleanup(); resolve(null); };
            worker.onerror = fail;
            worker.onmessageerror = fail;
            try {
                if (typeof TextEncoder !== 'undefined') {
                    const bytes = new TextEncoder().encode(formattedText);
                    formattedText = '';
                    worker.postMessage({ id: requestId, inputBuffer: bytes.buffer }, [bytes.buffer]);
                } else {
                    const payload = { id: requestId, input: formattedText };
                    formattedText = '';
                    worker.postMessage(payload);
                }
            } catch { fail(); }
        });
    };

    const isRequestCurrent = (request: FoldingInfoRequest) => !disposed && request.id === foldingInfoBuildRequestId
        && isSnapshotCurrent(request.snapshot);

    const refreshFoldingInfo = () => {
        // A detached display hook must not leave a completed Worker promise unsettled.
        try {
            if (options.onRefreshDisplay) {
                options.onRefreshDisplay();
            } else {
                refreshFoldingInfoDisplay(options.getOutputEditor());
            }
        } catch {}
    };

    const finishRequest = (request: FoldingInfoRequest, result: JsonFoldingSummaryIndex | null) => {
        const accepted = result !== null && isRequestCurrent(request);
        if (accepted) {
            precomputedFoldingInfoIndex = result;
            // Only model-sourced requests are reusable. A raw string need not be the model's value.
            precomputedSnapshot = request.snapshot;
            precomputedIsReusable = request.cacheable;
            refreshFoldingInfo();
        }
        if (pendingRequest === request) pendingRequest = null;
        request.resolve(accepted);
    };

    const runRequest = (request: FoldingInfoRequest, formattedText?: string) => {
        if (!isRequestCurrent(request)) { finishRequest(request, null); return; }
        const charCount = formattedText?.length ?? request.snapshot?.model.getValueLength();
        if (charCount === undefined || !shouldPrecomputeJsonFoldingInfo(charCount)) {
            finishRequest(request, null);
            return;
        }
        try {
            // Do not read or retain a full model string in timers, cache keys, or pending requests.
            let text = formattedText ?? request.snapshot!.model.getValue();
            formattedText = undefined;
            if (text.length >= getEffectiveLargeCharThreshold()) {
                const task = buildFoldingInfoInWorker(text, request.id);
                text = '';
                task.then(result => finishRequest(request, result), () => finishRequest(request, null));
            } else {
                const index = buildJsonFoldingSummaryIndex(text);
                text = '';
                finishRequest(request, index);
            }
        } catch {
            finishRequest(request, null);
        }
    };

    /** 发起预计算并复用同一模型版本的请求/结果；旧任务在排队前即取消。 */
    const requestPrecompute = (formattedText: string | undefined, delay: number | null): Promise<boolean> => {
        if (disposed) return Promise.resolve(false);
        const snapshot = captureSnapshot();
        const cacheable = formattedText === undefined && snapshot !== null;
        if (cacheable && precomputedIsReusable && sameSnapshot(precomputedSnapshot, snapshot)) {
            refreshFoldingInfo();
            return Promise.resolve(true);
        }
        if (cacheable && pendingRequest?.cacheable && sameSnapshot(pendingRequest.snapshot, snapshot)) {
            return pendingRequest.promise;
        }
        // Stop obsolete work now, rather than keeping its full Worker input alive during the debounce.
        cancelFoldingInfoWorker();
        precomputedFoldingInfoIndex = emptyIndex;
        precomputedSnapshot = null;
        precomputedIsReusable = false;
        let resolve!: (result: boolean) => void;
        const promise = new Promise<boolean>(done => { resolve = done; });
        const request: FoldingInfoRequest = { id: foldingInfoBuildRequestId, snapshot, cacheable, promise, resolve };
        pendingRequest = request;
        if (delay === null) {
            runRequest(request, formattedText);
        } else {
            scheduledTimer = setTimeout(() => {
                scheduledTimer = null;
                const text = formattedText;
                formattedText = undefined;
                runRequest(request, text);
            }, delay);
        }
        return promise;
    };

    const precomputeFoldingInfo = (formattedText?: string) => requestPrecompute(formattedText, null);
    const schedulePrecomputeFoldingInfo = (formattedText?: string, delay: number = 0) => requestPrecompute(formattedText, delay);

    return {
        getFoldingSummaryIndex,
        cancelFoldingInfoWorker,
        resetPrecomputedFoldingInfo,
        clearOutputFoldingInfo,
        precomputeFoldingInfo,
        schedulePrecomputeFoldingInfo,
        shouldPrecomputeFoldingInfo: shouldPrecomputeJsonFoldingInfo,
        getFoldingInfoPrecomputeDelay: getJsonFoldingInfoPrecomputeDelay,
    };
};
