import { detectNativeScrollbarOverlay, readNativeScrollbarPresentation, shouldKeepNativeScrollbar, type NativeScrollbarPresentation } from './nativeScrollbarPreference';
import type { attachCompatibleScrollbar } from './overlayScrollbarCompatibility';

type IdleWindow = Window & {
    requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
    cancelIdleCallback?: (handle: number) => void;
};

// Explicit containers avoid walking Monaco's virtual rows on each keystroke.
const selector = [
    '[data-overlay-scrollbar]', '.scrollable-content', '.mobile-seo-nav',
    '.shortcuts-table-wrapper',
    '.el-overlay-dialog', '.el-dialog__body', '.saved-rules-list', '.config-manage-dialog',
    '.archive-list', '.tool-bar', '.floating-panel', 'textarea',
].join(',');
const ignored = '.monaco-editor, .el-scrollbar, .os-scrollbar, .os-size-observer, .os-trinsic-observer, .portal-textarea-scrollbars, [data-scrollbars-deferred], [data-overlay-scrollbar="off"]';
const eagerWhenVisibleSelector = '.el-overlay-dialog, .el-dialog__body, .saved-rules-list, .config-manage-dialog, .archive-list, .shortcuts-table-wrapper';

export function initOverlayScrollbars(): () => void {
    let stopped = false;
    let cancelStartup: (() => void) | undefined;
    let flushFrame: number | undefined;
    let mutationObserver: MutationObserver | undefined;
    let visibilityObserver: ResizeObserver | undefined;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    let refreshEnvironment: (() => void) | undefined;
    const attached = new Map<HTMLElement, { native: boolean; destroy: () => void }>();
    const pending = new Set<HTMLElement>();
    const loading = new Set<HTMLElement>();
    const queuedRoots = new Set<Element>();

    const start = () => {
        if (stopped) return;
        let overlaid = detectNativeScrollbarOverlay(document);
        let compatible: typeof attachCompatibleScrollbar | undefined;
        let compatibilityPromise: Promise<void> | undefined;
        let compatibilityFailed = false;
        const loadCompatibility = () => compatibilityPromise ||= import('./overlayScrollbarCompatibility').then(module => {
            compatible = module.attachCompatibleScrollbar;
        }).catch(error => {
            if (stopped) return;
            compatibilityFailed = true;
            console.warn('[scrollbars] Native scrolling retained:', error);
        });

        const waitForLayout = (element: HTMLElement) => {
            if (!pending.has(element)) {
                pending.add(element);
                visibilityObserver!.observe(element);
            }
        };

        const processElements = (elements: Iterable<HTMLElement>) => {
            if (stopped) return;
            const candidates: Array<{
                element: HTMLElement;
                previous: { native: boolean; destroy: () => void } | undefined;
                style: CSSStyleDeclaration;
                presentation?: NativeScrollbarPresentation;
                native?: boolean;
            }> = [];

            // Phase 1: Pure reads across candidates before mutating any DOM attributes.
            for (const element of new Set(elements)) {
                if (stopped || loading.has(element) || !element.isConnected || element.closest(ignored)) continue;
                const previous = attached.get(element);
                if (previous && !previous.native) continue;
                if (!element.clientWidth || !element.clientHeight || element.hasAttribute('inert')) {
                    waitForLayout(element);
                    continue;
                }
                const style = getComputedStyle(element);
                if (style.visibility === 'hidden') {
                    waitForLayout(element);
                    continue;
                }
                const isTextarea = element instanceof HTMLTextAreaElement;
                if (!isTextarea && !['auto', 'scroll'].includes(style.overflowX) && !['auto', 'scroll'].includes(style.overflowY)) {
                    waitForLayout(element);
                    continue;
                }
                const isEagerContainer = typeof element.matches === 'function' && element.matches(eagerWhenVisibleSelector);
                if (!isTextarea && !isEagerContainer) {
                    const needsX = style.overflowX === 'scroll'
                        || (style.overflowX === 'auto' && (typeof element.scrollWidth !== 'number' || element.scrollWidth - element.clientWidth > 1));
                    const needsY = style.overflowY === 'scroll'
                        || (style.overflowY === 'auto' && (typeof element.scrollHeight !== 'number' || element.scrollHeight - element.clientHeight > 1));
                    if (!needsX && !needsY) {
                        waitForLayout(element);
                        continue;
                    }
                }
                candidates.push({ element, previous, style });
            }

            if (!candidates.length) return;

            // Phase 2: Read author scrollbar styles together before DOM writes.
            for (const item of candidates) {
                item.presentation = readNativeScrollbarPresentation(item.element, item.style);
                item.native = shouldKeepNativeScrollbar(overlaid, item.presentation);
            }

            // Phase 3: Batch DOM attribute writes and scrollbar attachment.
            let needsCompatibilityLoad = false;
            const toAttach: typeof candidates = [];
            for (const item of candidates) {
                const { element, previous, native } = item;
                pending.delete(element);
                visibilityObserver!.unobserve(element);
                if (previous) {
                    if (native) continue;
                    previous.destroy();
                    attached.delete(element);
                }
                if (native || compatibilityFailed) {
                    const textarea = element instanceof HTMLTextAreaElement;
                    const attribute = textarea ? 'data-portal-textarea-scrollbar' : 'data-portal-scrollbar';
                    const originalTabindex = element.getAttribute('tabindex');
                    if (!textarea && originalTabindex === null) element.tabIndex = 0;
                    element.setAttribute(attribute, 'native');
                    attached.set(element, {
                        native: true,
                        destroy: () => {
                            element.removeAttribute(attribute);
                            if (!textarea && originalTabindex === null) element.removeAttribute('tabindex');
                        },
                    });
                    continue;
                }
                if (!compatible) {
                    loading.add(element);
                    needsCompatibilityLoad = true;
                    continue;
                }
                toAttach.push(item);
            }

            for (const { element, style, presentation } of toAttach) {
                try {
                    attached.set(element, { native: false, destroy: compatible!(element, style, presentation!) });
                } catch (error) {
                    console.warn('[scrollbars] Native scrolling retained:', error);
                }
            }

            if (needsCompatibilityLoad) {
                void loadCompatibility().then(() => {
                    if (stopped || loading.size === 0) return;
                    const batch = Array.from(loading);
                    loading.clear();
                    processElements(batch);
                });
            }
        };

        const collectElements = (roots: Iterable<Element>): Set<HTMLElement> => {
            const collected = new Set<HTMLElement>();
            for (const root of roots) {
                if (!root.isConnected || root.closest(ignored)) continue;
                const ancestor = root.closest(selector);
                if (ancestor instanceof HTMLElement && pending.has(ancestor) && !ancestor.closest(ignored)) {
                    collected.add(ancestor);
                }
                if (root instanceof HTMLElement && root.matches(selector)) collected.add(root);
                root.querySelectorAll<HTMLElement>(selector).forEach(el => collected.add(el));
            }
            return collected;
        };

        const flushQueued = () => {
            flushFrame = undefined;
            if (stopped || queuedRoots.size === 0) return;
            const roots = Array.from(queuedRoots);
            queuedRoots.clear();
            const collected = collectElements(roots);
            if (collected.size > 0) processElements(collected);
        };

        const queueRoots = (roots: Iterable<Element>) => {
            if (stopped) return;
            let hasAdded = false;
            for (const root of roots) {
                queuedRoots.add(root);
                hasAdded = true;
            }
            if (!hasAdded) return;
            if (typeof requestAnimationFrame === 'function') {
                if (flushFrame === undefined) flushFrame = requestAnimationFrame(flushQueued);
            } else {
                flushQueued();
            }
        };

        visibilityObserver = new ResizeObserver(entries => {
            const targets: HTMLElement[] = [];
            for (const entry of entries) {
                if (entry.target instanceof HTMLElement) targets.push(entry.target);
            }
            if (targets.length > 0) queueRoots(targets);
        });

        processElements(collectElements([document.body]));

        mutationObserver = new MutationObserver(records => {
            let removed = false;
            const changed: Element[] = [];
            for (const record of records) {
                if (record.type === 'attributes') {
                    if (record.target instanceof Element && !record.target.closest(ignored)) changed.push(record.target);
                    continue;
                }
                if (record.target instanceof Element && record.target.closest(ignored)) continue;
                removed ||= record.removedNodes.length > 0;
                for (const node of record.addedNodes) {
                    if (node instanceof Element) changed.push(node);
                }
            }
            if (changed.length > 0) queueRoots(changed);
            if (removed) {
                for (const [element, { destroy }] of attached) {
                    if (!element.isConnected) {
                        destroy();
                        attached.delete(element);
                    }
                }
                for (const element of pending) {
                    if (!element.isConnected) {
                        visibilityObserver!.unobserve(element);
                        pending.delete(element);
                    }
                }
                for (const element of loading) {
                    if (!element.isConnected) loading.delete(element);
                }
            }
        });
        // Retain lazy discovery after UI updates and when a dialog opens.
        mutationObserver.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['data-scrollbars-deferred', 'class', 'style', 'inert'],
        });

        refreshEnvironment = () => {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => {
                const next = detectNativeScrollbarOverlay(document);
                if (next.x === overlaid.x && next.y === overlaid.y) return;
                overlaid = next;
                const nativeElements: HTMLElement[] = [];
                for (const [element, record] of attached) {
                    if (record.native) nativeElements.push(element);
                }
                if (nativeElements.length > 0) processElements(nativeElements);
            }, 150);
        };
        window.addEventListener('resize', refreshEnvironment);
    };

    const idleWindow = typeof window !== 'undefined' ? (window as IdleWindow) : undefined;
    if (idleWindow && typeof idleWindow.requestIdleCallback === 'function') {
        const id = idleWindow.requestIdleCallback(start, { timeout: 1500 });
        cancelStartup = () => idleWindow.cancelIdleCallback?.(id);
    } else {
        start();
    }

    return () => {
        stopped = true;
        cancelStartup?.();
        cancelStartup = undefined;
        if (flushFrame !== undefined && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(flushFrame);
        }
        flushFrame = undefined;
        queuedRoots.clear();
        mutationObserver?.disconnect();
        visibilityObserver?.disconnect();
        clearTimeout(resizeTimer);
        if (refreshEnvironment) window.removeEventListener('resize', refreshEnvironment);
        attached.forEach(({ destroy }) => destroy());
        attached.clear();
        pending.clear();
        loading.clear();
    };
}
