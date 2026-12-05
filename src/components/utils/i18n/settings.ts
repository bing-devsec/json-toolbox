import { resolveJsonToolLocale } from './types';

/** Settings dialog section navigation and appearance preferences copy. */
export const SETTINGS_SECTION_TXT_ZH = {
    themeTitle: '界面设置',
    browserTitle: '浏览器设置',
    editorTitle: '编辑器设置',
    language: '界面语言',
    languageDescription: '选择工具的显示语言，切换时保留当前编辑内容。',
    appearanceAria: '外观设置',
    colorMode: '明暗模式',
    themeStyle: '主题风格',
    modeLight: '浅色',
    modeDark: '深色',
};

export type SettingsSectionTxt = typeof SETTINGS_SECTION_TXT_ZH;

export const SETTINGS_SECTION_TXT_EN: SettingsSectionTxt = {
    themeTitle: 'Interface',
    browserTitle: 'Browser settings',
    editorTitle: 'Editor settings',
    language: 'Interface language',
    languageDescription: 'Choose the tool language. Your current edits are kept when switching.',
    appearanceAria: 'Appearance',
    colorMode: 'Color mode',
    themeStyle: 'Theme style',
    modeLight: 'Light',
    modeDark: 'Dark',
};

export const getSettingsSectionTxt = (locale?: string): SettingsSectionTxt =>
    resolveJsonToolLocale(locale) === 'en' ? SETTINGS_SECTION_TXT_EN : SETTINGS_SECTION_TXT_ZH;
