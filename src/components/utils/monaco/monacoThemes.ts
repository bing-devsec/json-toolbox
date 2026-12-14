import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api';

import { normalizeInterfaceStyle, type InterfaceStyle } from '../../../themes/ids';
import { getInterfacePalette, interfaceStyles } from '../../../themes/metadata';

export const JSON_TOOL_LIGHT_THEME = 'json-tool-light-theme';
export const JSON_TOOL_DARK_THEME = 'json-tool-dark-theme';
export const JSON_TOOL_TOML_THEME = 'json-tool-toml-theme';
export const JSON_TOOL_TOML_DARK_THEME = 'json-tool-toml-dark-theme';

export type JsonToolThemeMode = 'light' | 'dark';

type MenuColorPalette = Record<
    | 'menu.background'
    | 'menu.foreground'
    | 'menu.border'
    | 'menu.selectionBackground'
    | 'menu.selectionForeground'
    | 'menu.selectionBorder'
    | 'menu.separatorBackground'
    | 'widget.shadow'
    | 'disabledForeground',
    string
>;

const MENU_THEME_COLORS: Record<InterfaceStyle, Record<JsonToolThemeMode, MenuColorPalette>> = {
    default: {
        light: {
            'menu.background': '#FFFFFF',
            'menu.foreground': '#303133',
            'menu.border': '#E4E7ED',
            'menu.selectionBackground': '#ECF5FF',
            'menu.selectionForeground': '#1A62B5',
            'menu.selectionBorder': '#00000000',
            'menu.separatorBackground': '#E4E7ED',
            'widget.shadow': '#1F2D3D1A',
            'disabledForeground': '#A1A8B2',
        },
        dark: {
            'menu.background': '#1F1F1F',
            'menu.foreground': '#CCCCCC',
            'menu.border': '#33363B',
            'menu.selectionBackground': '#253445',
            'menu.selectionForeground': '#E8F4FF',
            'menu.selectionBorder': '#00000000',
            'menu.separatorBackground': '#33363B',
            'widget.shadow': '#0000004D',
            'disabledForeground': '#777C85',
        },
    },
    ide: {
        light: {
            'menu.background': '#FFFFFF',
            'menu.foreground': '#3B3B3B',
            'menu.border': '#D4D4D4',
            'menu.selectionBackground': '#E8E8E8',
            'menu.selectionForeground': '#1F1F1F',
            'menu.selectionBorder': '#00000000',
            'menu.separatorBackground': '#E5E5E5',
            'widget.shadow': '#0000001A',
            'disabledForeground': '#767676',
        },
        dark: {
            'menu.background': '#222222',
            'menu.foreground': '#CCCCCC',
            'menu.border': '#3C3C3C',
            'menu.selectionBackground': '#3C3C3C',
            'menu.selectionForeground': '#FFFFFF',
            'menu.selectionBorder': '#00000000',
            'menu.separatorBackground': '#333333',
            'widget.shadow': '#0000004D',
            'disabledForeground': '#777777',
        },
    },
    glass: {
        light: {
            'menu.background': '#F1F6FD',
            'menu.foreground': '#26364F',
            'menu.border': '#C6D2E6',
            'menu.selectionBackground': '#DCE7FA',
            'menu.selectionForeground': '#24427F',
            'menu.selectionBorder': '#00000000',
            'menu.separatorBackground': '#C6D2E699',
            'widget.shadow': '#33496E29',
            'disabledForeground': '#55677F99',
        },
        dark: {
            'menu.background': '#1E2B41',
            'menu.foreground': '#E7EFFC',
            'menu.border': '#3A4D6B',
            'menu.selectionBackground': '#2B3F5C',
            'menu.selectionForeground': '#DCE8FF',
            'menu.selectionBorder': '#00000000',
            'menu.separatorBackground': '#3A4D6B99',
            'widget.shadow': '#00000066',
            'disabledForeground': '#B3C3DC88',
        },
    },
    brutal: {
        light: {
            'menu.background': '#FBFAF6',
            'menu.foreground': '#1C1C1A',
            'menu.border': '#1F1F1D',
            'menu.selectionBackground': '#F8ECC2',
            'menu.selectionForeground': '#1C1C1A',
            'menu.selectionBorder': '#00000000',
            'menu.separatorBackground': '#1F1F1D38',
            'widget.shadow': '#1F1F1D',
            'disabledForeground': '#52524C99',
        },
        dark: {
            'menu.background': '#21211E',
            'menu.foreground': '#F2EFE7',
            'menu.border': '#787366',
            'menu.selectionBackground': '#383322',
            'menu.selectionForeground': '#F6EED8',
            'menu.selectionBorder': '#00000000',
            'menu.separatorBackground': '#78736666',
            'widget.shadow': '#5B574D',
            'disabledForeground': '#B8B3A588',
        },
    },
    paper: {
        light: {
            'menu.background': '#FAF7EF',
            'menu.foreground': '#3D3931',
            'menu.border': '#D6CDBD',
            'menu.selectionBackground': '#EEE2CA',
            'menu.selectionForeground': '#6D482B',
            'menu.selectionBorder': '#00000000',
            'menu.separatorBackground': '#D6CDBD',
            'widget.shadow': '#3D393112',
            'disabledForeground': '#8B8172',
        },
        dark: {
            'menu.background': '#302D27',
            'menu.foreground': '#E9E0CF',
            'menu.border': '#5B5447',
            'menu.selectionBackground': '#514634',
            'menu.selectionForeground': '#F0D8B7',
            'menu.selectionBorder': '#00000000',
            'menu.separatorBackground': '#5B5447',
            'widget.shadow': '#00000033',
            'disabledForeground': '#8E8475',
        },
    },
};

