export interface NativeScrollbarPresentation {
    width: string;
    color: string;
    gutter: string;
    webkitWidth: string;
    webkitHeight: string;
    webkitDisplay: string;
}

/** Measure the browser's own bars, isolated from page and SSR bridge styles. */
export function detectNativeScrollbarOverlay(document: Document): { x: boolean; y: boolean } {
    const host = document.createElement('div');
    // A shadow tree keeps broad ::-webkit-scrollbar rules from making a classic
    // browser look like an overlay browser. Inline resets also remove inherited
    // Firefox scrollbar-width / scrollbar-color rules.
    host.style.cssText = 'all:initial!important;position:fixed!important;left:-10000px!important;top:-10000px!important;width:100px!important;height:100px!important;contain:strict!important;visibility:hidden!important;pointer-events:none!important;';
    host.setAttribute('aria-hidden', 'true');
    const shadow = host.attachShadow({ mode: 'closed' });
    const probe = document.createElement('div');
    probe.style.cssText = 'all:initial!important;display:block!important;width:100px!important;height:100px!important;overflow:scroll!important;border:0!important;padding:0!important;box-sizing:content-box!important;scrollbar-width:auto!important;scrollbar-color:auto!important;scrollbar-gutter:auto!important;';
    const content = document.createElement('div');
    content.style.cssText = 'all:initial!important;display:block!important;width:200px!important;height:200px!important;';
    probe.append(content);
    shadow.append(probe);
    document.body.append(host);
    try {
        // Zero dimensions mean measurement was unavailable, not overlay bars.
        return {
            x: probe.offsetHeight > 0 && probe.offsetHeight === probe.clientHeight,
            y: probe.offsetWidth > 0 && probe.offsetWidth === probe.clientWidth,
        };
    } finally {
        host.remove();
    }
}

// A system overlay scrollbar can still become a space-consuming custom one
// when a page styles ::-webkit-scrollbar or scrollbar-width. Be conservative.
export function hasNativeScrollbarPresentation(style: NativeScrollbarPresentation) {
    const automatic = (value: string) => !value || value === 'auto';
    return automatic(style.width) && automatic(style.color) && automatic(style.gutter)
        && automatic(style.webkitWidth) && automatic(style.webkitHeight)
        && style.webkitDisplay !== 'none';
}

export function shouldKeepNativeScrollbar(
    overlaid: { x: boolean; y: boolean },
    style: NativeScrollbarPresentation,
) {
    return overlaid.x && overlaid.y && hasNativeScrollbarPresentation(style);
}

export function readNativeScrollbarPresentation(element: HTMLElement, style: CSSStyleDeclaration) {
    let webkit: CSSStyleDeclaration | undefined;
    // Firefox may not expose computed styles for this nonstandard pseudo-element.
    try { webkit = getComputedStyle(element, '::-webkit-scrollbar'); } catch { /* use standard properties */ }
    return {
        width: style.getPropertyValue('scrollbar-width'),
        color: style.getPropertyValue('scrollbar-color'),
        gutter: style.getPropertyValue('scrollbar-gutter'),
        webkitWidth: webkit?.getPropertyValue('width') || '',
        webkitHeight: webkit?.getPropertyValue('height') || '',
        webkitDisplay: webkit?.getPropertyValue('display') || '',
    };
}
