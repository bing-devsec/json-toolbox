import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';

const runtimeBundle = await build({
    entryPoints: ['src/components/utils/monaco/monacoRuntime.ts'], bundle: true, write: false,
    platform: 'node', format: 'cjs', plugins: [{ name: 'runtime-boundary', setup(builder) {
        builder.onResolve({ filter: /monacoRuntimeImpl$/ }, () => ({ path: 'runtime', namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ loader: 'js', contents: `
            const runtime = readRuntimeFixture();
            export const monacoApi = runtime.api;
            export const createMonacoWorker = runtime.worker;
            export const optimizeLargeEditorLineMapping = runtime.optimize;
            export const clearEditorContent = runtime.clear;
        ` }));
    } }],
});

test('editor runtime loads once and publishes API and large-file helpers together', async () => {
    let loads = 0;
    const fixture = { api: { editor: {} }, worker: () => {}, optimize: () => {}, clear: () => {} };
    const module = { exports: {} };
    runInNewContext(runtimeBundle.outputFiles[0].text, { module, exports: module.exports,
        readRuntimeFixture: () => { loads++; return fixture; } });
    const api = module.exports;
    assert.equal(loads, 0, 'importing the shell boundary must not evaluate Monaco');
    assert.equal(api.monacoApi, undefined);
    const first = api.loadMonacoRuntime();
    assert.equal(api.loadMonacoRuntime(), first, 'preload and editor mount share one download');
    assert.equal(await first, fixture.api);
    assert.equal(api.monacoApi, fixture.api);
    assert.equal(api.createMonacoWorker, fixture.worker);
    assert.equal(api.optimizeLargeEditorLineMapping, fixture.optimize);
    assert.equal(api.clearEditorContent, fixture.clear);
    await api.loadMonacoRuntime();
    assert.equal(loads, 1);
});

test('late web font completion refreshes glyph widths once without blocking editor readiness', async () => {
    let completeFont;
    const pendingFont = new Promise(resolve => { completeFont = resolve; });
    let fontLoads = 0;
    let measurements = 0;
    const fixture = { api: { editor: { remeasureFonts: () => { measurements++; } } } };
    const module = { exports: {} };
    runInNewContext(runtimeBundle.outputFiles[0].text, { module, exports: module.exports,
        readRuntimeFixture: () => fixture,
        document: { fonts: { load: font => {
            assert.equal(font, '12px "JetBrains Mono"');
            fontLoads++;
            return pendingFont;
        } } },
    });
    assert.equal(await module.exports.loadMonacoRuntime(), fixture.api);
    assert.equal(measurements, 0, 'editor is ready while the font is still downloading');
    completeFont([{}]);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(measurements, 1, 'late font must invalidate Monaco fallback metrics');
    await module.exports.loadMonacoRuntime();
    assert.equal(fontLoads, 1);
    assert.equal(measurements, 1);
});

test('failed or unavailable web fonts preserve the usable system-font editor', async () => {
    for (const fonts of [undefined, { load: () => Promise.reject(new Error('font offline')) }, { load: () => Promise.resolve([]) }]) {
        let measurements = 0;
        const fixture = { api: { editor: { remeasureFonts: () => { measurements++; } } } };
        const module = { exports: {} };
        runInNewContext(runtimeBundle.outputFiles[0].text, { module, exports: module.exports,
            readRuntimeFixture: () => fixture, document: { fonts },
        });
        assert.equal(await module.exports.loadMonacoRuntime(), fixture.api);
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(measurements, 0);
    }
});

test('late extension font subset triggers one extra remeasure without duplicate counting', async () => {
    let completeLatin;
    const pendingLatin = new Promise(resolve => { completeLatin = resolve; });
    const listeners = new Map();
    let measurements = 0;
    const latinFace = { family: '"JetBrains Mono"' };
    const extFace = { family: 'JetBrains Mono' };
    const otherFace = { family: 'Other Font' };
    const fixture = { api: { editor: { remeasureFonts: () => { measurements++; } } } };
    const module = { exports: {} };
    runInNewContext(runtimeBundle.outputFiles[0].text, { module, exports: module.exports,
        readRuntimeFixture: () => fixture,
        document: { fonts: {
            load: () => pendingLatin,
            addEventListener: (event, fn) => listeners.set(event, fn),
        } },
    });
    await module.exports.loadMonacoRuntime();
    completeLatin([latinFace]);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(measurements, 1);
    const onLoadingDone = listeners.get('loadingdone');
    assert.equal(typeof onLoadingDone, 'function');
    onLoadingDone({ fontfaces: [latinFace] });
    assert.equal(measurements, 1, 'already measured FontFace must not remeasure');
    onLoadingDone({ fontfaces: [otherFace] });
    assert.equal(measurements, 1, 'unrelated fonts must not remeasure Monaco');
    onLoadingDone({ fontfaces: [extFace] });
    assert.equal(measurements, 2, 'newly loaded ext subset must remeasure Monaco once');
    onLoadingDone({ fontfaces: [extFace] });
    assert.equal(measurements, 2);
});
