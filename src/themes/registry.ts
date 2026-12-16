import brutalTheme from './brutal';
import type { Palette, ThemeDefinition } from './contract';
import defaultTheme from './default';
import glassTheme from './glass';
import ideTheme from './ide';
import { INTERFACE_STYLE_IDS, normalizeInterfaceStyle, type AppearanceMode, type InterfaceStyle } from './ids';
import paperTheme from './paper';

/** 注册表仅负责主题分发，不包含任何颜色或视觉规则。 */
export const themes: readonly ThemeDefinition[] = [defaultTheme, ideTheme, paperTheme, glassTheme, brutalTheme];

export const interfaceStyles = themes.map(({ id, zh, en, descriptionZh, descriptionEn }) => ({
    id, zh, en, descriptionZh, descriptionEn,
}));

export { INTERFACE_STYLE_IDS, normalizeInterfaceStyle };
export type { AppearanceMode, InterfaceStyle, Palette, ThemeDefinition };

export const getThemeDefinition = (id: InterfaceStyle): ThemeDefinition =>
    themes.find(theme => theme.id === id) ?? defaultTheme;

export const getInterfaceVariables = (style: InterfaceStyle, mode: AppearanceMode): Record<string, string> =>
    getThemeDefinition(style).getVariables(mode);

export const getInterfacePalette = (style: InterfaceStyle, mode: AppearanceMode): Palette | null =>
    getThemeDefinition(style).palettes?.[mode] ?? null;