export const getMonacoMenuColors = (styleId: InterfaceStyle, mode: JsonToolThemeMode): MenuColorPalette => MENU_THEME_COLORS[styleId][mode];

type EditorChromeColorPalette = Record<
    | 'editorStickyScroll.background'
    | 'editorStickyScrollHover.background'
    | 'editorStickyScroll.border'
    | 'editorStickyScroll.shadow'
    | 'scrollbar.shadow'
    | 'minimap.background'
    | 'minimap.selectionHighlight'
    | 'minimapSlider.background'
    | 'minimapSlider.hoverBackground'
    | 'minimapSlider.activeBackground',
    string
>;

const EDITOR_CHROME_THEME_COLORS: Record<InterfaceStyle, Record<JsonToolThemeMode, EditorChromeColorPalette>> = {
    default: {
        light: {
            'editorStickyScroll.background': '#FFFFFF',
            'editorStickyScrollHover.background': '#F0F6FF',
            'editorStickyScroll.border': '#E4E7ED',
            'editorStickyScroll.shadow': '#1F2D3D1A',
            'scrollbar.shadow': '#1F2D3D1A',
            'minimap.background': '#FFFFFF',
            'minimap.selectionHighlight': '#ADD6FF',
            'minimapSlider.background': '#409EFF24',
            'minimapSlider.hoverBackground': '#409EFF3D',
            'minimapSlider.activeBackground': '#409EFF59',
        },
        dark: {
            'editorStickyScroll.background': '#1E1E1E',
            'editorStickyScrollHover.background': '#2A2D35',
            'editorStickyScroll.border': '#33363B',
            'editorStickyScroll.shadow': '#0000004D',
            'scrollbar.shadow': '#0000004D',
            'minimap.background': '#1E1E1E',
            'minimap.selectionHighlight': '#264F78',
            'minimapSlider.background': '#66B1FF26',
            'minimapSlider.hoverBackground': '#66B1FF40',
            'minimapSlider.activeBackground': '#66B1FF59',
        },
    },
    ide: {
        light: {
            'editorStickyScroll.background': '#FFFFFF',
            'editorStickyScrollHover.background': '#F2F2F2',
            'editorStickyScroll.border': '#E5E5E5',
            'editorStickyScroll.shadow': '#00000014',
            'scrollbar.shadow': '#00000014',
            'minimap.background': '#FFFFFF',
            'minimap.selectionHighlight': '#ADD6FF',
            'minimapSlider.background': '#61616124',
            'minimapSlider.hoverBackground': '#6161613D',
            'minimapSlider.activeBackground': '#61616157',
        },
        dark: {
            'editorStickyScroll.background': '#1F1F1F',
            'editorStickyScrollHover.background': '#2A2D2E',
            'editorStickyScroll.border': '#2B2B2B',
            'editorStickyScroll.shadow': '#0000004D',
            'scrollbar.shadow': '#0000004D',
            'minimap.background': '#1F1F1F',
            'minimap.selectionHighlight': '#264F78',
            'minimapSlider.background': '#9D9D9D24',
            'minimapSlider.hoverBackground': '#9D9D9D3D',
            'minimapSlider.activeBackground': '#9D9D9D57',
        },
    },
    glass: {
        light: {
            'editorStickyScroll.background': '#F9FCFF',
            'editorStickyScrollHover.background': '#E6EFFC',
            'editorStickyScroll.border': '#C6D2E6',
            'editorStickyScroll.shadow': '#33496E1F',
            'scrollbar.shadow': '#33496E1F',
            'minimap.background': '#F9FCFF',
            'minimap.selectionHighlight': '#CFE0F8',
            'minimapSlider.background': '#4168C824',
            'minimapSlider.hoverBackground': '#4168C83D',
            'minimapSlider.activeBackground': '#4168C857',
        },
        dark: {
            'editorStickyScroll.background': '#121C2C',
            'editorStickyScrollHover.background': '#1E2E46',
            'editorStickyScroll.border': '#3A4D6B',
            'editorStickyScroll.shadow': '#00000066',
            'scrollbar.shadow': '#00000066',
            'minimap.background': '#121C2C',
            'minimap.selectionHighlight': '#2F4A72',
            'minimapSlider.background': '#A9C1FF24',
            'minimapSlider.hoverBackground': '#A9C1FF3D',
            'minimapSlider.activeBackground': '#A9C1FF59',
        },
    },
    brutal: {
        light: {
            'editorStickyScroll.background': '#FFFFFF',
            'editorStickyScrollHover.background': '#FAF4DF',
            'editorStickyScroll.border': '#1F1F1D',
            'editorStickyScroll.shadow': '#00000000',
            'scrollbar.shadow': '#1F1F1D26',
            'minimap.background': '#FFFFFF',
            'minimap.selectionHighlight': '#F2DF9F',
            'minimapSlider.background': '#1F1F1D22',
            'minimapSlider.hoverBackground': '#1F1F1D38',
            'minimapSlider.activeBackground': '#245C424D',
        },
        dark: {
            'editorStickyScroll.background': '#191917',
            'editorStickyScrollHover.background': '#29271E',
            'editorStickyScroll.border': '#787366',
            'editorStickyScroll.shadow': '#00000000',
            'scrollbar.shadow': '#00000059',
            'minimap.background': '#191917',
            'minimap.selectionHighlight': '#423C26',
            'minimapSlider.background': '#B8B3A524',
            'minimapSlider.hoverBackground': '#B8B3A53D',
            'minimapSlider.activeBackground': '#8FD4AE4D',
        },
    },
    paper: {
        light: {
            'editorStickyScroll.background': '#FFFCF4',
            'editorStickyScrollHover.background': '#F4ECDC',
            'editorStickyScroll.border': '#D6CDBD',
            'editorStickyScroll.shadow': '#3D393118',
            'scrollbar.shadow': '#3D393118',
            'minimap.background': '#FFFCF4',
            'minimap.selectionHighlight': '#E6D6B8',
            'minimapSlider.background': '#80573524',
            'minimapSlider.hoverBackground': '#8057353D',
            'minimapSlider.activeBackground': '#80573557',
        },
        dark: {
            'editorStickyScroll.background': '#292720',
            'editorStickyScrollHover.background': '#3A352A',
            'editorStickyScroll.border': '#5B5447',
            'editorStickyScroll.shadow': '#00000040',
            'scrollbar.shadow': '#00000040',
            'minimap.background': '#292720',
            'minimap.selectionHighlight': '#514634',
            'minimapSlider.background': '#D7B88C24',
            'minimapSlider.hoverBackground': '#D7B88C3D',
            'minimapSlider.activeBackground': '#D7B88C59',
        },
    },
};

