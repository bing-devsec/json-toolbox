import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';

const require = createRequire(import.meta.url);

async function loadCjsModule(entryPoint, mockMonaco = false) {
    const plugins = [];
    if (mockMonaco) {
        plugins.push({
            name: 'mock-monaco-runtime',
            setup(b) {
                b.onResolve({ filter: /utils\/monaco\/monacoRuntime$/ }, () => ({ path: 'mock-monaco', namespace: 'mock' }));
                b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
                    contents: 'export const monacoApi = { Range: class Range {} };',
                }));
            },
        });
    }
    const res = await build({
        entryPoints: [entryPoint],
        bundle: true,
        write: false,
        platform: 'node',
        format: 'cjs',
        external: ['jsonc-parser'],
        plugins,
    });
    const module = { exports: {} };
    runInNewContext(res.outputFiles[0].text, { module, exports: module.exports, require, console });
    return module.exports;
}

const {
    buildArrayFromTextLines,
    dedupeSimpleArray,
    extractValuesByKey,
    getJsonPathAtPosition,
    LARGE_JSON_PATH_LIMIT,
    MAX_JSON_PATH_SCAN_LIMIT,
} = await loadCjsModule('src/components/workbench/contextMenu/editorTextTransforms.ts', true);

const { useJsonEngine } = await loadCjsModule('src/composables/useJsonEngine.ts');

const contextMenuBundle = await build({
    stdin: {
        contents: `
            export { useEditorContextMenu } from './src/components/workbench/contextMenu/useEditorContextMenu';
            export * from './src/components/workbench/contextMenu/editorContextMenuHandlers';
        `,
        resolveDir: process.cwd(),
        loader: 'ts',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    plugins: [{
        name: 'audit-context-fixtures',
        setup(b) {
            b.onResolve({ filter: /(?:loadJsonToolMessageBox|overlayTarget|jsonSort|jsonDiffSort)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
            b.onResolve({ filter: /^vue$/ }, () => ({ path: 'vue', namespace: 'fixture' }));
            b.onResolve({ filter: /^js-base64$/ }, () => ({ path: 'base64', namespace: 'fixture' }));
            b.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
                contents:
                    path === 'vue'
                        ? 'export const onBeforeUnmount = fn => fixture.hooks.push(fn); export const nextTick = fn => Promise.resolve().then(fn);'
                        : path.endsWith('loadJsonToolMessageBox')
                            ? 'export const loadJsonToolMessageBox = () => fixture.loadMessageBox();'
                            : path.endsWith('overlayTarget')
                                ? 'export const getJsonToolOverlayTarget = () => undefined;'
                                : path.endsWith('jsonDiffSort')
                                    ? 'export const sortJsonArrayByCanonicalKey = (arr) => fixture.waitSort ? fixture.onSort(arr) : [...arr].reverse();'
                                    : path.endsWith('jsonSort')
                                        ? 'export const sortStringLines = text => text;'
                                        : 'export const Base64 = { encode: s => s, decode: s => s };',
            }));
        },
    }],
});

