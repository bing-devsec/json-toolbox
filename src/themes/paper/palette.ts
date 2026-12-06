import type { Palette } from '../contract';

export const paperLight: Palette = {
    bg: '#eae5da', surface: '#faf7ef', soft: '#f1ecdf', text: '#3d3931', muted: '#706657',
    border: '#d6cdbd', borderStrong: '#958674', accent: '#805735', editor: '#fffcf4',
    gutter: '#f6f1e5', currentLine: '#f6efe0',
    selected: '#eee2ca', header: '#f6f1e5', radius: '2px', shadow: 'none',
};

export const paperDark: Palette = {
    bg: '#25231f', surface: '#302d27', soft: '#292720', text: '#e9e0cf', muted: '#bfb39e',
    border: '#5b5447', borderStrong: '#8e806c', accent: '#d7b88c', editor: '#292720',
    gutter: '#353127', selected: '#514634', header: '#353127', radius: '2px', shadow: 'none',
};
