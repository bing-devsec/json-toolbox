import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

const FOLDING_ID = 'editor.contrib.folding';
const MAX_TRANSFER_REGIONS = 1_000_000;
type Editor = monaco.editor.IStandaloneCodeEditor;
type ViewState = monaco.editor.ICodeEditorViewState;
type FoldRange = { startLineNumber: number; endLineNumber: number; isCollapsed?: boolean; source?: number; checksum?: number };
interface FoldingRegionsConstructor {
    new (starts: Uint32Array, ends: Uint32Array, types?: Array<string | undefined>): FoldingRegionsLike;
    fromFoldRanges: (ranges: FoldRange[]) => FoldingRegionsLike;
    sanitizeAndMerge: (a: FoldRange[], b: FoldRange[], maxLineCount: number) => FoldRange[];
}
export interface FoldingRegionsLike {
    readonly length: number;
    readonly constructor: FoldingRegionsConstructor;
    getStartLineNumber(index: number): number;
    getEndLineNumber(index: number): number;
    getType(index: number): string | undefined;
    hasTypes(): boolean;
    isCollapsed(index: number): boolean;
    setCollapsed(index: number, isCollapsed: boolean): void;
    getSource(index: number): number;
    setSource(index: number, source: number): void;
}
interface FoldingModelLike {
    readonly textModel?: unknown;
    readonly regions?: FoldingRegionsLike;
    readonly onDidChange?: (listener: () => void) => { dispose: () => void };
    updatePost?: (regions: FoldingRegionsLike) => void;
    _getLinesChecksum?: (startLineNumber: number, endLineNumber: number) => number;
}
interface FoldingControllerLike extends monaco.editor.IEditorContribution {
    readonly foldingModel?: FoldingModelLike | null;
    readonly hiddenRangeModel?: { readonly _foldingModel?: FoldingModelLike | null };
    getFoldingModel?: () => Promise<FoldingModelLike | null> | undefined;
}
type FoldStamp = {
    version: number;
    language: string;
    controller: FoldingControllerLike | null;
    promise: unknown;
    folding: FoldingModelLike;
    regions: FoldingRegionsLike;
    cleanup?: () => void;
};
const currentFolding = new WeakMap<object, FoldStamp>();

const clearTransferFolding = (model: object): void => {
    const previous = currentFolding.get(model);
    if (!previous) return;
    currentFolding.delete(model);
    previous.cleanup?.();
};

const getController = (editor: Editor): FoldingControllerLike | null =>
    editor.getContribution(FOLDING_ID) as FoldingControllerLike | null;
const hasRegionsShape = (regions: unknown): regions is FoldingRegionsLike => {
    if (!regions || typeof regions !== 'object') return false;
    const candidate = regions as Partial<Record<keyof FoldingRegionsLike, unknown>> & {
        constructor?: Partial<FoldingRegionsConstructor>;
    };
    return Boolean(
        Number.isInteger(candidate.length)
        && (candidate.length as number) >= 0
        && (candidate.length as number) <= MAX_TRANSFER_REGIONS
        && (['getStartLineNumber', 'getEndLineNumber', 'getType', 'hasTypes', 'isCollapsed', 'setCollapsed', 'getSource', 'setSource'] as const)
            .every(key => typeof candidate[key] === 'function')
        && typeof candidate.constructor?.fromFoldRanges === 'function'
        && typeof candidate.constructor?.sanitizeAndMerge === 'function',
    );
};

/** Record only folding that was awaited and checked against the current model version.
 * A later native region replacement or text change invalidates this stamp automatically.
 */
