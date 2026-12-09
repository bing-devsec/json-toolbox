import type { DiffLineChange, InlineDiffSegment } from './diffEngine';

export const DIFF_WORKER_TRANSFERABLE_MIN_CHARS = 2 * 1024 * 1024;
export const DIFF_WORKER_TERMINATE_MIN_CHARS = 2 * 1024 * 1024;

export interface DiffWorkerCompareResult {
    changes: DiffLineChange[];
    navigationChanges: DiffLineChange[];
}

export interface DiffWorkerCompareOptions {
    exact: boolean;
    keepText?: boolean;
}

export interface DiffWorkerInlineRow {
    changeIndex: number;
    leftLine: number;
    rightLine: number;
    leftSegments: InlineDiffSegment[];
    rightSegments: InlineDiffSegment[];
    tooLarge: boolean;
}

export interface DiffWorkerInlineMessage {
    inline: DiffWorkerInlineRow[];
    requestId: number;
}

export const createDiffWorkerController = (
    createWorker: () => Worker = () => new Worker(new URL('../../workers/jsonRepairDiff.worker.ts', import.meta.url), { type: 'module' }),
    onRuntimeError?: (message: string) => void,
) => {
    let worker: Worker | null = null;
    let busy = false;
    let activeRequestId = 0;
    let pendingReject: ((error: Error) => void) | null = null;
    let pendingKeepText = false;
    let pendingIsLarge = false;
    let inlineHandler: ((msg: DiffWorkerInlineMessage) => void) | null = null;

    const terminateWorker = () => {
        if (worker) {
            worker.terminate();
            worker = null;
        }
        busy = false;
        pendingKeepText = false;
        pendingIsLarge = false;
    };

    const rejectPending = (error: Error) => {
        const reject = pendingReject;
        pendingReject = null;
        reject?.(error);
    };

    const cancel = () => {
        activeRequestId++;
        const error = new Error('Cancelled');
        error.name = 'AbortError';
        rejectPending(error);
        terminateWorker();
    };

    const dispose = () => {
        cancel();
        inlineHandler = null;
    };

    const onInline = (handler: ((msg: DiffWorkerInlineMessage) => void) | null) => {
        inlineHandler = handler;
    };

    const requestInline = (start: number, end: number, requestId: number): boolean => {
        if (!worker || busy) return false;
        worker.postMessage({ type: 'inline', start, end, requestId });
        return true;
    };

    const compare = (
        leftText: string,
        rightText: string,
        options: DiffWorkerCompareOptions,
    ): Promise<DiffWorkerCompareResult> => {
        const keepText = options.keepText ?? options.exact;
        const totalChars = leftText.length + rightText.length;
        const isLarge = totalChars >= DIFF_WORKER_TERMINATE_MIN_CHARS;
        const requestId = ++activeRequestId;

        if (busy) {
            const staleError = new Error('Cancelled');
            staleError.name = 'AbortError';
            rejectPending(staleError);
            terminateWorker();
        } else if (options.exact || pendingKeepText || keepText) {
            terminateWorker();
        }

        return new Promise<DiffWorkerCompareResult>((resolve, reject) => {
            pendingReject = reject;
            busy = true;
            pendingKeepText = keepText;
            pendingIsLarge = isLarge;

            try {
                if (!worker) {
                    worker = createWorker();
                }
                const currentWorker = worker;

                currentWorker.onmessage = ({ data }) => {
                    if (worker !== currentWorker) return;
                    if (data?.type === 'changes') {
                        if (data.requestId !== undefined && data.requestId !== requestId) return;
                        busy = false;
                        pendingReject = null;
                        const changes = data.changes ?? [];
                        const navigationChanges = data.navigationChanges ?? changes;
                        if (!pendingKeepText && pendingIsLarge) {
                            terminateWorker();
                        }
                        resolve({ changes, navigationChanges });
                    } else if (data?.type === 'inline') {
                        inlineHandler?.({ inline: data.inline ?? [], requestId: data.requestId });
                    } else if (data?.type === 'error') {
                        const hadPending = pendingReject !== null;
                        const message = data.message || 'Diff worker failed';
                        terminateWorker();
                        if (hadPending) rejectPending(new Error(message));
                        else onRuntimeError?.(message);
                    }
                };

                currentWorker.onerror = (event) => {
                    if (worker !== currentWorker) return;
                    const hadPending = pendingReject !== null;
                    const message = event.message || 'Diff worker failed';
                    terminateWorker();
                    if (hadPending) rejectPending(new Error(message));
                    else onRuntimeError?.(message);
                };

                currentWorker.onmessageerror = () => {
                    if (worker !== currentWorker) return;
                    const hadPending = pendingReject !== null;
                    const message = 'Diff worker result could not be read';
                    terminateWorker();
                    if (hadPending) rejectPending(new Error(message));
                    else onRuntimeError?.(message);
                };

                if (totalChars >= DIFF_WORKER_TRANSFERABLE_MIN_CHARS && typeof TextEncoder !== 'undefined') {
                    const encoder = new TextEncoder();
                    const leftBytes = encoder.encode(leftText);
                    leftText = '';
                    const rightBytes = encoder.encode(rightText);
                    rightText = '';
                    currentWorker.postMessage(
                        {
                            type: 'compare',
                            requestId,
                            exact: options.exact,
                            keepText,
                            leftBuffer: leftBytes.buffer,
                            rightBuffer: rightBytes.buffer,
                        },
                        [leftBytes.buffer, rightBytes.buffer],
                    );
                } else {
                    const payload = {
                        type: 'compare',
                        requestId,
                        exact: options.exact,
                        keepText,
                        leftText,
                        rightText,
                    };
                    leftText = '';
                    rightText = '';
                    currentWorker.postMessage(payload);
                }
            } catch (error) {
                terminateWorker();
                const err = error instanceof Error ? error : new Error(String(error));
                err.name = 'DiffWorkerInitError';
                rejectPending(err);
            }
        });
    };

    return {
        compare,
        requestInline,
        onInline,
        cancel,
        dispose,
        isBusy: () => busy,
        hasWorker: () => worker !== null,
    };
};
