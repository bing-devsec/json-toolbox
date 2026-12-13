import { nextTick } from 'vue';

interface ExtractionPromptHooks {
    customClass: string;
    confirmButtonClass: string;
    cancelButtonClass: string;
}

let promptSequence = 0;

/** 保留真实 MessageBox 弹窗提示，同时仅由取消逻辑控制当前实例。 */
export function runCancellableExtractionPrompt(openPrompt: (hooks: ExtractionPromptHooks) => Promise<{ value: string }>, signal: AbortSignal): Promise<{ value: string }> {
    const instanceClass = 'json-tool-extract-values-prompt-' + ++promptSequence;
    const abortError = () => Object.assign(new Error('Extraction cancelled'), { name: 'AbortError' });
    return new Promise((resolve, reject) => {
        let settled = false;
        let opened = false;
        const settle = (callback: typeof resolve | typeof reject, value: unknown) => {
            if (settled) return;
            settled = true;
            signal.removeEventListener('abort', abort);
            callback(value as { value: string });
        };
        const closeOwnedPrompt = () => {
            if (typeof document === 'undefined') return false;
            const cancel = document.querySelector<HTMLButtonElement>('.' + instanceClass + ' .json-tool-extract-cancel');
            if (!cancel) return false;
            cancel.click();
            return true;
        };
        const abort = () => {
            settle(reject, abortError());
            // MessageBox 会在 Vue 下一次渲染时应用自定义类名。先立即尝试清理卸载前实例，
            // 若弹窗刚打开，则在该次渲染完成后再尝试一次。
            if (opened && !closeOwnedPrompt()) void nextTick(closeOwnedPrompt);
        };
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) { abort(); return; }
        try {
            opened = true;
            const pending = openPrompt({
                customClass: 'json-tool-extract-values-prompt ' + instanceClass,
                confirmButtonClass: 'json-tool-extract-confirm',
                cancelButtonClass: 'json-tool-extract-cancel',
            });
            pending.then(value => settle(resolve, value), error => settle(reject, error));
        } catch (error) { settle(reject, error); }
    });
}
