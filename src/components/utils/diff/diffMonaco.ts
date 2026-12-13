// Monaco 相关的纯操作：view zone 渲染、行块尺寸计算、保留 undo 的全文替换
import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

import { monacoApi } from '../monaco/monacoRuntime';

import type { DiffLineChange } from './diffEngine';
import { getDiffLineRangeInfo } from './diffLineRange';
import { getVisibleDiffViewZone } from './diffViewZoneGeometry';

export interface DiffViewZoneSpec {
    afterLineNumber: number;
    heightInPx: number;
    side: 'left' | 'right';
}

interface DiffViewZonePaint {
    top: number | null;
    height: number;
    side: 'left' | 'right';
    node: HTMLElement | null;
}

interface DiffViewZonePainter {
    zones: Map<string, DiffViewZonePaint>;
    render: (zone: DiffViewZonePaint) => void;
    remove: (zoneId: string) => void;
}

const viewZonePainters = new WeakMap<monaco.editor.IStandaloneCodeEditor, DiffViewZonePainter>();

const getDiffViewZonePainter = (editor: monaco.editor.IStandaloneCodeEditor): DiffViewZonePainter => {
    const existing = viewZonePainters.get(editor);
    if (existing) return existing;
    const zones = new Map<string, DiffViewZonePaint>();
    const container = document.createElement('div');
    container.className = 'diff-view-zone-painter';
    container.setAttribute('aria-hidden', 'true');
    container.style.pointerEvents = 'none';
    container.style.overflow = 'hidden';
    container.style.zIndex = '0';
    let viewportHeight = 0;
    const widget: monaco.editor.IOverlayWidget = {
        getId: () => 'json-tool-diff-view-zone-painter',
        getDomNode: () => container,
        getPosition: () => ({ preference: { top: 0, left: editor.getLayoutInfo().contentLeft } }),
    };
    const render = (zone: DiffViewZonePaint, scrollTopOverride?: number) => {
        const scrollTop = scrollTopOverride ?? editor.getScrollTop();
        const visible = getVisibleDiffViewZone(zone.top, zone.height, scrollTop, viewportHeight);
        if (!visible) {
            zone.node?.remove();
            zone.node = null;
            return;
        }
        if (!zone.node) {
            zone.node = document.createElement('div');
            zone.node.className = `diff-view-zone-spacer diff-view-zone-spacer-${zone.side}`;
            zone.node.style.position = 'absolute';
            zone.node.style.top = '0px';
            zone.node.style.left = '0px';
            container.appendChild(zone.node);
        }
        zone.node.style.transform = `translate3d(0px, ${visible.top || 0}px, 0px)`;
        zone.node.style.height = `${visible.height}px`;
        // Do not draw a new top border in the middle of a scrolled gap.
        zone.node.style.boxShadow = zone.top !== null && zone.top < scrollTop ? 'none' : '';
    };
    const updateLayout = () => {
        const layout = editor.getLayoutInfo();
        // Keep the line-number gutter visible, but paint all the way to the right
        // edge and full height so the gap matches the height of the missing row.
        viewportHeight = Math.max(0, layout.height);
        container.style.width = `${Math.max(0, layout.width - layout.contentLeft)}px`;
        container.style.setProperty('--json-tool-diff-scrollbar-width', `${layout.verticalScrollbarWidth}px`);
        container.style.height = `${viewportHeight}px`;
        const editorDom = typeof editor.getDomNode === 'function' ? editor.getDomNode() : null;
        editorDom?.style.setProperty('--json-tool-diff-gutter-width', `${Math.max(0, layout.contentLeft)}px`);
    };
    updateLayout();
    editor.addOverlayWidget(widget);
    const disposables = [
        editor.onDidLayoutChange(() => {
            updateLayout();
            editor.layoutOverlayWidget(widget);
            const scrollTop = editor.getScrollTop();
            zones.forEach((zone) => render(zone, scrollTop));
        }),
        editor.onDidScrollChange((event) => {
            if (event.scrollWidthChanged) updateLayout();
        }),
    ];
    editor.onDidDispose(() => {
        disposables.forEach((disposable) => disposable.dispose());
        zones.clear();
        container.remove();
        const editorDom = typeof editor.getDomNode === 'function' ? editor.getDomNode() : null;
        editorDom?.style.removeProperty('--json-tool-diff-gutter-width');
        viewZonePainters.delete(editor);
    });
    const painter: DiffViewZonePainter = {
        zones,
        render,
        remove: (zoneId) => {
            zones.get(zoneId)?.node?.remove();
            zones.delete(zoneId);
        },
    };
    viewZonePainters.set(editor, painter);
    return painter;
};


