import { FORMAT_WORKER_TRANSFERABLE_MIN_CHARS, hasLoneSurrogate } from '../formatWorkerClient';
import { BASE_JSON_COMPLEXITY_THRESHOLDS, getRuntimeJsonComplexityThresholds, JSON_MAX_FILE_SIZE } from '../jsonComplexity';

import { BUILTIN_SCAN_SYNC_MAX_CHARS, executeBuiltinJsonMasking, scanBuiltinMaskingCounts, type BuiltinMaskingConfig, type BuiltinScanCounts } from './builtinMasking';
import { executeJsonMasking, MaskingInvalidJsonError, type MaskingExecutionResult, type MaskingRule } from './maskingEngine';
import { sampleJsonSchemaForAutocomplete } from './pathAutocomplete';

export const MASKING_WORKER_THRESHOLD_CHARS = BASE_JSON_COMPLEXITY_THRESHOLDS.wrappedResizeDeferChars;

export interface MaskingAuxTask<T> {
    promise: Promise<T>;
    cancel: () => void;
}

export interface MaskingTask {
    promise: Promise<MaskingExecutionResult>;
    cancel: () => void;
}

export interface MaskingTaskOptions {
    defaultMaskedValue: string;
    indentSize?: number;
}

const defaultCreateMaskingWorker = (): Worker =>
    new Worker(new URL('../../workers/jsonMasking.worker.ts', import.meta.url), { type: 'module' });

function runMaskingTask(input: string, executeSync: () => MaskingExecutionResult, buildWorkerPayload: () => Record<string, unknown>, createWorker: () => Worker): MaskingTask {
    const useWorker = input.length >= getRuntimeJsonComplexityThresholds().wrappedResizeDeferChars && typeof Worker !== 'undefined';

    let worker: Worker | undefined;
    let settled = false;
    let rejectTask: (error: Error) => void = () => {};

    const finish = () => {
        settled = true;
        if (!worker) return;
        worker.onmessage = null;
        worker.onerror = null;
        worker.onmessageerror = null;
        worker.terminate();
        worker = undefined;
    };

    const promise = new Promise<MaskingExecutionResult>((resolve, reject) => {
        rejectTask = reject;

        if (!useWorker) {
            Promise.resolve().then(() => {
                if (settled) return;
                try {
                    const result = executeSync();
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
                    const maskedJson = data.maskedBuffer instanceof ArrayBuffer
                        ? new TextDecoder().decode(data.maskedBuffer)
                        : (data.maskedJson ?? '');
                    resolve({
                        maskedJson,
                        originalJson: data.originalJson ?? '',
                        maskedCount: data.maskedCount ?? 0,
                        comparisonId: typeof data.comparisonId === 'string' ? data.comparisonId : undefined,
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

            const basePayload = buildWorkerPayload();
            if (input.length >= FORMAT_WORKER_TRANSFERABLE_MIN_CHARS && typeof TextEncoder !== 'undefined' && !hasLoneSurrogate(input)) {
                const bytes = new TextEncoder().encode(input);
                worker.postMessage({ ...basePayload, inputBuffer: bytes.buffer }, [bytes.buffer]);
            } else {
                worker.postMessage({ ...basePayload, input });
            }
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

export function startMaskingTask(input: string, rules: MaskingRule[], options: MaskingTaskOptions, createWorker: () => Worker = defaultCreateMaskingWorker): MaskingTask {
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

    return runMaskingTask(
        input,
        () => executeJsonMasking(input, plainRules, options),
        () => ({
            rules: plainRules,
            defaultMaskedValue: options.defaultMaskedValue,
            indentSize: options.indentSize,
        }),
        createWorker,
    );
}

export function startBuiltinMaskingTask(input: string, config: BuiltinMaskingConfig, options: MaskingTaskOptions, createWorker: () => Worker = defaultCreateMaskingWorker): MaskingTask {
    const plainConfig: BuiltinMaskingConfig = {
        fields: [...config.fields],
        stringStrategy: config.stringStrategy,
        stringFixedValue: config.stringFixedValue,
        integerStrategy: config.integerStrategy,
    };

    return runMaskingTask(
        input,
        () => executeBuiltinJsonMasking(input, plainConfig, options),
        () => ({
            mode: 'builtin',
            builtinConfig: plainConfig,
            defaultMaskedValue: options.defaultMaskedValue,
            indentSize: options.indentSize,
        }),
        createWorker,
    );
}

function runAuxWorkerTask<T>(input: string, useWorker: boolean, mode: 'builtinScan' | 'autocompleteSchema', executeSync: () => T, extractResult: (data: Record<string, unknown>) => T, createWorker: () => Worker): MaskingAuxTask<T> {
    let worker: Worker | undefined;
    let settled = false;
    let rejectTask: (error: Error) => void = () => {};

    const finish = () => {
        settled = true;
        if (!worker) return;
        worker.onmessage = null;
        worker.onerror = null;
        worker.onmessageerror = null;
        worker.terminate();
        worker = undefined;
    };

    const promise = new Promise<T>((resolve, reject) => {
        rejectTask = reject;

        if (!useWorker) {
            Promise.resolve().then(() => {
                if (settled) return;
                try {
                    const result = executeSync();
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
                if (data?.type === 'scanSuccess' || data?.type === 'schemaSuccess') {
                    resolve(extractResult(data));
                } else {
                    reject(new Error(data?.message || 'JSON masking analysis failed'));
                }
            };
            worker.onerror = (event) => {
                if (settled) return;
                finish();
                reject(new Error(event.message || 'JSON masking analysis worker failed'));
            };
            worker.onmessageerror = () => {
                if (settled) return;
                finish();
                reject(new Error('JSON masking analysis worker result could not be read'));
            };

            if (input.length >= FORMAT_WORKER_TRANSFERABLE_MIN_CHARS && typeof TextEncoder !== 'undefined' && !hasLoneSurrogate(input)) {
                const bytes = new TextEncoder().encode(input);
                worker.postMessage({ mode, inputBuffer: bytes.buffer }, [bytes.buffer]);
            } else {
                worker.postMessage({ mode, input });
            }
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

export function startBuiltinScanTask(input: string, createWorker: () => Worker = defaultCreateMaskingWorker): MaskingAuxTask<BuiltinScanCounts | null> {
    const useWorker = input.length > BUILTIN_SCAN_SYNC_MAX_CHARS && typeof Worker !== 'undefined';
    return runAuxWorkerTask<BuiltinScanCounts | null>(
        input,
        useWorker,
        'builtinScan',
        () => scanBuiltinMaskingCounts(input, JSON_MAX_FILE_SIZE),
        (data) => (data.counts ?? null) as BuiltinScanCounts | null,
        createWorker,
    );
}

export function startAutocompleteSchemaTask(input: string, createWorker: () => Worker = defaultCreateMaskingWorker): MaskingAuxTask<unknown> {
    const useWorker = typeof Worker !== 'undefined';
    return runAuxWorkerTask<unknown>(
        input,
        useWorker,
        'autocompleteSchema',
        () => sampleJsonSchemaForAutocomplete(input),
        (data) => data.schema,
        createWorker,
    );
}
