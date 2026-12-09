import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';
import postcss from 'postcss';

// Reviewed baseline captured before shared nonDefaultBase & controlContract extraction.
const baseline = JSON.parse(readFileSync(new URL('./fixtures/themeCssBeforeSharedExtraction.json', import.meta.url), 'utf8'));
const sharedFoundation = readFileSync('src/themes/nonDefaultBase.css', 'utf8');
const controlContract = readFileSync('src/themes/controlContract.css', 'utf8');
const allThemesSelector = '[data-interface-style="ide"], [data-interface-style="glass"], [data-interface-style="brutal"], [data-interface-style="paper"]';

const registryBundle = await build({ entryPoints: ['src/themes/registry.ts'], bundle: true, platform: 'node', format: 'cjs', write: false });
const registryMod = { exports: {} };
runInNewContext(registryBundle.outputFiles[0].text, { module: registryMod, exports: registryMod.exports });

function resolveVarValue(raw, env, seen = new Set()) {
    if (typeof raw !== 'string' || !raw.includes('var(')) return raw;
    let out = '';
    let i = 0;
    while (i < raw.length) {
        if (raw.startsWith('var(', i)) {
            let depth = 1;
            let j = i + 4;
            let commaIdx = -1;
            while (j < raw.length && depth > 0) {
                if (raw[j] === '(') depth++;
                else if (raw[j] === ')') depth--;
                else if (raw[j] === ',' && depth === 1 && commaIdx === -1) commaIdx = j;
                j++;
            }
            if (depth === 0) {
                const inside = raw.slice(i + 4, j - 1);
                const name = (commaIdx === -1 ? inside : raw.slice(i + 4, commaIdx)).trim();
                const fallback = commaIdx === -1 ? undefined : raw.slice(commaIdx + 1, j - 1).trim();
                if (!seen.has(name)) {
                    const nextSeen = new Set(seen);
                    nextSeen.add(name);
                    if (env.has(name)) out += resolveVarValue(env.get(name), env, nextSeen);
                    else if (fallback !== undefined) out += resolveVarValue(fallback, env, nextSeen);
                    else out += raw.slice(i, j);
                } else {
                    out += raw.slice(i, j);
                }
                i = j;
                continue;
            }
        }
        out += raw[i++];
    }
    return out;
}

const splitTopSelectors = sel => {
    const out = [];
    let cur = '', depth = 0;
    for (const ch of sel) {
        if (ch === '(' || ch === '[') depth++;
        else if (ch === ')' || ch === ']') depth--;
        if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; }
        else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
};

const selectorMatches = (fullSel, theme, mode, predicate) =>
    splitTopSelectors(fullSel).some(part => {
        if (mode !== 'dark' && part.includes('.json-tool-theme-dark')) return false;
        const matchesTheme =
            part.includes(`[data-interface-style="${theme}"]`)
            || (part.includes(allThemesSelector) && !part.includes('[data-interface-style="default"]'));
        return matchesTheme && predicate(part);
    });

const isRootTokenRule = (part, theme) =>
    part === `body[data-interface-style="${theme}"]`
    || part === `body[data-interface-style="${theme}"].json-tool-theme-dark`
    || part === `body:is(${allThemesSelector})`;

function collectLayerMap(cssSources, theme, mode, initialVars, matchTargetFn) {
    const vars = new Map(Object.entries(initialVars));
    const props = new Map();
    for (const css of cssSources) {
        const root = postcss.parse(css);
        root.walkRules(rule => {
            const isRoot = selectorMatches(rule.selector, theme, mode, p => isRootTokenRule(p, theme));
            const isTarget = selectorMatches(rule.selector, theme, mode, matchTargetFn);
            if (!isRoot && !isTarget) return;
            for (const decl of rule.nodes ?? []) {
                if (decl.type !== 'decl') continue;
                if (decl.prop.startsWith('--')) {
                    vars.set(decl.prop, decl.value);
                } else if (isTarget) {
                    props.set(decl.prop, decl.value);
                    if (decl.prop === 'border') {
                        const solidMatch = decl.value.match(/^1px\s+solid\s+(.+)$/);
                        if (solidMatch) props.set('border-color', solidMatch[1].trim());
                        else if (decl.value === '0' || decl.value === 'none') props.set('border-color', 'transparent');
                    }
                }
            }
        });
    }
    const resolved = {};
    for (const [prop, val] of props) resolved[prop] = resolveVarValue(val, vars).replace(/\s+/g, ' ').trim();
    return { vars, props: resolved };
}

