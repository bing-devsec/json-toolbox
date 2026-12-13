import type { AppearanceMode, InterfaceStyle } from './ids';

export type { AppearanceMode, InterfaceStyle } from './ids';

/** 运行时与编辑器配色共用的调色板结构定义；具体色值由各主题自行维护。 */
export interface Palette {
    bg: string;
    surface: string;
    soft: string;
    text: string;
    muted: string;
    border: string;
    borderStrong?: string;
    accent: string;
    editor: string;
    gutter?: string;
    currentLine?: string;
    selection?: string;
    selected: string;
    header: string;
    radius: string;
    shadow: string;
}

export interface ThemeDefinition {
    id: InterfaceStyle;
    zh: string;
    en: string;
    descriptionZh: string;
    descriptionEn: string;
    palettes?: Record<AppearanceMode, Palette>;
    getVariables(mode: AppearanceMode): Record<string, string>;
}
