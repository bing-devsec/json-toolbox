const FORM_CONTROL_SELECTOR = 'input, textarea, select, form';

const stripVueProperties = (element: Element) => {
    const target = element as unknown as Record<PropertyKey, unknown>;
    for (const symbol of Object.getOwnPropertySymbols(target)) {
        if (symbol.description !== '_vei') continue;
        const invokers = target[symbol];
        if (invokers && typeof invokers === 'object') {
            const invokerMap = invokers as Record<string, (EventListener & { value?: unknown }) | undefined>;
            for (const key of Object.keys(invokerMap)) {
                const invoker = invokerMap[key];
                if (typeof invoker === 'function') {
                    const eventName = key.slice(2).replace(/(?:Capture|Once|Passive)+$/, '').toLowerCase();
                    if (eventName) {
                        try {
                            element.removeEventListener(eventName, invoker, false);
                            element.removeEventListener(eventName, invoker, true);
                        } catch {
                            // 忽略缺少 removeEventListener 的模拟或已脱离文档的 DOM 元素。
                        }
                    }
                    invoker.value = null;
                }
                delete invokerMap[key];
            }
        }
        delete target[symbol];
    }

    if ('__vnode' in target) delete target.__vnode;
    if ('__vueParentComponent' in target) delete target.__vueParentComponent;
};

const clearSingleControl = (element: Element) => {
    try {
        element.removeAttribute('id');
        element.removeAttribute('name');
    } catch {
        // 忽略只读或模拟节点。
    }
    if ('value' in element) {
        try {
            (element as HTMLInputElement).value = '';
        } catch {
            // 部分控件（例如受限模拟节点）在赋值 value 时可能抛错。
        }
    }
    stripVueProperties(element);
    try {
        element.remove();
    } catch {
        // 忽略不支持 remove() 的节点。
    }
};

/**
 * 从已卸载的表单控件中剥离表单标识、Vue 事件调用器闭包和父级 DOM 引用，
 * 避免 Chromium 的 Blink HistoryItem -> DocumentState 缓存继续持有旧编辑器子树或 Vue 组件闭包。
 */
export const detachFormControlsForUnmount = (root: ParentNode | null | undefined, options: { clearRoot?: boolean } = {}): void => {
    if (!root || typeof (root as Element).querySelectorAll !== 'function') return;

    const controls = Array.from(root.querySelectorAll(FORM_CONTROL_SELECTOR));
    for (const control of controls) {
        clearSingleControl(control);
    }

    if ('matches' in root && typeof (root as Element).matches === 'function') {
        try {
            if ((root as Element).matches(FORM_CONTROL_SELECTOR)) {
                clearSingleControl(root as Element);
                return;
            }
        } catch {
            // 忽略选择器异常。
        }
    }

    if (options.clearRoot && 'textContent' in root) {
        try {
            (root as HTMLElement).textContent = '';
        } catch {
            // 忽略只读节点。
        }
    }
};
