import { buildJsonFoldingSummaryIndex, buildJsonFoldingSummaryIndexFromBytes, type JsonFoldingSummaryIndex } from '../utils/monaco/foldingInfo';

interface FoldingInfoRequest {
    id: number;
    input?: string;
    inputBuffer?: ArrayBuffer;
}

interface FoldingInfoResponse {
    id: number;
    startLines?: Uint32Array;
    counts?: Uint32Array;
    types?: Uint8Array;
    error?: string;
}

self.onmessage = (event: MessageEvent<FoldingInfoRequest>) => {
    const data = event.data;
    const { id } = data;
    try {
        let index: JsonFoldingSummaryIndex;
        if (data.inputBuffer instanceof ArrayBuffer) {
            const buffer = data.inputBuffer;
            data.inputBuffer = undefined;
            data.input = undefined;
            index = buildJsonFoldingSummaryIndexFromBytes(new Uint8Array(buffer));
        } else {
            let input = data.input ?? '';
            data.input = undefined;
            data.inputBuffer = undefined;
            index = buildJsonFoldingSummaryIndex(input);
            input = '';
        }
        self.postMessage(
            {
                id,
                startLines: index.startLines,
                counts: index.counts,
                types: index.types,
            } satisfies FoldingInfoResponse,
            [index.startLines.buffer, index.counts.buffer, index.types.buffer],
        );
    } catch (error) {
        data.input = undefined;
        data.inputBuffer = undefined;
        self.postMessage({
            id,
            error: error instanceof Error ? error.message : String(error),
        } satisfies FoldingInfoResponse);
    }
};
