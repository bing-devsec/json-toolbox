import type { AppearanceMode, Palette } from '../contract';

/** Lightweight palette values shared with Monaco theme definitions. */
export const idePalettes: Record<AppearanceMode, Palette> = {
    light: { bg: '#F8F8F8', surface: '#FFFFFF', soft: '#F8F8F8', text: '#3B3B3B', muted: '#616161', border: '#E5E5E5', accent: '#005FB8', editor: '#FFFFFF', gutter: '#F8F8F8', currentLine: '#F2F2F2', selection: '#ADD6FF', selected: '#E8E8E8', header: '#F8F8F8', radius: '3px', shadow: '0 6px 24px #00000020' },
    dark: { bg: '#181818', surface: '#222222', soft: '#181818', text: '#CCCCCC', muted: '#9D9D9D', border: '#2B2B2B', accent: '#0078D4', editor: '#1F1F1F', gutter: '#181818', currentLine: '#282828', selection: '#264F78', selected: '#094771', header: '#181818', radius: '3px', shadow: '0 6px 24px #00000060' },
};

export const idePageAccents = { light: '#005FB8', dark: '#4DAAFC' } as const;