const clampViewZoneAfterLineNumber = (editor: monaco.editor.IStandaloneCodeEditor, afterLineNumber: number): number => {
    const model = editor.getModel();
    const lineCount = model?.getLineCount() ?? 1;
    return Math.max(0, Math.min(afterLineNumber, lineCount));
};

/**
 * 计算指定行号区间在 editor 中渲染的总像素高度。
 * 优先使用 monaco 内部 getBottomForLineNumber，缺失时回退到 top + lineHeight。
 */
export const getEditorBlockHeight = (editor: monaco.editor.IStandaloneCodeEditor, startLineNumber: number, endLineNumber: number): number => {
    if (endLineNumber < startLineNumber) return 0;
    const model = editor.getModel();
    if (!model) return 0;
    const lineCount = model.getLineCount();
    if (lineCount <= 0) return 0;
    const safeStart = Math.max(1, Math.min(startLineNumber, lineCount));
    const safeEnd = Math.max(safeStart, Math.min(endLineNumber, lineCount));
    const top = editor.getTopForLineNumber(safeStart);
    const lineHeight = editor.getOption(monacoApi.editor.EditorOption.lineHeight);
    const editorWithBottom = editor as monaco.editor.IStandaloneCodeEditor & {
        getBottomForLineNumber?: (lineNumber: number) => number;
    };

    if (typeof editorWithBottom.getBottomForLineNumber === 'function') {
        return Math.max(lineHeight, editorWithBottom.getBottomForLineNumber(safeEnd) - top);
    }
    if (safeEnd < lineCount) {
        return Math.max(lineHeight, editor.getTopForLineNumber(safeEnd + 1) - top);
    }
    return Math.max(lineHeight, editor.getTopForLineNumber(safeEnd) + lineHeight - top);
};

/**
 * 用 specs 替换 editor 上的全部 view zones。返回新创建的 zoneId 列表，
 * 以便调用方下次再次调用时把它当 currentZoneIds 传回来。
 */
export const replaceDiffViewZones = (editor: monaco.editor.IStandaloneCodeEditor | null, currentZoneIds: string[], specs: DiffViewZoneSpec[], options?: { skipRender?: boolean }): string[] => {
    if (!editor) return [];
    if (!currentZoneIds.length && !specs.length) return [];
    const painter = getDiffViewZonePainter(editor);
    const nextZoneIds: string[] = [];
    editor.changeViewZones((accessor) => {
        for (const zoneId of currentZoneIds) {
            accessor.removeZone(zoneId);
            painter.remove(zoneId);
        }
        for (const spec of specs) {
            const heightInPx = Math.max(0, Math.round(spec.heightInPx));
            if (heightInPx <= 0) continue;
            const spacerNode = document.createElement('div');
            // Keep the complete logical gap for alignment, but paint its background
            // in a viewport overlay. A millions-of-pixels DOM background is clipped
            // by browser size limits and Monaco's large-coordinate content layer.
            spacerNode.className = 'diff-view-zone-layout-spacer';
            spacerNode.setAttribute('aria-hidden', 'true');
            spacerNode.style.height = `${heightInPx}px`;
            spacerNode.style.pointerEvents = 'none';
            const paint: DiffViewZonePaint = { top: null, height: heightInPx, side: spec.side, node: null };
            const zoneId = accessor.addZone({
                afterLineNumber: clampViewZoneAfterLineNumber(editor, spec.afterLineNumber),
                heightInPx,
                domNode: spacerNode,
                suppressMouseDown: true,
                onComputedHeight: (height) => { paint.height = height; },
                onDomNodeTop: (top) => {
                    const absoluteTop = top + editor.getScrollTop();
                    // Monaco reports a negative document position for hidden zones.
                    paint.top = absoluteTop >= 0 ? absoluteTop : null;
                    painter.render(paint);
                },
            });
            painter.zones.set(zoneId, paint);
            nextZoneIds.push(zoneId);
        }
    });
    // Monaco's Margin ViewPart only listens to scroll/config changes, not onZonesChanged;
    // force a redraw so removing/updating huge `afterLineNumber: 0` zones resets `.margin` scroll transform/offset.
    if (!options?.skipRender && typeof editor.render === 'function') {
        editor.render(true);
    }
    return nextZoneIds;
};

