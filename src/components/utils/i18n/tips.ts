import { resolveJsonToolLocale } from './types';

export type UsageTipId = 'tabs' | 'shortcuts' | 'context-menu' | 'transfer' | 'layout-split';

export interface TipBadge {
    key: string;
    label: string;
}

export interface UsageTipItem {
    id: UsageTipId;
    category: string;
    title: string;
    body: string;
    badges: readonly TipBadge[];
    extensionExtra?: string;
}

/** 将快捷键占位符转换为当前系统对应的按键文案（Mac 显示 ⌘/Option，其余显示 Ctrl/Alt）。 */
export const formatTipKey = (key: string, isMac: boolean): string =>
    key.replaceAll('{mod}', isMac ? '⌘' : 'Ctrl').replaceAll('{alt}', isMac ? 'Option' : 'Alt');

export const TIPS_DIALOG_TXT_ZH = {
    dialogTitle: '实用小技巧',
    closeAria: '关闭实用小技巧弹窗',
    carouselAria: '实用小技巧轮播',
    dontShowAgain: '不再提示',
    restoreAutoShow: '恢复启动提示',
    prev: '上一条',
    next: '下一条',
    gotIt: '知道了',
    dotAria: (index: number, title: string) => `第 ${index} 条：${title}`,
};

export type TipsDialogTxt = typeof TIPS_DIALOG_TXT_ZH;

export const TIPS_DIALOG_TXT_EN: TipsDialogTxt = {
    dialogTitle: 'Tips & Shortcuts',
    closeAria: 'Close tips dialog',
    carouselAria: 'Usage tips carousel',
    dontShowAgain: "Don't show again",
    restoreAutoShow: 'Resume on startup',
    prev: 'Previous',
    next: 'Next',
    gotIt: 'Got it',
    dotAria: (index: number, title: string) => `Tip ${index}: ${title}`,
};

export const TIP_VISUAL_TXT_ZH = {
    newTab: '+ 新建标签页',
    duplicateTab: '2 副本',
    renamedTab: '订单入参',
    menuRename: '重命名',
    menuDuplicate: '复制标签页',
    menuDelete: '删除',
    autoSaved: '✓ 已保存',
    findShortcut: '{mod}+F',
    findMatchFirst: '1/2',
    findMatch: '2/2',
    gotoShortcut: 'Ctrl+G',
    gotoLine: 'Ctrl+G :42',
    copiedBadge: '✓ 已复制',
    ctxDecode: 'Base64 / URL',
    ctxBase64Decode: 'Base64 解码',
    ctxDecodedBadge: '✓ 已解码',
    ctxJwt: '解析 JWT',
    ctxSendDiff: '填入对比',
    ctxCopyPath: '复制路径',
    editorPane: '编辑区域',
    previewPane: '预览区域',
    foldSummary: '3 keys',
    ratioHalf: '50%',
    ratioFull: '100%',
    dblClickHint: '双击',
    rightClickHint: '右键',
    dragHint: '拖动',
};

export type TipVisualTxt = typeof TIP_VISUAL_TXT_ZH;

export const TIP_VISUAL_TXT_EN: TipVisualTxt = {
    newTab: '+ New Tab',
    duplicateTab: '2 Copy',
    renamedTab: 'order-req',
    menuRename: 'Rename',
    menuDuplicate: 'Duplicate',
    menuDelete: 'Delete',
    autoSaved: '✓ Saved',
    findShortcut: '{mod}+F',
    findMatchFirst: '1/2',
    findMatch: '2/2',
    gotoShortcut: 'Ctrl+G',
    gotoLine: 'Ctrl+G :42',
    copiedBadge: '✓ Copied',
    ctxDecode: 'Base64 / URL',
    ctxBase64Decode: 'Base64 Decode',
    ctxDecodedBadge: '✓ Decoded',
    ctxJwt: 'Decode JWT',
    ctxSendDiff: 'Send to Diff',
    ctxCopyPath: 'Copy Path',
    editorPane: 'Editor',
    previewPane: 'Preview',
    foldSummary: '3 keys',
    ratioHalf: '50%',
    ratioFull: '100%',
    dblClickHint: '2x',
    rightClickHint: 'Right',
    dragHint: 'Drag',
};

export const getTipsDialogTxt = (locale?: string): TipsDialogTxt =>
    resolveJsonToolLocale(locale) === 'en' ? TIPS_DIALOG_TXT_EN : TIPS_DIALOG_TXT_ZH;

export const getTipVisualTxt = (locale?: string, isMac: boolean = false): TipVisualTxt => {
    const source = resolveJsonToolLocale(locale) === 'en' ? TIP_VISUAL_TXT_EN : TIP_VISUAL_TXT_ZH;
    return {
        ...source,
        findShortcut: formatTipKey(source.findShortcut, isMac),
    };
};

/** 检测当前运行平台是否为 macOS（兼容 userAgentData 与传统 platform/userAgent）。 */
export const detectIsMacPlatform = (nav?: { userAgentData?: { platform?: string }; platform?: string; userAgent?: string }): boolean => {
    const target = nav ?? (typeof navigator !== 'undefined' ? (navigator as { userAgentData?: { platform?: string }; platform?: string; userAgent?: string }) : undefined);
    if (!target) return false;
    const platform = target.userAgentData?.platform || target.platform || target.userAgent || '';
    return /mac/i.test(platform);
};

