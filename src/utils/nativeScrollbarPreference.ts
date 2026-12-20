export const CLASSIC_SCROLLBAR_ATTR = 'data-classic-scrollbar';

/** 在 Shadow DOM 中隔离测量浏览器自身的原生滚动条是否不占布局空间。 */
export function detectNativeScrollbarOverlay(document: Document): { x: boolean; y: boolean } {
    const host = document.createElement('div');
    // 使用 Shadow DOM 隔离全局 ::-webkit-scrollbar，并重置继承的 Firefox scrollbar-* 属性。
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
        // 尺寸为 0 表示当前文档尚不可测量，不能误判为原生悬浮滚动条。
        return {
            x: probe.offsetHeight > 0 && probe.offsetHeight === probe.clientHeight,
            y: probe.offsetWidth > 0 && probe.offsetWidth === probe.clientWidth,
        };
    } finally {
        host.remove();
    }
}

/** 仅在经典占位滚动条环境下为根节点挂载标记属性，保护 macOS 原生悬浮滚动条不受自定义伪元素降级影响。 */
export function syncClassicScrollbarAttribute(document: Document): boolean {
    const root = document.documentElement;
    if (!root || !document.body) return false;
    const overlaid = detectNativeScrollbarOverlay(document);
    const isClassic = !overlaid.x || !overlaid.y;
    if (isClassic) {
        if (root.getAttribute(CLASSIC_SCROLLBAR_ATTR) !== '1') root.setAttribute(CLASSIC_SCROLLBAR_ATTR, '1');
    } else if (root.hasAttribute(CLASSIC_SCROLLBAR_ATTR)) {
        root.removeAttribute(CLASSIC_SCROLLBAR_ATTR);
    }
    return isClassic;
}

/** 初始化经典滚动条样式环境标记，并在外接鼠标切换等触发窗口变化时防抖刷新。 */
export function initClassicScrollbarStyle(targetWindow?: Window): () => void {
    const win = targetWindow ?? (typeof window !== 'undefined' ? window : undefined);
    const doc = win?.document;
    if (!win || !doc) return () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
            syncClassicScrollbarAttribute(doc);
        }, 150);
    };
    syncClassicScrollbarAttribute(doc);
    win.addEventListener('resize', refresh);
    return () => {
        clearTimeout(timer);
        win.removeEventListener('resize', refresh);
    };
}
