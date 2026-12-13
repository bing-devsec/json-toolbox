// 与编辑器和查找挂件不同，快捷输入框（Ctrl+G / 命令面板）使用的是 input 元素。
const fieldSelector = 'textarea, .quick-input-box input.input';
type MonacoInputField = HTMLTextAreaElement | HTMLInputElement;

const normalizeIdSegment = (value: string) => {
    const normalized = value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');

    return normalized || 'field';
};

const getFieldRole = (textarea: MonacoInputField, index: number) => {
    if (textarea.matches('.quick-input-box input.input')) {
        // 快捷输入框的标签和值会随命令或行号变化而动态改变。
        return 'quick-input';
    }

    if (textarea.closest('.find-widget')) {
        const part = textarea.closest('.replace-part') ? 'replace' : textarea.closest('.find-part') ? 'find' : 'widget';
        const label = textarea.getAttribute('aria-label') || textarea.getAttribute('placeholder') || `field-${index + 1}`;
        return `find-widget-${part}-${normalizeIdSegment(label)}`;
    }

    if (textarea.classList.contains('inputarea')) {
        return 'editor-input';
    }

    const label = textarea.getAttribute('aria-label') || textarea.getAttribute('placeholder');
    if (label) {
        return normalizeIdSegment(label);
    }

    return `textarea-${index + 1}`;
};

const applyFieldAttrs = (container: HTMLElement, prefix: string) => {
    const textareas = Array.from(container.querySelectorAll<MonacoInputField>(fieldSelector));
    const roleCount = new Map<string, number>();

    textareas.forEach((textarea, index) => {
        const role = getFieldRole(textarea, index);
        const nextCount = (roleCount.get(role) || 0) + 1;
        roleCount.set(role, nextCount);

        const uniqueRole = nextCount === 1 ? role : `${role}-${nextCount}`;
        let attrValue = `${prefix}-${uniqueRole}`;

        if (!textarea.id) {
            // 保留现有挂件的 ID；插入或替换兄弟节点时不得复用已有 ID。
            const baseValue = attrValue;
            let suffix = 2;
            while (container.ownerDocument.getElementById(attrValue)) {
                attrValue = `${baseValue}-${suffix++}`;
            }
            textarea.id = attrValue;
        }
        if (!textarea.getAttribute('name')) {
            textarea.setAttribute('name', attrValue);
        }
    });
};

const shouldSyncForMutations = (mutations: MutationRecord[]) => {
    for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
            if (!(node instanceof HTMLElement)) continue;
            if (node.matches(fieldSelector) || node.classList.contains('find-widget') || node.querySelector(fieldSelector) || node.querySelector('.find-widget')) {
                return true;
            }
        }
    }

    return false;
};

export interface MonacoTextareaAttrObserver {
    disconnect: () => void;
    syncNow: () => void;
}

export const ensureMonacoTextareaAttrs = (container: HTMLElement, prefix: string): MonacoTextareaAttrObserver => {
    const syncNow = () => applyFieldAttrs(container, prefix);

    const observer = new MutationObserver((mutations) => {
        if (!shouldSyncForMutations(mutations)) return;
        syncNow();
    });

    observer.observe(container, {
        childList: true,
        subtree: true,
    });

    syncNow();

    return {
        disconnect: () => observer.disconnect(),
        syncNow,
    };
};
