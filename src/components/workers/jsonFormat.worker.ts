import { FORMAT_WORKER_TRANSFERABLE_MIN_CHARS, hasLoneSurrogate, type FormatWorkerMode } from '../utils/formatWorkerClient';
import { compressJsonText } from '../utils/jsonEngine/service';
import { JsonInputParseError, type JsonFormatterOptions } from '../utils/jsonEngine/types';
import { formatWithOptionalRepair } from '../utils/repair/jsonRepair';
import { saveRepairSnapshot } from '../utils/repair/repairSnapshots';
import { detectIllegalEscapes } from '../utils/sort/jsonStructure';

interface FormatWorkerRequest {
    input?: string;
    inputBuffer?: ArrayBuffer;
    options: JsonFormatterOptions;
    repairEnabled: boolean;
    mode?: FormatWorkerMode;
    recursive?: boolean;
}

function takeWorkerInput(data: FormatWorkerRequest): string {
    const text = data.inputBuffer instanceof ArrayBuffer
        ? new TextDecoder().decode(data.inputBuffer)
        : (data.input ?? '');
    data.input = undefined;
    data.inputBuffer = undefined;
    return text;
}

function postFormattedResult(box: { formatted: string }, comparisonId?: string, extra?: Record<string, unknown>): void {
    let formatted = box.formatted;
    box.formatted = '';
    if (formatted.length >= FORMAT_WORKER_TRANSFERABLE_MIN_CHARS && typeof TextEncoder !== 'undefined' && !hasLoneSurrogate(formatted)) {
        const bytes = new TextEncoder().encode(formatted);
        formatted = '';
        self.postMessage({ type: 'success', formattedBuffer: bytes.buffer, comparisonId, ...extra }, { transfer: [bytes.buffer] });
    } else {
        const payload = { type: 'success', formatted, comparisonId, ...extra };
        formatted = '';
        self.postMessage(payload);
    }
}

self.onmessage = async ({ data }: MessageEvent<FormatWorkerRequest>) => {
    try {
        const options = data.options;
        const mode = data.mode ?? 'format';

        if (mode === 'compress' || mode === 'compress-escape') {
            let input = takeWorkerInput(data);
            if (mode === 'compress-escape' && detectIllegalEscapes(input, 'json', true).hasIllegal) {
                input = '';
                self.postMessage({ type: 'error', code: 'illegal-escape', message: 'Illegal escape sequence detected' });
                return;
            }
            let compressed = compressJsonText(input, { ...options, arrayNewLine: true, encodingMode: false });
            input = '';
            if (mode === 'compress-escape') compressed = JSON.stringify(compressed);
            const outputBox = { formatted: compressed };
            compressed = '';
            postFormattedResult(outputBox);
            return;
        }

        if (mode === 'unescape') {
            let input = takeWorkerInput(data);
            const { unescapeJsonText } = await import('../utils/convert/jsonUnescape');
            const result = unescapeJsonText(input, {
                recursive: data.recursive ?? true,
                indentSize: options.indentSize,
                preserveNumberLiterals: options.preserveNumberLiterals,
            });
            input = '';
            if (!result.ok) {
                self.postMessage({
                    type: 'error',
                    code: result.code,
                    hasInconsistentEscape: result.hasInconsistentEscape,
                    message: result.error?.message || result.code,
                    location: result.error?.location,
                    parseDetail: result.error?.parseDetail,
                });
                return;
            }
            const outputBox = { formatted: result.text };
            result.text = '';
            postFormattedResult(outputBox, undefined, {
                messageKind: result.messageKind,
                hasInconsistentEscape: result.hasInconsistentEscape,
            });
            return;
        }

        const repairEnabled = data.repairEnabled;
        let inputForRepair = repairEnabled ? takeWorkerInput(data) : '';

        const result = await formatWithOptionalRepair(
            repairEnabled ? inputForRepair : takeWorkerInput(data),
            options,
            repairEnabled,
            (stage) => self.postMessage({ type: 'stage', stage }),
        );
        let comparisonId: string | undefined;
        if (result.repaired !== undefined) {
            self.postMessage({ type: 'stage', stage: 'saving' });
            comparisonId = await saveRepairSnapshot(inputForRepair, result.repaired, result.formatted);
            inputForRepair = '';
            result.repaired = undefined;
        } else {
            inputForRepair = '';
        }
        // Parsed objects and intermediate repair text stay in the Worker; terminate after delivery.
        postFormattedResult(result, comparisonId);
    } catch (error) {
        const location = error instanceof JsonInputParseError && error.lineNumber !== undefined
            ? { lineNumber: error.lineNumber, columnNumber: error.columnNumber ?? 1, offset: error.offset ?? 0 }
            : undefined;
        const parseDetail = error instanceof JsonInputParseError && error.parseCode
            ? { code: error.parseCode, token: error.parseToken }
            : undefined;
        self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error), location, parseDetail });
    }
};
