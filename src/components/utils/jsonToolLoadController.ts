export type JsonToolLoadStatus = 'loading' | 'slow' | 'ready' | 'error';

export interface JsonToolLoadState<T> {
    status: JsonToolLoadStatus;
    component: T | null;
}

/** 共享成功的模块下载结果，同时在失败后允许再次尝试加载。 */
export const createRetryableModuleLoader = <T>(load: () => Promise<T>): (() => Promise<T>) => {
    let pending: Promise<T> | null = null;
    return () => {
        if (!pending) {
            const attempt = Promise.resolve().then(load);
            pending = attempt;
            void attempt.catch(() => {
                if (pending === attempt) pending = null;
            });
        }
        return pending;
    };
};

export interface JsonToolLoadControllerOptions<T> {
    load: () => Promise<T>;
    onChange: (state: JsonToolLoadState<T>) => void;
    slowAfterMs?: number;
}

/** 慢速下载仍在进行中；仅在请求被拒绝失败时提供重试操作。 */
export const createJsonToolLoadController = <T>(options: JsonToolLoadControllerOptions<T>) => {
    let disposed = false;
    let currentAttempt: Promise<void> | null = null;
    let slowTimer: ReturnType<typeof setTimeout> | null = null;

    const clearSlowTimer = () => {
        if (slowTimer !== null) clearTimeout(slowTimer);
        slowTimer = null;
    };

    const start = (): Promise<void> => {
        if (disposed) return Promise.resolve();
        if (currentAttempt) return currentAttempt;

        options.onChange({ status: 'loading', component: null });
        slowTimer = setTimeout(() => {
            slowTimer = null;
            if (!disposed) options.onChange({ status: 'slow', component: null });
        }, options.slowAfterMs ?? 8000);

        currentAttempt = Promise.resolve()
            .then(options.load)
            .then(
                component => {
                    if (!disposed) options.onChange({ status: 'ready', component });
                },
                () => {
                    if (!disposed) options.onChange({ status: 'error', component: null });
                },
            )
            .finally(() => {
                clearSlowTimer();
                currentAttempt = null;
            });
        return currentAttempt;
    };

    return {
        start,
        dispose() {
            disposed = true;
            clearSlowTimer();
            // 共享的下载仍可为后续访问完成，但不得再更新当前视图。
        },
    };
};
