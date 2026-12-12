import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';

import { createJsonLanguageActivation } from '../src/components/utils/monaco/jsonLanguageActivation.ts';

function event() {
    const listeners = new Set();
    return {
        listeners,
        subscribe(listener) { listeners.add(listener); return { dispose: () => listeners.delete(listener) }; },
        fire(value) { for (const listener of [...listeners]) listener(value); },
    };
}

function harness(initial = []) {
    const created = event(), removed = event(), languageChanged = event();
    const models = new Set(initial);
    const configurations = [];
    const editor = {
        getModels: () => [...models],
        onDidCreateModel: created.subscribe,
        onWillDisposeModel: removed.subscribe,
        onDidChangeModelLanguage: languageChanged.subscribe,
    };
    return {
        editor, configurations, created, removed, languageChanged,
        configure: value => configurations.push(value),
        add(model) { models.add(model); created.fire(model); },
        remove(model) { removed.fire(model); models.delete(model); },
        changeLanguage(model, language) { model.language = language; languageChanged.fire({ model }); },
        listenerCount: () => created.listeners.size + removed.listeners.size + languageChanged.listeners.size,
    };
}

function model(length = 0, language = 'json') {
    const changed = event();
    return {
        length, language, changed,
        getLanguageId() { return this.language; },
        getValueLength() { return this.length; },
        getValue() { throw new Error('Activation must never copy or parse editor text'); },
        onDidChangeContent: changed.subscribe,
        edit(length) { this.length = length; changed.fire(); },
    };
}

test('blank editors keep tokens and explicit completion without automatic Worker consumers', () => {
    const h = harness(), activation = createJsonLanguageActivation(h.editor, h.configure, true);
    const input = model(), output = model();
    h.add(input); h.add(output);
    activation.setDiagnosticsEnabled(false);
    activation.setDiagnosticsEnabled(true);
    assert.equal(h.configurations.length, 1, 'unchanged inactive configuration must not restart providers');
    const blank = h.configurations[0];
    for (const feature of ['tokens', 'completionItems', 'hovers', 'selectionRanges']) assert.equal(blank[feature], true);
    for (const feature of ['diagnostics', 'foldingRanges', 'colors', 'documentSymbols', 'documentFormattingEdits', 'documentRangeFormattingEdits']) assert.equal(blank[feature], false);
    activation.dispose();
    assert.equal(h.listenerCount(), 0);
    assert.equal(input.changed.listeners.size + output.changed.listeners.size, 0);
});

test('first JSON edit enables automatic services once and removes all startup listeners', () => {
    const input = model(), output = model(), h = harness([input, output]);
    const activation = createJsonLanguageActivation(h.editor, h.configure, true);
    input.edit(1);
    assert.equal(h.configurations.length, 2);
    for (const feature of ['tokens', 'diagnostics', 'foldingRanges', 'colors', 'documentSymbols']) assert.equal(h.configurations[1][feature], true);
    assert.equal(h.listenerCount(), 0);
    assert.equal(input.changed.listeners.size + output.changed.listeners.size, 0);
    input.edit(100_000_000); input.edit(0); h.add(model(10));
    assert.equal(h.configurations.length, 2, 'later edits and clearing must not restart providers');
    activation.setDiagnosticsEnabled(false);
    assert.equal(h.configurations.at(-1).diagnostics, false);
    assert.equal(h.configurations.at(-1).foldingRanges, true);
    activation.setDiagnosticsEnabled(false);
    assert.equal(h.configurations.length, 3);
    activation.dispose();
});

test('nonempty Diff, restored and programmatically created JSON models activate immediately', () => {
    for (const existing of [false, true]) {
        const content = model(123), h = harness(existing ? [content] : []);
        const activation = createJsonLanguageActivation(h.editor, h.configure, false);
        if (!existing) h.add(content);
        assert.equal(h.configurations.at(-1).diagnostics, false);
        assert.equal(h.configurations.at(-1).foldingRanges, true);
        assert.equal(h.listenerCount(), 0);
        assert.equal(content.changed.listeners.size, 0);
        activation.setDiagnosticsEnabled(true);
        assert.equal(h.configurations.at(-1).diagnostics, true);
        activation.dispose();
    }
});

