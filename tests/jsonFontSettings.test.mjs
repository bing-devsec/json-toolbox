import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';
import * as vue from 'vue';

const bundle = await build({
    stdin: { contents: `
        export { useToolSettings } from './src/components/composables/useToolSettings';
        export { useJsonToolSettingsDialog } from './src/components/composables/useJsonToolSettingsDialog';`, resolveDir: process.cwd() },
    bundle: true, platform: 'node', format: 'cjs', write: false, external: ['vue'],
});
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';

function fixture(initial, userAgent = MAC, blocked = false) {
    let stored = initial === undefined ? null : typeof initial === 'string' ? initial : JSON.stringify(initial);
    let writes = 0;
    const module = { exports: {} };
    const localStorage = {
        getItem(key) { assert.equal(key, 'json-tool-settings'); if (blocked) throw new Error('blocked'); return stored; },
        setItem(key, value) { assert.equal(key, 'json-tool-settings'); if (blocked) throw new Error('blocked'); stored = value; writes++; },
    };
    runInNewContext(bundle.outputFiles[0].text, {
        module, exports: module.exports, window: {}, navigator: { userAgent, maxTouchPoints: 0 }, localStorage,
        require(name) { assert.equal(name, 'vue'); return vue; },
    });
    const scope = vue.effectScope();
    const settings = scope.run(() => module.exports.useToolSettings());
    return { settings, api: module.exports, scope, saved: () => stored && JSON.parse(stored), writes: () => writes };
}

async function withFixture(initial, userAgent, run) {
    const f = fixture(initial, userAgent);
    try { await run(f); } finally { f.scope.stop(); }
}

test('fresh settings use the same fixed manual default on every platform and do not write during initialization', async () => {
    for (const platform of [MAC, WINDOWS, '']) {
        await withFixture(undefined, platform, async f => {
            assert.equal(f.settings.fontSize.value, 12);
            f.settings.saveSettings();
            await vue.nextTick();
            assert.equal(f.writes(), 0);
            f.settings.markInitialized();
            f.settings.saveSettings();
            assert.equal(f.saved().fontSize, 12);
            assert.equal(Object.hasOwn(f.saved(), 'fontSizePreference'), false);
        });
    }
});

test('changing another preference preserves saved font sizes and unrelated options', async () => {
    for (const platform of [MAC, WINDOWS]) for (const size of [12, 13, 14]) {
        await withFixture({ fontSize: size, indentSize: 4, repairOnFormat: true, buttonVisibility: { sort: false } }, platform, async f => {
            assert.equal(f.settings.fontSize.value, size);
            f.settings.markInitialized();
            f.settings.themeMode.value = 'dark';
            await vue.nextTick();
            const saved = f.saved();
            assert.equal(saved.fontSize, size);
            assert.equal(saved.indentSize, 4);
            assert.equal(saved.repairOnFormat, true);
            assert.equal(saved.buttonVisibility.sort, false);
            assert.equal(saved.buttonVisibility.compress, true);
        });
    }
});

test('obsolete preference records retain their last numeric size and are discarded when settings are saved', async () => {
    // The removed version stored this extra key alongside its actual numeric size.
    for (const platform of [MAC, WINDOWS]) for (const fontSize of [13, 14]) {
        for (const obsoletePreference of ['auto', 12]) {
            await withFixture({ fontSizePreference: obsoletePreference, fontSize }, platform, async f => {
                assert.equal(f.settings.fontSize.value, fontSize);
                assert.equal(Object.hasOwn(f.settings, 'fontSizePreference'), false);
                f.settings.markInitialized();
                f.settings.saveSettings();
                assert.equal(f.saved().fontSize, fontSize);
                assert.equal(Object.hasOwn(f.saved(), 'fontSizePreference'), false);
            });
        }
    }
});

