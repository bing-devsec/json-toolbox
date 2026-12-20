import { analyzeJsonLevelBytes, analyzeJsonLevelInput, type JsonLevelAnalysisRequest, type JsonLevelAnalysisResponse } from '../utils/structure/jsonLevelCore';

self.onmessage = (event: MessageEvent<JsonLevelAnalysisRequest>) => {
    const data = event.data;
    const { id, mode, options } = data;
    try {
        let level: number;
        if (data.inputBuffer instanceof ArrayBuffer) {
            const buffer = data.inputBuffer;
            data.inputBuffer = undefined;
            data.input = undefined;
            level = analyzeJsonLevelBytes(buffer, mode, options);
        } else {
            let input = data.input ?? '';
            data.input = undefined;
            data.inputBuffer = undefined;
            level = analyzeJsonLevelInput(input, mode, options);
            input = '';
        }
        self.postMessage({ id, level } satisfies JsonLevelAnalysisResponse);
    } catch (error) {
        data.input = undefined;
        data.inputBuffer = undefined;
        self.postMessage({
            id,
            error: error instanceof Error ? error.message : String(error),
        } satisfies JsonLevelAnalysisResponse);
    }
};
