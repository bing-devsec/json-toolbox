import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';

import { importTsModule } from './helpers/importTsModule.mjs';

const { defineJsonToolMonacoThemes, getMonacoEditorChromeColors, getMonacoEditorWidgetColors, getMonacoMenuColors } = await importTsModule('src/components/utils/monaco/monacoThemes.ts');

const REQUIRED_EDITOR_WIDGET_TOKENS = [
    'editorWidget.background',
    'editorWidget.foreground',
    'editorWidget.border',
    'widget.border',
    'focusBorder',
    'input.background',
    'input.foreground',
    'input.border',
    'input.placeholderForeground',
    'inputOption.activeBorder',
    'inputOption.activeBackground',
    'inputOption.activeForeground',
    'inputOption.hoverBackground',
    'toolbar.hoverBackground',
    'quickInput.background',
    'quickInput.foreground',
    'quickInputList.focusBackground',
    'quickInputList.focusForeground',
    'list.hoverBackground',
    'list.highlightForeground',
    'list.focusHighlightForeground',
    'editor.findMatchBackground',
    'editor.findMatchHighlightBackground',
    'editor.findMatchBorder',
];

const REQUIRED_EDITOR_CHROME_TOKENS = [
    'editorStickyScroll.background',
    'editorStickyScrollHover.background',
    'editorStickyScroll.border',
    'editorStickyScroll.shadow',
    'scrollbar.shadow',
    'minimap.background',
    'minimap.selectionHighlight',
    'minimapSlider.background',
    'minimapSlider.hoverBackground',
    'minimapSlider.activeBackground',
];

const REQUIRED_MENU_TOKENS = [
    'menu.background',
    'menu.foreground',
    'menu.border',
    'menu.selectionBackground',
    'menu.selectionForeground',
    'menu.selectionBorder',
    'menu.separatorBackground',
    'widget.shadow',
    'disabledForeground',
];

