import { hasLoneSurrogate } from '../formatWorkerClient';

import type { DiffLineChange } from './diffEngine';

export const DIFF_WORKER_TRANSFERABLE_MIN_CHARS = 2 * 1024 * 1024;
export const DIFF_WORKER_TERMINATE_MIN_CHARS = 2 * 1024 * 1024;

export interface DiffWorkerCompareResult {
    changes: DiffLineChange[];
    navigationChanges: DiffLineChange[];
}

export interface DiffWorkerCompareOptions {
    exact: boolean;
    totalCharsHint?: number;
}

export const createDiffWorkerController = (createWorker: () => Worker = () => new Worker(new URL('../../workers/jsonRepairDiff.worker.ts', import.meta.url), { type: 'module' }), onRuntimeError?: (message: string) => void) => {
    let worker: Worker | null = null;
    let busy = false;
    let activeRequestId = 0;
    let pendingReject: ((error: Error) => void) | null = null;
    let pendingIsLarge = false;

    const terminateWorker = () => {
        if (worker) {
            worker.onmessage = null;
            worker.onerror = null;
            worker.onmessageerror = null;
            worker.terminate();
            worker = null;
        }
        busy = false;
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
    };

    const compare = (leftInput: string | (() => string), rightInput: string | (() => string), options: DiffWorkerCompareOptions): Promise<DiffWorkerCompareResult> => {
        const estimatedChars = typeof leftInput === 'string' && typeof rightInput === 'string'
            ? leftInput.length + rightInput.length
            : (options.totalCharsHint ?? 0);
        const requestId = ++activeRequestId;

        if (busy) {
            const staleError = new Error('Cancelled');
            staleError.name = 'AbortError';
            rejectPending(staleError);
            terminateWorker();
        } else if (options.exact) {
            terminateWorker();
        }

        return new Promise<DiffWorkerCompareResult>((resolve, reject) => {
            pendingReject = reject;
            busy = true;
            pendingIsLarge = estimatedChars >= DIFF_WORKER_TERMINATE_MIN_CHARS;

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
                        if (pendingIsLarge) {
                            terminateWorker();
                        }
                        resolve({ changes, navigationChanges });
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

                // 先读取并编码左侧文本再读取右侧，避免超大字符串同时驻留引发内存峰值。
                let leftStr = typeof leftInput === 'function' ? leftInput() : leftInput;
                let totalChars = Math.max(estimatedChars, leftStr.length);
                const canEncode = typeof TextEncoder !== 'undefined';
                let leftBuffer: ArrayBuffer | undefined;
                if (canEncode && totalChars >= DIFF_WORKER_TRANSFERABLE_MIN_CHARS && !hasLoneSurrogate(leftStr)) {
                    const leftBytes = new TextEncoder().encode(leftStr);
                    leftStr = '';
                    leftBuffer = leftBytes.buffer;
                }

                let rightStr = typeof rightInput === 'function' ? rightInput() : rightInput;
                if (typeof rightInput === 'function' || typeof leftInput === 'function') {
                    totalChars = Math.max(totalChars, (leftBuffer ? totalChars : leftStr.length) + rightStr.length);
                }
                pendingIsLarge = totalChars >= DIFF_WORKER_TERMINATE_MIN_CHARS;

                if (canEncode && !leftBuffer && totalChars >= DIFF_WORKER_TRANSFERABLE_MIN_CHARS && leftStr && !hasLoneSurrogate(leftStr)) {
                    const leftBytes = new TextEncoder().encode(leftStr);
                    leftStr = '';
                    leftBuffer = leftBytes.buffer;
                }

                let rightBuffer: ArrayBuffer | undefined;
                if (canEncode && totalChars >= DIFF_WORKER_TRANSFERABLE_MIN_CHARS && !hasLoneSurrogate(rightStr)) {
                    const rightBytes = new TextEncoder().encode(rightStr);
                    rightStr = '';
                    rightBuffer = rightBytes.buffer;
                }

                const transfer: Transferable[] = [];
                if (leftBuffer) transfer.push(leftBuffer);
                if (rightBuffer) transfer.push(rightBuffer);

                const payload: Record<string, unknown> = {
                    type: 'compare',
                    requestId,
                    exact: options.exact,
                };
                if (leftBuffer) payload.leftBuffer = leftBuffer;
                else payload.leftText = leftStr;
                if (rightBuffer) payload.rightBuffer = rightBuffer;
                else payload.rightText = rightStr;

                leftStr = '';
                rightStr = '';
                if (transfer.length > 0) {
                    currentWorker.postMessage(payload, transfer);
                } else {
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
        cancel,
        dispose,
    };
};