const isSharedRestButtonRule = part =>
    part.includes('.archive-header-action')
    && part.includes('.panel-action')
    && !part.includes(':hover')
    && !part.includes(':active')
    && !part.includes(':disabled')
    && !part.includes('.is-disabled');

const isBaselineRestButtonRule = part =>
    part.includes('.el-button.el-button')
    && part.includes('.archive-header-action')
    && !part.includes('--danger')
    && !part.includes('.danger')
    && !part.includes('--primary')
    && !part.includes(':hover')
    && !part.includes(':active')
    && !part.includes(':disabled')
    && !part.includes('.is-disabled');

const isRestOnly = part =>
    !part.includes(':hover')
    && !part.includes(':active')
    && !part.includes(':disabled')
    && !part.includes('.is-disabled')
    && !part.includes('.is-focus')
    && !part.includes(':focus');

for (const theme of ['ide', 'glass', 'brutal', 'paper']) {
    test(`${theme} preserves lazy loading structure, layer wrapping, and 0 !important`, () => {
        const base = readFileSync(`src/themes/${theme}/base.css`, 'utf8');
        const controls = readFileSync(`src/themes/${theme}/controls.css`, 'utf8');

        for (const [name, src, layer] of [
            [`${theme}/base.css`, base, 'themes-variant'],
            [`${theme}/controls.css`, controls, 'themes-variant'],
        ]) {
            const root = postcss.parse(src);
            const firstLayer = root.nodes.find(n => n.type === 'atrule' && n.name === 'layer');
            assert.equal(firstLayer?.params, layer, `${name} must wrap rules in @layer ${layer}`);
            root.walkDecls(decl => assert.equal(Boolean(decl.important), false, `${name} declaration ${decl.prop} must not use !important`));
        }

        const imports = readFileSync(`src/themes/${theme}/styles.ts`, 'utf8').match(/import '[^']+';/g);
        assert.deepEqual(imports, ["import '../controlContract.css';", "import './base.css';", "import './controls.css';"]);
    });
}

