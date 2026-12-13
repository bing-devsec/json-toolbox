import { FORMAT_WORKER_TRANSFERABLE_MIN_CHARS, hasLoneSurrogate } from '../utils/formatWorkerClient';
import { JSON_MAX_FILE_SIZE } from '../utils/jsonComplexity';
import { executeBuiltinJsonMasking, scanBuiltinMaskingCounts, type BuiltinMaskingConfig } from '../utils/masking/builtinMasking';
import { executeJsonMasking, type MaskingRule } from '../utils/masking/maskingEngine';
import { saveMaskingSnapshot } from '../utils/masking/maskingSnapshots';
import { sampleJsonSchemaForAutocomplete } from '../utils/masking/pathAutocomplete';

interface MaskingWorkerRequest {
    mode?: 'custom' | 'builtin' | 'builtinScan' | 'autocompleteSchema';
    input?: string;
    inputBuffer?: ArrayBuffer;
    rules?: MaskingRule[];
    builtinConfig?: BuiltinMaskingConfig;
    defaultMaskedValue?: string;
    indentSize?: number;
}

function takeWorkerInput(data: MaskingWorkerRequest): string {
    const text = data.inputBuffer instanceof ArrayBuffer
        ? new TextDecoder().decode(data.inputBuffer)
        : (data.input ?? '');
    data.input = undefined;
    data.inputBuffer = undefined;
    return text;
}

self.onmessage = async ({ data }: MessageEvent<MaskingWorkerRequest>) => {
    try {
        let input = takeWorkerInput(data);
        if (data.mode === 'builtinScan') {
            const counts = scanBuiltinMaskingCounts(input, JSON_MAX_FILE_SIZE);
            input = '';
            self.postMessage({ type: 'scanSuccess', counts });
            return;
        }
        if (data.mode === 'autocompleteSchema') {
            const schema = sampleJsonSchemaForAutocomplete(input);
            input = '';
            self.postMessage({ type: 'schemaSuccess', schema });
            return;
        }

        const defaultMaskedValue = data.defaultMaskedValue ?? '';
        const result = data.mode === 'builtin' && data.builtinConfig
            ? executeBuiltinJsonMasking(input, data.builtinConfig, {
                defaultMaskedValue,
                indentSize: data.indentSize,
            })
            : executeJsonMasking(input, data.rules ?? [], {
                defaultMaskedValue,
                indentSize: data.indentSize,
            });
        input = '';

        let comparisonId: string | undefined;
        if (result.maskedCount > 0) {
            try {
                comparisonId = await saveMaskingSnapshot(result.originalJson, result.maskedJson);
                result.originalJson = '';
            } catch {
                // Keep originalJson so the main thread can retry or degrade cleanly.
            }
        } else {
            result.originalJson = '';
        }

        const maskedJson = result.maskedJson;
        result.maskedJson = '';
        if (maskedJson.length >= FORMAT_WORKER_TRANSFERABLE_MIN_CHARS && typeof TextEncoder !== 'undefined' && !hasLoneSurrogate(maskedJson)) {
            const bytes = new TextEncoder().encode(maskedJson);
            self.postMessage(
                {
                    type: 'success',
                    maskedBuffer: bytes.buffer,
                    originalJson: result.originalJson,
                    maskedCount: result.maskedCount,
                    comparisonId,
                },
                { transfer: [bytes.buffer] },
            );
            result.originalJson = '';
        } else {
            const payload = {
                type: 'success',
                maskedJson,
                originalJson: result.originalJson,
                maskedCount: result.maskedCount,
                comparisonId,
            };
            result.originalJson = '';
            self.postMessage(payload);
        }
    } catch (error) {
        const code = error instanceof Error && error.name === 'MaskingInvalidJsonError' ? 'INVALID_JSON' : 'MASK_FAILED';
        self.postMessage({
            type: 'error',
            code,
            message: error instanceof Error ? error.message : String(error),
        });
    }
};
