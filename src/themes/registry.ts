import brutalTheme from './brutal';
import type { ThemeDefinition } from './contract';
import defaultTheme from './default';
import glassTheme from './glass';
import ideTheme from './ide';
import { normalizeInterfaceStyle, type AppearanceMode, type InterfaceStyle } from './ids';
import paperTheme from './paper';

/** 早期启动同步主题表：仅负责在首帧前分发变量，不包含任何颜色或视觉规则。 */
const themes: readonly ThemeDefinition[] = [defaultTheme, ideTheme, paperTheme, glassTheme, brutalTheme];

export { normalizeInterfaceStyle };

const getThemeDefinition = (id: InterfaceStyle): ThemeDefinition =>
    themes.find(theme => theme.id === id) ?? defaultTheme;

export const getInterfaceVariables = (style: InterfaceStyle, mode: AppearanceMode): Record<string, string> =>
    getThemeDefinition(style).getVariables(mode);
