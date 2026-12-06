import type { AppearanceMode, Palette } from '../contract';

/** Opaque representatives are used for contrast tests, Monaco and fallbacks. */
export const glassPalettes: Record<AppearanceMode, Palette> = {
    light: {
        bg: 'radial-gradient(900px 620px at 12% 4%, rgba(255,255,255,.95), transparent 62%), radial-gradient(760px 520px at 88% 10%, rgba(206,220,255,.92), transparent 66%), radial-gradient(980px 720px at 52% 104%, rgba(198,240,232,.82), transparent 62%), linear-gradient(135deg, #d8e4fa, #ecebff 48%, #d8f1ec)',
        surface: '#f1f6fd', soft: '#e6eefb', text: '#26364f', muted: '#55677f',
        border: '#c6d2e6', borderStrong: '#7c8db0', accent: '#4168c8',
        editor: '#f9fcff', gutter: '#eef4fc', currentLine: '#edf3fd', selection: '#cfe0f8',
        selected: '#e3ecfb', header: 'linear-gradient(180deg, rgba(255,255,255,.80), rgba(255,255,255,.56))',
        radius: '12px', shadow: '0 18px 44px rgba(51,73,110,.16)',
    },
    dark: {
        bg: 'radial-gradient(900px 620px at 14% 4%, rgba(74,104,160,.38), transparent 62%), radial-gradient(760px 520px at 86% 12%, rgba(104,78,154,.30), transparent 66%), radial-gradient(980px 720px at 52% 104%, rgba(38,96,94,.26), transparent 62%), linear-gradient(135deg, #0d1a2e, #171a33 48%, #102a2c)',
        surface: '#1e2b41', soft: '#18243a', text: '#e7effc', muted: '#b3c3dc',
        border: '#3a4d6b', borderStrong: '#8095bd', accent: '#a9c1ff',
        editor: '#121c2c', gutter: '#0e1725', currentLine: '#1a2739', selection: '#2f4a72',
        selected: '#2b3f5c', header: 'linear-gradient(180deg, rgba(56,75,108,.84), rgba(38,53,82,.66))',
        radius: '12px', shadow: '0 22px 50px rgba(0,0,0,.46)',
    },
};

// The page uses this stronger light-mode blue for small text.
export const glassPageAccent = '#3054a5';