function setupMenuHarness(overrides = {}) {
    const fixture = {
        hooks: [],
        errors: [],
        warnings: [],
        successes: [],
        outputs: [],
        sentDiff: [],
        clipboard: [],
        waitSort: false,
        onSort: arr => [...arr].reverse(),
        loadMessageBox: async () => ({ prompt: async () => ({ value: '' }) }),
    };
    const module = { exports: {} };
    runInNewContext(contextMenuBundle.outputFiles[0].text, {
        module,
        exports: module.exports,
        fixture,
        console,
        AbortController,
    });

    const actions = new Map();
    const model = {
        version: 1,
        disposed: false,
        languageId: 'json',
        text: '{"a":1}',
        getVersionId() { return this.version; },
        isDisposed() { return this.disposed; },
        getLanguageId() { return this.languageId; },
        getValue() { return this.text; },
        getValueLength() { return this.text.length; },
        getOffsetAt: () => 2,
        getValueInRange: () => 'hello world',
    };
    const editor = {
        model,
        edits: [],
        selection: { isEmpty: () => false },
        position: { lineNumber: 1, column: 3 },
        addAction: action => actions.set(action.id, action),
        createContextKey: (_name, value) => ({ set: () => {}, value }),
        getSelection() { return this.selection; },
        getPosition() { return this.position; },
        getModel() { return this.model; },
        executeEdits(...args) { this.edits.push(args); },
    };
    const outputModel = { ...model };
    const outputEditor = { getModel: () => outputModel, getSelection: () => ({ isEmpty: () => true }) };
    const msgMap = {
        msgCopyFail: 'msgCopyFail',
        msgCopyPathTooLarge: 'msgCopyPathTooLarge',
        msgCopyPathUnavailable: 'msgCopyPathUnavailable',
        msgCopyPathJsonOnly: 'msgCopyPathJsonOnly',
        msgCopyPathSuccess: 'msgCopyPathSuccess',
        msgContextNoContent: 'msgContextNoContent',
        msgAffixNoChange: 'msgAffixNoChange',
        msgAffixApplied: 'msgAffixApplied',
        msgArrayDedupeSuccess: 'msgArrayDedupeSuccess',
        sortOrderAsc: 'asc',
        sortOrderDesc: 'desc',
    };
    const settingsTxt = new Proxy(msgMap, {
        get: (target, key) => {
            if (typeof key === 'string' && key in target) return target[key];
            return typeof key === 'string' && key.startsWith('msg') ? (arg => `${key}:${arg}`) : String(key);
        },
    });

    const ctx = {
        settingsTxt: { value: settingsTxt },
        getInputEditor: () => editor,
        getOutputEditor: () => outputEditor,
        sortMethod: { value: 'dictionary' },
        sortOrder: { value: 'asc' },
        affix: {
            dialogVisible: { value: false },
            prefixMode: { value: 'none' },
            suffixMode: { value: 'none' },
            prefixValue: { value: '' },
            suffixValue: { value: '' },
        },
        showMessageSuccess: msg => fixture.successes.push(msg),
        showMessageWarning: msg => fixture.warnings.push(msg),
        showMessageError: msg => fixture.errors.push(msg),
        writeProcessingResultToOutput: (text, kind) => { fixture.outputs.push({ text, kind }); return true; },
        getEditorSelectedOrFullSource: (ed) => {
            const m = ed.getModel();
            if (!m) return null;
            const sel = ed.getSelection?.();
            if (sel && !sel.isEmpty()) return { text: m.getValueInRange(sel), replaceRange: sel, isSelection: true };
            return { text: m.getValue(), replaceRange: null, isSelection: false };
        },
        transformLines: (raw, fn) => raw.split('\n').map(fn).join('\n'),
        buildArrayFromTextLines: raw => JSON.stringify(raw.split('\n')),
        preprocessJSON: input => ({ data: JSON.parse(input), escapeMap: new Map() }),
        formatJsonValueForContextAction: data => JSON.stringify(data),
        dedupeSimpleArray: (arr, escapeMap) => dedupeSimpleArray(arr, escapeMap),
        extractValuesByKey: (data, key) => extractValuesByKey(data, key),
        sendInputContentToDiff: side => fixture.sentDiff.push({ kind: 'input', side }),
        sendContentToDiff: (side, content) => fixture.sentDiff.push({ kind: 'output', side, content }),
        setInputSendToDiffContextKeys: () => {},
        getJsonPathAtPosition: () => 'root.key',
        copyToClipboard: async text => { fixture.clipboard.push(text); },
    };
    Object.assign(ctx, overrides);

    return {
        fixture,
        editor,
        model,
        outputModel,
        actions,
        ctx,
        handlers: module.exports,
        menu: module.exports.useEditorContextMenu(ctx),
    };
}