test('manual size changes persist and reload without consulting the platform', async () => {
    await withFixture({ fontSize: 12 }, MAC, async f => {
        f.settings.markInitialized();
        for (const size of [13, 14, 12]) {
            f.settings.fontSize.value = size;
            await vue.nextTick();
            assert.equal(f.saved().fontSize, size);
            await withFixture(f.saved(), WINDOWS, async reloaded => assert.equal(reloaded.settings.fontSize.value, size));
        }
        assert.equal(f.writes(), 3);
    });
});

test('damaged font settings use the fixed fallback rather than an obsolete preference', async () => {
    for (const value of ['{broken', 'null', '[]', '"text"', { fontSize: '14' }, { fontSize: null, fontSizePreference: 13 }, { fontSize: 15 }]) {
        for (const platform of [MAC, WINDOWS]) {
            await withFixture(value, platform, async f => assert.equal(f.settings.fontSize.value, 12));
        }
    }
});

test('unavailable browser storage does not prevent changing the manual font size', async () => {
    const f = fixture(undefined, MAC, true);
    try {
        assert.equal(f.settings.fontSize.value, 12);
        f.settings.markInitialized();
        f.settings.fontSize.value = 14;
        await vue.nextTick();
        assert.equal(f.settings.fontSize.value, 14);
        assert.doesNotThrow(() => f.settings.saveSettings());
    } finally { f.scope.stop(); }
});

test('manual size changes update both normal editors, Diff options and layout with matching line height', async () => {
    await withFixture(undefined, MAC, async f => {
        const normal = [[], []], diff = [], layout = { normal: 0, diff: 0, recompute: 0 };
        const settings = f.settings;
        const dialog = f.scope.run(() => f.api.useJsonToolSettingsDialog({
            wordWrap: settings.wordWrap, fontSize: settings.fontSize, indentSize: settings.indentSize,
            arrayNewLine: settings.arrayNewLine, showMinimap: settings.showMinimap, stickyScroll: settings.stickyScroll,
            enableDiagnostics: settings.enableDiagnostics, buttonVisibility: settings.buttonVisibility,
            selectedLevel: vue.ref(0), isDiffMode: vue.ref(false),
            getInputEditor: () => ({ updateOptions: value => normal[0].push(value), getValue: () => '' }),
            getOutputEditor: () => ({ updateOptions: value => normal[1].push(value) }),
            updateDiffEditorOptions: value => diff.push(value),
            updateEditorLayout: () => layout.normal++, scheduleDiffEditorLayout: () => layout.diff++,
            scheduleDiffRecompute: () => layout.recompute++, configureJsonSchemaSupport() {},
            refreshInputEditorErrors() {}, checkToolBarScroll() {},
        }));
        for (const [fontSize, lineHeight] of [[14, 20], [12, 16], [13, 18]]) {
            settings.fontSize.value = fontSize;
            dialog.updateFontSize(); await vue.nextTick();
            for (const options of [normal[0].at(-1), normal[1].at(-1), diff.at(-1)]) {
                assert.equal(options.fontSize, fontSize);
                assert.equal(options.lineHeight, lineHeight);
                assert.equal(options.fontWeight, 'normal');
                assert.equal(options.fontLigatures, false);
            }
        }
        assert.deepEqual(layout, { normal: 3, diff: 3, recompute: 3 });
    });
});

