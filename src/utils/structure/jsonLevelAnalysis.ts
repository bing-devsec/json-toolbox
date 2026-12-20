import { getEffectiveLargeCharThreshold, getRuntimeJsonComplexityThresholds } from '../jsonComplexity';
import type { JsonFormatterOptions } from '../jsonEngine/types';
import { hasLoneSurrogate } from '../workerTransfer';

import { analyzeJsonLevelInput, hasNonWhitespace, JSON_MAX_NESTING_LEVEL, type JsonLevelAnalysisMode, type JsonLevelAnalysisRequest, type JsonLevelAnalysisResponse } from './jsonLevelCore';

export const exceedsJsonNestingLimit = (input: string, options?: JsonFormatterOptions): boolean => {
    if (!hasNonWhitespace(input)) return false;
    try {
        const mode: JsonLevelAnalysisMode = input.length > getEffectiveLargeCharThreshold() ? 'structural' : 'compatible';
        return analyzeJsonLevelInput(input, mode, options) > JSON_MAX_NESTING_LEVEL;
    } catch {
        return false;
    }
};

export const exceedsJsonNestingLimitAsync = (input: string, options?: JsonFormatterOptions, createWorker: () => Worker = () => new Worker(new URL('../../workers/jsonLevelAnalysis.worker.ts', import.meta.url), { type: 'module' })): Promise<boolean> => {
    if (!hasNonWhitespace(input)) return Promise.resolve(false);
    const thresholds = getRuntimeJsonComplexityThresholds();
    if (input.length < thresholds.mediumChars || typeof Worker === 'undefined') {
        return Promise.resolve(exceedsJsonNestingLimit(input, options));
    }
    const largeThreshold = getEffectiveLargeCharThreshold(thresholds);
    const mode: JsonLevelAnalysisMode = input.length > largeThreshold ? 'structural' : 'compatible';
    const requestId = Date.now() + Math.random();
    return new Promise<boolean>((resolve) => {
        let worker: Worker | undefined;
        let settled = false;
        const finish = (result: boolean) => {
            if (settled) return;
            settled = true;
            if (worker) {
                worker.onmessage = null;
                worker.onerror = null;
                worker.onmessageerror = null;
                worker.terminate();
                worker = undefined;
            }
            resolve(result);
        };
        try {
            worker = createWorker();
            worker.onmessage = ({ data }: MessageEvent<JsonLevelAnalysisResponse>) => {
                if (data?.id !== requestId) return;
                const exceeded = Boolean(!data.error && typeof data.level === 'number' && Number.isInteger(data.level) && data.level > JSON_MAX_NESTING_LEVEL);
                finish(exceeded);
            };
            worker.onerror = () => finish(false);
            worker.onmessageerror = () => finish(false);
            if (input.length >= largeThreshold && typeof TextEncoder !== 'undefined' && (mode === 'structural' || !hasLoneSurrogate(input))) {
                const bytes = new TextEncoder().encode(input);
                input = '';
                worker.postMessage({ id: requestId, inputBuffer: bytes.buffer, mode, options } satisfies JsonLevelAnalysisRequest, [bytes.buffer]);
            } else {
                const payload: JsonLevelAnalysisRequest = { id: requestId, input, mode, options };
                input = '';
                worker.postMessage(payload);
            }
        } catch {
            finish(exceedsJsonNestingLimit(input, options));
        }
    });
};
