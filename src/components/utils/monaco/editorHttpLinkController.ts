import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

import { detectHttpLinksInLine, findHttpLinkAtPosition, MAX_LINE_DECORATION_SCAN_LENGTH, openHttpLinkSafely, type DetectedHttpLink } from './editorHttpLinks';

export interface EditorHttpLinkLabels {
    openLink: string;
    tooltipOpen: string;
    tooltipHintMac: string;
    tooltipHintOther: string;
}

export interface WorkbenchLinkLabelSource {
    ctxOpenLink: string;
    linkTooltipOpen: string;
    linkTooltipHintMac: string;
    linkTooltipHintOther: string;
}

const DEFAULT_HTTP_LINK_LABELS: EditorHttpLinkLabels = {
    openLink: 'Open Link',
    tooltipOpen: 'Open link',
    tooltipHintMac: '⌘+Click',
    tooltipHintOther: 'Ctrl+Click',
};

/** Maps SettingsTxt (or partial fallback) into the compact label object used by the link controller. */
export const pickEditorHttpLinkLabels = (txt?: WorkbenchLinkLabelSource): EditorHttpLinkLabels => txt ? { openLink: txt.ctxOpenLink, tooltipOpen: txt.linkTooltipOpen, tooltipHintMac: txt.linkTooltipHintMac, tooltipHintOther: txt.linkTooltipHintOther } : DEFAULT_HTTP_LINK_LABELS;

export interface AttachEditorHttpLinksOptions {
    getLabels: () => EditorHttpLinkLabels;
    isMac?: boolean;
    openLink?: (url: string) => boolean;
}

interface HoveredLinkTarget {
    lineNumber: number;
    link: DetectedHttpLink;
}

const CONTENT_TEXT_TARGET = 6;
const VISIBLE_LINE_PADDING = 5;
const MAX_VISIBLE_SCAN_LINES = 200;
const MAX_VIEWPORT_LINK_DECORATIONS = 500;
const CONTENT_REFRESH_DEBOUNCE_MS = 120;
const TOOLTIP_SHOW_DELAY_MS = 220;
const TOOLTIP_HIDE_DELAY_MS = 180;
const VIEWPORT_EDGE_MARGIN = 8;
const LINK_HOVER_WINDOW_RADIUS = 4096;

const detectIsMacPlatform = (): boolean => typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent || '');

const hasModifierForOpen = (event: { metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean } | null | undefined, isMac: boolean): boolean => {
    if (!event || event.altKey) return false;
    return isMac ? Boolean(event.metaKey && !event.ctrlKey) : Boolean(event.ctrlKey && !event.metaKey);
};

const createLineLinkRange = (lineNumber: number, link: DetectedHttpLink): monaco.IRange => ({
    startLineNumber: lineNumber,
    startColumn: link.startColumn,
    endLineNumber: lineNumber,
    endColumn: link.endColumn,
});

/**
 * Attaches lightweight viewport-scoped HTTP/HTTPS link decorations, Cmd/Ctrl+Click opening,
 * hover open-link pill, and right-click Open Link context menu action to a Monaco editor.
 */