test('non-JSON content stays inactive until its language changes to JSON', () => {
    const text = model(500, 'yaml'), h = harness([text]);
    const activation = createJsonLanguageActivation(h.editor, h.configure, true);
    text.edit(600);
    assert.equal(h.configurations.length, 1);
    h.changeLanguage(text, 'json');
    assert.equal(h.configurations.at(-1).diagnostics, true);
    assert.equal(h.listenerCount(), 0);
    activation.dispose();
});

test('disposing empty models or the page releases listeners and prevents stale activation', () => {
    const input = model(), h = harness([input]);
    const activation = createJsonLanguageActivation(h.editor, h.configure, true);
    h.remove(input);
    assert.equal(input.changed.listeners.size, 0);
    input.edit(50);
    assert.equal(h.configurations.length, 1);
    const replacement = model(); h.add(replacement);
    const staleListener = [...replacement.changed.listeners][0];
    activation.dispose();
    replacement.edit(50); staleListener(); activation.setDiagnosticsEnabled(false);
    assert.equal(h.configurations.length, 1);
    assert.equal(h.listenerCount(), 0);
    assert.equal(replacement.changed.listeners.size, 0);
});

test('useMonacoLanguageRegistry syncs initial diagnostics ref false during initializeMonacoEnvironment', async () => {
    const modeConfigs = [];
    const built = await build({
        stdin: {
            contents: `export { useMonacoLanguageRegistry } from './src/components/composables/useMonacoLanguageRegistry';`,
            resolveDir: process.cwd(),
            loader: 'ts',
        },
        bundle: true,
        write: false,
        format: 'cjs',
        platform: 'node',
        plugins: [{
            name: 'mock-monaco-registry-deps',
            setup(pluginBuild) {
                pluginBuild.onResolve({ filter: /^vue$/ }, () => ({ path: 'vue', namespace: 'mock' }));
                pluginBuild.onResolve({ filter: /monacoRuntime$/ }, () => ({ path: 'monacoRuntime', namespace: 'mock' }));
                pluginBuild.onResolve({ filter: /monacoThemes$/ }, () => ({ path: 'monacoThemes', namespace: 'mock' }));
                pluginBuild.onResolve({ filter: /^monaco-editor\// }, args => ({ path: args.path, external: true }));
                pluginBuild.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({
                    loader: 'js',
                    contents: path === 'vue'
                        ? 'export const onBeforeUnmount = () => {};'
                        : path === 'monacoRuntime'
                            ? `export const monacoApi = {
                                editor: {
                                    getModels: () => [{ getLanguageId: () => 'json', getValueLength: () => 5 }],
                                    onDidCreateModel: () => ({ dispose() {} }),
                                    onDidChangeModelLanguage: () => ({ dispose() {} }),
                                    onWillDisposeModel: () => ({ dispose() {} }),
                                    setTheme: () => {},
                                },
                                languages: {
                                    json: { jsonDefaults: { setModeConfiguration: cfg => globalThis.__modeConfigs.push(cfg) } },
                                },
                            };
                            export const createMonacoWorker = () => ({});`
                            : 'export const defineJsonToolMonacoThemes = () => {}; export const getJsonToolThemeForLanguage = () => "light";',
                }));
            },
        }],
    });
    const module = { exports: {} };
    runInNewContext(built.outputFiles[0].text, {
        module,
        exports: module.exports,
        window: {},
        __modeConfigs: modeConfigs,
    });
    const registry = module.exports.useMonacoLanguageRegistry({ value: 'light' }, { value: false });
    registry.initializeMonacoEnvironment();
    assert.equal(modeConfigs.at(-1).diagnostics, false);
    assert.equal(modeConfigs.at(-1).foldingRanges, true);
});