test('dedupeSimpleArray deduplicates nested objects with high-precision numbers, key order variants, and escapeMap', () => {
    const engine = useJsonEngine({
        indentSize: { value: 2 },
        arrayNewLine: { value: true },
        preserveNumberLiterals: { value: true },
        encodingMode: { value: false },
    });
    const raw = `[
        {"id": 9007199254740993, "tag": "alpha\\u002Fbeta", "arr": [1.2300, -0]},
        {"arr": [1.2300, -0], "tag": "alpha\\u002Fbeta", "id": 9007199254740993},
        {"id": 9007199254740994, "tag": "alpha/beta", "arr": [1.2300, -0]}
    ]`;
    const parsed = engine.parse(raw, { preserveNumberLiterals: true, encodingMode: false });
    const deduped = dedupeSimpleArray(parsed.data, parsed.escapeMap);
    assert.equal(deduped.length, 2);

    // Non-decoded escape sequence stays distinct from plain char when encodingMode=false
    const rawDistinct = `[{"tag": "alpha\\u002Fbeta"}, {"tag": "alpha/beta"}]`;
    const parsedDistinct = engine.parse(rawDistinct, { preserveNumberLiterals: true, encodingMode: false });
    assert.equal(dedupeSimpleArray(parsedDistinct.data, parsedDistinct.escapeMap).length, 2);
});

test('dedupeSimpleArray and extractValuesByKey handle 3,000-level deep structures iteratively without stack overflow', () => {
    let deepA = { target: 'deep-a' };
    let deepB = { target: 'deep-a' };
    let nestedExtract = { name: 'bottom' };
    for (let i = 0; i < 3000; i++) {
        deepA = { child: deepA };
        deepB = { child: deepB };
        nestedExtract = i === 1500 ? { name: 'middle', child: nestedExtract } : { child: nestedExtract };
    }
    const deduped = dedupeSimpleArray([deepA, deepB]);
    assert.equal(deduped.length, 1);

    const extracted = extractValuesByKey({ name: 'top', deep: nestedExtract }, 'name');
    assert.deepEqual([...extracted.values], ['top', 'middle', 'bottom']);
    assert.equal(extracted.skippedComplex, 0);
});

test('getJsonPathAtPosition supports streaming scan past 10MiB up to 100MiB without reading full text and runCopyJsonPath guards >100MiB / clipboard failures', async () => {
    let fullReads = 0;
    const prefix = '{"items":[{"url":"https://a.test"}';
    const totalLen15M = LARGE_JSON_PATH_LIMIT + 5 * 1024 * 1024;
    const padLen = 11 * 1024 * 1024;
    const virtualTail = ',"tail":{"nested":[{"key":"val"}]}}';
    const virtualSlice = (start, end) => {
        if (end <= 10) return '{"pad":"'.slice(start, end);
        const padEnd = 8 + padLen;
        if (start >= 8 && end <= padEnd) return 'a'.repeat(end - start);
        if (start >= padEnd + 1) return virtualTail.slice(start - (padEnd + 1), end - (padEnd + 1));
        let out = '';
        for (let i = start; i < end; i++) {
            if (i < 8) out += '{"pad":"'[i];
            else if (i < padEnd) out += 'a';
            else if (i === padEnd) out += '"';
            else out += virtualTail[i - (padEnd + 1)] ?? '';
        }
        return out;
    };

    const makeLargeModel = (totalLength, offset, sliceFn) => ({
        getLanguageId: () => 'json',
        getValueLength: () => totalLength,
        getValue: () => { fullReads++; throw new Error('must not read full large model text'); },
        getOffsetAt: () => offset,
        getPositionAt: (pos) => ({ lineNumber: 1, column: pos + 1 }),
        getValueInRange: (range) => sliceFn(range.startColumn - 1, range.endColumn - 1),
        isDisposed: () => false,
        getVersionId: () => 1,
    });

    const nearModel = makeLargeModel(totalLen15M, prefix.indexOf('url') + 1, (s, e) => prefix.slice(s, e));
    assert.equal(getJsonPathAtPosition(nearModel, { lineNumber: 1, column: 1 }), 'items[0].url');
    assert.equal(fullReads, 0);

    // Offset past 10 MiB but within 100 MiB resolves via chunked streaming stack without getValue()
    const streamTargetOffset = 8 + padLen + 1 + virtualTail.indexOf('"val"') + 1;
    const streamModel = makeLargeModel(8 + padLen + 1 + virtualTail.length, streamTargetOffset, virtualSlice);
    assert.equal(getJsonPathAtPosition(streamModel, { lineNumber: 1, column: 1 }), 'tail.nested[0].key');
    assert.equal(fullReads, 0);

    // Offset past MAX_JSON_PATH_SCAN_LIMIT (100 MiB) returns null and runCopyJsonPath warns msgCopyPathTooLarge
    const overLimitOffset = MAX_JSON_PATH_SCAN_LIMIT + 10;
    const farModel = makeLargeModel(overLimitOffset + 100, overLimitOffset, virtualSlice);
    assert.equal(getJsonPathAtPosition(farModel, { lineNumber: 1, column: 1 }), null);
    assert.equal(fullReads, 0);

    const fLarge = setupMenuHarness();
    fLarge.editor.model = farModel;
    await fLarge.handlers.runCopyJsonPath(fLarge.ctx, fLarge.editor);
    assert.deepEqual(fLarge.fixture.warnings, ['msgCopyPathTooLarge']);

    // runCopyJsonPath handles clipboard rejection cleanly
    const fClipFail = setupMenuHarness({
        copyToClipboard: async () => { throw new Error('clipboard denied'); },
    });
    await fClipFail.handlers.runCopyJsonPath(fClipFail.ctx, fClipFail.editor);
    assert.deepEqual(fClipFail.fixture.errors, ['msgCopyFail']);
});

