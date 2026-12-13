import type { JsonUnescapeMessageKind } from './convert/jsonUnescape';
import { BASE_JSON_COMPLEXITY_THRESHOLDS, getEffectiveLargeCharThreshold } from './jsonComplexity';
import { JsonInputParseError, type JsonFormatterOptions, type JsonParseErrorDetail, type JsonParseErrorLocation } from './jsonEngine/types';
import type { FormatStage } from './repair/jsonRepair';

export type FormatWorkerMode = 'format' | 'compress' | 'compress-escape' | 'unescape' | 'sort' | 'field-sort' | 'diff-sort' | 'schema-sample';
interface FormatWorkerResult { formatted: string; comparisonId?: string }
export interface FormatTask { promise: Promise<FormatWorkerResult>; cancel: () => void }
export interface SortSchemaSampleTask { promise: Promise<unknown>; cancel: () => void }
export interface UnescapeWorkerResult { text: string; messageKind: JsonUnescapeMessageKind; hasInconsistentEscape: boolean }
export interface UnescapeTask { promise: Promise<UnescapeWorkerResult>; cancel: () => void }
export const FORMAT_WORKER_TRANSFERABLE_MIN_CHARS = BASE_JSON_COMPLEXITY_THRESHOLDS.largeChars;
const SURROGATE_CHAR_RE = /[\uD800-\uDFFF]/;

/** Detect unpaired UTF-16 surrogates so Transferable UTF-8 encoding never corrupts them to U+FFFD. */
export const hasLoneSurrogate = (text: string): boolean => {
    if (!SURROGATE_CHAR_RE.test(text)) return false;
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
            if (i + 1 >= text.length) return true;
            const low = text.charCodeAt(i + 1);
            if (low < 0xdc00 || low > 0xdfff) return true;
            i++;
        } else if (code >= 0xdc00 && code <= 0xdfff) {
            return true;
        }
    }
    return false;
};

interface WorkerFailurePayload {
    message?: string;
    code?: string;
    path?: string;
    hasInconsistentEscape?: boolean;
    location?: JsonParseErrorLocation;
    parseDetail?: JsonParseErrorDetail;
}

const createWorkerFailure = (data: WorkerFailurePayload): Error => {
    const message = data.message || 'JSON processing failed';
    const err = (data.location && typeof data.location.lineNumber === 'number'
        ? new JsonInputParseError(message, data.location, data.parseDetail)
        : new Error(message)) as Error & { code?: string; path?: string; hasInconsistentEscape?: boolean };
    if (typeof data.code === 'string') err.code = data.code;
    if (typeof data.path === 'string') err.path = data.path;
    if (typeof data.hasInconsistentEscape === 'boolean') err.hasInconsistentEscape = data.hasInconsistentEscape;
    return err;
};

const defaultCreateFormatWorker = (): Worker => new Worker(new URL('../workers/jsonFormat.worker.ts', import.meta.url), { type: 'module' });

interface WorkerSuccessMessage extends WorkerFailurePayload {
    type?: string;
    stage?: FormatStage;
    formatted?: string;
    formattedBuffer?: ArrayBuffer;
    schema?: unknown;
    comparisonId?: string;
    messageKind?: JsonUnescapeMessageKind;
}

function runRawWorkerTask<T>(input: string, options: JsonFormatterOptions, repairEnabled: boolean, mode: FormatWorkerMode, onStage: (stage: FormatStage) => void, mapSuccess: (text: string, data: WorkerSuccessMessage) => T, extraPayload: Record<string, unknown>, createWorker: () => Worker): { promise: Promise<T>; cancel: () => void } {
    let worker: Worker | undefined;
    let settled = false;
    let rejectTask: (error: Error) => void;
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
        try {
            worker = createWorker();
            worker.onmessage = ({ data }: { data: WorkerSuccessMessage }) => {
                if (settled) return;
                if (data.type === 'stage' && data.stage) { onStage(data.stage); return; }
                finish();
                if (data.type === 'success') {
                    const text = data.formattedBuffer instanceof ArrayBuffer
                        ? new TextDecoder().decode(data.formattedBuffer)
                        : (data.formatted ?? '');
                    data.formattedBuffer = undefined;
                    data.formatted = undefined;
                    resolve(mapSuccess(text, data));
                } else {
                    reject(createWorkerFailure(data));
                }
            };
            worker.onerror = (event) => { if (!settled) { finish(); reject(new Error(event.message || 'JSON worker failed')); } };
            worker.onmessageerror = () => { if (!settled) { finish(); reject(new Error('JSON worker result could not be read')); } };
            const modeField = mode === 'format' ? {} : { mode };
            if (input.length >= getEffectiveLargeCharThreshold() && typeof TextEncoder !== 'undefined' && !hasLoneSurrogate(input)) {
                const bytes = new TextEncoder().encode(input);
                input = '';
                worker.postMessage({ inputBuffer: bytes.buffer, options, repairEnabled, ...modeField, ...extraPayload }, [bytes.buffer]);
            } else {
                const payload = { input, options, repairEnabled, ...modeField, ...extraPayload };
                input = '';
                worker.postMessage(payload);
            }
        } catch (error) { finish(); reject(error); }
    });
    return { promise, cancel: () => { if (!settled) { finish(); const error = new Error('Cancelled'); error.name = 'AbortError'; rejectTask(error); } } };
}

