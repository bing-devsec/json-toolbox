import type { AppearanceMode, ThemeDefinition } from '../contract';
import { getSharedThemeVariables, sharedDiffColors } from '../sharedVariables';

import { brutalPalettes, getBrutalVariables } from './tokens';

const palettes = brutalPalettes;

const feedback: Record<AppearanceMode, Record<string, string>> = {
    light: {
        '--theme-danger': '#b03227',
        '--theme-success': '#245c42',
        '--theme-warning': '#855200',
    },
    dark: {
        '--theme-danger': '#f59e93',
        '--theme-success': '#8fd4ae',
        '--theme-warning': '#e6c66f',
    },
};

const brutalTheme: ThemeDefinition = {
    id: 'brutal',
    zh: '新粗野',
    en: 'Neo-Brutal',
    descriptionZh: '粗实线描边与硬偏移影，利落鲜明，按压带感。',
    descriptionEn: 'Bold ink borders and crisp hard shadows with tactile press.',
    palettes,
    getVariables(mode) {
        const p = palettes[mode];
        return {
            ...getSharedThemeVariables(p, mode, feedback),
            ...feedback[mode],
            ...sharedDiffColors[mode],
            ...getBrutalVariables(mode),
        };
    },
};

export default brutalTheme;
