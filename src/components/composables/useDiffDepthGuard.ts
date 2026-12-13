import { hasLoneSurrogate } from '../utils/formatWorkerClient';
import { getEffectiveLargeCharThreshold } from '../utils/jsonComplexity';
import { analyzeJsonLevelInput, getJsonLevelAnalysisPlan, JSON_MAX_NESTING_LEVEL, type JsonLevelAnalysisResponse } from '../utils/sort/jsonLevelAnalysis';
import JsonLevelAnalysisWorker from '../workers/jsonLevelAnalysis.worker?worker';

export type DiffDepthSide = 'left' | 'right';

export interface DiffDepthRangeLike {
    startLineNumber: number;
    startColumn: number;
    endLineNumber: number;
    endColumn: number;
    isEmpty: () => boolean;
}

export interface DiffDepthModelLike {
    isDisposed: () => boolean;
    getVersionId: () => number;
    getLineCount: () => number;
    getValueLength: () => number;
    getValue: () => string;
    getFullModelRange: () => DiffDepthRangeLike;
}

export interface DiffDepthEditLike {
    range: DiffDepthRangeLike;
    text: string;
}

export interface DiffDepthEditorLike {
    getModel: () => DiffDepthModelLike | null;
    executeEdits: (source: string, edits: DiffDepthEditLike[]) => unknown;
}

export interface UseDiffDepthGuardOptions {
    getEditor: (side: DiffDepthSide) => DiffDepthEditorLike | null;
    isDisabled?: () => boolean;
    showDepthLimitError: () => void;
    createWorker?: () => Worker;
}

interface DepthRequest {
    id: number;
    model: DiffDepthModelLike;
    version: number;
}

interface SideState {
    timer: number | null;
    clearTimer: number | null;
    worker: Worker | null;
    requestId: number;
    activeRequest: DepthRequest | null;
}

const createSideState = (): SideState => ({
    timer: null,
    clearTimer: null,
    worker: null,
    requestId: 0,
    activeRequest: null,
});

/**
 * Enforces the 99-level JSON nesting limit independently on Diff Left/Right editors.
 */
export const useDiffDepthGuard = (options: UseDiffDepthGuardOptions) => {
    let disposed = false;
    const states: Record<DiffDepthSide, SideState> = {
        left: createSideState(),
        right: createSideState(),
    };
    const createWorker = options.createWorker ?? (() => new JsonLevelAnalysisWorker());

    const isCurrent = (side: DiffDepthSide, request: DepthRequest): boolean => {
        const state = states[side];
        return (
            !disposed &&
            !options.isDisabled?.() &&
            request.id === state.requestId &&
            !request.model.isDisposed() &&
            options.getEditor(side)?.getModel() === request.model &&
            request.model.getVersionId() === request.version
        );
    };

    const detachAndTerminateWorker = (target: Worker) => {
        target.onmessage = null;
        target.onerror = null;
        target.onmessageerror = null;
        target.terminate();
    };

    const stopWorker = (side: DiffDepthSide) => {
        const state = states[side];
        state.activeRequest = null;
        if (state.worker) {
            detachAndTerminateWorker(state.worker);
            state.worker = null;
        }
    };

    const cancel = (side: DiffDepthSide) => {
        const state = states[side];
        state.requestId++;
        if (state.timer !== null) {
            window.clearTimeout(state.timer);
            state.timer = null;
        }
        if (state.clearTimer !== null) {
            window.clearTimeout(state.clearTimer);
            state.clearTimer = null;
        }
        stopWorker(side);
    };

    const rejectTooDeep = (side: DiffDepthSide, request: DepthRequest) => {
        if (!isCurrent(side, request)) return;
        const state = states[side];
        options.showDepthLimitError();
        state.clearTimer = window.setTimeout(() => {
            state.clearTimer = null;
            if (!isCurrent(side, request)) return;
            const editor = options.getEditor(side);
            const fullRange = request.model.getFullModelRange();
            if (editor && !fullRange.isEmpty()) {
                editor.executeEdits('clear-diff-depth-limit', [{ range: fullRange, text: '' }]);
            }
        }, 100);
    };

    const runWorkerAnalysis = (side: DiffDepthSide, request: DepthRequest, input: string, mode: 'compatible' | 'structural') => {
        const state = states[side];
        stopWorker(side);
        let ownWorker: Worker;
        try {
            ownWorker = createWorker();
        } catch {
            return;
        }
        state.worker = ownWorker;
        state.activeRequest = request;

        ownWorker.onmessage = (event: MessageEvent<JsonLevelAnalysisResponse>) => {
            if (state.worker !== ownWorker) return;
            const { id, level, error } = event.data;
            const currentRequest = state.activeRequest;
            if (!currentRequest || id !== currentRequest.id) return;
            detachAndTerminateWorker(ownWorker);
            state.worker = null;
            state.activeRequest = null;
            if (!isCurrent(side, currentRequest)) return;
            if (!error && typeof level === 'number' && Number.isInteger(level) && level > JSON_MAX_NESTING_LEVEL) {
                rejectTooDeep(side, currentRequest);
            }
        };

        const handleWorkerFailure = () => {
            if (state.worker !== ownWorker) return;
            detachAndTerminateWorker(ownWorker);
            state.worker = null;
            state.activeRequest = null;
        };
        ownWorker.onerror = handleWorkerFailure;
        ownWorker.onmessageerror = handleWorkerFailure;

        try {
            if (input.length >= getEffectiveLargeCharThreshold() && typeof TextEncoder !== 'undefined' && (mode === 'structural' || !hasLoneSurrogate(input))) {
                const bytes = new TextEncoder().encode(input);
                input = '';
                ownWorker.postMessage({ id: request.id, inputBuffer: bytes.buffer, mode }, [bytes.buffer]);
            } else {
                const payload = { id: request.id, input, mode };
                input = '';
                ownWorker.postMessage(payload);
            }
        } catch {
            handleWorkerFailure();
        }
    };

    const schedule = (side: DiffDepthSide) => {
        cancel(side);
        if (disposed || options.isDisabled?.()) return;
        const editor = options.getEditor(side);
        const model = editor?.getModel();
        if (!model || model.isDisposed() || model.getValueLength() === 0) return;

        const state = states[side];
        const request: DepthRequest = { id: state.requestId, model, version: model.getVersionId() };
        const plan = getJsonLevelAnalysisPlan(model.getValueLength(), model.getLineCount());

        state.timer = window.setTimeout(() => {
            state.timer = null;
            if (!isCurrent(side, request)) return;
            let value = model.getValue();
            if (!value.trim()) return;

            if (plan.useWorker) {
                runWorkerAnalysis(side, request, value, plan.mode);
                value = '';
                return;
            }
            try {
                const level = analyzeJsonLevelInput(value, plan.mode);
                value = '';
                if (level > JSON_MAX_NESTING_LEVEL) {
                    rejectTooDeep(side, request);
                }
            } catch {
                // Invalid syntax is already reported by Monaco diagnostics; ignore here.
            }
        }, plan.delay);
    };

    const dispose = () => {
        disposed = true;
        cancel('left');
        cancel('right');
    };

    return {
        schedule,
        cancel,
        dispose,
    };
};
