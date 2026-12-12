import './jsonToolMessage.css';

const MESSAGE_BASE_CLASS = 'el-message json-tool-message';
const MESSAGE_DEFAULT_DURATION_MS = 3000;
const MESSAGE_LEAVE_DURATION_MS = 320;
const MESSAGE_INSET = 15;
const SVG_NS = 'http://www.w3.org/2000/svg';
const POSITION_VARIABLES = [
    '--json-tool-message-center-y',
    '--json-tool-message-right',
    '--json-tool-message-width',
] as const;

type MessageType = 'success' | 'error' | 'warning' | 'info';

interface MessageEntry {
    close: (immediate?: boolean) => void;
}

const MESSAGE_ICON_PATHS: Record<MessageType, string> = {
    success: 'M512 64a448 448 0 1 1 0 896 448 448 0 0 1 0-896zm-55.808 536.384-99.52-99.584a38.4 38.4 0 1 0-54.336 54.336l126.72 126.72a38.272 38.272 0 0 0 54.336 0l262.4-262.464a38.4 38.4 0 1 0-54.272-54.336z',
    warning: 'M512 64a448 448 0 1 1 0 896 448 448 0 0 1 0-896zm0 192a58.432 58.432 0 0 0-58.24 63.744l23.36 256.384a35.072 35.072 0 0 0 69.76 0l23.296-256.384A58.432 58.432 0 0 0 512 256zm0 512a51.2 51.2 0 1 0 0-102.4 51.2 51.2 0 0 0 0 102.4z',
    error: 'M512 64a448 448 0 1 1 0 896 448 448 0 0 1 0-896zm0 393.664L407.936 353.6a38.4 38.4 0 1 0-54.336 54.336L457.664 512 353.6 616.064a38.4 38.4 0 1 0 54.336 54.336L512 566.336 616.064 670.4a38.4 38.4 0 1 0 54.336-54.336L566.336 512 670.4 407.936a38.4 38.4 0 1 0-54.336-54.336z',
    info: 'M512 64a448 448 0 1 1 0 896 448 448 0 0 1 0-896zm0 192a51.2 51.2 0 1 0 0 102.4 51.2 51.2 0 0 0 0-102.4zm0 192a38.4 38.4 0 0 0-38.4 38.4v230.4a38.4 38.4 0 1 0 76.8 0V486.4A38.4 38.4 0 0 0 512 448z',
};

const activeMessages = new Set<MessageEntry>();
const pendingFades = new Set<() => void>();
let releaseToolbar: (() => void) | undefined;
let refreshToolbar: (() => void) | undefined;
let messageDocument: Document | undefined;
let messageStack: HTMLElement | undefined;

const getOwnerDocument = (): Document | undefined => messageDocument ?? (typeof document === 'undefined' ? undefined : document);

/** Keep fading DOM nodes in flow until the leave transition completes. */
const getMessageStack = (): HTMLElement | undefined => {
    if (messageStack) return messageStack;
    const ownerDocument = getOwnerDocument();
    if (!ownerDocument) return undefined;
    const stack = ownerDocument.createElement('div');
    stack.className = 'json-tool-message-stack';
    ownerDocument.body.appendChild(stack);
    messageStack = stack;
    return stack;
};

const createMessageIconNode = (ownerDocument: Document, type: MessageType): HTMLElement => {
    const icon = ownerDocument.createElement('span');
    icon.className = 'el-icon el-message__icon';
    icon.setAttribute('aria-hidden', 'true');
    if (typeof ownerDocument.createElementNS === 'function') {
        const svg = ownerDocument.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', '0 0 1024 1024');
        const path = ownerDocument.createElementNS(SVG_NS, 'path');
        path.setAttribute('fill', 'currentColor');
        path.setAttribute('d', MESSAGE_ICON_PATHS[type]);
        svg.appendChild(path);
        icon.appendChild(svg);
    }
    return icon;
};

