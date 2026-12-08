import { formatWithOptionalRepair } from '../utils/repair/jsonRepair';
import { saveRepairSnapshot } from '../utils/repair/repairSnapshots';
import { FORMAT_WORKER_TRANSFERABLE_MIN_CHARS } from '../utils/formatWorkerClient';
import type { JsonFormatterOptions } from '../utils/jsonEngine/types';

interface FormatWorkerRequest {
    input?: string;
    inputBuffer?: ArrayBuffer;
    options: JsonFormatterOptions;
    repairEnabled: boolean;
}

function takeWorkerInput(data: FormatWorkerRequest): string {
    const text = data.inputBuffer instanceof ArrayBuffer
        ? new TextDecoder().decode(data.inputBuffer)
        : (data.input ?? '');
    data.input = undefined;
    data.inputBuffer = undefined;
    return text;
}

self.onmessage = async ({ data }: MessageEvent<FormatWorkerRequest>) => {
    try {
        const options = data.options;
        const repairEnabled = data.repairEnabled;
        const inputForRepair = repairEnabled ? takeWorkerInput(data) : '';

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
            result.repaired = undefined;
        }
        // Parsed objects and intermediate repair text stay in the Worker; terminate after delivery.
        let formatted = result.formatted;
        result.formatted = '';
        if (formatted.length >= FORMAT_WORKER_TRANSFERABLE_MIN_CHARS && typeof TextEncoder !== 'undefined') {
            const bytes = new TextEncoder().encode(formatted);
            formatted = '';
            self.postMessage({ type: 'success', formattedBuffer: bytes.buffer, comparisonId }, { transfer: [bytes.buffer] });
        } else {
            self.postMessage({ type: 'success', formatted, comparisonId });
        }
    } catch (error) {
        self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    }
};