export const rememberCurrentTransferFolding = (editor: Editor, folding: unknown): void => {
    const model = editor.getModel();
    if (!model || model.isDisposed() || !folding || typeof folding !== 'object') return;
    const candidate = folding as FoldingModelLike;
    const controller = getController(editor);
    if (candidate.textModel !== model || !hasRegionsShape(candidate.regions) || controller?.foldingModel !== candidate) {
        return;
    }
    clearTransferFolding(model);
    const regions = candidate.regions;
    const stamp: FoldStamp = {
        version: model.getVersionId(),
        language: model.getLanguageId(),
        controller,
        promise: controller.getFoldingModel?.(),
        folding: candidate,
        regions,
    };
    currentFolding.set(model, stamp);
    if (typeof candidate.onDidChange === 'function') {
        const disposable = candidate.onDidChange(() => {
            if (currentFolding.get(model) !== stamp) {
                disposable.dispose();
                return;
            }
            if (candidate.regions !== regions || controller?.foldingModel !== candidate) {
                clearTransferFolding(model);
            }
        });
        stamp.cleanup = () => disposable.dispose();
    }
};

const cloneRegions = (regions: FoldingRegionsLike): FoldingRegionsLike => {
    const starts = new Uint32Array(regions.length), ends = new Uint32Array(regions.length);
    const types = regions.hasTypes() ? new Array(regions.length) : undefined;
    for (let i = 0; i < regions.length; i++) {
        starts[i] = regions.getStartLineNumber(i);
        ends[i] = regions.getEndLineNumber(i);
        if (types) types[i] = regions.getType(i);
    }
    // Use the already loaded, source-guarded Monaco constructor. Importing folding runtime
    // here would move Monaco evaluation into the workbench's startup dependency graph.
    const copy = new regions.constructor(starts, ends, types);
    for (let i = 0; i < regions.length; i++) {
        copy.setCollapsed(i, regions.isCollapsed(i));
        copy.setSource(i, regions.getSource(i));
    }
    return copy;
};

interface TransferFoldingSnapshot {
    readonly lineCount: number;
    readonly language: string;
    readonly ranges: readonly FoldRange[];
    readonly topology: FoldingRegionsLike | null;
}

/** The view state must have just been saved from this editor, before its content changes. */
export const captureTransferFolding = (editor: Editor, viewState: ViewState | null, unchangedText = true): TransferFoldingSnapshot | null => {
    const model = editor.getModel(), state = viewState?.contributionsState?.[FOLDING_ID];
    if (!model || model.isDisposed() || !state || state.lineCount !== model.getLineCount()) return null;
    const ranges = state.collapsedRegions ?? [];
    if (!Array.isArray(ranges) || ranges.length > MAX_TRANSFER_REGIONS || ranges.some((range: FoldRange) =>
        !range || !Number.isInteger(range.startLineNumber) || !Number.isInteger(range.endLineNumber)
        || range.startLineNumber < 1 || range.endLineNumber <= range.startLineNumber || range.endLineNumber > state.lineCount
        || (range.source !== undefined && range.source !== 0 && range.source !== 1 && range.source !== 2)
        || (range.checksum !== undefined && !Number.isFinite(range.checksum)))) return null;
    const stamp = currentFolding.get(model), controller = getController(editor), folding = controller?.foldingModel;
    let topology: FoldingRegionsLike | null = null;
    if (unchangedText && stamp && controller && stamp.version === model.getVersionId() && stamp.language === model.getLanguageId()
        && stamp.controller === controller && stamp.promise === controller.getFoldingModel?.() && stamp.folding === folding
        && stamp.regions === folding?.regions && hasRegionsShape(stamp.regions)) {
        try { topology = cloneRegions(stamp.regions); } catch { /* Unsupported runtime stays on the native memento path. */ }
    } else if (stamp) {
        clearTransferFolding(model);
    }
    return { lineCount: state.lineCount, language: model.getLanguageId(), ranges, topology };
};