test('local extension settings keep supported fields and discard website-only or obsolete preferences', async () => {
    for (const interfaceStyle of [undefined, 'paper', 'ide', 'glass', 'brutal', 'default', 'retro', 'unknown']) {
        await withFixture({ interfaceStyle, themeMode: 'dark', defaultFullscreen: true, isFullscreen: true, fontSize: 14, fontSizePreference: 'auto',
            buttonVisibility: { sort: false, archive: false, fetchJson: true, share: true, fullscreen: true, compress: 'false' } }, MAC, async f => {
            assert.equal(f.settings.interfaceStyle.value, interfaceStyle && interfaceStyle !== 'unknown' && interfaceStyle !== 'retro' ? interfaceStyle : 'default');
            assert.equal(f.settings.fontSize.value, 14);
            assert.equal(f.settings.buttonVisibility.value.sort, false);
            assert.equal(f.settings.buttonVisibility.value.compress, true);
            for (const key of ['archive', 'share', 'fetchJson', 'fullscreen']) assert.equal(Object.hasOwn(f.settings.buttonVisibility.value, key), false);
            f.settings.markInitialized();
            f.settings.interfaceStyle.value = 'glass';
            await vue.nextTick();
            f.settings.saveSettings();
            const saved = f.saved();
            assert.equal(saved.interfaceStyle, 'glass');
            assert.equal(saved.themeMode, 'dark');
            for (const key of ['fontSizePreference', 'defaultFullscreen', 'isFullscreen']) assert.equal(Object.hasOwn(saved, key), false);
            for (const key of ['archive', 'share', 'fetchJson', 'fullscreen']) assert.equal(Object.hasOwn(saved.buttonVisibility, key), false);
        });
    }
});

test('malformed saved button maps and corrupted settings fall back safely to supported local defaults', async () => {
    for (const buttonVisibility of [null, [], ['sort'], 'text', 14, true]) {
        await withFixture({ fontSize: 13, buttonVisibility }, MAC, async f => {
            assert.equal(f.settings.fontSize.value, 13);
            assert.equal(f.settings.buttonVisibility.value.sort, true);
            assert.equal(f.settings.buttonVisibility.value.compress, true);
            assert.equal(Object.hasOwn(f.settings.buttonVisibility.value, '0'), false);
        });
    }
    await withFixture({
        indentSize: -1,
        sortMethod: 'unknown',
        sortOrder: 'random',
        arrayNewLine: 'false',
        encodingMode: 1,
        repairOnFormat: 'yes',
        wordWrap: 'no',
        stickyScroll: 0,
        enableDiagnostics: 'true',
        diffSortArrays: 'yes',
        defaultFullscreen: 'true',
        buttonVisibility: { compress: 'false', diff: false, share: 123 },
    }, MAC, async f => {
        assert.equal(f.settings.indentSize.value, 4);
        assert.equal(f.settings.sortMethod.value, 'dictionary');
        assert.equal(f.settings.sortOrder.value, 'asc');
        assert.equal(f.settings.arrayNewLine.value, true);
        assert.equal(f.settings.encodingMode.value, false);
        assert.equal(f.settings.repairOnFormat.value, false);
        assert.equal(f.settings.wordWrap.value, true);
        assert.equal(f.settings.stickyScroll.value, false);
        assert.equal(f.settings.enableDiagnostics.value, true);
        assert.equal(f.settings.diffSortArrays.value, false);
        assert.equal(f.settings.buttonVisibility.value.compress, true);
        assert.equal(f.settings.buttonVisibility.value.diff, false);
        assert.equal(Object.hasOwn(f.settings.buttonVisibility.value, 'share'), false);
        f.settings.markInitialized();
        f.settings.saveSettings();
        const saved = f.saved();
        assert.equal(saved.indentSize, 4);
        assert.equal(saved.arrayNewLine, true);
        assert.equal(saved.encodingMode, false);
        assert.equal(saved.buttonVisibility.compress, true);
        assert.equal(Object.hasOwn(saved, 'defaultFullscreen'), false);
    });
    for (const invalidIndent of [0, 16, 1.5, '4', null]) {
        await withFixture({ indentSize: invalidIndent }, MAC, async f => {
            assert.equal(f.settings.indentSize.value, 4);
        });
    }
});

