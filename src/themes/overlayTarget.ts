import { normalizeInterfaceStyle, type InterfaceStyle } from './ids';

// 扩展端工作台以 document.body 作为根主题作用域与浮层挂载目标；
// 返回真实 HTMLElement（而非 'body' 字符串）可确保 Element Plus ElDialog 在省略 append-to-body 时依然启用 Teleport。
export const getJsonToolOverlayTarget = (): HTMLElement | undefined =>
    typeof document !== 'undefined' && document.body ? (document.body as HTMLElement) : undefined;

export const useJsonToolOverlayTarget = (): HTMLElement | undefined => getJsonToolOverlayTarget();

export const getActiveInterfaceStyle = (): InterfaceStyle =>
    normalizeInterfaceStyle(typeof document === 'undefined' ? undefined : document.body?.dataset?.interfaceStyle);
