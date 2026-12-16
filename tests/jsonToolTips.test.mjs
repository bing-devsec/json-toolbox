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
    const storage = config.storage ?? new Map();
    const options = {
        tipCount: config.tipCount ?? 5,
        editorsInitialized: vue.ref(config.editorsInitialized ?? true),
        isDiffMode: vue.ref(config.isDiffMode ?? false),
        isInputDragActive: vue.ref(config.isInputDragActive ?? false),
        inputHasContent: vue.ref(config.inputHasContent ?? false),
        unavailable: vue.ref(config.unavailable ?? false),
        suppressAutomaticPopup: vue.ref(config.suppressAutomaticPopup ?? false),
    };
    const module = { exports: {} };
    runInNewContext(outputFiles[0].text, {
        module,
        exports: module.exports,
        require: name => { assert.equal(name, 'vue'); return vue; },
        localStorage: {
            getItem: key => {
                if (config.storageThrows) throw new Error('storage unavailable');
                return storage.get(key) ?? null;
            },
            setItem: (key, value) => {
                if (config.storageThrows) throw new Error('storage unavailable');
                storage.set(key, value);
            },
            removeItem: key => {
                if (config.storageThrows) throw new Error('storage unavailable');
                storage.delete(key);
            },
        },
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
    return { api, options, storage, exports: module.exports, unmount };
}

test('first visit auto-opens at index 0 once editors are ready and returning visits wrap cleanly', async context => {
    const storage = new Map();
    const first = mountTips(context, { storage, editorsInitialized: false });
    assert.equal(first.api.visible.value, false);
    first.options.editorsInitialized.value = true;
    await vue.nextTick();
    assert.equal(first.api.visible.value, true);
    assert.equal(first.api.activeIndex.value, 0);
    assert.equal(storage.get('json-tool:tips-next-index:v1'), '1');
    first.unmount();

    for (let visit = 1; visit < 7; visit++) {
        const m = mountTips(context, { storage });
        await vue.nextTick();
        assert.equal(m.api.visible.value, true);
        assert.equal(m.api.activeIndex.value, visit % 5);
        assert.equal(storage.get('json-tool:tips-next-index:v1'), String((visit + 1) % 5));
        m.unmount();
    }
});

test('navigation updates active index and advances persisted next index', async context => {
    const storage = new Map();
    const m = mountTips(context, { storage });
    await vue.nextTick();
    assert.equal(m.api.activeIndex.value, 0);
    m.api.prevTip();
    assert.equal(m.api.activeIndex.value, 4);
    assert.equal(storage.get('json-tool:tips-next-index:v1'), '0');
    m.api.nextTip();
    assert.equal(m.api.activeIndex.value, 0);
    assert.equal(storage.get('json-tool:tips-next-index:v1'), '1');
    m.api.goToTip(3);
    assert.equal(m.api.activeIndex.value, 3);
    assert.equal(storage.get('json-tool:tips-next-index:v1'), '4');
});

test('suppressors block automatic popup cleanly', async context => {
    for (const blocker of ['editorsNotReady', 'isDiffMode', 'isInputDragActive', 'inputHasContent', 'unavailable', 'suppressAutomaticPopup']) {
        const storage = new Map();
        const config = { storage };
        if (blocker === 'editorsNotReady') config.editorsInitialized = false;
        else config[blocker] = true;
        const m = mountTips(context, config);
        await vue.nextTick();
        assert.equal(m.api.visible.value, false, blocker);
        m.unmount();
    }
});

test('dismiss forever suppresses future auto-opens while manual open and restore work cleanly', async context => {
    const storage = new Map();
    const first = mountTips(context, { storage });
    await vue.nextTick();
    assert.equal(first.api.visible.value, true);
    first.api.dismissTipsForever();
    assert.equal(first.api.visible.value, false);
    assert.equal(first.api.dismissed.value, true);
    assert.equal(storage.get('json-tool:tips-dismissed:v1'), '1');
    first.unmount();

    const second = mountTips(context, { storage });
    await vue.nextTick();
    assert.equal(second.api.visible.value, false);
    assert.equal(second.api.dismissed.value, true);
    second.api.openTipsManual();
    assert.equal(second.api.visible.value, true);
    assert.equal(second.api.activeIndex.value, 0);
    second.api.restoreTipsAutoShow();
    assert.equal(second.api.dismissed.value, false);
    assert.equal(storage.has('json-tool:tips-dismissed:v1'), false);
    second.unmount();

    const third = mountTips(context, { storage });
    await vue.nextTick();
    assert.equal(third.api.visible.value, true);
});

test('unavailable storage keeps tips hidden cleanly', async context => {
    const m = mountTips(context, { storageThrows: true });
    await vue.nextTick();
    assert.equal(m.api.visible.value, false);
    assert.equal(m.api.dismissed.value, true);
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