test('buildArrayFromTextLines converts plain lines and valid JSON primitives quickly', () => {
    const out = buildArrayFromTextLines('alpha\n42\n{"ok":true}\ntrue', 2, 'empty');
    assert.equal(out, '[\n  "alpha",\n  42,\n  {"ok":true},\n  true\n]');
});

test('sendContentToDiff from output uses active selection and runUrlTransform ignores stale async completion', async () => {
    const f = setupMenuHarness();
    f.menu.registerOutputDiffTransferActions(f.editor);
    f.menu.registerEncodingActions(f.editor);

    f.actions.get('json-tool-output-send-to-diff-left').run(f.editor);
    assert.deepEqual(f.fixture.sentDiff, [{ kind: 'output', side: 'left', content: 'hello world' }]);

    const pendingUrl = f.actions.get('url-encode').run(f.editor);
    f.model.version++;
    await pendingUrl;
    assert.equal(f.editor.edits.length, 0);
});

test('batch-affix blocks empty editor upfront and runApplyBatchAffix warns cleanly when no lines change', () => {
    const fEmpty = setupMenuHarness();
    fEmpty.model.text = '   \n  ';
    fEmpty.editor.selection = { isEmpty: () => true };
    fEmpty.menu.registerProcessingActions(fEmpty.editor);
    fEmpty.actions.get('json-tool-batch-affix').run();
    assert.equal(fEmpty.ctx.affix.dialogVisible.value, false);
    assert.deepEqual(fEmpty.fixture.errors, ['msgContextNoContent']);

    const fNoop = setupMenuHarness();
    fNoop.model.text = 'foo\nbar';
    fNoop.editor.selection = { isEmpty: () => true };
    fNoop.ctx.affix.dialogVisible.value = true;
    fNoop.ctx.affix.prefixMode.value = 'remove';
    fNoop.ctx.affix.prefixValue.value = 'missing_';
    fNoop.handlers.runApplyBatchAffix(fNoop.ctx);
    assert.deepEqual(fNoop.fixture.warnings, ['msgAffixNoChange']);
    assert.deepEqual(fNoop.fixture.outputs, []);
    assert.equal(fNoop.ctx.affix.dialogVisible.value, true);
});
