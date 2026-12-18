import { OverlayScrollbars } from 'overlayscrollbars';

import 'overlayscrollbars/overlayscrollbars.scriptingenabled.css';

import { hasNativeScrollbarPresentation, shouldKeepNativeScrollbar, type NativeScrollbarPresentation } from './nativeScrollbarPreference';
import { observeViewportTargetContentChanges, reconcileViewportTargetScrollbarOverflow, type ViewportTargetScrollbarUpdateHints } from './overlayScrollbarGeometry';
import { attachTextareaOverlayScrollbar } from './textareaOverlayScrollbar';

import '../assets/overlay-scrollbars-custom.css';

const ignoredMutationSelector = '.monaco-editor, .el-scrollbar, .os-scrollbar, .os-size-observer, .os-trinsic-observer, .portal-textarea-scrollbars, [data-scrollbars-deferred], [data-overlay-scrollbar="off"]';

// 仅在经典系统滚动条或作者自定义了滚动条样式时加载。
export function attachCompatibleScrollbar(element: HTMLElement, style: CSSStyleDeclaration, presentation: NativeScrollbarPresentation) {
    if (element instanceof HTMLTextAreaElement) return attachTextareaOverlayScrollbar(element);
    const axis = (overflow: string) => overflow === 'auto' || overflow === 'scroll' ? 'scroll' as const : overflow === 'visible' ? 'visible' as const : 'hidden' as const;
    const originalTabindex = element.getAttribute('tabindex');
    if (originalTabindex === null) element.tabIndex = 0;
    element.setAttribute('data-portal-scrollbar', '');
    const updateMode = (instance: OverlayScrollbars) => {
        const mode = instance.options().showNativeOverlaidScrollbars && shouldKeepNativeScrollbar(OverlayScrollbars.env().scrollbarsOverlaid, presentation) ? 'native' : 'custom';
        if (element.getAttribute('data-portal-scrollbar') !== mode) element.setAttribute('data-portal-scrollbar', mode);
    };
    let reconciling = false;
    const runReconcile = (instance: OverlayScrollbars, hints: ViewportTargetScrollbarUpdateHints) => {
        if (reconciling) return;
        reconciling = true;
        try {
            reconcileViewportTargetScrollbarOverflow(element, instance, hints);
        } finally {
            reconciling = false;
        }
    };
    const handleUpdated = (instance: OverlayScrollbars, eventArgs: { updateHints: ViewportTargetScrollbarUpdateHints }) => {
        updateMode(instance);
        runReconcile(instance, eventArgs.updateHints);
    };
    const restore = () => {
        element.removeAttribute('data-portal-scrollbar');
        if (originalTabindex === null) element.removeAttribute('tabindex');
    };
    try {
        const instance = OverlayScrollbars({ target: element, elements: { viewport: element } }, {
            showNativeOverlaidScrollbars: hasNativeScrollbarPresentation(presentation),
            overflow: { x: axis(style.overflowX), y: axis(style.overflowY) },
            scrollbars: { theme: 'os-theme-portal', autoHide: 'leave', autoHideDelay: 1000, autoHideSuspend: true, dragScroll: true, clickScroll: 'instant' },
            update: {
                ignoreMutation: mutation => mutation.target instanceof Element && !!mutation.target.closest(ignoredMutationSelector),
            },
        }, { initialized: updateMode, updated: handleUpdated });
        const stopObservingContent = observeViewportTargetContentChanges(element, ignoredMutationSelector, () => {
            runReconcile(instance, { sizeChanged: false, contentMutation: true });
        });
        return () => {
            stopObservingContent();
            instance.destroy();
            restore();
        };
    } catch (error) {
        restore();
        throw error;
    }
}
