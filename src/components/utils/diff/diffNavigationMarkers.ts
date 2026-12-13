import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

import { monacoApi } from '../monaco/monacoRuntime';

import type { DiffLineChange } from './diffEngine';
import { getAlignedDiffNavigationBounds, getVisibleDiffNavigationMarker, type DiffNavigationBounds } from './diffNavigation';

export interface DiffNavigationMarker {
    widget: monaco.editor.IOverlayWidget;
    node: HTMLElement;
    bar: HTMLElement;
    position: monaco.editor.IOverlayWidgetPositionCoordinates;
    animation: Animation | null;
}

export const createDiffNavigationMarker = (editor: monaco.editor.IStandaloneCodeEditor, side: 'left' | 'right'): DiffNavigationMarker => {
    const node = document.createElement('div');
    node.className = 'diff-navigation-marker';
    node.dataset.side = side;
    node.setAttribute('aria-hidden', 'true');
    node.style.display = 'none';
    const bar = document.createElement('div');
    bar.className = 'diff-navigation-marker-bar';
    node.appendChild(bar);
    const position = { top: 0, left: 0 };
    const widget: monaco.editor.IOverlayWidget = {
        getId: () => `json-tool-diff-navigation-${side}`,
        getDomNode: () => node,
        getPosition: () => ({ preference: { ...position } }),
    };
    editor.addOverlayWidget(widget);
    return { node, bar, widget, position, animation: null };
};

export const hideDiffNavigationMarkers = (markers: Array<DiffNavigationMarker | null>): void => {
    for (const marker of markers) {
        if (!marker) continue;
        marker.animation?.cancel();
        marker.animation = null;
        marker.node.style.display = 'none';
    }
};

export const getSideNavigationBounds = (editor: monaco.editor.IStandaloneCodeEditor, start: number, end: number): DiffNavigationBounds | null => {
    if (end < start) return null;
    const lineCount = editor.getModel()?.getLineCount() ?? 1;
    const safeStart = Math.max(1, Math.min(start, lineCount));
    const safeEnd = Math.max(safeStart, Math.min(end, lineCount));
    return { top: editor.getTopForLineNumber(safeStart), bottom: editor.getBottomForLineNumber(safeEnd) };
};

export const getNavigationBounds = (leftEditor: monaco.editor.IStandaloneCodeEditor | null, rightEditor: monaco.editor.IStandaloneCodeEditor | null, change: DiffLineChange, largeRepairDiff: boolean): { left: DiffNavigationBounds | null; right: DiffNavigationBounds | null } => {
    if (!leftEditor || !rightEditor) return { left: null, right: null };
    const left = getSideNavigationBounds(leftEditor, change.originalStartLineNumber, change.originalEndLineNumber);
    const right = getSideNavigationBounds(rightEditor, change.modifiedStartLineNumber, change.modifiedEndLineNumber);
    if (!largeRepairDiff) {
        const aligned = getAlignedDiffNavigationBounds(left, right);
        return { left: aligned, right: aligned };
    }
    const insertionPoint = (editor: monaco.editor.IStandaloneCodeEditor, start: number): DiffNavigationBounds => {
        const lineCount = editor.getModel()?.getLineCount() ?? 1;
        const top = editor.getTopForLineNumber(Math.max(1, Math.min(start, lineCount)));
        return { top, bottom: top + editor.getOption(monacoApi.editor.EditorOption.lineHeight) };
    };
    return {
        left: left ?? insertionPoint(leftEditor, change.originalStartLineNumber),
        right: right ?? insertionPoint(rightEditor, change.modifiedStartLineNumber),
    };
};

export interface UpdateNavigationMarkerPairOptions {
    leftEditor: monaco.editor.IStandaloneCodeEditor | null;
    rightEditor: monaco.editor.IStandaloneCodeEditor | null;
    leftMarker: DiffNavigationMarker | null;
    rightMarker: DiffNavigationMarker | null;
    change: DiffLineChange | undefined;
    activeDiffIndex: number;
    comparisonBusy: boolean;
    largeRepairDiff: boolean;
    animate: boolean;
}

export const updateNavigationMarkerPair = (options: UpdateNavigationMarkerPairOptions): void => {
    const {
        leftEditor,
        rightEditor,
        leftMarker,
        rightMarker,
        change,
        activeDiffIndex,
        comparisonBusy,
        largeRepairDiff,
        animate,
    } = options;
    if (!change || !leftEditor || !rightEditor || comparisonBusy) {
        hideDiffNavigationMarkers([leftMarker, rightMarker]);
        return;
    }

    const bounds = getNavigationBounds(leftEditor, rightEditor, change, largeRepairDiff);
    const update = (editor: monaco.editor.IStandaloneCodeEditor, marker: DiffNavigationMarker | null, target: DiffNavigationBounds | null) => {
        if (!marker) return;
        const layout = editor.getLayoutInfo();
        const visible = target && getVisibleDiffNavigationMarker(target, editor.getScrollTop(), layout.height);
        if (!visible) {
            marker.node.style.display = 'none';
            return;
        }
        marker.position.top = visible.top;
        marker.position.left = layout.decorationsLeft + Math.max(0, layout.decorationsWidth - 4);
        marker.node.style.height = `${visible.height}px`;
        marker.node.style.display = '';
        marker.node.dataset.diffIndex = String(activeDiffIndex);
        editor.layoutOverlayWidget(marker.widget);
        const prefersReducedMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (animate && !prefersReducedMotion) {
            marker.animation?.cancel();
            marker.animation = marker.bar.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
        }
    };

    update(leftEditor, leftMarker, bounds.left);
    update(rightEditor, rightMarker, bounds.right);
};