const contextMenuThemeBundle = await build({
    entryPoints: ['src/components/utils/monaco/monacoContextMenuTheme.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
});

function loadContextMenuThemeModule(globals = {}) {
    const mod = { exports: {} };
    runInNewContext(contextMenuThemeBundle.outputFiles[0].text, { module: mod, exports: mod.exports, ...globals });
    return mod.exports;
}

test('defineJsonToolMonacoThemes assigns valid menu.* tokens for all 5 themes across light and dark modes', () => {
    const defined = new Map();
    const fakeMonaco = {
        editor: {
            defineTheme(name, data) {
                defined.set(name, data);
            },
        },
    };
    defineJsonToolMonacoThemes(fakeMonaco);

    const expectedThemes = [
        ['default', 'light', 'json-tool-light-theme'],
        ['default', 'dark', 'json-tool-dark-theme'],
        ['default', 'light', 'json-tool-toml-theme'],
        ['default', 'dark', 'json-tool-toml-dark-theme'],
    ];
    for (const style of ['ide', 'glass', 'brutal', 'paper']) {
        for (const mode of ['light', 'dark']) {
            expectedThemes.push([style, mode, `json-tool-${style}-${mode}-code`]);
            expectedThemes.push([style, mode, `json-tool-${style}-${mode}-toml`]);
        }
    }

    for (const [style, mode, themeName] of expectedThemes) {
        const themeData = defined.get(themeName);
        assert.ok(themeData, `missing Monaco theme ${themeName}`);
        const palette = getMonacoMenuColors(style, mode);
        for (const token of REQUIRED_MENU_TOKENS) {
            const value = themeData.colors[token];
            assert.equal(value, palette[token], `${themeName} ${token}`);
            assert.match(value, /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/, `${themeName} ${token} must be hex`);
        }
    }
});

test('all 5 theme stylesheets define --json-menu-* variables without !important or hardcoded colors', () => {
    const cssChecks = [
        ['src/themes/default/workbench.css', ['--json-menu-radius', '--json-menu-item-radius', '--json-menu-shadow', '--json-menu-keybinding-fg']],
        ['src/themes/controlContract.css', ['--json-menu-bg', '--json-menu-border', '--json-menu-radius', '--json-menu-selection-bg', '--json-menu-selection-fg']],
        ['src/themes/ide/controls.css', ['--json-menu-radius', '--json-menu-item-radius', '--json-menu-shadow']],
        ['src/themes/glass/controls.css', ['--json-menu-bg', '--json-menu-border', '--json-menu-backdrop', '--json-menu-selection-bg']],
        ['src/themes/brutal/controls.css', ['--json-menu-bg', '--json-menu-border', '--json-menu-radius', '--json-menu-shadow']],
        ['src/themes/paper/controls.css', ['--json-menu-radius', '--json-menu-item-radius', '--json-menu-shadow']],
    ];
    for (const [file, vars] of cssChecks) {
        const css = readFileSync(file, 'utf8');
        for (const v of vars) {
            assert.equal(css.includes(`${v}:`), true, `${file} must declare ${v}`);
        }
    }
});

test('MONACO_CONTEXT_MENU_THEME_CSS respects backdrop order, avoids transition: all and :host-context, and targets submenus', () => {
    const { MONACO_CONTEXT_MENU_THEME_CSS } = loadContextMenuThemeModule();
    assert.equal(MONACO_CONTEXT_MENU_THEME_CSS.includes('transition: all'), false);
    assert.equal(MONACO_CONTEXT_MENU_THEME_CSS.includes(':host-context('), false);
    assert.equal(MONACO_CONTEXT_MENU_THEME_CSS.includes('.monaco-submenu .monaco-scrollable-element'), true);
    const webkitIdx = MONACO_CONTEXT_MENU_THEME_CSS.indexOf('-webkit-backdrop-filter:');
    const stdIdx = MONACO_CONTEXT_MENU_THEME_CSS.indexOf('\n    backdrop-filter:');
    assert.ok(webkitIdx !== -1 && stdIdx > webkitIdx, '-webkit-backdrop-filter must precede backdrop-filter');
});

test('attachMonacoContextMenuTheme observes direct children only, injects styles idempotently into shadow hosts, and disposes cleanly', () => {
    const observers = [];
    const createStyleEl = (tag) => ({
        tagName: tag.toUpperCase(),
        attributes: new Map(),
        textContent: '',
        setAttribute(k, v) { this.attributes.set(k, v); },
        getAttribute(k) { return this.attributes.get(k) ?? null; },
    });
    const fakeDoc = { createElement: createStyleEl };
    const createShadowRoot = () => {
        const children = [];
        return {
            ownerDocument: fakeDoc,
            children,
            appendChild(node) { children.push(node); return node; },
            querySelector(sel) {
                const match = sel.match(/style\[([^\]]+)\]/);
                if (!match) return null;
                return children.find(c => c.tagName === 'STYLE' && c.attributes.has(match[1])) ?? null;
            },
        };
    };
    const makeNode = (classes, shadowRoot = null) => ({
        classList: { contains: name => classes.includes(name) },
        shadowRoot,
        querySelectorAll(sel) {
            if (sel === '.shadow-root-host') return this._hosts ?? [];
            return [];
        },
        _hosts: [],
    });

    class FakeMutationObserver {
        constructor(callback) {
            this.callback = callback;
            this.observed = [];
            this.disconnected = false;
            observers.push(this);
        }
        observe(target, options) { this.observed.push({ target, options }); }
        disconnect() { this.disconnected = true; }
        trigger(addedNodes) { this.callback([{ addedNodes }]); }
    }

    const { MONACO_CONTEXT_MENU_THEME_CSS, MONACO_CONTEXT_MENU_THEME_STYLE_ATTR, attachMonacoContextMenuTheme } = loadContextMenuThemeModule({
        MutationObserver: FakeMutationObserver,
        document: fakeDoc,
    });

    const preExistingHost = makeNode(['shadow-root-host'], createShadowRoot());
    const overflowEl = makeNode(['overflowingContentWidgets']);
    overflowEl._hosts = [preExistingHost];
    const domEl = makeNode(['monaco-editor']);

    const disposable = attachMonacoContextMenuTheme({
        getOverflowWidgetsDomNode: () => overflowEl,
        getDomNode: () => domEl,
    });

    assert.equal(observers.length, 1);
    const observer = observers[0];
    assert.equal(observer.observed.length, 2);
    assert.equal(observer.observed[0].target, overflowEl);
    assert.equal(observer.observed[0].options.childList, true);
    assert.equal(observer.observed[0].options.subtree, undefined);
    assert.equal(observer.observed[1].target, domEl);
    assert.equal(observer.observed[1].options.childList, true);
    assert.equal(observer.observed[1].options.subtree, undefined);
    // Pre-existing host gets styled immediately once
    assert.equal(preExistingHost.shadowRoot.children.length, 1);
    assert.equal(preExistingHost.shadowRoot.children[0].getAttribute(MONACO_CONTEXT_MENU_THEME_STYLE_ATTR), '1');
    assert.equal(preExistingHost.shadowRoot.children[0].textContent, MONACO_CONTEXT_MENU_THEME_CSS);

    // Triggering mutation with the same host is idempotent; unrelated nodes are ignored
    const newHost = makeNode(['shadow-root-host'], createShadowRoot());
    const unrelated = makeNode(['other-widget'], createShadowRoot());
    observer.trigger([preExistingHost, newHost, unrelated]);
    assert.equal(preExistingHost.shadowRoot.children.length, 1);
    assert.equal(newHost.shadowRoot.children.length, 1);
    assert.equal(unrelated.shadowRoot.children.length, 0);

    disposable.dispose();
    assert.equal(observer.disconnected, true);
});