/**
 * 根据 changes 算出左右两侧分别需要插入的 view zone specs：
 * 让左右某一侧"长出来"的差异块在另一侧补上等高的占位空白，
 * 从而在视觉上让两侧 diff 块对齐。
 */
export const buildDiffViewZoneSpecs = (leftEditor: monaco.editor.IStandaloneCodeEditor, rightEditor: monaco.editor.IStandaloneCodeEditor, changes: DiffLineChange[]): { leftSpecs: DiffViewZoneSpec[]; rightSpecs: DiffViewZoneSpec[] } => {
    const leftSpecs: DiffViewZoneSpec[] = [];
    const rightSpecs: DiffViewZoneSpec[] = [];

    const editorOption = monacoApi.editor?.EditorOption;
    const wordWrapOpt = editorOption?.wordWrap;
    const lineHeightOpt = editorOption?.lineHeight;
    const isNoWrap =
        wordWrapOpt !== undefined &&
        lineHeightOpt !== undefined &&
        typeof leftEditor.getOption === 'function' &&
        typeof rightEditor.getOption === 'function' &&
        leftEditor.getOption(wordWrapOpt) === 'off' &&
        rightEditor.getOption(wordWrapOpt) === 'off';
    const leftLineHeight = isNoWrap ? leftEditor.getOption(lineHeightOpt) : 0;
    const rightLineHeight = isNoWrap ? rightEditor.getOption(lineHeightOpt) : 0;

    for (const change of changes) {
        const { hasLeft, hasRight, leftLineCount, rightLineCount } = getDiffLineRangeInfo(change);
        const leftHeight = !hasLeft
            ? 0
            : isNoWrap
                ? leftLineCount * leftLineHeight
                : getEditorBlockHeight(leftEditor, change.originalStartLineNumber, change.originalEndLineNumber);
        const rightHeight = !hasRight
            ? 0
            : isNoWrap
                ? rightLineCount * rightLineHeight
                : getEditorBlockHeight(rightEditor, change.modifiedStartLineNumber, change.modifiedEndLineNumber);

        if (leftHeight === rightHeight) continue;

        if (leftHeight > rightHeight) {
            rightSpecs.push({
                afterLineNumber: hasRight ? change.modifiedEndLineNumber : change.modifiedStartLineNumber - 1,
                heightInPx: leftHeight - rightHeight,
                side: 'right',
            });
        } else {
            leftSpecs.push({
                afterLineNumber: hasLeft ? change.originalEndLineNumber : change.originalStartLineNumber - 1,
                heightInPx: rightHeight - leftHeight,
                side: 'left',
            });
        }
    }

    return { leftSpecs, rightSpecs };
};

