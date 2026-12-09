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
                            // Ignore mock/detached DOM elements without removeEventListener.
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
        // Ignore read-only/mock nodes.
    }
    if ('value' in element) {
        try {
            (element as HTMLInputElement).value = '';
        } catch {
            // Some controls (e.g. restricted mocks) may throw on value assignment.
        }
    }
    stripVueProperties(element);
    try {
        element.remove();
    } catch {
        // Ignore nodes without remove().
    }
};

/**
 * Strip form identifiers, Vue event invoker closures, and DOM parentage from
 * unmounted form controls so Chromium's Blink HistoryItem -> DocumentState cache
 * cannot retain old editor subtrees or Vue component closures.
 */
export const detachFormControlsForUnmount = (
    root: ParentNode | null | undefined,
    options: { clearRoot?: boolean } = {},
): void => {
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
            // Ignore selector errors.
        }
    }

    if (options.clearRoot && 'textContent' in root) {
        try {
            (root as HTMLElement).textContent = '';
        } catch {
            // Ignore read-only nodes.
        }
    }
};
