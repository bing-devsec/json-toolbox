import type { AppearanceMode } from './ids';
import { getInterfaceVariables, normalizeInterfaceStyle } from './registry';

const appliedVariables = new Set<string>();

/** 释放早期启动阶段写入的变量。
 * 在工作台接管时调用，确保后续切换主题不会恢复这些变量。 */
export function clearEarlyTheme(): void {
    if (typeof document === 'undefined') return;
    for (const key of appliedVariables) document.body.style.removeProperty(key);
    appliedVariables.clear();
    delete document.body.dataset.earlySidebarCollapsed;
}

/** 在异步工作台（及其骨架屏）渲染前应用持久化的主题。
 * 仅用于应用初始化衔接，不包含任何颜色值。 */
export function applyStoredTheme(): void {
    clearEarlyTheme();
    if (typeof document === 'undefined' || typeof localStorage === 'undefined') return;
    let style = normalizeInterfaceStyle(undefined);
    let mode: AppearanceMode = 'light';
    try {
        const raw = JSON.parse(localStorage.getItem('json-tool-settings') || 'null');
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
            style = normalizeInterfaceStyle(raw.interfaceStyle);
            mode = raw.themeMode === 'dark' ? 'dark' : 'light';
        }
    } catch {
        // 无法解析的配置回退到默认外观。
    }
    const body = document.body;
    body.dataset.interfaceStyle = style;
    body.classList.toggle('json-tool-theme-dark', mode === 'dark');
    if (typeof sessionStorage !== 'undefined') {
        try {
            if (sessionStorage.getItem('json-tool:archive-sidebar-collapsed') === '1') {
                body.dataset.earlySidebarCollapsed = '1';
            } else {
                delete body.dataset.earlySidebarCollapsed;
            }
        } catch {
            // sessionStorage 不可用时保持默认展开态。
        }
    }
    for (const [key, value] of Object.entries(getInterfaceVariables(style, mode))) {
        body.style.setProperty(key, value);
        appliedVariables.add(key);
    }
}