for (const [theme, original] of Object.entries(baseline)) {

    for (const mode of ['light', 'dark']) {
        test(`${theme}/${mode} control contract resolves equivalent computed styles to baseline`, () => {
            const base = readFileSync(`src/themes/${theme}/base.css`, 'utf8');
            const controls = readFileSync(`src/themes/${theme}/controls.css`, 'utf8');
            const tokenEnv = registryMod.exports.getInterfaceVariables(theme, mode);
            const newChain = [sharedFoundation, controlContract, base, controls];
            const oldChain = [original.base, original.controls];

            const scenarios = [
                {
                    name: 'neutral button rest',
                    matchNew: p => isSharedRestButtonRule(p),
                    matchOld: p => isBaselineRestButtonRule(p),
                    props: ['background', 'color', 'border-color', 'box-shadow'],
                },
                {
                    name: 'primary button rest',
                    matchNew: p => isSharedRestButtonRule(p)
                        || (p.endsWith(' .el-button--primary') && !p.includes('.tool-bar') && !p.includes('.panel-actions') && isRestOnly(p)),
                    matchOld: p => isBaselineRestButtonRule(p)
                        || ((p.endsWith(' .el-button--primary') || p.endsWith(' .el-button.el-button--primary')) && !p.includes('.tool-bar') && !p.includes('.panel-actions') && isRestOnly(p)),
                    props: ['background', 'color', 'border-color', 'box-shadow'],
                },
                {
                    name: 'toolbar primary button rest',
                    matchNew: p => isSharedRestButtonRule(p)
                        || (p.includes('.tool-bar .el-button--primary') && isRestOnly(p)),
                    matchOld: p => isBaselineRestButtonRule(p)
                        || (p.includes('.tool-bar .el-button') && p.includes('--primary') && isRestOnly(p)),
                    props: ['background', 'color', 'border-color', 'box-shadow'],
                },
                {
                    name: 'danger button rest',
                    matchNew: p => isSharedRestButtonRule(p)
                        || (p.includes('.el-button--danger') && isRestOnly(p)),
                    matchOld: p => isBaselineRestButtonRule(p)
                        || (p.includes('.el-button--danger') && isRestOnly(p)),
                    props: ['background', 'color', 'border-color', 'box-shadow'],
                },
                {
                    name: 'disabled neutral button',
                    matchNew: p => isSharedRestButtonRule(p)
                        || (p.includes('.el-button.is-disabled') && p.includes('.panel-action:disabled')),
                    matchOld: p => isBaselineRestButtonRule(p)
                        || (p.includes('.el-button.el-button.is-disabled') && p.includes('.archive-header-action:disabled')),
                    props: ['background', 'color', 'border-color', 'opacity'],
                },
                {
                    name: 'input/select wrapper rest',
                    matchNew: p => (p.includes('.el-select__wrapper') && p.includes('.el-input__wrapper') && !p.includes('.collapse-control') && isRestOnly(p)),
                    matchOld: p => (p.includes('.el-select__wrapper.el-select__wrapper') && p.includes('.el-input__wrapper.el-input__wrapper') && !p.includes('.collapse-control') && isRestOnly(p)),
                    props: ['background', 'box-shadow'],
                },
                {
                    name: 'checked checkbox',
                    matchNew: p => (p.includes('.el-checkbox__input.is-checked') && p.endsWith('.el-checkbox__inner')),
                    matchOld: p => (p.includes('.el-checkbox__input.is-checked') && p.endsWith('.el-checkbox__inner')),
                    props: ['background', 'border-color'],
                },
                {
                    name: 'checked bordered radio pill',
                    matchNew: p => (p.includes('.switch-card-radio-group .el-radio.is-bordered.is-checked') && !p.includes('__label') && isRestOnly(p)),
                    matchOld: p => (p.includes('.switch-card-radio-group .el-radio.is-bordered.is-checked') && !p.includes('__label') && isRestOnly(p)),
                    props: ['background', 'border-color'],
                    expectedOverride: theme === 'ide'
                        ? {
                            background: `color-mix(in srgb, ${tokenEnv['--theme-accent']} 12%, ${tokenEnv['--json-tool-surface']})`,
                            'border-color': tokenEnv['--theme-accent'],
                        }
                        : undefined,
                },
                {
                    name: 'checked bordered radio pill label',
                    matchNew: p => ((p.includes('.switch-card-radio-group .el-radio.is-bordered.is-checked .el-radio__label')
                        || (p.includes('.el-radio.is-checked') && !p.includes(':not(.is-bordered)') && p.endsWith('.el-radio__label')))
                        && isRestOnly(p)),
                    matchOld: p => (p.includes('.switch-card-radio-group') && p.includes('.el-radio__label') && p.includes('is-checked') && isRestOnly(p)),
                    props: ['color'],
                    expectedOverride: theme === 'ide' ? { color: tokenEnv['--theme-accent'] } : undefined,
                },
                {
                    name: 'appearance-mode active button',
                    matchNew: p => ((p.includes('.appearance-mode button[aria-pressed="true"]')
                        || (p.endsWith('.appearance-mode button') && !p.includes(':not([aria-pressed="true"])')))
                        && isRestOnly(p)),
                    matchOld: p => ((p.includes('.appearance-mode button[aria-pressed="true"]')
                        || (p.endsWith('.appearance-mode button') && !p.includes(':not([aria-pressed="true"])')))
                        && isRestOnly(p)),
                    props: ['background', 'color', 'border-color'],
                    expectedOverride: theme === 'ide'
                        ? {
                            background: `color-mix(in srgb, ${tokenEnv['--theme-accent']} 12%, ${tokenEnv['--json-tool-surface']})`,
                            color: tokenEnv['--theme-accent'],
                            'border-color': tokenEnv['--theme-accent'],
                        }
                        : theme === 'paper'
                            ? {
                                background: tokenEnv['--paper-selected-bg'],
                                color: tokenEnv['--paper-selected-fg'],
                                'border-color': tokenEnv['--paper-focus'],
                            }
                            : undefined,
                },
                {
                    name: 'collapse-control frame',
                    matchNew: p => p.endsWith('.json-tool-root .collapse-control'),
                    matchOld: p => p.endsWith('.json-tool-root .collapse-control'),
                    props: ['background', 'border-color'],
                },
                ...(theme === 'ide'
                    ? [{
                        name: 'collapse-control disabled select inner wrapper',
                        matchNew: p => (p.includes('.collapse-control :is(.el-select__wrapper')
                            || (p.includes('.el-select__wrapper.is-disabled') && !p.includes(':not(.level-select)'))),
                        matchOld: () => false,
                        props: ['box-shadow'],
                        expectedOverride: { 'box-shadow': 'none' },
                    }]
                    : []),
                {
                    name: 'archive header action rest & disabled',
                    matchNew: p => isSharedRestButtonRule(p)
                        || (p.includes('.archive-sidebar-header .archive-header-action') && (isRestOnly(p) || p.endsWith(':disabled'))),
                    matchOld: p => isBaselineRestButtonRule(p)
                        || (p.includes('.archive-sidebar-header .archive-header-action') && (isRestOnly(p) || p.endsWith(':disabled'))),
                    props: ['background', 'color', 'border-color', 'opacity'],
                },
                {
                    name: 'path-help toggle link',
                    matchNew: p => (p.includes('.el-button.path-help-toggle-btn') && !p.includes(':hover')),
                    matchOld: p => (p.includes('.el-button.path-help-toggle-btn') && !p.includes(':hover')),
                    props: ['background', 'color'],
                },
            ];

            for (const s of scenarios) {
                const now = collectLayerMap(newChain, theme, mode, tokenEnv, s.matchNew);
                const before = collectLayerMap(oldChain, theme, mode, tokenEnv, s.matchOld);
                for (const prop of s.props) {
                    const expected = s.expectedOverride?.[prop] ?? before.props[prop];
                    if (expected !== undefined) {
                        assert.equal(now.props[prop], expected, `${theme}/${mode} ${s.name} -> ${prop}`);
                    }
                }
            }
        });
    }
}

