import type { AppearanceMode, InterfaceStyle } from './ids';
import type { Palette } from './contract';
import { idePalettes } from './ide/palette';
import { glassPalettes } from './glass/palette';
import { brutalPalettes } from './brutal/palette';
import { paperLight, paperDark } from './paper/palette';

export interface ThemeMetadata {
    id: InterfaceStyle;
    zh: string;
    en: string;
    descriptionZh: string;
    descriptionEn: string;
}

/** Lightweight theme metadata + palettes without importing heavy control token tables. */
export const interfaceStyles: readonly ThemeMetadata[] = [
    {
        id: 'default',
        zh: '经典默认',
        en: 'Classic Default',
        descriptionZh: '清爽蓝色工具栏，分区清晰，日常使用顺手。',
        descriptionEn: 'Crisp blue toolbar and clear zones for everyday editing.',
    },
    {
        id: 'ide',
        zh: '极简 IDE',
        en: 'Minimal IDE',
        descriptionZh: '中性灰与扁平控件，克制安静，排查更专注。',
        descriptionEn: 'Neutral grays and flat controls for quiet, focused work.',
    },
    {
        id: 'glass',
        zh: '柔光玻璃',
        en: 'Soft Glass',
        descriptionZh: '磨砂柔光与通透高光，轻盈雅致，层次柔和。',
        descriptionEn: 'Frosted soft light and subtle highlights with calm depth.',
    },
    {
        id: 'brutal',
        zh: '新粗野',
        en: 'Neo-Brutal',
        descriptionZh: '粗实线描边与硬偏移影，利落鲜明，按压带感。',
        descriptionEn: 'Bold ink borders and crisp hard shadows with tactile press.',
    },
    {
        id: 'paper',
        zh: '温润纸感',
        en: 'Warm Paper',
        descriptionZh: '暖纸底色与柔和对比，久看护眼，阅读轻松。',
        descriptionEn: 'Warm paper tones and gentle contrast for long sessions.',
    },
];

const palettes: Partial<Record<InterfaceStyle, Record<AppearanceMode, Palette>>> = {
    ide: idePalettes,
    glass: glassPalettes,
    brutal: brutalPalettes,
    paper: { light: paperLight, dark: paperDark },
};

export const getInterfacePalette = (style: InterfaceStyle, mode: AppearanceMode): Palette | null =>
    palettes[style]?.[mode] ?? null;
