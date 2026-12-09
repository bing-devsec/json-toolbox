import type { AppearanceMode, ThemeDefinition } from '../contract';
import { getSharedThemeVariables, sharedDiffColors } from '../sharedVariables';

import { getIdeControlVariables, idePalettes } from './tokens';

const palettes = idePalettes;

const feedback: Record<AppearanceMode, Record<string, string>> = {
    "light": {
        "--theme-danger": "#B42318",
        "--theme-success": "#237B4B",
        "--theme-warning": "#795E26"
    },
    "dark": {
        "--theme-danger": "#F48771",
        "--theme-success": "#89D185",
        "--theme-warning": "#CCA700"
    }
};

const ideTheme: ThemeDefinition = {
    id: 'ide',
    zh: '极简 IDE',
    en: 'Minimal IDE',
    descriptionZh: '中性灰与扁平控件，克制安静，排查更专注。',
    descriptionEn: 'Neutral grays and flat controls for quiet, focused work.',
    palettes,
    getVariables(mode) {
        const p = palettes[mode];
        return {
            ...getSharedThemeVariables(p, mode, feedback),
            ...feedback[mode],
            ...sharedDiffColors[mode],
            ...getIdeControlVariables(mode),
        };
    },
};

export default ideTheme;