const prefersReducedMotion = (ownerDocument: Document): boolean => Boolean(ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

/** Release only this workbench's messages immediately when the toolbar tears down or rebinds. */
const closeActiveMessages = (): void => {
    const previous = [...activeMessages];
    activeMessages.clear();
    previous.forEach(entry => entry.close(true));
    const fades = [...pendingFades];
    pendingFades.clear();
    fades.forEach(cleanup => cleanup());
};

/** Keep messages on body (above dialogs), anchored to the toolbar's viewport bounds.
 * Ancestor size changes cover the import notice appearing, wrapping and closing.
 * No polling or editor-scroll listener is needed. */
export const bindJsonToolMessageToolbar = (toolbar: HTMLElement): (() => void) => {
    releaseToolbar?.();
    const document = toolbar.ownerDocument;
    const view = document.defaultView;
    if (!view) return () => {};
    const style = document.body.style;
    const previous = POSITION_VARIABLES.map(name => [name, style.getPropertyValue(name)] as const);
    let disposed = false;
    const write = (name: string, value: number) => {
        const text = String(value) + 'px';
        if (style.getPropertyValue(name) !== text) style.setProperty(name, text);
    };
    const update = () => {
        if (disposed) return;
        const rect = toolbar.getBoundingClientRect();
        if (rect.height <= 0 || rect.width <= 0) return;
        // Match the buttons' centering area; the bottom separator is outside it.
        const toolbarStyle = view.getComputedStyle(toolbar);
        const borderTop = parseFloat(toolbarStyle.borderTopWidth) || 0;
        const borderBottom = parseFloat(toolbarStyle.borderBottomWidth) || 0;
        write(POSITION_VARIABLES[0], rect.top + (rect.height + borderTop - borderBottom) / 2);
        write(POSITION_VARIABLES[1], Math.max(0, view.innerWidth - rect.right) + MESSAGE_INSET);
        write(POSITION_VARIABLES[2], Math.max(0, rect.width - MESSAGE_INSET * 2));
    };
    const observer = typeof view.ResizeObserver === 'function' ? new view.ResizeObserver(update) : undefined;
    // The toolbar can move without resizing when its flex ancestors shrink for a notice.
    let element: HTMLElement | null = toolbar;
    while (element && element !== document.body) {
        observer?.observe(element);
        element = element.parentElement;
    }
    view.addEventListener('resize', update);
    view.addEventListener('scroll', update);
    const dispose = () => {
        if (disposed) return;
        disposed = true;
        observer?.disconnect();
        view.removeEventListener('resize', update);
        view.removeEventListener('scroll', update);
        for (const [name, value] of previous) {
            if (value) style.setProperty(name, value);
            else style.removeProperty(name);
        }
        closeActiveMessages();
        messageStack?.remove();
        messageStack = undefined;
        refreshToolbar = undefined;
        messageDocument = undefined;
        if (releaseToolbar === dispose) releaseToolbar = undefined;
    };
    releaseToolbar = dispose;
    refreshToolbar = update;
    messageDocument = document;
    update();
    return dispose;
};

/** 在工作台右上角弹出一条轻提示（无 Element Plus 依赖，沿用 `.el-message` 主题钩子）。 */
export const globalNotify = (type: MessageType, message: string, duration?: number): MessageEntry => {
    refreshToolbar?.();
    const stack = getMessageStack();
    const ownerDocument = getOwnerDocument();
    if (!stack || !ownerDocument) {
        return { close: () => {} };
    }

    const baseClassName = `${MESSAGE_BASE_CLASS} el-message--${type}`;
    const toastEl = ownerDocument.createElement('div');
    toastEl.className = baseClassName;
    toastEl.setAttribute('role', 'alert');

    const content = ownerDocument.createElement('p');
    content.className = 'el-message__content';
    const textSpan = ownerDocument.createElement('span');
    textSpan.title = message;
    textSpan.textContent = message;
    content.appendChild(textSpan);

    toastEl.appendChild(createMessageIconNode(ownerDocument, type));
    toastEl.appendChild(content);
    stack.appendChild(toastEl);

    const effectiveDuration = duration === undefined ? MESSAGE_DEFAULT_DURATION_MS : duration;
    let dismissTimer: ReturnType<typeof setTimeout> | undefined;
    let leaveTimer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;

    const clearTimers = () => {
        if (dismissTimer !== undefined) {
            clearTimeout(dismissTimer);
            dismissTimer = undefined;
        }
        if (leaveTimer !== undefined) {
            clearTimeout(leaveTimer);
            leaveTimer = undefined;
        }
    };

    const scheduleDismiss = () => {
        if (closed || effectiveDuration <= 0 || dismissTimer !== undefined) return;
        dismissTimer = setTimeout(() => {
            dismissTimer = undefined;
            entry.close(false);
        }, effectiveDuration);
    };

    const onMouseEnter = () => {
        if (dismissTimer !== undefined) {
            clearTimeout(dismissTimer);
            dismissTimer = undefined;
        }
    };

    const onMouseLeave = () => {
        scheduleDismiss();
    };

    const detachHover = () => {
        toastEl.removeEventListener('mouseenter', onMouseEnter);
        toastEl.removeEventListener('mouseleave', onMouseLeave);
    };

    const cleanupFade = () => {
        if (leaveTimer !== undefined) {
            clearTimeout(leaveTimer);
            leaveTimer = undefined;
        }
        pendingFades.delete(cleanupFade);
        toastEl.remove();
    };

    const entry: MessageEntry = {
        close: (immediate: boolean = false) => {
            if (closed) return;
            closed = true;
            clearTimers();
            detachHover();
            activeMessages.delete(entry);
            if (immediate || prefersReducedMotion(ownerDocument)) {
                cleanupFade();
                return;
            }
            toastEl.className = `${baseClassName} el-message-fade-leave-active el-message-fade-leave-to`;
            pendingFades.add(cleanupFade);
            leaveTimer = setTimeout(cleanupFade, MESSAGE_LEAVE_DURATION_MS);
        },
    };

    activeMessages.add(entry);
    if (effectiveDuration > 0) {
        toastEl.addEventListener('mouseenter', onMouseEnter);
        toastEl.addEventListener('mouseleave', onMouseLeave);
        scheduleDismiss();
    }

    return entry;
};

export const showMessageSuccess = (message: string, duration?: number): MessageEntry => globalNotify('success', message, duration);
export const showMessageError = (message: string, duration?: number): MessageEntry => globalNotify('error', message, duration);
export const showMessageWarning = (message: string, duration?: number): MessageEntry => globalNotify('warning', message, duration);
export const showMessageInfo = (message: string, duration?: number): MessageEntry => globalNotify('info', message, duration);
