import {
    executeJsonMasking,
    MaskingInvalidJsonError,
    type MaskingExecutionResult,
    type MaskingRule,
} from './maskingEngine';

export const MASKING_WORKER_THRESHOLD_CHARS = 200 * 1024;

export interface MaskingTask {
    promise: Promise<MaskingExecutionResult>;
    cancel: () => void;
}

export interface MaskingTaskOptions {
    defaultMaskedValue: string;
    indentSize?: number;
}

export function startMaskingTask(
    input: string,
    rules: MaskingRule[],
    options: MaskingTaskOptions,
    createWorker: () => Worker = () =>
        new Worker(new URL('../../workers/jsonMasking.worker.ts', import.meta.url), { type: 'module' }),
): MaskingTask {
    const plainRules: MaskingRule[] = rules.map((rule) => ({
        name: rule.name,
        isSaved: rule.isSaved,
        fieldPaths: rule.fieldPaths.map((fp) => ({
            fieldPath: fp.fieldPath,
            strategy: fp.strategy,
            prefixLength: fp.prefixLength,
            suffixLength: fp.suffixLength,
            maskChar: fp.maskChar,
            fixedValue: fp.fixedValue,
        })),
    }));

    const useWorker = input.length >= MASKING_WORKER_THRESHOLD_CHARS && typeof Worker !== 'undefined';

    let worker: Worker | undefined;
    let settled = false;
    let rejectTask: (error: Error) => void = () => {};

    const finish = () => {
        settled = true;
        worker?.terminate();
        worker = undefined;
    };

    const promise = new Promise<MaskingExecutionResult>((resolve, reject) => {
        rejectTask = reject;

        if (!useWorker) {
            Promise.resolve().then(() => {
                if (settled) return;
                try {
                    const result = executeJsonMasking(input, plainRules, options);
                    if (settled) return;
                    finish();
                    resolve(result);
                } catch (error) {
                    if (settled) return;
                    finish();
                    reject(error);
                }
            });
            return;
        }

        try {
            worker = createWorker();
            worker.onmessage = ({ data }) => {
                if (settled) return;
                finish();
                if (data?.type === 'success') {
                    resolve({
                        maskedJson: data.maskedJson,
                        originalJson: data.originalJson,
                        maskedCount: data.maskedCount,
                    });
                } else if (data?.code === 'INVALID_JSON') {
                    reject(new MaskingInvalidJsonError(data.message || 'Invalid JSON input'));
                } else {
                    reject(new Error(data?.message || 'JSON masking failed'));
                }
            };
            worker.onerror = (event) => {
                if (settled) return;
                finish();
                reject(new Error(event.message || 'JSON masking worker failed'));
            };
            worker.onmessageerror = () => {
                if (settled) return;
                finish();
                reject(new Error('JSON masking worker result could not be read'));
            };
            worker.postMessage({
                input,
                rules: plainRules,
                defaultMaskedValue: options.defaultMaskedValue,
                indentSize: options.indentSize,
            });
        } catch (error) {
            finish();
            reject(error);
        }
    });

    return {
        promise,
        cancel: () => {
            if (!settled) {
                finish();
                const error = new Error('Cancelled');
                error.name = 'AbortError';
                rejectTask(error);
            }
        },
    };
}
