import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import { importTsModule } from './helpers/importTsModule.mjs';

const { buildWorkbenchEditorOptions } = await importTsModule('src/components/workbench/editorOptions.ts', {
    mockMonacoRuntime: true,
});
const context = {
    walkthrough: { active: { value: false } },
    props: { locale: 'en' },
    getOptions(
        size,
        isReadOnly = false,
        language = 'json',
        enableLargeFileFolding = false,
        lineCount = 1,
        contentLength = 0,
        isFocused = false,
        singleLineDisplay = true,
    ) {
        return buildWorkbenchEditorOptions({
            size,
            isReadOnly,
            language,
            enableLargeFileFolding,
            lineCount,
            contentLength,
            isFocused,
            singleLineDisplay,
            themeMode: 'light',
            walkthroughActive: context.walkthrough.active.value,
            settingsTxt: { inputEditorAriaLabel: 'JSON input editor', previewEditorAriaLabel: 'JSON preview editor' },
            showMinimap: true,
            stickyScroll: true,
            fontSize: 12,
            thresholds: {
                foldingMaximumRegions: 5000,
                largeEditorLineThreshold: 10000,
                largeEditorCharThreshold: 1000000,
            },
        });
    },
};
test('normal input remains editable and preview uses native readonly across language, locale and size', () => {
    for (const locale of ['en', 'zh']) for (const language of ['json', 'yaml', 'xml', 'plaintext', 'typescript']) {
        context.props.locale = locale;
        for (const large of [false, true]) for (const readOnly of [false, true]) {
            const options = context.getOptions(2, readOnly, language, true, large ? 1000000 : 1, large ? 50000000 : 20);
            assert.equal(options.readOnly, readOnly);
            assert.equal(options.domReadOnly, readOnly);
            assert.equal(options.contextmenu, true);
            assert.equal(options.folding, true);
            assert.equal(options.formatOnPaste, false);
        }
    }
});
test('installed Monaco native readonly requires both flags and does not disable the textarea', () => {
    const native = fs.readFileSync('node_modules/monaco-editor/esm/vs/editor/browser/controller/textAreaHandler.js', 'utf8');
    const body = native.slice(native.indexOf('    _ensureReadOnlyAttribute() {'), native.indexOf('    prepareRender(ctx) {'));
    const object = vm.runInNewContext('({' + body + '})', { IME: { enabled: true } });
    for (const readOnly of [false, true]) for (const domReadOnly of [false, true]) {
        const attrs = new Map();
        object._context = { configuration: { options: { get: key => key === 34 ? domReadOnly : readOnly } } };
        object.textArea = { setAttribute: (key, value) => attrs.set(key, value), removeAttribute: key => attrs.delete(key) };
        object._ensureReadOnlyAttribute();
        assert.equal(attrs.has('readonly'), readOnly && domReadOnly);
        assert.equal(attrs.has('disabled'), false);
    }
});


test('walkthrough locks both input flags temporarily and normal editor behavior returns afterward', () => {
    try {
        context.walkthrough.active.value = true;
        for (const locale of ['en', 'zh']) for (const language of ['json', 'yaml', 'xml', 'plaintext', 'typescript']) {
            context.props.locale = locale;
            for (const readOnly of [false, true]) {
                const options = context.getOptions(2, readOnly, language);
                assert.equal(options.readOnly, true);
                assert.equal(options.domReadOnly, true);
                assert.equal(options.contextmenu, true, 'the demo still exposes the real context menu');
            }
        }
    } finally {
        context.walkthrough.active.value = false;
    }
    assert.equal(context.getOptions(2, false).readOnly, false);
    assert.equal(context.getOptions(2, false).domReadOnly, false);
    assert.equal(context.getOptions(2, true).readOnly, true);
    assert.equal(context.getOptions(2, true).domReadOnly, true);
});
