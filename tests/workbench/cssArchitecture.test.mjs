import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import postcss from 'postcss';

import { CSS_CASCADE_LAYER_ORDER, wrapVendorCssInLayer } from '../../scripts/vite/css-cascade-layers.mjs';

const roots = ['src'];
const styleFiles = [];
for (const root of roots) {
    const visit = dir => {
        for (const name of readdirSync(dir)) {
            const file = join(dir, name);
            if (statSync(file).isDirectory()) visit(file);
            else if (name.endsWith('.css') || name.endsWith('.vue')) styleFiles.push(file);
        }
    };
    visit(root);
}

const extractCss = (file, source = readFileSync(file, 'utf8')) =>
    file.endsWith('.vue')
        ? [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(match => match[1]).join('\n')
        : source;

const countImportantDecls = css => {
    let count = 0;
    postcss.parse(css).walkDecls(decl => {
        if (decl.important) count++;
    });
    return count;
};

test('global @layer cascade order is declared and vendor CSS is wrapped in @layer vendor', () => {
    const entryCss = readFileSync('src/style.css', 'utf8');
    assert.ok(entryCss.includes(CSS_CASCADE_LAYER_ORDER));

    const indexHtml = readFileSync('index.html', 'utf8');
    const layerStyleTag = `<style>${CSS_CASCADE_LAYER_ORDER}</style>`;
    const layerStyleIndex = indexHtml.indexOf(layerStyleTag);
    assert.ok(layerStyleIndex >= 0, `index.html <head> must inline ${CSS_CASCADE_LAYER_ORDER}`);
    assert.equal(indexHtml.indexOf('<style'), layerStyleIndex, 'index.html @layer order must be the first <style> tag');
    const headEndIndex = indexHtml.indexOf('</head>');
    assert.ok(layerStyleIndex < headEndIndex, 'index.html @layer order must live inside <head>');
    const linkStylesheetMatch = indexHtml.match(/<link\b[^>]*rel="stylesheet"[^>]*>/);
    if (linkStylesheetMatch && linkStylesheetMatch.index !== undefined) {
        assert.ok(
            linkStylesheetMatch.index > layerStyleIndex,
            'index.html @layer order must precede any <link rel="stylesheet">',
        );
    }

    const mainTs = readFileSync('src/main.ts', 'utf8');
    const styleImportIdx = mainTs.indexOf("import './style.css'");
    const appImportIdx = mainTs.indexOf("import App from './App.vue'");
    assert.ok(styleImportIdx >= 0 && appImportIdx >= 0 && styleImportIdx < appImportIdx, 'src/main.ts must import ./style.css before App.vue');

    const wrappedEl = wrapVendorCssInLayer(
        '@charset "UTF-8";.el-button{color:red}',
        '/repo/node_modules/element-plus/theme-chalk/el-button.css',
    );
    assert.ok(wrappedEl);
    assert.match(wrappedEl, /^@charset "UTF-8";@layer vendor \{\s*\.el-button\{color:red\}\s*\}\s*$/);

    const wrappedMonaco = wrapVendorCssInLayer(
        '.monaco-editor{color:black}',
        '/repo/node_modules/monaco-editor/esm/vs/editor/browser/editor.css?used',
    );
    assert.ok(wrappedMonaco);
    assert.match(wrappedMonaco, /^@layer vendor \{\s*\.monaco-editor\{color:black\}\s*\}\s*$/);

    assert.equal(wrapVendorCssInLayer('.foo{color:red}', '/repo/src/themes/base.css'), null);
    assert.equal(
        wrapVendorCssInLayer('.removed{}', '/repo/node_modules/overlayscrollbars/styles/overlayscrollbars.css'),
        null,
    );

    const classicScrollbarsRaw = readFileSync('src/assets/classic-scrollbars.css', 'utf8');
    const classicScrollbars = postcss.parse(classicScrollbarsRaw);
    assert.equal(countImportantDecls(classicScrollbarsRaw), 0, 'classic-scrollbars.css must use @layer base with zero !important');
    let hasBaseLayer = false;
    let hasStableGutter = false;
    let hasFirefoxSupportsGuard = false;
    classicScrollbars.walkAtRules('layer', layerRule => {
        if (layerRule.params.trim() !== 'base') return;
        hasBaseLayer = true;
        layerRule.walkRules(rule => {
            assert.ok(rule.selector.includes('html[data-classic-scrollbar="1"]'), `classic scrollbar rule must stay gated on data-classic-scrollbar: ${rule.selector}`);
            if (rule.selector.includes('.el-dialog__body')) {
                hasStableGutter ||= (rule.nodes ?? []).some(n => n.type === 'decl' && n.prop === 'scrollbar-gutter' && n.value.trim() === 'stable');
            }
        });
        layerRule.walkAtRules('supports', sup => {
            if (sup.params.includes('not selector(::-webkit-scrollbar)')) hasFirefoxSupportsGuard = true;
        });
    });
    assert.equal(hasBaseLayer, true);
    assert.equal(hasStableGutter, true);
    assert.equal(hasFirefoxSupportsGuard, true);
});

test('extension CSS does not use transition: all', () => {
    for (const file of styleFiles) {
        const css = extractCss(file);
        assert.equal(/transition:\s*all\b/.test(css), false, `${file} must name the properties it animates`);
    }
});

test('Workbench keeps a strict !important budget and zero !important in themes', () => {
    const workbenchCss = [
        'src/components/workbench/styles/shell.css',
        'src/components/workbench/styles/toolbar.css',
        'src/components/workbench/styles/archive.css',
        'src/components/workbench/styles/normalPane.css',
        'src/components/workbench/styles/statusBar.css',
        'src/themes/default/workbench.css',
    ].map(file => readFileSync(file, 'utf8')).join('\n');

    const workbenchCount = countImportantDecls(workbenchCss);
    assert.ok(workbenchCount <= 25, `Workbench !important budget is ${workbenchCount}, expected <= 25`);

    const root = postcss.parse(workbenchCss);
    root.walkRules(rule => {
        if (!rule.selector.includes('[data-interface-style="default"].json-tool-theme-dark')) return;
        for (const node of rule.nodes ?? []) {
            if (node.type === 'decl') assert.ok(!node.important, `${rule.selector} reintroduced !important`);
        }
    });

    const themeFiles = styleFiles.filter(file => file.startsWith('src/themes/') && file.endsWith('.css'));
    for (const file of themeFiles) {
        const count = countImportantDecls(readFileSync(file, 'utf8'));
        assert.equal(count, 0, `${file} must use @layer cascade instead of !important (found ${count})`);
    }

    let totalImportant = 0;
    for (const file of styleFiles) {
        const css = extractCss(file);
        if (css.trim()) totalImportant += countImportantDecls(css);
    }
    assert.ok(totalImportant <= 20, `Global !important budget is ${totalImportant}, expected <= 20`);
});

test('DiffPane uses scoped styles and shares status bar / error nav styles cleanly', () => {
    const diffPane = readFileSync('src/components/workbench/diff/JsonToolDiffPane.vue', 'utf8');
    const statusBarCss = readFileSync('src/components/workbench/styles/statusBar.css', 'utf8');
    const normalPaneCss = readFileSync('src/components/workbench/styles/normalPane.css', 'utf8');
    assert.match(diffPane, /<style scoped>/);
    assert.doesNotMatch(diffPane, /<style(?:\s+[^s][^>]*)?>/);
    assert.equal(diffPane.includes('.error-nav-inline'), false, 'DiffPane must reuse statusBar.css instead of duplicating error-nav rules');
    assert.equal(normalPaneCss.includes('.error-nav-inline'), false, 'normalPane.css must reuse statusBar.css instead of duplicating error-nav rules');
    assert.equal(statusBarCss.includes('.error-nav-inline'), true);
    assert.equal(statusBarCss.includes('.editor-status-bar'), true);
});

test('dialogs unify .dialog-close-btn, avoid hardcoded inline colors, and drop default-dark override hacks', () => {
    for (const file of styleFiles) {
        if (!file.startsWith('src/components/')) continue;
        const source = readFileSync(file, 'utf8');
        assert.equal(source.includes('demo-close-btn'), false, `${file} must use unified .dialog-close-btn`);
    }

    const dialogFiles = [
        'src/components/dialogs/settings/SettingsDialog.vue',
        'src/components/dialogs/masking/DataMaskingDialog.vue',
        'src/components/dialogs/BatchAffixDialog.vue',
        'src/components/dialogs/ArchiveNameDialog.vue',
        'src/components/dialogs/JsonSortFeature.vue',
    ];
    for (const file of dialogFiles) {
        const source = readFileSync(file, 'utf8');
        assert.equal(/style="[^"]*#[0-9a-fA-F]{3,8}/.test(source), false, `${file} must use semantic CSS classes instead of inline hex styles`);
        assert.equal(
            source.includes('[data-interface-style="default"].json-tool-theme-dark'),
            false,
            `${file} must consume semantic CSS variables instead of duplicating default-dark overrides`,
        );
    }

    const optionGroup = readFileSync('src/styles/option-group.css', 'utf8');
    assert.equal(countImportantDecls(optionGroup), 0, 'option-group.css must not use !important');
    assert.equal(optionGroup.includes('json-tool-theme-dark'), false, 'option-group.css must consume semantic CSS variables');
});

test('dialog chrome is owned by its own stylesheet', () => {
    const entryCss = readFileSync('src/style.css', 'utf8');
    const themeBase = readFileSync('src/themes/base.css', 'utf8');
    const defaultWorkbench = readFileSync('src/themes/default/workbench.css', 'utf8');
    const controlContract = readFileSync('src/themes/controlContract.css', 'utf8');
    const dialogsCss = readFileSync('src/styles/dialogs.css', 'utf8');
    assert.equal(entryCss.includes('.json-tool-dialog'), false);
    assert.equal(themeBase.includes('.json-tool-dialog'), false);
    assert.equal(themeBase.includes('.el-dialog__headerbtn'), false, 'themes/base.css must defer dialog close button styling to dialogs.css');
    assert.equal(themeBase.includes('.el-message-box__headerbtn'), false, 'themes/base.css must defer message-box close button styling to dialogs.css');
    assert.equal(themeBase.includes('border: 1px solid var(--json-tool-border);'), true, 'themes/base.css .el-dialog must keep uniform 1px border across light/dark and default/non-default themes');
    assert.equal(defaultWorkbench.includes('.dialog-close-btn'), false, 'default/workbench.css must not duplicate .dialog-close-btn');
    assert.equal(defaultWorkbench.includes('.el-dialog__headerbtn'), false, 'default/workbench.css must not duplicate .el-dialog__headerbtn');
    assert.equal(controlContract.includes('.dialog-close-btn'), false, 'controlContract.css must not treat .dialog-close-btn as a boxed .el-button');
    assert.equal(dialogsCss.includes('.json-tool-dialog'), true);
    assert.equal(dialogsCss.includes('.dialog-close-btn'), true);
    assert.equal(dialogsCss.includes('.el-dialog__headerbtn'), true);
    assert.equal(dialogsCss.includes('.el-message-box__headerbtn'), true);
    assert.equal(dialogsCss.includes('var(--dialog-close-size, 30px)'), true);
    assert.equal(dialogsCss.includes('var(--dialog-close-icon-size, 18px)'), true);
    assert.equal(dialogsCss.includes('stroke-width: 24'), true);
    assert.equal(dialogsCss.includes('var(--dialog-close-radius, 6px)'), true);
    assert.equal(dialogsCss.includes('padding-right: 52px'), false, 'dialogs.css flex dialog header must keep right edge flush');
    assert.equal(dialogsCss.includes('.el-dialog.is-align-center'), true, 'dialogs.css must center all align-center dialogs');
    assert.equal(dialogsCss.includes('.el-dialog.json-tool-dialog.is-align-center'), true, 'dialogs.css must keep align-center vertically and horizontally centered');
    assert.equal(themeBase.includes('padding: 12px 20px 16px;'), true, 'delete-archive-message-box btns must align with dialog footer');
    assert.equal(themeBase.includes('margin-left: 12px;'), false, 'delete-archive-message-box btns must rely on 10px gap rather than extra margin-left');
    for (const file of [
        'src/components/dialogs/ArchiveNameDialog.vue',
        'src/components/dialogs/BatchAffixDialog.vue',
    ]) {
        assert.equal(readFileSync(file, 'utf8').includes('json-tool-dialog'), true, `${file} must share .json-tool-dialog grid alignment`);
    }
    for (const file of [
        'src/components/dialogs/ArchiveNameDialog.vue',
        'src/components/dialogs/BatchAffixDialog.vue',
        'src/components/dialogs/JsonSortFeature.vue',
    ]) {
        const src = readFileSync(file, 'utf8');
        assert.equal(src.includes('align-center'), true, `${file} must center small dialogs in viewport`);
        assert.equal(src.includes(':align-center="false"'), false, `${file} must not disable align-center`);
    }
    assert.equal(/scale\(/.test(dialogsCss), false, 'dialogs.css close button hover/active must not scale');

    const closeButtonDialogs = [
        'src/components/dialogs/settings/SettingsDialog.vue',
        'src/components/dialogs/masking/DataMaskingDialog.vue',
        'src/components/dialogs/BatchAffixDialog.vue',
        'src/components/dialogs/JsonSortFeature.vue',
    ];
    for (const file of closeButtonDialogs) {
        const src = readFileSync(file, 'utf8');
        assert.equal(src.includes('<DialogCloseButton'), true, `${file} must render unified <DialogCloseButton />`);
        assert.equal(src.includes('>✕</button>'), false, `${file} must not hardcode text ✕ close buttons`);
    }
});

test('scoped stylesheets wrap entire selectors in :global(...) instead of partial :global(...) prefixes', () => {
    const scopedFiles = [
        ...styleFiles.filter(f => f.endsWith('.vue') && /<style\b[^>]*\bscoped\b/.test(readFileSync(f, 'utf8'))),
        'src/components/workbench/styles/shell.css',
        'src/components/workbench/styles/toolbar.css',
        'src/components/workbench/styles/archive.css',
        'src/components/workbench/styles/normalPane.css',
    ];
    for (const file of scopedFiles) {
        const css = extractCss(file);
        if (!css.trim()) continue;
        postcss.parse(css).walkRules(rule => {
            for (const sel of rule.selectors) {
                const idx = sel.indexOf(':global(');
                if (idx === -1) continue;
                let depth = 1;
                let i = idx + ':global('.length;
                while (i < sel.length && depth > 0) {
                    if (sel[i] === '(') depth++;
                    else if (sel[i] === ')') depth--;
                    i++;
                }
                const tail = sel.slice(i).trim();
                assert.equal(tail, '', `${file} has partial :global(...) selector that Vue compiler would truncate: ${sel}`);
            }
        });
    }
});

test('rules with -webkit-backdrop-filter place standard backdrop-filter last so minifiers preserve it', () => {
    for (const file of styleFiles) {
        const css = extractCss(file);
        if (!css.includes('backdrop-filter')) continue;
        postcss.parse(css).walkRules(rule => {
            const props = (rule.nodes ?? []).filter(n => n.type === 'decl').map(n => n.prop);
            const webkitIndex = props.lastIndexOf('-webkit-backdrop-filter');
            const standardIndex = props.lastIndexOf('backdrop-filter');
            if (webkitIndex !== -1 && standardIndex !== -1) {
                assert.ok(
                    standardIndex > webkitIndex,
                    `${file} (${rule.selector}) must declare -webkit-backdrop-filter before backdrop-filter`,
                );
            }
        });
    }
});

test('Soft Glass modal fade transitions avoid ancestor Backdrop Roots so backdrop-filter stays blurred on open', () => {
    const glassBase = readFileSync('src/themes/glass/base.css', 'utf8');
    assert.match(glassBase, /\.el-overlay\.dialog-fade-enter-active\s*\{[\s\S]*?animation:\s*glass-modal-fade-in\b/);
    assert.match(glassBase, /:is\(\.dialog-fade-enter-active,\s*\.dialog-fade-leave-active\)\s+\.el-overlay-dialog\s*\{[\s\S]*?animation:\s*none;/);
    assert.match(glassBase, /\.dialog-fade-enter-active\s+\.el-dialog\s*\{[\s\S]*?animation:\s*dialog-fade-in\b/);
    assert.match(glassBase, /:is\(\.fade-in-linear-enter-active,\s*\.fade-in-linear-leave-active\)\s+\.el-overlay-message-box\s*\{[\s\S]*?animation:\s*none;/);
    assert.match(glassBase, /\.fade-in-linear-enter-active\s+\.el-message-box\s*\{[\s\S]*?animation:\s*msgbox-fade-in\b/);
});

const extractStyleBlocks = (file, source = readFileSync(file, 'utf8')) =>
    file.endsWith('.vue')
        ? [...source.matchAll(/<style([^>]*)>([\s\S]*?)<\/style>/g)].map(match => ({
            scoped: /\bscoped\b/.test(match[1]),
            css: match[2],
        }))
        : [{ scoped: false, css: source }];

const collectTopLevelUnlayeredSelectors = root => {
    const selectors = [];
    for (const node of root.nodes ?? []) {
        if (node.type === 'rule') {
            selectors.push(node.selector);
        } else if (
            node.type === 'atrule'
            && !['layer', 'charset', 'import', 'font-face', 'keyframes', 'property'].includes(node.name)
        ) {
            node.walkRules(rule => selectors.push(rule.selector));
        }
    }
    return selectors;
};

test('all @layer blocks use only canonical layer names', () => {
    const canonicalLayers = new Set(
        CSS_CASCADE_LAYER_ORDER.replace(/^@layer\s+|;$/g, '').split(',').map(name => name.trim()),
    );
    for (const file of styleFiles) {
        for (const block of extractStyleBlocks(file)) {
            if (!block.css.trim()) continue;
            postcss.parse(block.css).walkAtRules('layer', rule => {
                if ((rule.nodes?.length ?? 0) === 0) return;
                const layerName = rule.params.trim();
                assert.ok(canonicalLayers.has(layerName), `${file} declares non-canonical @layer "${layerName}"`);
            });
        }
    }
});

test('unlayered CSS rules are restricted to an explicit allowlist and never target shared Element Plus primitives', () => {
    const unlayeredAllowlist = new Set([
        'src/App.vue',
        'src/extension/SmallScreenNotice.vue',
        'src/utils/monaco/monacoQuickInput.css',
        'src/style.css',
        'src/themes/default/swatch.css',
        'src/themes/ide/swatch.css',
        'src/themes/glass/swatch.css',
        'src/themes/brutal/swatch.css',
        'src/themes/paper/swatch.css',
        'src/themes/brutal/base.css',
        'src/themes/glass/base.css',
    ]);
    const forbiddenElementSelector = /(?:^|[\s>+~,(])\.el-(?:dialog|overlay|button|input|select|popper|message-box)\b/;

    for (const file of styleFiles) {
        const normFile = file.replaceAll('\\', '/');
        for (const block of extractStyleBlocks(file)) {
            if (!block.css.trim()) continue;
            const unlayeredSelectors = collectTopLevelUnlayeredSelectors(postcss.parse(block.css));
            if (unlayeredSelectors.length === 0) continue;
            assert.ok(unlayeredAllowlist.has(normFile), `${normFile} has unexpected unlayered CSS rules`);
            for (const selector of unlayeredSelectors) {
                assert.equal(
                    forbiddenElementSelector.test(selector),
                    false,
                    `${normFile} must not target shared Element Plus selector "${selector}" outside @layer`,
                );
                if (normFile === 'src/style.css') {
                    assert.ok(selector.includes('.extension-load-state'), `${normFile} unlayered rule must stay scoped to .extension-load-state: ${selector}`);
                }
                if (normFile === 'src/themes/brutal/base.css' || normFile === 'src/themes/glass/base.css') {
                    assert.ok(selector.includes('.capture-notice'), `${normFile} unlayered rule must stay scoped to .capture-notice: ${selector}`);
                }
            }
        }
    }
});

test('lazy dialog SFCs stay scoped in @layer dialogs and qualify every :global(...) selector with a dialog-owned class', () => {
    const genericSharedClasses = new Set([
        '.json-tool-theme-scope',
        '.json-tool-theme-dark',
        '.json-tool-web-dialog',
        '.json-tool-dialog',
        '.dialog-footer',
        '.dialog-header',
        '.dialog-close-btn',
    ]);
    const dialogVueFiles = styleFiles.filter(file => {
        const norm = file.replaceAll('\\', '/');
        return norm.startsWith('src/components/dialogs/') && norm.endsWith('.vue');
    });

    for (const file of dialogVueFiles) {
        for (const block of extractStyleBlocks(file)) {
            if (!block.css.trim()) continue;
            assert.equal(block.scoped, true, `${file} dialog <style> block must be scoped`);
            const root = postcss.parse(block.css);
            assert.deepEqual(
                collectTopLevelUnlayeredSelectors(root),
                [],
                `${file} must place all dialog styles inside @layer dialogs`,
            );
            root.walkAtRules('layer', layerRule => {
                if ((layerRule.nodes?.length ?? 0) === 0) return;
                const layerName = layerRule.params.trim();
                assert.ok(
                    layerName === 'dialogs' || layerName === 'roles',
                    `${file} dialog styles must target @layer dialogs or @layer roles (got @layer ${layerName})`,
                );
            });
            root.walkRules(rule => {
                if (rule.parent?.type === 'atrule' && rule.parent.name === 'keyframes') return;
                for (const sel of rule.selectors) {
                    const idx = sel.indexOf(':global(');
                    if (idx === -1) continue;
                    let depth = 1;
                    let i = idx + ':global('.length;
                    while (i < sel.length && depth > 0) {
                        if (sel[i] === '(') depth++;
                        else if (sel[i] === ')') depth--;
                        i++;
                    }
                    const inner = sel.slice(idx + ':global('.length, i - 1);
                    const classes = inner.match(/\.[a-zA-Z_-][a-zA-Z0-9_-]*/g) ?? [];
                    const hasOwnedClass = classes.some(cls =>
                        !cls.startsWith('.el-') && !cls.startsWith('.is-') && !genericSharedClasses.has(cls),
                    );
                    assert.equal(
                        hasOwnedClass,
                        true,
                        `${file} :global(...) selector must be qualified by a dialog-owned class: ${sel}`,
                    );
                }
            });
        }
    }
});

test('BatchAffixDialog uses full card layout, tri-state option pills, and disabled input contract', () => {
    const affixDialog = readFileSync('src/components/dialogs/BatchAffixDialog.vue', 'utf8');
    const optionGroup = readFileSync('src/styles/option-group.css', 'utf8');
    const controlContract = readFileSync('src/themes/controlContract.css', 'utf8');
    const ideControls = readFileSync('src/themes/ide/controls.css', 'utf8');
    const brutalControls = readFileSync('src/themes/brutal/controls.css', 'utf8');

    assert.equal(affixDialog.includes('ElButtonGroup'), false, 'BatchAffixDialog should not use joined el-button-group');
    assert.equal(affixDialog.includes('switch-card-radio-group'), true);
    assert.equal(affixDialog.includes('../../styles/option-group.css'), true);
    assert.equal(affixDialog.includes('value="none"'), true);
    assert.equal(affixDialog.includes(':disabled="!canApply"'), true);
    assert.match(affixDialog, /\.affix-section\s*\{[\s\S]*?padding:\s*12px 14px;/);
    assert.match(affixDialog, /\.affix-row-head\s*\{[\s\S]*?justify-content:\s*space-between;/);

    for (const [name, css] of [
        ['option-group.css', optionGroup],
        ['controlContract.css', controlContract],
        ['ide/controls.css', ideControls],
        ['brutal/controls.css', brutalControls],
    ]) {
        assert.equal(css.includes('.affix-dialog'), true, `${name} must extend switch-card-radio-group styles to .affix-dialog`);
    }
    assert.equal(controlContract.includes('.el-input.is-disabled .el-input__wrapper'), true);
});

test('SettingsDialog sort value cards use single-column layout and prevent title truncation on narrow widths', () => {
    const settingsDialog = readFileSync('src/components/dialogs/settings/SettingsDialog.vue', 'utf8');
    assert.match(settingsDialog, /\.settings-switch-grid\.settings-switch-grid--values\s*\{[\s\S]*?grid-template-columns:\s*1fr;/);
    assert.match(settingsDialog, /\.switch-card--wide\s+\.switch-card-head\s*\{[\s\S]*?flex-wrap:\s*wrap;/);
    assert.match(settingsDialog, /\.switch-card--wide\s+\.switch-card-title\s*\{[\s\S]*?flex:\s*0 0 auto;/);
    assert.match(settingsDialog, /\.switch-card--wide\s+\.switch-card-radio-group\s*\{[\s\S]*?flex:\s*0 1 auto;[\s\S]*?flex-wrap:\s*wrap;/);
    assert.match(settingsDialog, /v-model="arrayNewLineModel"[\s\S]*?:inactive-value="true"[\s\S]*?:active-value="false"/);
});

test('interactive dialog cards consume --dialog-card-* tokens and collapse-control divider stays full-height', () => {
    const maskingDialog = readFileSync('src/components/dialogs/masking/DataMaskingDialog.vue', 'utf8');
    const maskingBuiltin = readFileSync('src/components/dialogs/masking/DataMaskingBuiltinPanel.vue', 'utf8');
    const sortFeature = readFileSync('src/components/dialogs/JsonSortFeature.vue', 'utf8');
    const controlContract = readFileSync('src/themes/controlContract.css', 'utf8');
    const ideControls = readFileSync('src/themes/ide/controls.css', 'utf8');

    assert.match(maskingDialog, /\.mode-card:hover\s*\{[^}]*border-color:\s*var\(--dialog-card-hover-border,/);
    assert.match(maskingBuiltin, /\.builtin-field-card:hover\s*\{[^}]*border-color:\s*var\(--dialog-card-hover-border,/);
    assert.match(maskingBuiltin, /\.builtin-field-card\.is-selected\s*\{[^}]*border-color:\s*var\(--dialog-card-selected-border,/);
    assert.match(sortFeature, /\.demo-example-button:hover\s*\{[^}]*border-color:\s*var\(--dialog-card-hover-border,/);
    assert.match(sortFeature, /\.demo-example-button\.is-active\s*\{[^}]*border-color:\s*var\(--dialog-card-selected-border,/);
    for (const [name, src] of [
        ['DataMaskingDialog.vue', maskingDialog],
        ['DataMaskingBuiltinPanel.vue', maskingBuiltin],
        ['JsonSortFeature.vue', sortFeature],
    ]) {
        assert.doesNotMatch(
            src,
            /\.(?:mode-card|builtin-field-card|demo-example-button)(?::hover|\.is-selected|\.is-active)[^{]*\{[^}]*border-color:\s*var\(--theme-accent/,
            `${name} must consume --dialog-card-* tokens instead of hardcoding border-color: var(--theme-accent)`,
        );
    }

    assert.equal(ideControls.includes('--json-tool-accent-soft-bg: var(--control-pill-checked-bg);'), true);
    assert.equal(ideControls.includes('--dialog-card-hover-border: var(--json-tool-border);'), true);
    assert.equal(ideControls.includes('--dialog-card-selected-bg: var(--ide-button);'), true);
    assert.equal(ideControls.includes('--dialog-card-selected-border: color-mix(in srgb, var(--ide-control-border) 35%, var(--json-tool-border));'), true);
    assert.match(maskingDialog, /\.mode-card-tags\s*\{[^}]*background-color:\s*color-mix\(/);
    assert.match(maskingBuiltin, /\.builtin-hit-badge\s*\{[^}]*background-color:\s*color-mix\(/);
    assert.match(maskingBuiltin, /\.builtin-field-example code\s*\{[^}]*background-color:\s*color-mix\(/);
    assert.match(ideControls, /\.archive-item\.is-active\s*\{[^}]*background:\s*var\(--control-pill-checked-bg\)/);
    assert.match(ideControls, /\.archive-item\.is-active\s*\{[^}]*color:\s*var\(--control-pill-checked-fg\)/);
    assert.equal(ideControls.includes('--control-option-selected-bg: var(--control-pill-checked-bg);'), true);
    assert.equal(ideControls.includes('--control-option-selected-fg: var(--control-pill-checked-fg);'), true);
    assert.equal(ideControls.includes('--el-radio-button-checked-bg-color: var(--control-pill-checked-bg);'), true);
    assert.equal(ideControls.includes('--diff-sync-active-bg: var(--control-pill-checked-bg);'), true);

    assert.equal(controlContract.includes('--collapse-divider-inset: 0;'), true);
    assert.equal(controlContract.includes('--collapse-divider: var(--collapse-border);'), true);
    assert.equal(controlContract.includes('--collapse-divider-opacity: 1;'), true);
    assert.equal(controlContract.includes('--collapse-divider: var(--collapse-disabled-border);'), true);
    for (const theme of ['ide', 'glass', 'brutal', 'paper']) {
        const css = readFileSync(`src/themes/${theme}/controls.css`, 'utf8');
        assert.equal(css.includes('--collapse-divider-inset:'), false, `${theme}/controls.css must keep full-height divider`);
        assert.equal(css.includes('--collapse-divider-opacity:'), false, `${theme}/controls.css must keep divider opacity 1`);
        assert.equal(css.includes('--collapse-divider:'), false, `${theme}/controls.css must inherit --collapse-border`);
    }
});

test('default theme defines dedicated light and dark transfer-button tokens with accessible dark contrast', () => {
    const findRuleDecls = (css, selectorPredicate) => {
        const decls = {};
        postcss.parse(css).walkRules(rule => {
            if (!rule.selectors.some(sel => selectorPredicate(sel.trim()))) return;
            for (const node of rule.nodes ?? []) {
                if (node.type === 'decl') decls[node.prop] = node.value.trim();
            }
        });
        return decls;
    };

    const themeBase = readFileSync('src/themes/base.css', 'utf8');
    const normalPaneCss = readFileSync('src/components/workbench/styles/normalPane.css', 'utf8');

    const lightDecls = findRuleDecls(themeBase, s => s === 'body[data-interface-style="default"]');
    const darkDecls = findRuleDecls(themeBase, s => s === 'body[data-interface-style="default"].json-tool-theme-dark');

    const transferTokens = [
        '--json-tool-transfer-bg',
        '--json-tool-transfer-fg',
        '--json-tool-transfer-border',
        '--json-tool-transfer-hover-bg',
        '--json-tool-transfer-hover-fg',
        '--json-tool-transfer-hover-border',
        '--json-tool-transfer-active-bg',
        '--json-tool-transfer-active-fg',
        '--json-tool-transfer-active-border',
    ];
    for (const token of transferTokens) {
        assert.ok(lightDecls[token], `default light missing ${token}`);
        assert.ok(darkDecls[token], `default dark missing ${token}`);
    }
    assert.notEqual(darkDecls['--json-tool-transfer-bg'], lightDecls['--json-tool-transfer-bg']);

    const luminance = hex => {
        const rgb = hex.slice(1).match(/../g).map(v => parseInt(v, 16) / 255)
            .map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
        return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    };
    const contrast = (a, b) => {
        const x = luminance(a);
        const y = luminance(b);
        return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };

    assert.ok(luminance(darkDecls['--json-tool-transfer-bg']) < 0.1, 'default dark transfer surface must stay dark');
    assert.ok(
        contrast(darkDecls['--json-tool-transfer-fg'], darkDecls['--json-tool-transfer-bg']) >= 4.5,
        'default dark transfer glyph must meet WCAG AA contrast',
    );
    assert.ok(
        contrast(darkDecls['--json-tool-transfer-hover-fg'], darkDecls['--json-tool-transfer-hover-bg']) >= 4.5,
        'default dark transfer hover glyph must meet WCAG AA contrast',
    );

    assert.ok(findRuleDecls(normalPaneCss, s => s === '.transfer-button')['border-color']);
    assert.ok(findRuleDecls(normalPaneCss, s => s === '.transfer-button:hover:not(:disabled):not(.is-disabled)')['background-color']);
    assert.ok(findRuleDecls(normalPaneCss, s => s === '.transfer-button:active:not(:disabled):not(.is-disabled)')['background-color']);
    assert.equal(findRuleDecls(normalPaneCss, s => s === '.transfer-button:is(:disabled, .is-disabled)').cursor, 'not-allowed');
});

test('archive sidebar and global CSS never toggle scrollbar-width or scrollbar-gutter on hover/focus', () => {
    for (const file of styleFiles) {
        const css = extractCss(file);
        if (!css.includes('scrollbar-width') && !css.includes('scrollbar-gutter')) continue;
        postcss.parse(css).walkRules(rule => {
            if (!/:(?:hover|focus|focus-within|focus-visible)\b/.test(rule.selector)) return;
            for (const node of rule.nodes ?? []) {
                if (node.type === 'decl' && (node.prop === 'scrollbar-width' || node.prop === 'scrollbar-gutter')) {
                    assert.fail(`${file} (${rule.selector}) must not change ${node.prop} on hover/focus because it shifts layout width`);
                }
            }
        });
    }

    const archiveCss = readFileSync('src/components/workbench/styles/archive.css', 'utf8');
    const archiveRoot = postcss.parse(archiveCss);
    let sawClassicWebkitThumb = false;
    let sawFirefoxSupports = false;
    archiveRoot.walkRules(rule => {
        const touchesScrollbar = rule.selector.includes('::-webkit-scrollbar')
            || (rule.nodes ?? []).some(n => n.type === 'decl' && n.prop.startsWith('scrollbar-'));
        if (!touchesScrollbar) return;
        assert.ok(
            rule.selector.includes('html[data-classic-scrollbar="1"]'),
            `archive.css scrollbar rule must stay gated on data-classic-scrollbar: ${rule.selector}`,
        );
        if (rule.selector.includes('::-webkit-scrollbar-thumb')) sawClassicWebkitThumb = true;
    });
    archiveRoot.walkAtRules('supports', sup => {
        if (sup.params.includes('not selector(::-webkit-scrollbar)')) sawFirefoxSupports = true;
    });
    assert.equal(sawClassicWebkitThumb, true);
    assert.equal(sawFirefoxSupports, true);
});
