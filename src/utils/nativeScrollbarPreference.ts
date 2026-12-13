export interface NativeScrollbarPresentation {
    width: string;
    color: string;
    gutter: string;
    webkitWidth: string;
    webkitHeight: string;
    webkitDisplay: string;
}

/** 测量浏览器自身的滚动条尺寸，并与页面样式及 SSR 桥接样式隔离。 */
export function detectNativeScrollbarOverlay(document: Document): { x: boolean; y: boolean } {
    const host = document.createElement('div');
    // 使用 Shadow DOM 隔离，防止宽泛的 ::-webkit-scrollbar 规则让经典滚动条浏览器被误判为覆盖式；
    // 内联样式重置同时消除从页面继承的 Firefox scrollbar-width / scrollbar-color 规则。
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
        // 尺寸为 0 表示测量不可用，并不代表原生覆盖滚动条。
        return {
            x: probe.offsetHeight > 0 && probe.offsetHeight === probe.clientHeight,
            y: probe.offsetWidth > 0 && probe.offsetWidth === probe.clientWidth,
        };
    } finally {
        host.remove();
    }
}

// 当页面自定义了 ::-webkit-scrollbar 或 scrollbar-width 时，系统覆盖滚动条仍可能退化为占用空间的自定义滚动条，因此这里采取保守判断。
export function hasNativeScrollbarPresentation(style: NativeScrollbarPresentation) {
    const automatic = (value: string) => !value || value === 'auto';
    return automatic(style.width) && automatic(style.color) && automatic(style.gutter)
        && automatic(style.webkitWidth) && automatic(style.webkitHeight)
        && style.webkitDisplay !== 'none';
}

export function shouldKeepNativeScrollbar(overlaid: { x: boolean; y: boolean }, style: NativeScrollbarPresentation) {
    return overlaid.x && overlaid.y && hasNativeScrollbarPresentation(style);
}

export function readNativeScrollbarPresentation(element: HTMLElement, style: CSSStyleDeclaration) {
    let webkit: CSSStyleDeclaration | undefined;
    // Firefox 可能不会暴露该非标准伪元素的计算样式。
    try { webkit = getComputedStyle(element, '::-webkit-scrollbar'); } catch {} // 改用标准属性
    return {
        width: style.getPropertyValue('scrollbar-width'),
        color: style.getPropertyValue('scrollbar-color'),
        gutter: style.getPropertyValue('scrollbar-gutter'),
        webkitWidth: webkit?.getPropertyValue('width') || '',
        webkitHeight: webkit?.getPropertyValue('height') || '',
        webkitDisplay: webkit?.getPropertyValue('display') || '',
    };
}