/**
 * 计算某个 change 在两侧编辑器视觉中心的 Y 像素位置（用于跳转 / 同步按钮定位）。
 *
 * 关键事实：两侧通过 view zones 强制等高，因此差异块的"视觉范围"等于
 *   max(左侧实际文字高度, 右侧实际文字高度)
 * 同步箭头应该出现在"视觉范围"的几何中心，而不是某一侧实际文字的中心。
 *
 * 例如：左侧仅 1 行被删，右侧新增 10 行 ——
 *   旧逻辑：(左 1 行中心 + 右 5 行中心) / 2 ≈ 第 3 行 ❌（明显偏上）
 *   新逻辑：以 10 行的视觉块为准，按钮位于第 5~6 行中央 ✓
 */
export const getDiffChangeTop = (leftEditor: monaco.editor.IStandaloneCodeEditor, rightEditor: monaco.editor.IStandaloneCodeEditor, change: DiffLineChange): number => {
    const leftLineHeight = leftEditor.getOption(monacoApi.editor.EditorOption.lineHeight);
    const rightLineHeight = rightEditor.getOption(monacoApi.editor.EditorOption.lineHeight);
    const { hasLeft, hasRight, leftLineCount, rightLineCount } = getDiffLineRangeInfo(change);

    /** 计算某一侧"差异块顶部"的 Y 坐标（包含 view zone 之前的高度） */
    const getSideTop = (editor: monaco.editor.IStandaloneCodeEditor, startLineNumber: number) => {
        const lineCount = Math.max(1, editor.getModel()?.getLineCount() ?? 1);
        const safeLine = Math.max(1, Math.min(startLineNumber, lineCount));
        return editor.getTopForLineNumber(safeLine);
    };

    /** 计算某一侧实际文字内容的像素高度（不含 view zone 占位） */
    const getSideContentHeight = (editor: monaco.editor.IStandaloneCodeEditor, startLineNumber: number, endLineNumber: number, lineCount: number, lineHeight: number) => {
        if (lineCount <= 0) return 0;
        if (lineCount === 1) return lineHeight;
        return getEditorBlockHeight(editor, startLineNumber, endLineNumber);
    };

    if (hasLeft && hasRight) {
        const leftTop = getSideTop(leftEditor, change.originalStartLineNumber);
        const rightTop = getSideTop(rightEditor, change.modifiedStartLineNumber);
        const leftHeight = getSideContentHeight(leftEditor, change.originalStartLineNumber, change.originalEndLineNumber, leftLineCount, leftLineHeight);
        const rightHeight = getSideContentHeight(rightEditor, change.modifiedStartLineNumber, change.modifiedEndLineNumber, rightLineCount, rightLineHeight);
        // 视觉块高度 = 两侧最大值（短的一侧由 view zone 补齐）
        const visualHeight = Math.max(leftHeight, rightHeight);
        // 取两侧 top 平均值（理想情况下两侧 top 应相同；小差异时平均更稳定）
        const visualTop = (leftTop + rightTop) / 2;
        return visualTop + visualHeight / 2;
    }
    if (hasRight) {
        const top = getSideTop(rightEditor, change.modifiedStartLineNumber);
        const height = getSideContentHeight(rightEditor, change.modifiedStartLineNumber, change.modifiedEndLineNumber, rightLineCount, rightLineHeight);
        return top + height / 2;
    }
    if (hasLeft) {
        const top = getSideTop(leftEditor, change.originalStartLineNumber);
        const height = getSideContentHeight(leftEditor, change.originalStartLineNumber, change.originalEndLineNumber, leftLineCount, leftLineHeight);
        return top + height / 2;
    }
    return 0;
};

// Compatibility export for existing sorting callers.
export { replaceEditorValuePreservingUndo } from '../monaco/editorEdits';

/**
 * 自动布局某个 diff editor：优先按容器 rect 大小 layout，rect 不可用时回退默认 layout。
 */
export const layoutOneDiffEditor = (editor: monaco.editor.IStandaloneCodeEditor | null, container: HTMLElement | null) => {
    if (!editor || !container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
        editor.layout({ width: rect.width, height: rect.height });
    } else {
        editor.layout();
    }
};