test('shared foundation and controlContract load lazily/once as designed and never match default theme', () => {
    const workbench = readFileSync('src/components/JsonToolWorkbench.vue', 'utf8');
    assert.match(workbench, /import '\.\.\/themes\/nonDefaultBase\.css';/);
    assert.equal(workbench.includes('controlContract.css'), false, 'controlContract.css must remain lazy-loaded with non-default themes');
    for (const theme of ['ide', 'glass', 'brutal', 'paper']) {
        const styles = readFileSync(`src/themes/${theme}/styles.ts`, 'utf8');
        assert.equal(styles.includes('nonDefaultBase.css'), false, `${theme} must not load the shared foundation`);
    }
    for (const [name, src, layer] of [
        ['nonDefaultBase.css', sharedFoundation, 'themes-foundation'],
        ['controlContract.css', controlContract, 'themes-contract'],
    ]) {
        assert.equal(src.includes('[data-interface-style="default"]'), false, `${name} must never widen selectors to default theme`);
        const root = postcss.parse(src);
        const firstLayer = root.nodes.find(n => n.type === 'atrule' && n.name === 'layer');
        assert.equal(firstLayer?.params, layer, `${name} must sit in @layer ${layer}`);
        root.walkRules(rule => {
            if (rule.parent?.type === 'atrule' && rule.parent.name === 'keyframes') return;
            assert.ok(rule.selector.includes('body'), `${name} rule outside body theme scope: ${rule.selector}`);
        });
    }
});

