import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';

const bundle = await build({
    entryPoints: ['src/components/utils/loadJsonToolWorkbench.ts'], bundle: true, write: false,
    platform: 'node', format: 'cjs', plugins: [{ name: 'module-boundaries', setup(builder) {
        builder.onResolve({ filter: /JsonToolWorkbench\.vue$/ }, () => ({ path: 'workbench', namespace: 'fixture' }));
        builder.onResolve({ filter: /themes\/styles$/ }, () => ({ path: 'theme', namespace: 'fixture' }));
        builder.onResolve({ filter: /i18n\/workbenchRuntime$/ }, () => ({ path: 'i18n', namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'js', contents: args.path === 'workbench'
            ? 'recordModuleLoad(); export default { kind: "editor" };'
            : args.path === 'theme'
                ? 'export const loadThemeStyles = style => waitForStyles(style);'
                : 'export const loadWorkbenchTxt = locale => waitForTxt(locale);' }));
    } }],
});
function runtime(style, storedLocale = null, options = {}) {
    let imports = 0, resolve; const requested = [], requestedLocales = [];
    const styles = new Promise(done => { resolve = done; });
    const module = { exports: {} };
    const { browserLanguage = 'zh-CN', uiLanguage } = options;
    runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports,
        document: { body: { dataset: { interfaceStyle: style } } },
        localStorage: { getItem: () => storedLocale },
        navigator: browserLanguage === undefined ? undefined : { language: browserLanguage },
        chrome: uiLanguage === undefined ? undefined : { i18n: { getUILanguage: () => uiLanguage } },
        recordModuleLoad: () => imports++,
        waitForStyles: id => { requested.push(id); return styles; },
        waitForTxt: loc => { requestedLocales.push(loc); return Promise.resolve({}); },
    });
    return { api: module.exports, requested, requestedLocales, resolve, get imports() { return imports; } };
}
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

test('concurrent workbench requests share the editor and wait for its saved theme and locale copy', async () => {
    const run = runtime('glass', 'en');
    const first = run.api.loadJsonToolWorkbench();
    const second = run.api.loadJsonToolWorkbench();
    assert.equal(first, second);
    await flush(); assert.deepEqual(run.requested, ['glass']);
    assert.deepEqual(run.requestedLocales, ['en']);
    let ready = false; void first.then(() => { ready = true; });
    await Promise.resolve(); assert.equal(ready, false, 'editor must wait for its theme');
    run.resolve(); const editor = await first;
    assert.equal(await second, editor); assert.equal(run.imports, 1);
    assert.equal(await run.api.loadJsonToolWorkbench(), editor);
});

test('a cold workbench waits for the saved theme and loads only the requested locale copy', async () => {
    const run = runtime('paper'); const mounted = run.api.loadJsonToolWorkbench();
    await flush(); assert.deepEqual(run.requested, ['paper']);
    assert.deepEqual(run.requestedLocales, ['zh']);
    run.resolve(); assert.equal((await mounted).kind, 'editor'); assert.equal(run.imports, 1);
    assert.equal((await run.api.loadJsonToolWorkbench('en')).kind, 'editor');
    assert.deepEqual(run.requestedLocales, ['zh', 'en']);
    assert.equal(run.imports, 1);
});

test('cold workbench detects browser UI language when no user locale preference is stored', async () => {
    const enUi = runtime('default', null, { uiLanguage: 'en-US', browserLanguage: 'zh-CN' });
    void enUi.api.loadJsonToolWorkbench();
    await flush();
    assert.deepEqual(enUi.requestedLocales, ['en']);

    const jaNav = runtime('default', null, { browserLanguage: 'ja' });
    void jaNav.api.loadJsonToolWorkbench();
    await flush();
    assert.deepEqual(jaNav.requestedLocales, ['en']);

    const zhTw = runtime('default', null, { uiLanguage: 'zh-TW', browserLanguage: 'en-US' });
    void zhTw.api.loadJsonToolWorkbench();
    await flush();
    assert.deepEqual(zhTw.requestedLocales, ['zh']);

    const savedZhOnEn = runtime('default', 'zh', { uiLanguage: 'en-US', browserLanguage: 'en-US' });
    void savedZhOnEn.api.loadJsonToolWorkbench();
    await flush();
    assert.deepEqual(savedZhOnEn.requestedLocales, ['zh']);

    const savedEnOnZh = runtime('default', 'en', { uiLanguage: 'zh-CN', browserLanguage: 'zh-CN' });
    void savedEnOnZh.api.loadJsonToolWorkbench();
    await flush();
    assert.deepEqual(savedEnOnZh.requestedLocales, ['en']);
});
