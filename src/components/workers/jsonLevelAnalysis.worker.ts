import { analyzeJsonLevelInput, type JsonLevelAnalysisRequest, type JsonLevelAnalysisResponse } from '../utils/sort/jsonLevelAnalysis';

self.onmessage = (event: MessageEvent<JsonLevelAnalysisRequest>) => {
    const { id, input, mode, options } = event.data;
    try {
        const level = analyzeJsonLevelInput(input, mode, options);
        self.postMessage({ id, level } satisfies JsonLevelAnalysisResponse);
    } catch (error) {
        self.postMessage({
            id,
            error: error instanceof Error ? error.message : String(error),
        } satisfies JsonLevelAnalysisResponse);
    }
};