export const getMonacoEditorChromeColors = (styleId: InterfaceStyle, mode: JsonToolThemeMode): EditorChromeColorPalette => EDITOR_CHROME_THEME_COLORS[styleId][mode];

const currentLineHighlightColors = {
    'editor.lineHighlightBackground': '#F0F6FF',
    'editor.lineHighlightBorder': '#00000000',
    ...MENU_THEME_COLORS.default.light,
    ...EDITOR_CHROME_THEME_COLORS.default.light,
};

const darkCurrentLineHighlightColors = {
    'editor.lineHighlightBackground': '#2A2D35',
    'editor.lineHighlightBorder': '#00000000',
    'editor.background': '#1E1E1E',
    'editor.foreground': '#CCCCCC',
    'editorGutter.background': '#181818',
    'editorLineNumber.foreground': '#858585',
    'editorLineNumber.activeForeground': '#C6C6C6',
    'editorCursor.foreground': '#AEAFAD',
    'editor.selectionBackground': '#264F78',
    'editor.inactiveSelectionBackground': '#3A3D41',
    'editorIndentGuide.background1': '#404040',
    'editorIndentGuide.activeBackground1': '#707070',
    ...MENU_THEME_COLORS.default.dark,
    ...EDITOR_CHROME_THEME_COLORS.default.dark,
};