const getTargetFolding = (editor: Editor, snapshot: TransferFoldingSnapshot | null): FoldingModelLike | null => {
    const model = editor.getModel(), controller = getController(editor), folding = controller?.foldingModel;
    return snapshot && model && !model.isDisposed() && model.getLineCount() === snapshot.lineCount
        && folding?.textModel === model && controller?.hiddenRangeModel?._foldingModel === folding && typeof folding.updatePost === 'function'
        && typeof folding._getLinesChecksum === 'function' && hasRegionsShape(folding.regions) ? folding : null;
};

const getRestoredRanges = (snapshot: TransferFoldingSnapshot, folding: FoldingModelLike, unchangedText: boolean): FoldRange[] => {
    const ranges: FoldRange[] = [];
    for (const range of snapshot.ranges) {
        const checksum = folding._getLinesChecksum?.(range.startLineNumber + 1, range.endLineNumber);
        // A trusted indentation-only transformation preserves logical line numbers. Rebase
        // its endpoint checksum; unchanged text retains Monaco's original validation.
        if (!unchangedText || !range.checksum || range.checksum === checksum) ranges.push({ ...range, checksum });
    }
    return ranges;
};

/** Replace stale destination folds in one event, without an intermediate unfoldAll.
 * The caller proves that the transfer is current and its transform preserves line numbers.
 * Native provider computation is deliberately left running.
 */
export const restoreTransferFolding = (editor: Editor, snapshot: TransferFoldingSnapshot | null, viewState: ViewState, unchangedText: boolean, isCurrent: () => boolean, runViewRestore: (callback: () => void) => void = callback => callback()): boolean => {
    if (!isCurrent()) return false;
    const folding = getTargetFolding(editor, snapshot);
    if (!folding || !folding.regions || !snapshot || typeof folding.updatePost !== 'function') return false;
    const Regions = folding.regions.constructor;
    const regions = unchangedText && snapshot.topology && snapshot.topology.constructor === Regions
        && editor.getModel()?.getLanguageId() === snapshot.language
        ? snapshot.topology
        : Regions.fromFoldRanges(Regions.sanitizeAndMerge([], getRestoredRanges(snapshot, folding, unchangedText), snapshot.lineCount));
    if (!isCurrent() || getTargetFolding(editor, snapshot) !== folding) return false;
    folding.updatePost(regions);
    if (!isCurrent()) return true;
    const contributionsState = { ...viewState.contributionsState };
    delete contributionsState[FOLDING_ID];
    runViewRestore(() => { editor.restoreViewState({ ...viewState, contributionsState }); });
    return true;
};

/** Small models may recreate their folding controller on nextTick. An unknown adapter
 * stays on native restoration, but no old completion may affect a newer editor/model.
 */
export const restoreTransferFoldingWhenReady = async (editor: Editor, snapshot: TransferFoldingSnapshot | null, viewState: ViewState, unchangedText: boolean, isCurrent: () => boolean, runViewRestore: (callback: () => void) => void = callback => callback()): Promise<void> => {
    if (!isCurrent()) return;
    const controller = getController(editor);
    const folding = await controller?.getFoldingModel?.();
    if (!isCurrent() || !controller || getController(editor) !== controller || (folding && controller.foldingModel !== folding)) return;
    if (restoreTransferFolding(editor, snapshot, viewState, unchangedText, isCurrent, runViewRestore)) return;
    // setValue destroys the old fold decorations. The native update awaited above therefore
    // already discarded those old collapsed ranges; an extra asynchronous unfold is unsafe.
    let restoredState = viewState;
    const model = editor.getModel();
    if (!unchangedText && snapshot && model?.getLineCount() === snapshot.lineCount
        && controller?.foldingModel?.textModel === model && typeof controller.foldingModel._getLinesChecksum === 'function') {
        restoredState = { ...viewState, contributionsState: { ...viewState.contributionsState,
            [FOLDING_ID]: { ...viewState.contributionsState[FOLDING_ID], collapsedRegions: getRestoredRanges(snapshot, controller.foldingModel, false) } } };
    }
    if (isCurrent()) runViewRestore(() => { editor.restoreViewState(restoredState); });
};
