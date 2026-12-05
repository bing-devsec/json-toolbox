import { detectNativeScrollbarOverlay, readNativeScrollbarPresentation, shouldKeepNativeScrollbar } from './nativeScrollbarPreference';
import type { attachCompatibleScrollbar } from './overlayScrollbarCompatibility';

// Explicit containers avoid walking Monaco's virtual rows on each keystroke.
const selector = [
    '[data-overlay-scrollbar]', '.scrollable-content', '.mobile-seo-nav',
    '.shortcuts-table-wrapper',
    '.el-overlay-dialog', '.el-dialog__body', '.saved-rules-list', '.config-manage-dialog',
    '.archive-list', '.tool-bar', '.floating-panel', 'textarea',
].join(',');
const ignored = '.monaco-editor, .el-scrollbar, .os-scrollbar, .os-size-observer, .os-trinsic-observer, .portal-textarea-scrollbars, [data-scrollbars-deferred], [data-overlay-scrollbar="off"]';

export function initOverlayScrollbars(): () => void {
    let stopped = false;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const attached = new Map<HTMLElement, { native: boolean; destroy: () => void }>();
    const pending = new Set<HTMLElement>();
    const loading = new Set<HTMLElement>();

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

    let visibilityObserver: ResizeObserver | undefined;
    const attach = (element: HTMLElement) => {
        if (stopped || loading.has(element) || !element.isConnected || element.closest(ignored)) return;
        const previous = attached.get(element);
        if (previous && !previous.native) return;
        const waitForLayout = () => {
            if (!pending.has(element)) { pending.add(element); visibilityObserver!.observe(element); }
        };
        if (!element.clientWidth || !element.clientHeight) { waitForLayout(); return; }
        const style = getComputedStyle(element);
        if (!(element instanceof HTMLTextAreaElement) && !['auto', 'scroll'].includes(style.overflowX) && !['auto', 'scroll'].includes(style.overflowY)) { waitForLayout(); return; }
        const presentation = readNativeScrollbarPresentation(element, style);
        const native = shouldKeepNativeScrollbar(overlaid, presentation);
        pending.delete(element);
        visibilityObserver!.unobserve(element);
        if (previous) {
            if (native) return;
            previous.destroy();
            attached.delete(element);
        }
        if (native || compatibilityFailed) {
            const textarea = element instanceof HTMLTextAreaElement;
            const attribute = textarea ? 'data-portal-textarea-scrollbar' : 'data-portal-scrollbar';
            const originalTabindex = element.getAttribute('tabindex');
            if (!textarea && originalTabindex === null) element.tabIndex = 0;
            element.setAttribute(attribute, 'native');
            attached.set(element, { native: true, destroy: () => {
                element.removeAttribute(attribute);
                if (!textarea && originalTabindex === null) element.removeAttribute('tabindex');
            } });
            return;
        }
        if (!compatible) {
            loading.add(element);
            void loadCompatibility().then(() => {
                if (!loading.delete(element)) return;
                attach(element);
            });
            return;
        }
        try { attached.set(element, { native: false, destroy: compatible(element, style, presentation) }); }
        catch (error) { console.warn('[scrollbars] Native scrolling retained:', error); }
    };

    const collect = (root: Element) => {
        if (root.closest(ignored)) return;
        if (root instanceof HTMLElement && root.matches(selector)) attach(root);
        root.querySelectorAll<HTMLElement>(selector).forEach(attach);
    };

    visibilityObserver = new ResizeObserver(entries => entries.forEach(({ target }) => attach(target as HTMLElement)));
    collect(document.body);

    const mutationObserver = new MutationObserver(records => {
        let removed = false;
        const changed = new Set<Element>();
        for (const record of records) {
            if (record.type === 'attributes') {
                if (record.target instanceof Element && !record.target.closest(ignored)) changed.add(record.target);
                continue;
            }
            if (record.target instanceof Element && record.target.closest(ignored)) continue;
            removed ||= record.removedNodes.length > 0;
            for (const node of record.addedNodes) if (node instanceof Element) collect(node);
        }
        changed.forEach(collect);
        if (removed) {
            for (const [element, { destroy }] of attached) if (!element.isConnected) { destroy(); attached.delete(element); }
            for (const element of pending) if (!element.isConnected) {
                visibilityObserver!.unobserve(element);
                pending.delete(element);
            }
            for (const element of loading) if (!element.isConnected) loading.delete(element);
        }
    });
    // Retain lazy discovery after UI updates and when a dialog opens.
    mutationObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-scrollbars-deferred', 'class', 'style'] });

    const refreshEnvironment = () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            const next = detectNativeScrollbarOverlay(document);
            if (next.x === overlaid.x && next.y === overlaid.y) return;
            overlaid = next;
            for (const [element, record] of attached) if (record.native) attach(element);
        }, 150);
    };
    window.addEventListener('resize', refreshEnvironment);

    return () => {
        stopped = true;
        mutationObserver.disconnect();
        visibilityObserver?.disconnect();
        clearTimeout(resizeTimer);
        window.removeEventListener('resize', refreshEnvironment);
        attached.forEach(({ destroy }) => destroy());
        attached.clear();
        pending.clear();
        loading.clear();
    };
}