const USAGE_TIPS_ZH: readonly UsageTipItem[] = [
    {
        id: 'tabs',
        category: '侧边栏标签页',
        title: '双击改名、右键复制，自动保存每份数据',
        body: '双击左侧标签名即可重命名，右键支持复制副本，按住上下拖动可排序；左侧编辑内容会自动保存。',
        badges: [
            { key: '双击名称', label: '重命名' },
            { key: '右键标签', label: '复制副本' },
            { key: '按住拖动', label: '排序' },
        ],
    },
    {
        id: 'shortcuts',
        category: '快捷键',
        title: '全文搜索、跳行定位与双击即复制',
        body: '按 {mod} + F 唤起编辑器全文搜索，Ctrl + G 跳转指定行号；双击预览区字符串可全选并自动复制。',
        badges: [
            { key: '{mod} + F', label: '全文搜索' },
            { key: 'Ctrl + G', label: '跳转行号' },
            { key: '双击预览字符串', label: '自动复制' },
        ],
    },
    {
        id: 'context-menu',
        category: '鼠标右键',
        title: '选中解锁编解码 / JWT，右键一键填入对比',
        body: '选中文本后右键可编解码 Base64 / URL 或解析 JWT；支持右键一键填入对比左右侧（已有内容时会弹窗确认覆盖），常驻菜单含复制路径与批处理。',
        extensionExtra: '插件端关闭自动打开时，在 JSON 网页点击扩展图标仍可一键导入。',
        badges: [
            { key: '选中 + 右键', label: 'Base64 / URL / JWT' },
            { key: '右键菜单', label: '填入对比 / 复制路径' },
        ],
    },
    {
        id: 'transfer',
        category: '内容转移',
        title: '右侧结果一键送回编辑区，折叠状态同步保留',
        body: '点击双栏中间的 ← 按钮，可将右侧格式化、排序或折叠后的结果直接回传左侧继续处理。',
        badges: [
            { key: '点击 ← 按钮', label: '预览 → 编辑' },
            { key: '保留折叠', label: '连续编辑' },
        ],
    },
    {
        id: 'layout-split',
        category: '视图比例',
        title: '拖动分隔线调比例，双击标题栏全宽查看',
        body: '拖动中间分隔线可自由调节左右宽度；双击编辑区或预览区标题栏可在 50% 与 100% 全宽间一键切换。',
        badges: [
            { key: '拖动分隔线', label: '自由调节比例' },
            { key: '双击标题栏', label: '50% ↔ 100%' },
        ],
    },
];

const USAGE_TIPS_EN: readonly UsageTipItem[] = [
    {
        id: 'tabs',
        category: 'Sidebar Tabs',
        title: 'Double-click to rename, right-click to duplicate',
        body: 'Double-click any tab name to rename, right-click to duplicate with content, or drag vertically to reorder. Input edits auto-save.',
        badges: [
            { key: 'Double-click name', label: 'Rename' },
            { key: 'Right-click tab', label: 'Duplicate' },
            { key: 'Hold & drag', label: 'Reorder' },
        ],
    },
    {
        id: 'shortcuts',
        category: 'Shortcuts',
        title: 'Full search, jump to line & quick copy',
        body: 'Press {mod} + F for full-document search and Ctrl + G to jump to a line. Double-click any preview string to select and copy it.',
        badges: [
            { key: '{mod} + F', label: 'Full search' },
            { key: 'Ctrl + G', label: 'Go to line' },
            { key: 'Double-click preview string', label: 'Auto-copy' },
        ],
    },
    {
        id: 'context-menu',
        category: 'Context Menu',
        title: 'Select text for decode/JWT, or send to Diff',
        body: 'Select text then right-click for Base64/URL or Decode JWT. Send full or selected text to Diff Left/Right anytime (confirms before overwriting); Copy Path and batch tools are always available.',
        extensionExtra: 'In the extension, clicking the toolbar icon on a JSON page still imports on demand even with auto-open off.',
        badges: [
            { key: 'Select + Right-click', label: 'Base64 / URL / JWT' },
            { key: 'Right-click', label: 'Send to Diff / Copy Path' },
        ],
    },
    {
        id: 'transfer',
        category: 'Content Transfer',
        title: 'Send preview back to editor with folds intact',
        body: 'Click the center ← button to move formatted, sorted, or folded preview results straight back to the input editor.',
        badges: [
            { key: 'Click ← button', label: 'Preview → Editor' },
            { key: 'Keeps folds', label: 'Continue editing' },
        ],
    },
    {
        id: 'layout-split',
        category: 'Pane Layout',
        title: 'Drag divider to resize, double-click header for full width',
        body: 'Drag the center divider to freely adjust pane widths; double-click either pane header to toggle between 50% and 100% width.',
        badges: [
            { key: 'Drag divider', label: 'Resize freely' },
            { key: 'Double-click header', label: '50% ↔ 100%' },
        ],
    },
];

/** 获取按语言、运行环境（网页/扩展）与操作系统格式化后的使用技巧列表。 */
export const getUsageTips = (locale?: string, isExtension: boolean = false, isMac: boolean = false): UsageTipItem[] => {
    const source = resolveJsonToolLocale(locale) === 'en' ? USAGE_TIPS_EN : USAGE_TIPS_ZH;
    return source.map(tip => ({
        ...tip,
        title: formatTipKey(tip.title, isMac),
        body: formatTipKey(tip.body, isMac),
        badges: tip.badges.map(badge => ({ ...badge, key: formatTipKey(badge.key, isMac) })),
        extensionExtra: isExtension ? tip.extensionExtra : undefined,
    }));
};