export const attachEditorHttpLinks = (editor: monaco.editor.IStandaloneCodeEditor, options: AttachEditorHttpLinksOptions): monaco.IDisposable => {
    if (typeof editor?.createDecorationsCollection !== 'function') return { dispose: () => {} };
    const isMac = options.isMac ?? detectIsMacPlatform();
    const triggerOpenLink = options.openLink ?? ((url: string) => openHttpLinkSafely(url));
    const linkDecorations = editor.createDecorationsCollection();
    const activeDecorations = editor.createDecorationsCollection();
    const hasHttpLinkKey = editor.createContextKey?.<boolean>('jsonToolHasHttpLink', false) ?? { set: () => {} };

    let disposed = false;
    let rafId: number | null = null;
    let contentTimer: ReturnType<typeof setTimeout> | null = null;
    let tooltipShowTimer: ReturnType<typeof setTimeout> | null = null;
    let tooltipHideTimer: ReturnType<typeof setTimeout> | null = null;

    let hoveredTarget: HoveredLinkTarget | null = null;
    let shownTooltipTarget: HoveredLinkTarget | null = null;
    let contextLinkUrl: string | null = null;
    let modifierHeld = false;
    let tooltipEl: HTMLDivElement | null = null;
    let tooltipBtn: HTMLButtonElement | null = null;
    let tooltipLabelEl: HTMLSpanElement | null = null;
    let tooltipHintEl: HTMLSpanElement | null = null;
    let lastScannedModel: monaco.editor.ITextModel | null = null;
    let lastScannedVersionId = -1;
    let lastScannedRangesKey = '';

    const resetViewportScanCache = () => {
        lastScannedModel = null;
        lastScannedVersionId = -1;
        lastScannedRangesKey = '';
    };

    const readBoundedLinePrefix = (model: monaco.editor.ITextModel, lineNumber: number): string => {
        if (
            typeof model.getLineLength === 'function'
            && typeof model.getValueInRange === 'function'
            && model.getLineLength(lineNumber) > MAX_LINE_DECORATION_SCAN_LENGTH
        ) {
            return model.getValueInRange({
                startLineNumber: lineNumber,
                startColumn: 1,
                endLineNumber: lineNumber,
                endColumn: MAX_LINE_DECORATION_SCAN_LENGTH + 1,
            });
        }
        return model.getLineContent(lineNumber);
    };

    const clearTimer = (timer: ReturnType<typeof setTimeout> | null): null => {
        if (timer !== null) clearTimeout(timer);
        return null;
    };

    const findLinkAtModelPosition = (position: monaco.IPosition | null | undefined): HoveredLinkTarget | null => {
        if (!position) return null;
        const model = editor.getModel();
        if (!model || model.isDisposed()) return null;
        if (position.lineNumber < 1 || position.lineNumber > model.getLineCount()) return null;
        const lineLength = typeof model.getLineLength === 'function' ? model.getLineLength(position.lineNumber) : -1;
        if (lineLength > MAX_LINE_DECORATION_SCAN_LENGTH && typeof model.getValueInRange === 'function') {
            const windowStart = Math.max(1, position.column - LINK_HOVER_WINDOW_RADIUS);
            const windowEnd = Math.min(lineLength + 1, position.column + LINK_HOVER_WINDOW_RADIUS);
            const windowText = model.getValueInRange({
                startLineNumber: position.lineNumber,
                startColumn: windowStart,
                endLineNumber: position.lineNumber,
                endColumn: windowEnd,
            });
            const localLink = findHttpLinkAtPosition(windowText, position.column - windowStart + 1);
            return localLink
                ? {
                      lineNumber: position.lineNumber,
                      link: {
                          ...localLink,
                          startColumn: localLink.startColumn + windowStart - 1,
                          endColumn: localLink.endColumn + windowStart - 1,
                      },
                  }
                : null;
        }
        const link = findHttpLinkAtPosition(model.getLineContent(position.lineNumber), position.column);
        return link ? { lineNumber: position.lineNumber, link } : null;
    };

    const syncContextLinkAtPosition = (position: monaco.IPosition | null | undefined): HoveredLinkTarget | null => {
        const hit = findLinkAtModelPosition(position);
        contextLinkUrl = hit?.link.url ?? null;
        hasHttpLinkKey.set(Boolean(hit));
        return hit;
    };

    const refreshActiveHighlight = () => {
        if (disposed || !modifierHeld || !hoveredTarget) {
            activeDecorations.clear();
            return;
        }
        activeDecorations.set([{
            range: createLineLinkRange(hoveredTarget.lineNumber, hoveredTarget.link),
            options: { inlineClassName: 'json-tool-http-link--active' },
        }]);
    };

    const hideTooltipNow = () => {
        tooltipShowTimer = clearTimer(tooltipShowTimer);
        tooltipHideTimer = clearTimer(tooltipHideTimer);
        shownTooltipTarget = null;
        if (tooltipEl) tooltipEl.style.display = 'none';
    };

    const scheduleTooltipHide = () => {
        tooltipShowTimer = clearTimer(tooltipShowTimer);
        if (tooltipHideTimer !== null || !shownTooltipTarget) return;
        tooltipHideTimer = setTimeout(() => {
            tooltipHideTimer = null;
            hideTooltipNow();
        }, TOOLTIP_HIDE_DELAY_MS);
    };

    const ensureTooltipElement = (): boolean => {
        if (tooltipEl) return true;
        if (typeof document === 'undefined' || !document.body) return false;
        const root = document.createElement('div');
        root.className = 'json-tool-link-tooltip';
        root.style.display = 'none';

        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'json-tool-link-tooltip-btn';

        const labelSpan = document.createElement('span');
        labelSpan.className = 'json-tool-link-tooltip-label';

        const hintSpan = document.createElement('span');
        hintSpan.className = 'json-tool-link-tooltip-hint';

        button.appendChild(labelSpan);
        button.appendChild(hintSpan);
        root.appendChild(button);

        const onPointerEnter = () => {
            tooltipHideTimer = clearTimer(tooltipHideTimer);
        };
        const onPointerLeave = () => {
            scheduleTooltipHide();
        };
        const onButtonClick = (event: MouseEvent) => {
            event.preventDefault();
            event.stopPropagation();
            const targetUrl = shownTooltipTarget?.link.url;
            hideTooltipNow();
            if (targetUrl) triggerOpenLink(targetUrl);
        };
        const onButtonMouseDown = (event: MouseEvent) => {
            event.preventDefault();
        };

        root.addEventListener('pointerenter', onPointerEnter);
        root.addEventListener('pointerleave', onPointerLeave);
        button.addEventListener('mousedown', onButtonMouseDown);
        button.addEventListener('click', onButtonClick);

        const scopeHost = editor.getContainerDomNode?.()?.closest?.('.json-tool-root');
        (scopeHost || document.body).appendChild(root);

        tooltipEl = root;
        tooltipBtn = button;
        tooltipLabelEl = labelSpan;
        tooltipHintEl = hintSpan;
        return true;
    };

    const showTooltipForTarget = (target: HoveredLinkTarget) => {
        if (disposed || typeof window === 'undefined' || !ensureTooltipElement()) return;
        if (!tooltipEl || !tooltipBtn || !tooltipLabelEl || !tooltipHintEl) return;

        const domNode = editor.getDomNode();
        const visiblePos = editor.getScrolledVisiblePosition({ lineNumber: target.lineNumber, column: target.link.startColumn });
        if (!domNode || !visiblePos) return;

        const rect = domNode.getBoundingClientRect();
        const labels = options.getLabels();
        tooltipLabelEl.textContent = `${labels.tooltipOpen} ↗`;
        tooltipHintEl.textContent = isMac ? labels.tooltipHintMac : labels.tooltipHintOther;
        tooltipBtn.title = target.link.url;
        tooltipBtn.setAttribute('aria-label', `${labels.tooltipOpen}: ${target.link.url}`);

        tooltipEl.style.left = '-9999px';
        tooltipEl.style.top = '-9999px';
        tooltipEl.style.display = 'block';

        const tipWidth = tooltipEl.offsetWidth || 140;
        const tipHeight = tooltipEl.offsetHeight || 28;
        const rawLeft = rect.left + visiblePos.left;
        const maxLeft = Math.max(VIEWPORT_EDGE_MARGIN, window.innerWidth - tipWidth - VIEWPORT_EDGE_MARGIN);
        const clampedLeft = Math.min(Math.max(VIEWPORT_EDGE_MARGIN, rawLeft), maxLeft);

        const anchorTop = rect.top + visiblePos.top;
        const aboveTop = anchorTop - tipHeight - 4;
        const top = aboveTop >= VIEWPORT_EDGE_MARGIN
            ? aboveTop
            : Math.min(Math.max(VIEWPORT_EDGE_MARGIN, anchorTop + visiblePos.height + 4), Math.max(VIEWPORT_EDGE_MARGIN, window.innerHeight - tipHeight - VIEWPORT_EDGE_MARGIN));

        tooltipEl.style.left = `${Math.round(clampedLeft)}px`;
        tooltipEl.style.top = `${Math.round(top)}px`;
        shownTooltipTarget = target;
    };

    const scheduleTooltipShow = (target: HoveredLinkTarget) => {
        tooltipHideTimer = clearTimer(tooltipHideTimer);
        if (shownTooltipTarget && shownTooltipTarget.lineNumber === target.lineNumber && shownTooltipTarget.link.startColumn === target.link.startColumn && shownTooltipTarget.link.url === target.link.url) {
            return;
        }
        tooltipShowTimer = clearTimer(tooltipShowTimer);
        tooltipShowTimer = setTimeout(() => {
            tooltipShowTimer = null;
            if (!disposed && hoveredTarget && hoveredTarget.lineNumber === target.lineNumber && hoveredTarget.link.url === target.link.url) {
                showTooltipForTarget(hoveredTarget);
            }
        }, TOOLTIP_SHOW_DELAY_MS);
    };

    const refreshViewportDecorationsNow = () => {
        if (disposed) return;
        const model = editor.getModel();
        if (!model || model.isDisposed()) {
            resetViewportScanCache();
            linkDecorations.clear();
            return;
        }
        const totalLines = model.getLineCount();
        const visibleRanges = editor.getVisibleRanges();
        if (!visibleRanges || visibleRanges.length === 0) {
            resetViewportScanCache();
            linkDecorations.clear();
            return;
        }

        const versionId = typeof model.getVersionId === 'function' ? model.getVersionId() : -1;
        const rangesKey = visibleRanges.map((r) => `${r.startLineNumber}:${r.endLineNumber}`).join(',');
        if (model === lastScannedModel && versionId !== -1 && versionId === lastScannedVersionId && rangesKey === lastScannedRangesKey) {
            return;
        }

        const nextDecorations: monaco.editor.IModelDeltaDecoration[] = [];
        const scannedLines = new Set<number>();

        outer: for (const range of visibleRanges) {
            const startLine = Math.max(1, range.startLineNumber - VISIBLE_LINE_PADDING);
            const endLine = Math.min(totalLines, range.endLineNumber + VISIBLE_LINE_PADDING);
            for (let lineNumber = startLine; lineNumber <= endLine; lineNumber++) {
                if (scannedLines.has(lineNumber)) continue;
                scannedLines.add(lineNumber);
                if (scannedLines.size > MAX_VISIBLE_SCAN_LINES) break outer;

                const links = detectHttpLinksInLine(readBoundedLinePrefix(model, lineNumber));
                for (const link of links) {
                    nextDecorations.push({
                        range: createLineLinkRange(lineNumber, link),
                        options: { inlineClassName: 'json-tool-http-link' },
                    });
                    if (nextDecorations.length >= MAX_VIEWPORT_LINK_DECORATIONS) break outer;
                }
            }
        }

        linkDecorations.set(nextDecorations);
        lastScannedModel = model;
        lastScannedVersionId = versionId;
        lastScannedRangesKey = rangesKey;
    };

    const scheduleViewportRefresh = () => {
        if (disposed) return;
        if (typeof requestAnimationFrame !== 'function') {
            refreshViewportDecorationsNow();
            return;
        }
        if (rafId !== null) return;
        rafId = requestAnimationFrame(() => {
            rafId = null;
            refreshViewportDecorationsNow();
        });
    };

    const scheduleContentRefresh = () => {
        if (disposed) return;
        contentTimer = clearTimer(contentTimer);
        contentTimer = setTimeout(() => {
            contentTimer = null;
            refreshViewportDecorationsNow();
        }, CONTENT_REFRESH_DEBOUNCE_MS);
    };

    const updateModifierState = (event: { metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean } | null | undefined) => {
        const next = hasModifierForOpen(event, isMac);
        if (next === modifierHeld) return;
        modifierHeld = next;
        refreshActiveHighlight();
    };

    const onWindowKeyDown = (event: KeyboardEvent) => {
        updateModifierState(event);
        if (event.key === 'Escape') hideTooltipNow();
    };
    const onWindowKeyUp = (event: KeyboardEvent) => {
        updateModifierState(event);
    };
    const onWindowBlur = () => {
        if (modifierHeld) {
            modifierHeld = false;
            refreshActiveHighlight();
        }
        hideTooltipNow();
    };

    if (typeof window !== 'undefined') {
        window.addEventListener('keydown', onWindowKeyDown, true);
        window.addEventListener('keyup', onWindowKeyUp, true);
        window.addEventListener('blur', onWindowBlur);
    }

    const disposables: monaco.IDisposable[] = [];
    const registerDisposable = (disposable: monaco.IDisposable | null | undefined) => {
        if (disposable && typeof disposable.dispose === 'function') disposables.push(disposable);
    };

    registerDisposable(editor.onMouseMove?.((e) => {
        updateModifierState(e.event?.browserEvent);
        if (e.target.type !== CONTENT_TEXT_TARGET || !e.target.position) {
            hoveredTarget = null;
            refreshActiveHighlight();
            scheduleTooltipHide();
            return;
        }
        const hit = findLinkAtModelPosition(e.target.position);
        hoveredTarget = hit;
        refreshActiveHighlight();
        if (hit) scheduleTooltipShow(hit);
        else scheduleTooltipHide();
    }));
    registerDisposable(editor.onMouseLeave?.(() => {
        hoveredTarget = null;
        refreshActiveHighlight();
        scheduleTooltipHide();
    }));
    registerDisposable(editor.onMouseDown?.((e) => {
        const browserEvent = e.event?.browserEvent;
        updateModifierState(browserEvent);
        const hit = e.target.type === CONTENT_TEXT_TARGET ? syncContextLinkAtPosition(e.target.position) : null;
        if (!hit) {
            contextLinkUrl = null;
            hasHttpLinkKey.set(false);
        }
        hideTooltipNow();
        if (hit && e.event.leftButton && e.event.detail === 1 && hasModifierForOpen(browserEvent, isMac)) {
            e.event.preventDefault();
            e.event.stopPropagation();
            triggerOpenLink(hit.link.url);
        }
    }));
    registerDisposable(editor.onDidChangeCursorPosition?.((e) => {
        syncContextLinkAtPosition(e.position);
    }));
    registerDisposable(editor.onDidScrollChange?.(() => {
        hideTooltipNow();
        scheduleViewportRefresh();
    }));
    registerDisposable(editor.onDidLayoutChange?.(() => {
        hideTooltipNow();
        scheduleViewportRefresh();
    }));
    registerDisposable(editor.onDidChangeModel?.(() => {
        resetViewportScanCache();
        hoveredTarget = null;
        contextLinkUrl = null;
        hasHttpLinkKey.set(false);
        hideTooltipNow();
        refreshActiveHighlight();
        refreshViewportDecorationsNow();
    }));
    registerDisposable(editor.onDidChangeModelContent?.(() => {
        resetViewportScanCache();
        hoveredTarget = null;
        hideTooltipNow();
        refreshActiveHighlight();
        scheduleContentRefresh();
    }));
    registerDisposable(editor.onKeyDown?.(() => {
        hideTooltipNow();
    }));
    registerDisposable(editor.onDidBlurEditorWidget?.(() => {
        hoveredTarget = null;
        modifierHeld = false;
        hideTooltipNow();
        refreshActiveHighlight();
    }));

    registerDisposable(editor.addAction?.({
        id: 'json-tool-open-http-link',
        label: options.getLabels().openLink,
        contextMenuGroupId: '0_link',
        contextMenuOrder: 1,
        precondition: 'jsonToolHasHttpLink',
        run: (ed) => {
            const url = contextLinkUrl ?? findLinkAtModelPosition(ed.getPosition())?.link.url;
            if (url) triggerOpenLink(url);
        },
    }));

    refreshViewportDecorationsNow();

    return {
        dispose: () => {
            if (disposed) return;
            disposed = true;
            if (rafId !== null && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(rafId);
                rafId = null;
            }
            contentTimer = clearTimer(contentTimer);
            hideTooltipNow();
            if (typeof window !== 'undefined') {
                window.removeEventListener('keydown', onWindowKeyDown, true);
                window.removeEventListener('keyup', onWindowKeyUp, true);
                window.removeEventListener('blur', onWindowBlur);
            }
            tooltipEl?.remove();
            tooltipEl = null;
            tooltipBtn = null;
            tooltipLabelEl = null;
            tooltipHintEl = null;
            hoveredTarget = null;
            contextLinkUrl = null;
            hasHttpLinkKey.set(false);
            resetViewportScanCache();
            linkDecorations.clear();
            activeDecorations.clear();
            disposables.forEach((d) => d.dispose());
        },
    };
};
