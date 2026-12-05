import { getOverlayScrollbarGeometry } from './overlayScrollbarGeometry';

// OverlayScrollbars does not support textarea initialization. Keep the original
// control (including selection, IME, resizing and native scrolling) in place.
let textareaId = 0;
const positionedParents = new WeakMap<HTMLElement, { users: number; position: string; changed: boolean }>();

export function attachTextareaOverlayScrollbar(textarea: HTMLTextAreaElement) {
    const parent = textarea.parentElement;
    if (!parent) return () => {};
    let lease = positionedParents.get(parent);
    if (!lease) {
        lease = { users: 0, position: parent.style.position, changed: getComputedStyle(parent).position === 'static' };
        positionedParents.set(parent, lease);
        if (lease.changed) parent.style.position = 'relative';
    }
    lease.users++;

    const originalId = textarea.getAttribute('id');
    if (!originalId) textarea.id = `portal-scroll-textarea-${++textareaId}`;
    const controlId = textarea.id;
    const root = document.createElement('div');
    root.className = 'portal-textarea-scrollbars';
    const createAxis = (vertical: boolean) => {
        const rail = document.createElement('div');
        rail.className = `portal-textarea-rail ${vertical ? 'vertical' : 'horizontal'}`;
        const thumb = document.createElement('div');
        thumb.className = 'portal-textarea-thumb';
        thumb.tabIndex = 0;
        thumb.setAttribute('role', 'scrollbar');
        thumb.setAttribute('aria-controls', controlId);
        thumb.setAttribute('aria-orientation', vertical ? 'vertical' : 'horizontal');
        thumb.setAttribute('aria-label', vertical ? 'Scroll text vertically' : 'Scroll text horizontally');
        thumb.setAttribute('aria-valuemin', '0');
        rail.append(thumb);
        root.append(rail);
        return { vertical, rail, thumb };
    };
    const axes = [createAxis(true), createAxis(false)];
    parent.append(root);
    textarea.setAttribute('data-portal-textarea-scrollbar', 'custom');
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let dragging = false;
    let hovering = false;
    const cleanups: (() => void)[] = [];
    const listen = (target: EventTarget, name: string, handler: EventListener) => {
        target.addEventListener(name, handler);
        cleanups.push(() => target.removeEventListener(name, handler));
    };
    const hide = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
            if (!dragging && !hovering && !parent.contains(document.activeElement)) root.classList.remove('is-visible');
        }, 1000);
    };
    const show = () => { root.classList.add('is-visible'); hide(); };
    const measure = () => {
        frame = 0;
        root.style.left = `${textarea.offsetLeft + textarea.clientLeft}px`;
        root.style.top = `${textarea.offsetTop + textarea.clientTop}px`;
        root.style.width = `${textarea.clientWidth}px`;
        root.style.height = `${textarea.clientHeight}px`;
        root.classList.toggle('resizable', getComputedStyle(textarea).resize !== 'none');
        for (const { vertical, rail, thumb } of axes) {
            const viewport = vertical ? textarea.clientHeight : textarea.clientWidth;
            const content = vertical ? textarea.scrollHeight : textarea.scrollWidth;
            const offset = vertical ? textarea.scrollTop : textarea.scrollLeft;
            rail.hidden = content - viewport <= 1;
            const track = vertical ? rail.clientHeight : rail.clientWidth;
            const geometry = getOverlayScrollbarGeometry(viewport, content, track, offset);
            thumb.style[vertical ? 'height' : 'width'] = `${geometry.length}px`;
            thumb.style.transform = vertical ? `translateY(${geometry.position}px)` : `translateX(${geometry.position}px)`;
            thumb.setAttribute('aria-valuemax', String(Math.ceil(geometry.maxOffset)));
            thumb.setAttribute('aria-valuenow', String(Math.round(Math.min(geometry.maxOffset, Math.max(0, offset)))));
        }
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    listen(textarea, 'scroll', () => { schedule(); show(); });
    listen(textarea, 'input', schedule);
    listen(parent, 'pointerenter', () => { hovering = true; schedule(); show(); });
    listen(parent, 'pointerleave', () => { hovering = false; hide(); });
    listen(parent, 'focusin', () => { schedule(); show(); });
    listen(parent, 'focusout', hide);
    for (const { vertical, rail, thumb } of axes) {
        let startCoordinate = 0;
        let startOffset = 0;
        let ratio = 0;
        const getOffset = () => vertical ? textarea.scrollTop : textarea.scrollLeft;
        const setOffset = (offset: number) => {
            if (vertical) textarea.scrollTop = offset;
            else textarea.scrollLeft = offset;
        };
        listen(rail, 'pointerdown', event => {
            const pointer = event as PointerEvent;
            if (pointer.target !== rail || pointer.button !== 0) return;
            pointer.preventDefault();
            const bounds = rail.getBoundingClientRect();
            const viewport = vertical ? textarea.clientHeight : textarea.clientWidth;
            const content = vertical ? textarea.scrollHeight : textarea.scrollWidth;
            const geometry = getOverlayScrollbarGeometry(viewport, content, vertical ? rail.clientHeight : rail.clientWidth, getOffset());
            const coordinate = vertical ? pointer.clientY - bounds.top : pointer.clientX - bounds.left;
            if (geometry.travel > 0) setOffset((coordinate - geometry.length / 2) / geometry.travel * geometry.maxOffset);
            show();
        });
        listen(thumb, 'pointerdown', event => {
            const pointer = event as PointerEvent;
            if (pointer.button !== 0) return;
            pointer.preventDefault();
            const viewport = vertical ? textarea.clientHeight : textarea.clientWidth;
            const content = vertical ? textarea.scrollHeight : textarea.scrollWidth;
            const geometry = getOverlayScrollbarGeometry(viewport, content, vertical ? rail.clientHeight : rail.clientWidth, getOffset());
            ratio = geometry.travel > 0 ? geometry.maxOffset / geometry.travel : 0;
            startCoordinate = vertical ? pointer.clientY : pointer.clientX;
            startOffset = getOffset();
            dragging = true;
            thumb.setPointerCapture(pointer.pointerId);
            show();
        });
        listen(thumb, 'pointermove', event => {
            const pointer = event as PointerEvent;
            if (dragging && thumb.hasPointerCapture(pointer.pointerId)) {
                setOffset(startOffset + ((vertical ? pointer.clientY : pointer.clientX) - startCoordinate) * ratio);
            }
        });
        listen(thumb, 'lostpointercapture', () => { dragging = false; hide(); });
        listen(thumb, 'keydown', event => {
            const key = event as KeyboardEvent;
            const viewport = vertical ? textarea.clientHeight : textarea.clientWidth;
            const max = (vertical ? textarea.scrollHeight : textarea.scrollWidth) - viewport;
            const offsets: Record<string, number> = {
                Home: 0, End: max, PageUp: getOffset() - viewport, PageDown: getOffset() + viewport,
                [vertical ? 'ArrowUp' : 'ArrowLeft']: getOffset() - 40,
                [vertical ? 'ArrowDown' : 'ArrowRight']: getOffset() + 40,
            };
            if (key.key in offsets) { key.preventDefault(); setOffset(offsets[key.key]!); show(); }
        });
    }
    const observer = new ResizeObserver(schedule);
    observer.observe(textarea);
    measure();
    return () => {
        observer.disconnect();
        cancelAnimationFrame(frame);
        clearTimeout(timer);
        cleanups.forEach(cleanup => cleanup());
        root.remove();
        textarea.removeAttribute('data-portal-textarea-scrollbar');
        if (!originalId && textarea.id === controlId) textarea.removeAttribute('id');
        if (--lease.users === 0) {
            if (lease.changed && parent.style.position === 'relative') parent.style.position = lease.position;
            positionedParents.delete(parent);
        }
    };
}
