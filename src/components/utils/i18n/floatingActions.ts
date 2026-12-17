import { resolveJsonToolLocale } from './types';

export const FLOATING_ACTIONS_TXT_ZH = {
    title: '工具与反馈',
    dragHint: '点击展开，拖动可调整位置并贴边',
    tips: '使用技巧',
    tipsHint: '查看快捷键与隐藏实用操作',
    feedback: '评价与反馈',
    feedbackHint: '前往应用商店反馈问题或留下评价',
};

export type FloatingActionsTxt = typeof FLOATING_ACTIONS_TXT_ZH;

export const FLOATING_ACTIONS_TXT_EN: FloatingActionsTxt = {
    title: 'Tools & Feedback',
    dragHint: 'Click to open. Drag to either edge.',
    tips: 'Tips & shortcuts',
    tipsHint: 'Explore shortcuts and hidden features',
    feedback: 'Reviews & feedback',
    feedbackHint: 'Report an issue or leave a Chrome Web Store review',
};

export const getFloatingActionsTxt = (locale?: string): FloatingActionsTxt =>
    resolveJsonToolLocale(locale) === 'en' ? FLOATING_ACTIONS_TXT_EN : FLOATING_ACTIONS_TXT_ZH;