function runFormatWorkerTask(input: string, options: JsonFormatterOptions, repairEnabled: boolean, mode: 'format' | 'compress' | 'compress-escape', onStage: (stage: FormatStage) => void, createWorker: () => Worker): FormatTask {
    return runRawWorkerTask(input, options, repairEnabled, mode, onStage, (formatted, data) => ({ formatted, comparisonId: data.comparisonId }), {}, createWorker);
}

// Factory injection also allows testing real cancellation/stale delivery without a browser.
export function startFormatTask(input: string, options: JsonFormatterOptions, repairEnabled: boolean, onStage: (stage: FormatStage) => void, createWorker: () => Worker = defaultCreateFormatWorker): FormatTask {
    return runFormatWorkerTask(input, options, repairEnabled, 'format', onStage, createWorker);
}

export function startCompressTask(input: string, options: JsonFormatterOptions, escapeOutput: boolean = false, createWorker: () => Worker = defaultCreateFormatWorker): FormatTask {
    return runFormatWorkerTask(input, options, false, escapeOutput ? 'compress-escape' : 'compress', () => {}, createWorker);
}

export function startUnescapeTask(input: string, options: JsonFormatterOptions, recursive: boolean = true, createWorker: () => Worker = defaultCreateFormatWorker): UnescapeTask {
    return runRawWorkerTask(
        input, options, false, 'unescape', () => {},
        (text, data) => ({ text, messageKind: data.messageKind ?? 'success', hasInconsistentEscape: Boolean(data.hasInconsistentEscape) }),
        { recursive }, createWorker,
    );
}

export function startSortTask(input: string, options: JsonFormatterOptions, sortMethod: 'dictionary' | 'length', sortOrder: 'asc' | 'desc', createWorker: () => Worker = defaultCreateFormatWorker): FormatTask {
    return runRawWorkerTask(
        input, options, false, 'sort', () => {},
        (formatted) => ({ formatted }),
        { sortMethod, sortOrder }, createWorker,
    );
}

export function startFieldSortTask(input: string, options: JsonFormatterOptions, rootPath: string, fieldName: string, sortOrder: 'asc' | 'desc', createWorker: () => Worker = defaultCreateFormatWorker): FormatTask {
    return runRawWorkerTask(
        input, options, false, 'field-sort', () => {},
        (formatted) => ({ formatted }),
        { rootPath, fieldName, sortOrder }, createWorker,
    );
}

export function startDiffSortTask(input: string, options: JsonFormatterOptions, sortArrays: boolean, sortOrder: 'asc' | 'desc', createWorker: () => Worker = defaultCreateFormatWorker): FormatTask {
    return runRawWorkerTask(
        input, options, false, 'diff-sort', () => {},
        (formatted) => ({ formatted }),
        { sortArrays, sortOrder }, createWorker,
    );
}

export function startSortSchemaSampleTask(input: string, createWorker: () => Worker = defaultCreateFormatWorker): SortSchemaSampleTask {
    const options: JsonFormatterOptions = { indentSize: 2, arrayNewLine: true, preserveNumberLiterals: false, encodingMode: false };
    return runRawWorkerTask(
        input, options, false, 'schema-sample', () => {},
        (_text, data) => data.schema,
        {}, createWorker,
    );
}
