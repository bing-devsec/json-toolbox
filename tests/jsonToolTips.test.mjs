import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';
import * as vue from 'vue';

const { outputFiles } = await build({
    stdin: {
        resolveDir: process.cwd(),
        loader: 'ts',
        contents: `
            export * from './src/components/composables/useJsonToolTips';
            export { getUsageTips, getTipVisualTxt, detectIsMacPlatform } from './src/components/utils/i18n/tips';
        `,
    },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    external: ['vue'],
});

const renderer = vue.createRenderer({
    createElement: type => ({ type, children: [] }),
    createText: text => ({ text }),
    createComment: text => ({ text }),
    insert: (child, parent) => { child.parent = parent; parent.children.push(child); },
    remove: child => { child.parent.children = child.parent.children.filter(item => item !== child); },
    setText: (node, text) => { node.text = text; },
    setElementText: (node, text) => { node.text = text; },
    parentNode: node => node.parent,
    nextSibling: () => null,
    patchProp: () => {},
});

function mountTips(context, config = {}) {
    const options = {
        tipCount: config.tipCount ?? 5,
    };
    const module = { exports: {} };
    runInNewContext(outputFiles[0].text, {
        module,
        exports: module.exports,
        require: name => { assert.equal(name, 'vue'); return vue; },
    });
    let api;
    const app = renderer.createApp({
        setup() {
            api = module.exports.useJsonToolTips(options);
            return () => null;
        },
    });
    app.mount({ children: [] });
    let unmounted = false;
    const unmount = () => { if (!unmounted) { unmounted = true; app.unmount(); } };
    context.after(unmount);
    return { api, options, exports: module.exports, unmount };
}

test('tips dialog starts hidden and opens manually at index 0', context => {
    const m = mountTips(context);
    assert.equal(m.api.visible.value, false);
    assert.equal(m.api.activeIndex.value, 0);
    m.api.openTipsManual();
    assert.equal(m.api.visible.value, true);
    assert.equal(m.api.activeIndex.value, 0);
    m.api.closeTips();
    assert.equal(m.api.visible.value, false);
});

test('navigation wraps modulo tipCount and normalizes invalid indices safely', context => {
    const m = mountTips(context);
    m.api.openTipsManual();
    m.api.prevTip();
    assert.equal(m.api.activeIndex.value, 4);
    m.api.nextTip();
    assert.equal(m.api.activeIndex.value, 0);
    m.api.goToTip(3);
    assert.equal(m.api.activeIndex.value, 3);
    m.api.goToTip(-2);
    assert.equal(m.api.activeIndex.value, 3);
    m.api.goToTip(Number.NaN);
    assert.equal(m.api.activeIndex.value, 0);
    m.api.goToTip(12.9);
    assert.equal(m.api.activeIndex.value, 2);
});

test('getUsageTips formats OS keys, parity, and extension-only tip copy', async context => {
    const m = mountTips(context);
    const { getUsageTips, getTipVisualTxt, detectIsMacPlatform, USAGE_TIPS_COUNT } = m.exports;
    assert.equal(USAGE_TIPS_COUNT, 5);
    assert.equal(detectIsMacPlatform({ userAgentData: { platform: 'macOS' } }), true);
    assert.equal(detectIsMacPlatform({ userAgentData: { platform: 'Windows' } }), false);
    assert.equal(detectIsMacPlatform({ platform: 'MacIntel' }), true);
    assert.equal(detectIsMacPlatform({ platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }), false);
    const expectedIds = ['tabs', 'shortcuts', 'context-menu', 'transfer', 'layout-split'];
    for (const locale of ['zh', 'en']) {
        const webMac = getUsageTips(locale, false, true);
        const webWin = getUsageTips(locale, false, false);
        const extMac = getUsageTips(locale, true, true);
        assert.equal(webMac.length, 5);
        assert.equal(webWin.length, 5);
        assert.equal(extMac.length, 5);
        assert.deepEqual(Array.from(webMac, tip => tip.id), expectedIds);
        assert.equal(webMac[1].badges[0].key, '⌘ + F');
        assert.equal(webWin[1].badges[0].key, 'Ctrl + F');
        assert.equal(webMac[1].badges[1].key, 'Ctrl + G');
        assert.equal(webMac[2].extensionExtra, undefined);
        assert.ok(typeof extMac[2].extensionExtra === 'string' && extMac[2].extensionExtra.length > 0);
        const visual = getTipVisualTxt(locale, true);
        assert.equal(visual.findShortcut, '⌘+F');
        assert.equal(getTipVisualTxt(locale, false).findShortcut, 'Ctrl+F');
        assert.equal(visual.findMatchFirst, '1/2');
        assert.equal(visual.gotoShortcut, 'Ctrl+G');
        assert.ok(visual.duplicateTab.length > 0);
        assert.ok(visual.rightClickHint.length > 0);
        assert.ok(visual.dragHint.length > 0);
        assert.ok(visual.ctxBase64Decode.length > 0);
        assert.ok(visual.ctxDecodedBadge.length > 0);
    }
});

test('workbench shell does not statically import heavy tips copy or dialog modules', () => {
    const shellFeatures = readFileSync('src/components/workbench/useWorkbenchShellFeatures.ts', 'utf8');
    assert.equal(shellFeatures.includes('utils/i18n/tips'), false);
    assert.equal(shellFeatures.includes('JsonToolTipsDialog'), false);
    assert.equal(shellFeatures.includes('JsonToolTipIllustration'), false);
});
