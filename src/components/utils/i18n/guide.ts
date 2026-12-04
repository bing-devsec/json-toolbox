import { resolveJsonToolLocale } from './types';

export const GUIDE_TXT_ZH = {
    welcomeTitle: '是否进入使用引导？',
    welcomeDescription: '了解编辑器设置、格式化，以及实用的右键菜单操作。',
    welcomeCancel: '取消',
    welcomeStart: '进入引导',
    demoBadge: '演示',
    guideAria: '快速引导',
    srStatus: (title: string, explanation: string) => `${title}。${explanation}`,
    back: '上一步',
    next: '下一步',
    finish: '完成',
    exit: '退出',
    closeAria: '退出引导',
    replay: '再看一次',
    playing: '正在演示…',
    continueFoldTransfer: '继续：折叠与转移',
    stepFailed: '这一步未完成，可以重试或跳过。',
    captionCompareFormatted:
        '左侧保留 Demo 原文，右侧是格式化结果。可以对照缩进、换行和结构；看完后，再继续折叠与转移。',
    captionClickFormat: '点击“格式化”，将左侧原文整理到右侧预览。',
    captionOpenFoldLevels: '展开层级选项，选择“第 2 层”。',
    captionChooseLevelTwo: '选择第 2 层，保留外层结构，收起内部细节。',
    captionClickFold: '点击“折叠”，在预览区查看第 2 层结构。',
    captionLevelTwoFolded: '第 2 层已折叠。内容转移会把文本和折叠状态一起带到左侧。',
    captionClickTransfer: '点击内容转移，将预览结果移回编辑区，继续编辑。',
    captionOpenContextMenu: '先在示例 JSON 中打开右键菜单。',
    captionChooseExtractByKey: '选择“按 key 提取 value”。',
    captionEnterFieldName: '输入 name，查找各层级中同名字段的值。',
};

export type GuideTxt = typeof GUIDE_TXT_ZH;

export const GUIDE_TXT_EN: GuideTxt = {
    welcomeTitle: 'Take a quick tour?',
    welcomeDescription: 'Explore editor settings, formatting and a useful context-menu action.',
    welcomeCancel: 'Cancel',
    welcomeStart: 'Start guide',
    demoBadge: 'Demo',
    guideAria: 'Quick tour',
    srStatus: (title: string, explanation: string) => `${title}. ${explanation}`,
    back: 'Back',
    next: 'Next',
    finish: 'Finish',
    exit: 'Exit',
    closeAria: 'Exit guide',
    replay: 'Replay',
    playing: 'Playing…',
    continueFoldTransfer: 'Continue: fold and transfer',
    stepFailed: 'This step could not finish. Try again, or skip it.',
    captionCompareFormatted:
        'The original demo is on the left and the formatted result is on the right. Compare the indentation, wrapping and structure. Continue when you are ready to fold and transfer.',
    captionClickFormat: 'Click Format to organize the input into the preview.',
    captionOpenFoldLevels: 'Open the folding options and choose Level 2.',
    captionChooseLevelTwo: 'Choose Level 2 to keep the outer structure and collapse its details.',
    captionClickFold: 'Click Fold to view the level 2 structure in the preview.',
    captionLevelTwoFolded: 'Level 2 is folded. Transfer moves both the text and its folded state to the input.',
    captionClickTransfer: 'Click Transfer to move the preview back into the input and continue editing.',
    captionOpenContextMenu: 'First, open the context menu in the example JSON.',
    captionChooseExtractByKey: 'Choose Extract Values by Key.',
    captionEnterFieldName: 'Enter name to find matching fields at every nesting level.',
};

export const getGuideTxt = (locale?: string): GuideTxt =>
    resolveJsonToolLocale(locale) === 'en' ? GUIDE_TXT_EN : GUIDE_TXT_ZH;
