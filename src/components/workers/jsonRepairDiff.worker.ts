import { computeInlineDiff, computeLineDiff, refineRepairLineChanges, type DiffLineChange } from '../utils/diff/diffEngine';
import { findFirstIntersectingChangeIndex } from '../utils/diff/diffViewport';

interface CompareWorkerPayload {
    type: 'compare';
    requestId?: number;
    exact?: boolean;
    keepText?: boolean;
    left?: string[];
    right?: string[];
    leftText?: string;
    rightText?: string;
    leftBuffer?: ArrayBuffer;
    rightBuffer?: ArrayBuffer;
}

interface InlineWorkerPayload {
    type: 'inline';
    start: number;
    end: number;
    requestId: number;
}

let left: string[] = [];
let right: string[] = [];
let changes: DiffLineChange[] = [];
let navigationIndexes: number[] = [];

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

const buildNavigationIndexes = (refined: DiffLineChange[], navigationChanges: DiffLineChange[]): number[] => {
    let index = 0;
    return refined.map((change) => {
        while (
            index + 1 < navigationChanges.length &&
            change.originalStartLineNumber >= navigationChanges[index + 1].originalStartLineNumber &&
            change.modifiedStartLineNumber >= navigationChanges[index + 1].modifiedStartLineNumber
        ) {
            index++;
        }
        return index;
    });
};

self.onmessage = ({ data }: MessageEvent<CompareWorkerPayload | InlineWorkerPayload>) => {
    try {
        if (data.type === 'compare') {
            let leftLines = decodeLines(data.left, data.leftText, data.leftBuffer);
            let rightLines = decodeLines(data.right, data.rightText, data.rightBuffer);
            const requestId = data.requestId;
            const exact = data.exact !== false;
            const keepText = data.keepText !== undefined ? Boolean(data.keepText) : exact;

            // Release incoming payload references immediately before diff allocation.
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
            const navIndexes = exact ? buildNavigationIndexes(computedChanges, navigationChanges) : [];

            if (keepText) {
                left = leftLines;
                right = rightLines;
                changes = computedChanges;
                navigationIndexes = navIndexes;
            } else {
                left = [];
                right = [];
                changes = [];
                navigationIndexes = [];
                leftLines = [];
                rightLines = [];
            }

            self.postMessage({
                type: 'changes',
                requestId,
                changes: computedChanges,
                navigationChanges,
            });
        } else if (data.type === 'inline') {
            const inline = [];
            const firstIndex = findFirstIntersectingChangeIndex(changes, 'right', data.start);
            // Character comparison is restricted to visible lines, not the entire large document.
            for (let changeIndex = firstIndex; changeIndex < changes.length; changeIndex++) {
                const c = changes[changeIndex];
                if (c.modifiedStartLineNumber > data.end) break;
                const leftLen = c.originalEndLineNumber - c.originalStartLineNumber + 1;
                const rightLen = c.modifiedEndLineNumber - c.modifiedStartLineNumber + 1;
                const pairedLen = Math.min(leftLen, rightLen);
                if (pairedLen <= 0) continue;
                const pairedRightEnd = c.modifiedStartLineNumber + pairedLen - 1;
                const start = Math.max(c.modifiedStartLineNumber, data.start);
                const end = Math.min(pairedRightEnd, data.end);
                for (let line = start; line <= end; line++) {
                    const leftLine = c.originalStartLineNumber + line - c.modifiedStartLineNumber;
                    const result = computeInlineDiff(left[leftLine - 1] || '', right[line - 1] || '');
                    if (result) {
                        inline.push({
                            changeIndex: navigationIndexes[changeIndex] ?? changeIndex,
                            leftLine,
                            rightLine: line,
                            ...result,
                        });
                    }
                }
            }
            self.postMessage({ type: 'inline', inline, requestId: data.requestId });
        }
    } catch (error) {
        self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    }
};
