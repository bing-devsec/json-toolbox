export const WORKBENCH_MEDIA_QUERY = '(min-width: 901px)';

export interface ObserveWorkbenchViewportOptions {
    onChange: (wide: boolean) => void;
    onFirstWide: () => void;
}

/** 仅在首次达到桌面宽度时启动工作台，窗口缩窄后仍保留其编辑器模型。 */
export function observeWorkbenchViewport(view: Pick<Window, 'matchMedia'>, options: ObserveWorkbenchViewportOptions): () => void {
    const media = view.matchMedia(WORKBENCH_MEDIA_QUERY);
    let started = false;
    let disposed = false;
    const update = () => {
        if (disposed) return;
        options.onChange(media.matches);
        if (media.matches && !started) {
            started = true;
            options.onFirstWide();
        }
    };
    media.addEventListener('change', update);
    update();
    return () => {
        disposed = true;
        media.removeEventListener('change', update);
    };
}
