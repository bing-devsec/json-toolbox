import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import postcss from 'postcss';
import test from 'node:test';
import { wrapVendorCssInLayer } from '../scripts/vite/css-cascade-layers.mjs';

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
    assert.match(
        entryCss,
        /@layer reset, vendor, base, dialogs, workbench, themes-foundation, themes-contract, themes-variant, roles;/,
    );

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
    assert.ok(totalImportant <= 55, `Global !important budget is ${totalImportant}, expected <= 55`);
});

test('DiffPane uses scoped styles and shares status bar / error nav styles cleanly', () => {
    const diffPane = readFileSync('src/components/workbench/JsonToolDiffPane.vue', 'utf8');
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
        'src/components/dialogs/SettingsDialog.vue',
        'src/components/dialogs/DataMaskingDialog.vue',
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

    const optionGroup = readFileSync('src/components/styles/option-group.css', 'utf8');
    assert.equal(countImportantDecls(optionGroup), 0, 'option-group.css must not use !important');
    assert.equal(optionGroup.includes('json-tool-theme-dark'), false, 'option-group.css must consume semantic CSS variables');
});

test('dialog chrome is owned by its own stylesheet', () => {
    const entryCss = readFileSync('src/style.css', 'utf8');
    const defaultWorkbench = readFileSync('src/themes/default/workbench.css', 'utf8');
    const controlContract = readFileSync('src/themes/controlContract.css', 'utf8');
    const welcomeDialog = readFileSync('src/components/dialogs/JsonToolWelcome.vue', 'utf8');
    const dialogsCss = readFileSync('src/components/styles/dialogs.css', 'utf8');
    assert.equal(entryCss.includes('.json-tool-dialog'), false);
    assert.equal(entryCss.includes('.el-dialog__headerbtn'), false, 'src/style.css must defer dialog close button styling to dialogs.css');
    assert.equal(entryCss.includes('.el-message-box__headerbtn'), false, 'src/style.css must defer message-box close button styling to dialogs.css');
    assert.equal(entryCss.includes('border: 1px solid var(--json-tool-border);'), true, 'src/style.css .el-dialog must keep uniform 1px border across light/dark and default/non-default themes');
    assert.equal(defaultWorkbench.includes('.dialog-close-btn'), false, 'default/workbench.css must not duplicate .dialog-close-btn');
    assert.equal(defaultWorkbench.includes('.el-dialog__headerbtn'), false, 'default/workbench.css must not duplicate .el-dialog__headerbtn');
    assert.equal(controlContract.includes('.dialog-close-btn'), false, 'controlContract.css must not treat .dialog-close-btn as a boxed .el-button');
    assert.equal(welcomeDialog.includes('.el-dialog__headerbtn'), false, 'JsonToolWelcome.vue must inherit unified close button geometry');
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
    assert.equal(entryCss.includes('padding: 12px 20px 16px;'), true, 'delete-archive-message-box btns must align with dialog footer');
    assert.equal(entryCss.includes('margin-left: 12px;'), false, 'delete-archive-message-box btns must rely on 10px gap rather than extra margin-left');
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
        'src/components/dialogs/JsonToolWelcome.vue',
    ]) {
        const src = readFileSync(file, 'utf8');
        assert.equal(src.includes('align-center'), true, `${file} must center small dialogs in viewport`);
        assert.equal(src.includes(':align-center="false"'), false, `${file} must not disable align-center`);
    }
    assert.equal(/scale\(/.test(dialogsCss), false, 'dialogs.css close button hover/active must not scale');

    const closeButtonDialogs = [
        'src/components/dialogs/SettingsDialog.vue',
        'src/components/dialogs/DataMaskingDialog.vue',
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