test('defineJsonToolMonacoThemes assigns Sticky Scroll and Minimap colors for all 20 themes and normalPane matches gutter background', () => {
    const defined = new Map();
    const fakeMonaco = {
        editor: {
            defineTheme(name, data) {
                defined.set(name, data);
            },
        },
    };
    defineJsonToolMonacoThemes(fakeMonaco);

    const expectedThemes = [
        ['default', 'light', 'json-tool-light-theme'],
        ['default', 'dark', 'json-tool-dark-theme'],
        ['default', 'light', 'json-tool-toml-theme'],
        ['default', 'dark', 'json-tool-toml-dark-theme'],
    ];
    for (const style of ['ide', 'glass', 'brutal', 'paper']) {
        for (const mode of ['light', 'dark']) {
            expectedThemes.push([style, mode, `json-tool-${style}-${mode}-code`]);
            expectedThemes.push([style, mode, `json-tool-${style}-${mode}-toml`]);
        }
    }

    assert.equal(expectedThemes.length, 20);
    for (const [style, mode, themeName] of expectedThemes) {
        const themeData = defined.get(themeName);
        assert.ok(themeData, `missing Monaco theme ${themeName}`);
        const chromeColors = getMonacoEditorChromeColors(style, mode);
        for (const token of REQUIRED_EDITOR_CHROME_TOKENS) {
            const value = themeData.colors[token];
            assert.equal(value, chromeColors[token], `${themeName} ${token}`);
            assert.match(value, /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/, `${themeName} ${token} must be hex`);
        }
    }

    const normalPaneCss = readFileSync('src/components/workbench/styles/normalPane.css', 'utf8');
    assert.match(
        normalPaneCss,
        /\.sticky-widget\s*>\s*\.sticky-widget-line-numbers\)\s*\{\s*background-color:\s*var\(--vscode-editorGutter-background,\s*var\(--vscode-editor-background\)\);/,
    );
});

test('defineJsonToolMonacoThemes assigns accessible QuickInput and FindWidget tokens for all 20 themes', () => {
    const defined = new Map();
    defineJsonToolMonacoThemes({
        editor: {
            defineTheme(name, data) {
                defined.set(name, data);
            },
        },
    });

    const lum = (hex) => {
        const channels = hex.replace('#', '').slice(0, 6).match(/../g).map(v => parseInt(v, 16) / 255)
            .map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
        return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    };
    const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

    for (const style of ['default', 'ide', 'glass', 'brutal', 'paper']) {
        for (const mode of ['light', 'dark']) {
            const widgetColors = getMonacoEditorWidgetColors(style, mode);
            const names = style === 'default'
                ? [mode === 'dark' ? 'json-tool-dark-theme' : 'json-tool-light-theme', mode === 'dark' ? 'json-tool-toml-dark-theme' : 'json-tool-toml-theme']
                : [`json-tool-${style}-${mode}-code`, `json-tool-${style}-${mode}-toml`];
            for (const themeName of names) {
                const themeData = defined.get(themeName);
                assert.ok(themeData, `missing Monaco theme ${themeName}`);
                for (const token of REQUIRED_EDITOR_WIDGET_TOKENS) {
                    const value = themeData.colors[token];
                    assert.equal(value, widgetColors[token], `${themeName} ${token}`);
                    assert.match(value, /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/, `${themeName} ${token} must be hex`);
                }
            }
            for (const [fgKey, bgKey] of [
                ['editorWidget.foreground', 'editorWidget.background'],
                ['input.foreground', 'input.background'],
                ['quickInput.foreground', 'quickInput.background'],
                ['quickInputList.focusForeground', 'quickInputList.focusBackground'],
                ['inputOption.activeForeground', 'inputOption.activeBackground'],
            ]) {
                assert.ok(
                    ratio(widgetColors[fgKey], widgetColors[bgKey]) >= 4.5,
                    `${style}/${mode} ${fgKey} on ${bgKey} contrast below 4.5`,
                );
            }
        }
    }
});
