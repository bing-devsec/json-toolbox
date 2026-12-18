import { computeLineDiff, refineRepairLineChanges } from '../utils/diff/diffEngine';

interface CompareWorkerPayload {
    type: 'compare';
    requestId?: number;
    exact?: boolean;
    left?: string[];
    right?: string[];
    leftText?: string;
    rightText?: string;
    leftBuffer?: ArrayBuffer;
    rightBuffer?: ArrayBuffer;
}

const decodeLines = (lines?: string[], text?: string, buffer?: ArrayBuffer): string[] => {
    if (buffer instanceof ArrayBuffer || Object.prototype.toString.call(buffer) === '[object ArrayBuffer]') {
        const decoded = new TextDecoder().decode(buffer);
        return decoded.split(/\r\n|\r|\n/);
    }
    if (typeof text === 'string') {
        return text.split(/\r\n|\r|\n/);
    }
    if (Array.isArray(lines)) {
        return lines;
    }
    return [];
};

self.onmessage = ({ data }: MessageEvent<CompareWorkerPayload>) => {
    try {
        if (data.type === 'compare') {
            let leftLines = decodeLines(data.left, data.leftText, data.leftBuffer);
            let rightLines = decodeLines(data.right, data.rightText, data.rightBuffer);
            const requestId = data.requestId;
            const exact = data.exact !== false;

            // 在分配 diff 内存前立即释放传入负载的引用。
            data.left = undefined;
            data.right = undefined;
            data.leftText = undefined;
            data.rightText = undefined;
            data.leftBuffer = undefined;
            data.rightBuffer = undefined;

            const navigationChanges = computeLineDiff(leftLines, rightLines, { exact });
            const computedChanges = exact
                ? refineRepairLineChanges(leftLines, rightLines, navigationChanges)
                : navigationChanges;

            leftLines = [];
            rightLines = [];

            self.postMessage({
                type: 'changes',
                requestId,
                changes: computedChanges,
                navigationChanges,
            });
        }
    } catch (error) {
        self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    }
};
