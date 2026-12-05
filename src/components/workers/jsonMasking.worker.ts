import { executeJsonMasking, type MaskingRule } from '../utils/masking/maskingEngine';

interface MaskingWorkerRequest {
    input: string;
    rules: MaskingRule[];
    defaultMaskedValue: string;
    indentSize?: number;
}

self.onmessage = ({ data }: MessageEvent<MaskingWorkerRequest>) => {
    try {
        const result = executeJsonMasking(data.input, data.rules, {
            defaultMaskedValue: data.defaultMaskedValue,
            indentSize: data.indentSize,
        });
        self.postMessage({ type: 'success', ...result });
    } catch (error) {
        const code = error instanceof Error && error.name === 'MaskingInvalidJsonError' ? 'INVALID_JSON' : 'MASK_FAILED';
        self.postMessage({
            type: 'error',
            code,
            message: error instanceof Error ? error.message : String(error),
        });
    }
};
