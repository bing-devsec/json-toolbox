import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

export const MONACO_CONTEXT_MENU_THEME_STYLE_ATTR = 'data-json-tool-menu-theme';
const SHADOW_HOST_SELECTOR = '.shadow-root-host';

// Inherited CSS custom properties pierce open Shadow DOM across Chrome, Firefox, and Safari.
export const MONACO_CONTEXT_MENU_THEME_CSS = `
.context-view.monaco-menu-container .monaco-scrollable-element,
.context-view.monaco-menu-container .monaco-submenu .monaco-scrollable-element {
    background-color: var(--json-menu-bg, var(--vscode-menu-background, #ffffff));
    outline: var(--json-menu-border, 1px solid var(--vscode-menu-border, #e4e7ed));
    border-radius: var(--json-menu-radius, 6px);
    box-shadow: var(--json-menu-shadow, 0 4px 16px rgba(0, 0, 0, 0.14));
    -webkit-backdrop-filter: var(--json-menu-backdrop, none);
    backdrop-filter: var(--json-menu-backdrop, none);
}

.context-view.monaco-menu-container .monaco-menu,
.context-view.monaco-menu-container .monaco-submenu .monaco-menu {
    border-radius: var(--json-menu-radius, 6px);
    font-family: var(--json-tool-ui-font, inherit);
}

.context-view.monaco-menu-container .monaco-menu .monaco-action-bar.vertical {
    padding: 5px 0;
}

.context-view.monaco-menu-container .monaco-menu .monaco-action-bar.vertical .action-menu-item {
    border-radius: var(--json-menu-item-radius, 4px);
    transition: background-color 110ms ease, color 110ms ease;
}

.context-view.monaco-menu-container .monaco-menu .monaco-action-bar.vertical .action-item.focused:not(.disabled) > .action-menu-item {
    background-color: var(--json-menu-selection-bg, var(--vscode-menu-selectionBackground));
    color: var(--json-menu-selection-fg, var(--vscode-menu-selectionForeground));
}

.context-view.monaco-menu-container .monaco-menu .monaco-action-bar.vertical .action-item:not(.disabled) .keybinding {
    color: var(--json-menu-keybinding-fg, var(--json-tool-text-muted, inherit));
}

.context-view.monaco-menu-container .monaco-menu .monaco-action-bar.vertical .action-item.focused:not(.disabled) .keybinding {
    color: var(--json-menu-selection-fg, var(--vscode-menu-selectionForeground, inherit));
}

@media (prefers-reduced-motion: reduce) {
    .context-view.monaco-menu-container .monaco-menu .monaco-action-bar.vertical .action-menu-item {
        transition: none;
    }
}
`;

export const injectMonacoContextMenuThemeIntoShadowRoot = (shadowRoot: ShadowRoot | null | undefined): boolean => {
    if (!shadowRoot || typeof shadowRoot.querySelector !== 'function') return false;
    if (shadowRoot.querySelector(`style[${MONACO_CONTEXT_MENU_THEME_STYLE_ATTR}]`)) return false;
    const ownerDoc = shadowRoot.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
    if (!ownerDoc) return false;
    const style = ownerDoc.createElement('style');
    style.setAttribute(MONACO_CONTEXT_MENU_THEME_STYLE_ATTR, '1');
    style.textContent = MONACO_CONTEXT_MENU_THEME_CSS;
    shadowRoot.appendChild(style);
    return true;
};

const syncShadowHostNode = (node: unknown): void => {
    const host = node as { classList?: { contains?: (cls: string) => boolean }; shadowRoot?: ShadowRoot | null } | null;
    if (host?.classList?.contains?.('shadow-root-host')) {
        injectMonacoContextMenuThemeIntoShadowRoot(host.shadowRoot);
    }
};

export const attachMonacoContextMenuTheme = (editor: monaco.editor.IStandaloneCodeEditor | null): monaco.IDisposable => {
    if (!editor || typeof MutationObserver === 'undefined') return { dispose() {} };
    const targets = new Set<HTMLElement>();
    const overflowNode = (editor as unknown as { getOverflowWidgetsDomNode?: () => HTMLElement | null }).getOverflowWidgetsDomNode?.();
    const domNode = editor.getDomNode?.();
    if (overflowNode) targets.add(overflowNode);
    if (domNode) targets.add(domNode);
    if (targets.size === 0) return { dispose() {} };

    const syncTarget = (target: HTMLElement) => {
        for (const host of target.querySelectorAll?.(SHADOW_HOST_SELECTOR) ?? []) {
            syncShadowHostNode(host);
        }
    };

    const observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
            for (const added of mutation.addedNodes) {
                syncShadowHostNode(added);
            }
        }
    });

    for (const target of targets) {
        syncTarget(target);
        observer.observe(target, { childList: true });
    }

    return {
        dispose() {
            observer.disconnect();
        },
    };
};