test('brutal defines zero-blur hard offset shadows, token-only CSS, zero-shift box metrics, and accessible roles', () => {
    const brutalBase = readFileSync('src/themes/brutal/base.css', 'utf8');
    const brutalControls = readFileSync('src/themes/brutal/controls.css', 'utf8');
    assert.equal(brutalBase.includes('headerbtn'), false, 'brutal/base.css must defer close-button styling to dialogs.css tokens');
    assert.equal(/#[0-9a-fA-F]{3,8}|rgba?\(/.test(brutalBase), false, 'brutal/base.css must contain zero hardcoded colors');
    assert.equal(/#[0-9a-fA-F]{3,8}|rgba?\(/.test(brutalControls), false, 'brutal/controls.css must contain zero hardcoded colors');
    for (const [name, src] of [['brutal/base.css', brutalBase], ['brutal/controls.css', brutalControls]]) {
        postcss.parse(src).walkDecls(decl => {
            assert.equal(['padding', 'margin', 'border-width', '--control-weight', 'border-top', 'border-bottom', 'border-right', 'border-left'].includes(decl.prop), false, `${name} must not override layout metric ${decl.prop}`);
            if (decl.prop === 'border') assert.match(decl.value.trim(), /^1px\s+solid\s+/, `${name} border must remain 1px solid`);
            if (decl.prop === 'font-weight') assert.equal(decl.value.trim(), 'var(--json-tool-panel-title-weight)', `${name} must not shift font-weight`);
        });
    }
    const lum = hex => {
        const ch = hex.replace('#', '').match(/../g).map(v => parseInt(v, 16) / 255)
            .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
        return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    };
    const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    for (const mode of ['light', 'dark']) {
        const tokenEnv = registryMod.exports.getInterfaceVariables('brutal', mode);
        assert.match(tokenEnv['--brutal-shadow-sm'], /^\d+px \d+px 0 #/);
        assert.match(tokenEnv['--brutal-popover-shadow'], /^\d+px \d+px 0 #/);
        assert.match(tokenEnv['--brutal-dialog-shadow'], /^\d+px \d+px 0 #/);
        assert.equal(tokenEnv['--json-tool-panel-title-weight'], '600');
        assert.equal(tokenEnv['--json-tool-surface-status'], 'var(--brutal-status)');
        assert.ok(ratio(tokenEnv['--brutal-primary-fg'], tokenEnv['--brutal-primary-bg']) >= 4.5, `brutal/${mode} primary contrast`);
        assert.ok(ratio(tokenEnv['--brutal-fold-fg'], tokenEnv['--brutal-fold-bg']) >= 4.5, `brutal/${mode} fold contrast`);
        assert.ok(ratio(tokenEnv['--brutal-selected-fg'], tokenEnv['--brutal-selected-bg']) >= 4.5, `brutal/${mode} selected contrast`);
        const fullChain = collectLayerMap([sharedFoundation, controlContract, brutalBase, brutalControls], 'brutal', mode, tokenEnv, p => p.includes('.editor-status-bar'));
        assert.equal(fullChain.props.background, tokenEnv['--brutal-status'], `brutal/${mode} .editor-status-bar background`);
    }
});

test('ide and paper diff-nav-action omit inner border and border-radius to preserve cluster dividers', () => {
    for (const theme of ['ide', 'paper']) {
        const base = readFileSync(`src/themes/${theme}/base.css`, 'utf8');
        const controls = readFileSync(`src/themes/${theme}/controls.css`, 'utf8');
        for (const mode of ['light', 'dark']) {
            const tokenEnv = registryMod.exports.getInterfaceVariables(theme, mode);
            const rest = collectLayerMap(
                [sharedFoundation, controlContract, base, controls],
                theme,
                mode,
                tokenEnv,
                p => p.includes('.diff-nav-action') && isRestOnly(p),
            );
            assert.equal(rest.props.border, undefined, `${theme}/${mode} .diff-nav-action must not set border`);
            assert.equal(rest.props['border-radius'], undefined, `${theme}/${mode} .diff-nav-action must not set border-radius`);
            assert.equal(rest.props['border-color'], undefined, `${theme}/${mode} .diff-nav-action must not set border-color`);
            assert.equal(rest.props.background, tokenEnv[theme === 'ide' ? '--ide-button' : '--theme-header'], `${theme}/${mode} .diff-nav-action background`);
            assert.equal(rest.props.color, tokenEnv[theme === 'ide' ? '--json-tool-text' : '--paper-neutral-foreground'], `${theme}/${mode} .diff-nav-action color`);

            for (const [state, matchFn] of [
                [':hover', p => p.includes('.diff-nav-action:hover')],
                [':active', p => p.includes('.diff-nav-action:active')],
                [':disabled', p => p.includes('.diff-nav-action:disabled')],
            ]) {
                const stateRes = collectLayerMap([controlContract], theme, mode, tokenEnv, matchFn);
                assert.equal(stateRes.props.border, undefined, `${theme}/${mode} .diff-nav-action${state} must not set border`);
                assert.equal(stateRes.props['border-color'], undefined, `${theme}/${mode} .diff-nav-action${state} must not set border-color`);
                assert.equal(stateRes.props['border-radius'], undefined, `${theme}/${mode} .diff-nav-action${state} must not set border-radius`);
            }
        }
    }
    const toolbarRoot = postcss.parse(readFileSync('src/components/workbench/styles/toolbar.css', 'utf8'));
    let clusterDecls = {};
    toolbarRoot.walkRules(rule => {
        if (rule.selector.trim() === '.diff-nav-cluster') {
            for (const d of rule.nodes ?? []) {
                if (d.type === 'decl') clusterDecls[d.prop] = d.value.trim();
            }
        }
    });
    assert.equal(clusterDecls.border, '1px solid var(--json-tool-diff-nav-border)', '.diff-nav-cluster must render an outer 1px border');
    assert.equal(clusterDecls['align-items'], 'stretch', '.diff-nav-cluster children must stretch full 32px height');
    assert.equal(clusterDecls['box-shadow'], 'inset 0 1px 0 rgba(255, 255, 255, 0.04)', '.diff-nav-cluster must keep subtle top highlight');

    for (const theme of ['glass', 'brutal']) {
        const controlsRoot = postcss.parse(readFileSync(`src/themes/${theme}/controls.css`, 'utf8'));
        let diffNavShadow;
        controlsRoot.walkDecls(decl => {
            if (decl.prop === '--diff-nav-shadow') diffNavShadow = decl.value;
        });
        if (theme === 'brutal') {
            assert.equal(diffNavShadow, 'var(--brutal-ring-sm), var(--brutal-shadow-sm)', 'brutal --diff-nav-shadow must use non-layout ink ring and hard offset shadow');
        } else {
            assert.ok(diffNavShadow?.includes('inset 0 1px 0 var(--glass-highlight)'), 'glass --diff-nav-shadow must include top bevel highlight');
        }
    }
});

test('brutal light and dark expose panel title tokens consumed by normalPane.css', () => {
    const normalPaneCss = readFileSync('src/components/workbench/styles/normalPane.css', 'utf8');
    assert.match(normalPaneCss, /color:\s*var\(--json-tool-panel-title-color,\s*var\(--json-tool-text\)\)/);
    for (const mode of ['light', 'dark']) {
        const tokenEnv = registryMod.exports.getInterfaceVariables('brutal', mode);
        assert.ok(tokenEnv['--json-tool-panel-title-color'], `brutal/${mode} must set --json-tool-panel-title-color`);
        assert.equal(tokenEnv['--json-tool-panel-title-weight'], '600', `brutal/${mode} must set --json-tool-panel-title-weight`);
    }
});

test('non-default dark themes override --json-tool-hover-bg instead of inheriting default light hover', () => {
    const expectedHoverToken = {
        ide: '--ide-hover',
        glass: '--glass-card-hover',
        brutal: '--brutal-selected-bg',
        paper: '--json-tool-surface-soft',
    };
    for (const theme of ['ide', 'glass', 'brutal', 'paper']) {
        const base = readFileSync(`src/themes/${theme}/base.css`, 'utf8');
        const controls = readFileSync(`src/themes/${theme}/controls.css`, 'utf8');
        for (const mode of ['light', 'dark']) {
            const tokenEnv = registryMod.exports.getInterfaceVariables(theme, mode);
            const { vars } = collectLayerMap([sharedFoundation, controlContract, base, controls], theme, mode, tokenEnv, () => false);
            const resolvedHover = resolveVarValue(vars.get('--json-tool-hover-bg'), vars);
            assert.ok(resolvedHover, `${theme}/${mode} must define --json-tool-hover-bg`);
            assert.notEqual(resolvedHover.toLowerCase(), '#f5f9ff', `${theme}/${mode} must not inherit default light hover`);
            assert.equal(resolvedHover, tokenEnv[expectedHoverToken[theme]], `${theme}/${mode} --json-tool-hover-bg`);
        }
    }
    const appearanceVue = readFileSync('src/components/dialogs/AppearanceSettings.vue', 'utf8');
    assert.ok(
        appearanceVue.includes('.appearance-style-card:not([aria-pressed="true"]):hover'),
        'AppearanceSettings.vue must guard selected style card hover',
    );
});

test('extension themes preserve layered review-invitation and unlayered capture-notice rules without !important', () => {
    for (const theme of ['ide', 'glass', 'brutal', 'paper']) {
        const css = readFileSync(`src/themes/${theme}/base.css`, 'utf8');
        const root = postcss.parse(css);
        const reviewRules = [];
        const captureRules = [];
        root.walkRules(rule => {
            const hasLayerParent = rule.parent?.type === 'atrule' && rule.parent.name === 'layer';
            if (rule.selector.includes('.review-invitation')) reviewRules.push({ selector: rule.selector, hasLayerParent });
            if (rule.selector.includes('.capture-notice')) captureRules.push({ selector: rule.selector, hasLayerParent });
        });
        assert.ok(reviewRules.length > 0, `${theme}/base.css must style .review-invitation`);
        assert.ok(reviewRules.every(r => r.hasLayerParent), `${theme} .review-invitation must sit in @layer themes-variant`);
        if (theme === 'glass' || theme === 'brutal') {
            assert.ok(captureRules.length > 0, `${theme}/base.css must override App.vue .capture-notice`);
            assert.ok(captureRules.every(r => !r.hasLayerParent), `${theme} .capture-notice overrides must remain unlayered above App.vue scoped styles`);
        }
    }
});

test('optional theme styles remain lazy, deduplicate concurrent loads and retry after failure', async () => {
    const { transformSync } = await import('esbuild');
    const { createRetryableModuleLoader } = await import('../src/components/utils/jsonToolLoadController.ts');
    const code = transformSync(readFileSync('src/themes/styles.ts', 'utf8'), {
        loader: 'ts', format: 'cjs', supported: { 'dynamic-import': false },
    }).code;
    const imports = new Map();
    const module = { exports: {} };
    runInNewContext(code, {
        module, exports: module.exports,
        require(path) {
            if (path.includes('jsonToolLoadController')) return { createRetryableModuleLoader };
            const count = (imports.get(path) || 0) + 1;
            imports.set(path, count);
            if (path === './glass/styles' && count === 1) throw Error('temporary CSS/module failure');
            return {};
        },
    });
    const { loadThemeStyles, preloadThemeStyles } = module.exports;
    await loadThemeStyles('default');
    assert.equal(imports.size, 0);
    const first = await Promise.allSettled([loadThemeStyles('glass'), loadThemeStyles('glass')]);
    assert(first.every(result => result.status === 'rejected'));
    assert.equal(imports.get('./glass/styles'), 1);
    await loadThemeStyles('glass');
    await preloadThemeStyles();
    await preloadThemeStyles();
    assert.equal(imports.get('./glass/styles'), 2);
    for (const theme of ['ide', 'brutal', 'paper']) assert.equal(imports.get(`./${theme}/styles`), 1);
});

test('glass separates toolbar and panel header frosting with top specular highlights and zero header shift', () => {
    const glassBase = readFileSync('src/themes/glass/base.css', 'utf8');
    for (const mode of ['light', 'dark']) {
        const tokenEnv = registryMod.exports.getInterfaceVariables('glass', mode);
        assert.ok(tokenEnv['--glass-panel-header'], `glass/${mode} missing --glass-panel-header`);
        assert.notEqual(tokenEnv['--glass-panel-header'], tokenEnv['--glass-chrome'], `glass/${mode} panel header must differ from chrome`);
        assert.ok(tokenEnv['--glass-chrome-highlight'], `glass/${mode} missing --glass-chrome-highlight`);
        assert.ok(tokenEnv['--glass-header-highlight'], `glass/${mode} missing --glass-header-highlight`);
        assert.equal(tokenEnv['--glass-dialog-blur'], mode === 'light' ? '14px' : '16px');
        assert.ok(tokenEnv['--glass-dialog-saturate']);
        assert.ok(tokenEnv['--glass-dialog-header']);
    }
    assert.match(glassBase, /\.tool-bar-wrapper\s*\{[^}]*var\(--glass-chrome\)[^}]*var\(--glass-chrome-highlight\)/s);
    assert.match(glassBase, /\.panel-header\s*\{[^}]*var\(--glass-panel-header\)[^}]*var\(--glass-header-highlight\)/s);
    assert.ok(glassBase.includes('saturate(var(--glass-dialog-saturate))'), 'glass/base.css dialog must apply --glass-dialog-saturate');
    assert.ok(glassBase.includes('var(--glass-dialog-header)'), 'glass/base.css dialog header must use --glass-dialog-header');
    assert.match(glassBase, /\.el-dialog__header[\s\S]*?box-shadow:\s*inset 0 -1px 0 var\(--glass-divider\)/);
    assert.doesNotMatch(glassBase, /:is\(\.el-dialog__header,\s*\.el-message-box__header\)\s*\{[^}]*border-bottom:/);
});

test('paper light separates gutter and current line colors and styles active theme card', () => {
    const tokenEnv = registryMod.exports.getInterfaceVariables('paper', 'light');
    assert.equal(tokenEnv['--json-tool-gutter-bg'], '#f6f1e5');
    assert.equal(tokenEnv['--json-tool-current-line'], '#f6efe0');
    const paperControls = readFileSync('src/themes/paper/controls.css', 'utf8');
    assert.match(paperControls, /\.appearance-style-card\[aria-pressed="true"\]\s*\{[^}]*var\(--paper-selected-bg\)/s);
});

test('ide softens resting borders while preserving hover border tokens and contrast', () => {
    const light = registryMod.exports.getInterfaceVariables('ide', 'light');
    const dark = registryMod.exports.getInterfaceVariables('ide', 'dark');
    assert.equal(light['--ide-control-border'], '#949494');
    assert.equal(light['--ide-control-border-hover'], '#767676');
    assert.equal(dark['--ide-control-border-hover'], '#949494');
    const lum = hex => {
        const channels = hex.replace('#', '').match(/../g).map(v => parseInt(v, 16) / 255)
            .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
        return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    };
    const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    assert.ok(ratio(light['--json-tool-border-strong'], '#FFFFFF') >= 3);
});

test('coordinated Monaco JSON syntax rules keep readable contrast for paper, glass, and brutal', async () => {
    const bundle = await build({
        entryPoints: ['src/components/utils/monaco/monacoThemes.ts'],
        bundle: true, platform: 'node', format: 'cjs', write: false, external: ['vue'],
    });
    const mod = { exports: {} };
    runInNewContext(bundle.outputFiles[0].text, { module: mod, exports: mod.exports });
    const defined = new Map();
    mod.exports.defineJsonToolMonacoThemes({ editor: { defineTheme: (name, data) => defined.set(name, data) } });
    const lum = hex => {
        const channels = hex.replace('#', '').slice(0, 6).match(/../g).map(v => parseInt(v, 16) / 255)
            .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
        return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    };
    const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    for (const style of ['paper', 'glass', 'brutal']) {
        for (const mode of ['light', 'dark']) {
            const theme = defined.get(`json-tool-${style}-${mode}-code`);
            assert.ok(theme?.rules?.length > 0, `${style}/${mode} must define coordinated syntax rules`);
            const bg = theme.colors['editor.background'];
            for (const rule of theme.rules) {
                assert.ok(ratio(rule.foreground, bg) >= 4.5, `${style}/${mode} token ${rule.token} contrast below 4.5`);
            }
        }
    }
});

test('paper collapse control follows secondary ramp and all non-default themes define collapse active states', () => {
    for (const mode of ['light', 'dark']) {
        const paper = registryMod.exports.getInterfaceVariables('paper', mode);
        assert.equal(paper['--paper-fold-background'], paper['--paper-secondary-background'], `paper/${mode} fold background must use secondary rest surface`);
        assert.notEqual(paper['--paper-fold-background'], paper['--paper-selected-bg'], `paper/${mode} fold background must not use selected surface`);
        assert.equal(paper['--paper-fold-hover-background'], paper['--paper-secondary-hover-background']);
        assert.equal(paper['--paper-fold-active-background'], paper['--paper-secondary-active-background']);
    }
    const activeRule = controlContract.match(/\.collapse-control\s+:is\([^\n]+:active[^\n]*\)\s*\{[^}]+\}/)?.[0] ?? '';
    assert.ok(activeRule.includes('var(--collapse-active-bg'), 'controlContract.css missing :active --collapse-active-bg');
    assert.ok(activeRule.includes('var(--collapse-active-shadow'), 'controlContract.css missing :active --collapse-active-shadow');
    for (const theme of ['ide', 'glass', 'brutal', 'paper']) {
        const controls = readFileSync(`src/themes/${theme}/controls.css`, 'utf8');
        assert.match(controls, /--collapse-active-bg:/, `${theme}/controls.css missing --collapse-active-bg`);
        assert.match(controls, /--collapse-active-shadow:/, `${theme}/controls.css missing --collapse-active-shadow`);
    }
});