export const getJsonToolThemeForLanguage = (language: string, mode: JsonToolThemeMode = 'light') => {
    const style = normalizeInterfaceStyle(typeof document === 'undefined' ? undefined : document.body.dataset.interfaceStyle);
    if (style !== 'default') return `json-tool-${style}-${mode}-${language === 'toml' ? 'toml' : 'code'}`;
    if (language === 'toml') {
        return mode === 'dark' ? JSON_TOOL_TOML_DARK_THEME : JSON_TOOL_TOML_THEME;
    }
    return mode === 'dark' ? JSON_TOOL_DARK_THEME : JSON_TOOL_LIGHT_THEME;
};

export const defineJsonToolMonacoThemes = (monacoApi: typeof Monaco) => {
    monacoApi.editor.defineTheme(JSON_TOOL_LIGHT_THEME, {
        base: 'vs',
        inherit: true,
        rules: [],
        colors: currentLineHighlightColors,
    });

    monacoApi.editor.defineTheme(JSON_TOOL_DARK_THEME, {
        base: 'vs-dark',
        inherit: true,
        rules: [],
        colors: darkCurrentLineHighlightColors,
    });

    monacoApi.editor.defineTheme(JSON_TOOL_TOML_THEME, {
        base: 'vs',
        inherit: true,
        rules: [
            { token: 'comment', foreground: '6A9955' },
            { token: 'variable', foreground: '0011FF' },
            { token: 'type.identifier', foreground: 'AF00DB' },
            { token: 'string', foreground: 'A31515' },
            { token: 'string.date', foreground: '098658' },
            { token: 'number', foreground: '098658' },
            { token: 'keyword', foreground: '0000FF' },
        ],
        colors: currentLineHighlightColors,
    });

    monacoApi.editor.defineTheme(JSON_TOOL_TOML_DARK_THEME, {
        base: 'vs-dark',
        inherit: true,
        rules: [
            { token: 'comment', foreground: '6A9955' },
            { token: 'variable', foreground: '9CDCFE' },
            { token: 'type.identifier', foreground: '4EC9B0' },
            { token: 'string', foreground: 'CE9178' },
            { token: 'string.date', foreground: 'B5CEA8' },
            { token: 'number', foreground: 'B5CEA8' },
            { token: 'keyword', foreground: '569CD6' },
        ],
        colors: darkCurrentLineHighlightColors,
    });

    type SyntaxPalette = {
        key: string;
        string: string;
        number: string;
        keyword: string;
        comment: string;
        delimiter: string;
        type: string;
    };

    const THEME_SYNTAX_PALETTES: Partial<Record<string, Record<JsonToolThemeMode, SyntaxPalette>>> = {
        paper: {
            light: {
                key: '7A4B2A',
                string: '3C6B47',
                number: '9C4A2D',
                keyword: '2F5D7C',
                comment: '7A6F5E',
                delimiter: '766A5A',
                type: '6E4E7E',
            },
            dark: {
                key: 'DFBE8F',
                string: 'A8C99B',
                number: 'E3A283',
                keyword: '9CC2D9',
                comment: '9E927F',
                delimiter: 'B0A38F',
                type: 'CBB1D6',
            },
        },
        glass: {
            light: {
                key: '2E54A3',
                string: '256E5C',
                number: '7B4B9E',
                keyword: 'B04759',
                comment: '5B6E8A',
                delimiter: '617594',
                type: '5B4B9E',
            },
            dark: {
                key: '9CC0FF',
                string: '8FD4BC',
                number: 'CFA8F5',
                keyword: 'F2A2AE',
                comment: '7F94B4',
                delimiter: '8FA4C4',
                type: 'C5A8F5',
            },
        },
        brutal: {
            light: {
                key: '1D3E6E',
                string: '1F5E3E',
                number: '9C3621',
                keyword: '5E2D79',
                comment: '5C5C54',
                delimiter: '54544C',
                type: '4D3480',
            },
            dark: {
                key: 'E6C66F',
                string: '8FD4AE',
                number: 'F29D85',
                keyword: '9CC4F5',
                comment: '9C9789',
                delimiter: 'ABA698',
                type: 'CCA8F0',
            },
        },
    };

    function getThemeSyntaxRules(styleId: string, mode: JsonToolThemeMode, language: 'code' | 'toml'): Monaco.editor.ITokenThemeRule[] {
        const s = THEME_SYNTAX_PALETTES[styleId]?.[mode];
        if (s) {
            if (language === 'toml') {
                return [
                    { token: 'comment', foreground: s.comment },
                    { token: 'variable', foreground: s.key },
                    { token: 'type.identifier', foreground: s.type },
                    { token: 'string', foreground: s.string },
                    { token: 'string.date', foreground: s.number },
                    { token: 'number', foreground: s.number },
                    { token: 'keyword', foreground: s.keyword },
                ];
            }
            return [
                { token: 'comment', foreground: s.comment },
                { token: 'string', foreground: s.string },
                { token: 'number', foreground: s.number },
                { token: 'keyword', foreground: s.keyword },
                { token: 'type', foreground: s.type },
                { token: 'variable', foreground: s.key },
                { token: 'string.key.json', foreground: s.key },
                { token: 'string.value.json', foreground: s.string },
                { token: 'number.json', foreground: s.number },
                { token: 'keyword.json', foreground: s.keyword },
                { token: 'delimiter.bracket.json', foreground: s.delimiter },
                { token: 'delimiter.array.json', foreground: s.delimiter },
                { token: 'delimiter.colon.json', foreground: s.delimiter },
                { token: 'delimiter.comma.json', foreground: s.delimiter },
            ];
        }
        if (language === 'toml') {
            return [
                { token: 'comment', foreground: mode === 'dark' ? '8CAA79' : '557144' },
                { token: 'variable', foreground: mode === 'dark' ? '9CDCFE' : '0011FF' },
                { token: 'type.identifier', foreground: mode === 'dark' ? '4EC9B0' : 'AF00DB' },
                { token: 'string.date', foreground: mode === 'dark' ? 'B5CEA8' : '098658' },
                { token: 'keyword', foreground: mode === 'dark' ? '569CD6' : '0000FF' },
                { token: 'string', foreground: mode === 'dark' ? 'CE9178' : 'A31515' },
                { token: 'number', foreground: mode === 'dark' ? 'B5CEA8' : '098658' },
            ];
        }
        return [];
    }

    for (const style of interfaceStyles) {
        if (style.id === 'default') continue;
        for (const mode of ['light', 'dark'] as const) {
            const p = getInterfacePalette(style.id, mode)!;
            for (const language of ['code', 'toml'] as const) {
                monacoApi.editor.defineTheme(`json-tool-${style.id}-${mode}-${language}`, {
                    base: mode === 'dark' ? 'vs-dark' : 'vs', inherit: true,
                    rules: getThemeSyntaxRules(style.id, mode, language),
                    colors: {
                        'editor.background': p.editor, 'editor.foreground': p.text,
                        'editorGutter.background': p.gutter ?? p.editor, 'editorLineNumber.foreground': p.muted,
                        'editorLineNumber.activeForeground': p.text, 'editorCursor.foreground': p.accent,
                        'editor.lineHighlightBackground': p.currentLine ?? p.selected, 'editor.lineHighlightBorder': '#00000000',
                        'editor.selectionBackground': p.selection ?? (mode === 'dark' ? '#5B83B666' : '#8CB4E566'),
                        'editorWidget.background': p.surface, 'editorWidget.border': p.border,
                        'editorHoverWidget.background': p.surface, 'editorHoverWidget.border': p.border,
                        'input.background': p.editor, 'input.foreground': p.text,
                        ...getMonacoMenuColors(style.id, mode),
                        ...getMonacoEditorChromeColors(style.id, mode),
                    },
                });
            }
        }
    }

};