test('stickyScroll and enableDiagnostics persist immediately on first tick without stale preferred race', async () => {
    await withFixture(undefined, MAC, async f => {
        f.settings.markInitialized();
        const dialog = f.scope.run(() => f.api.useJsonToolSettingsDialog({
            wordWrap: f.settings.wordWrap, fontSize: f.settings.fontSize, indentSize: f.settings.indentSize,
            arrayNewLine: f.settings.arrayNewLine, showMinimap: f.settings.showMinimap, stickyScroll: f.settings.stickyScroll,
            enableDiagnostics: f.settings.enableDiagnostics, buttonVisibility: f.settings.buttonVisibility,
            selectedLevel: vue.ref(0), isDiffMode: vue.ref(false),
            getInputEditor: () => null, getOutputEditor: () => null,
            updateDiffEditorOptions() {}, updateEditorLayout() {}, scheduleDiffEditorLayout() {},
            scheduleDiffRecompute() {}, configureJsonSchemaSupport() {}, refreshInputEditorErrors() {}, checkToolBarScroll() {},
        }));
        assert.ok(dialog);
        for (const sticky of [true, false, true]) {
            f.settings.stickyScroll.value = sticky;
            await vue.nextTick();
            assert.equal(f.saved().stickyScroll, sticky);
        }
        for (const diag of [false, true, false]) {
            f.settings.enableDiagnostics.value = diag;
            await vue.nextTick();
            assert.equal(f.saved().enableDiagnostics, diag);
        }
        await withFixture(f.saved(), WINDOWS, async reloaded => {
            assert.equal(reloaded.settings.stickyScroll.value, true);
            assert.equal(reloaded.settings.enableDiagnostics.value, false);
        });
    });
});

test('minimap/stickyScroll respect isLargeEditor and settings watchers drive fontSize, wordWrap, indentSize cleanly', async () => {
    await withFixture(undefined, MAC, async f => {
        const inputUpdates = [], outputUpdates = [], diffUpdates = [];
        let largeInput = false, emptyIndentSyncs = 0;
        const inputEditor = { updateOptions: value => inputUpdates.push(value), getValue: () => '' };
        const outputEditor = { updateOptions: value => outputUpdates.push(value) };
        const settings = f.settings;
        f.scope.run(() => f.api.useJsonToolSettingsDialog({
            wordWrap: settings.wordWrap, fontSize: settings.fontSize, indentSize: settings.indentSize,
            arrayNewLine: settings.arrayNewLine, showMinimap: settings.showMinimap, stickyScroll: settings.stickyScroll,
            enableDiagnostics: settings.enableDiagnostics, buttonVisibility: settings.buttonVisibility,
            selectedLevel: vue.ref(0), isDiffMode: vue.ref(false),
            getInputEditor: () => inputEditor, getOutputEditor: () => outputEditor,
            isLargeEditor: editor => editor === inputEditor && largeInput,
            syncEmptyEditorsIndentSize: () => emptyIndentSyncs++,
            updateDiffEditorOptions: value => diffUpdates.push(value),
            updateEditorLayout() {}, scheduleDiffEditorLayout() {}, scheduleDiffRecompute() {},
            configureJsonSchemaSupport() {}, refreshInputEditorErrors() {}, checkToolBarScroll() {},
        }));
        largeInput = true;
        settings.showMinimap.value = true;
        settings.stickyScroll.value = true;
        await vue.nextTick();
        assert.equal(inputUpdates.at(-2).minimap.enabled, false);
        assert.equal(outputUpdates.at(-2).minimap.enabled, true);
        assert.equal(inputUpdates.at(-1).stickyScroll.enabled, false);
        assert.equal(outputUpdates.at(-1).stickyScroll.enabled, true);
        assert.equal(diffUpdates.length, 0, 'Diff mode never receives minimap updates');

        settings.fontSize.value = 14;
        settings.wordWrap.value = false;
        settings.indentSize.value = 2;
        await vue.nextTick();
        assert.equal(inputUpdates.some(u => u.fontSize === 14 && u.lineHeight === 20), true);
        assert.equal(diffUpdates.some(u => u.fontSize === 14 && u.lineHeight === 20), true);
        assert.equal(inputUpdates.some(u => u.wordWrap === 'on' && u.stopRenderingLineAfter === -1), true);
        assert.equal(diffUpdates.some(u => u.wordWrap === 'on' && u.stopRenderingLineAfter === -1), true);
        assert.equal(emptyIndentSyncs, 1);
    });
});
