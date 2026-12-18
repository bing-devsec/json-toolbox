import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';

import { importTsModule } from './helpers/importTsModule.mjs';

const {
    buildJwtDecodeResult,
    extractJwtCandidate,
    parseJwtParts,
    resolveJwtReplacementSpan,
} = await importTsModule(fileURLToPath(new URL('../src/components/utils/monaco/editorJwt.ts', import.meta.url)));

const { useJsonEngine } = await importTsModule(
    fileURLToPath(new URL('../src/components/composables/useJsonEngine.ts', import.meta.url)),
);

const toBase64Url = (value) =>
    Buffer.from(typeof value === 'string' ? value : JSON.stringify(value), 'utf8')
        .toString('base64')
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(/=+$/, '');

const makeJwt = (header, payloadJson, signature = 'sig_test_123') =>
    `${toBase64Url(header)}.${toBase64Url(payloadJson)}.${signature}`;

const contextMenuBundle = await build({
    stdin: {
        contents: `export { useEditorContextMenu } from './src/components/composables/useEditorContextMenu';`,
        resolveDir: process.cwd(),
        loader: 'ts',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    plugins: [{
        name: 'jwt-context-fixtures',
        setup(b) {
            b.onResolve({ filter: /(?:loadJsonToolMessageBox|overlayTarget|jsonSort|jsonDiffSort)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
            b.onResolve({ filter: /^vue$/ }, () => ({ path: 'vue', namespace: 'fixture' }));
            b.onResolve({ filter: /^js-base64$/ }, () => ({ path: 'base64', namespace: 'fixture' }));
            b.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
                contents: path === 'vue'
                    ? 'export const onBeforeUnmount = fn => fixture.hooks.push(fn); export const nextTick = fn => Promise.resolve().then(fn);'
                    : path.endsWith('loadJsonToolMessageBox')
                        ? 'export const loadJsonToolMessageBox = () => {};'
                        : path.endsWith('overlayTarget')
                            ? 'export const getJsonToolOverlayTarget = () => undefined;'
                            : path.endsWith('jsonDiffSort')
                                ? 'export const sortJsonArrayByCanonicalKey = arr => arr;'
                                : path.endsWith('jsonSort')
                                    ? 'export const sortStringLines = s => s;'
                                    : 'export const Base64 = {};',
            }));
        },
    }],
});

const createSelectionFromOffsets = (text, startOffset, endOffset) => {
    const offsetToPosition = (offset) => {
        const prefix = text.slice(0, offset);
        const lines = prefix.split('\n');
        return {
            lineNumber: lines.length,
            column: lines[lines.length - 1].length + 1,
        };
    };
    const start = offsetToPosition(startOffset);
    const end = offsetToPosition(endOffset);
    return {
        startLineNumber: start.lineNumber,
        startColumn: start.column,
        endLineNumber: end.lineNumber,
        endColumn: end.column,
        isEmpty: () => startOffset === endOffset,
        getStartPosition: () => start,
        getEndPosition: () => end,
    };
};

function setupJwtMenuHarness(initialText) {
    const fixture = { hooks: [], outputs: [], successes: [], errors: [] };
    const module = { exports: {} };
    runInNewContext(contextMenuBundle.outputFiles[0].text, {
        module,
        exports: module.exports,
        fixture,
        console,
        AbortController,
        TextDecoder,
        atob,
    });

    const engine = useJsonEngine({
        indentSize: { value: 2 },
        arrayNewLine: { value: true },
        preserveNumberLiterals: { value: true },
        encodingMode: { value: false },
    });

    const actions = new Map();
    const textRef = { value: initialText };
    const lines = () => textRef.value.split('\n');
    const getOffsetAt = (pos) => {
        const allLines = lines();
        let offset = 0;
        for (let i = 0; i < pos.lineNumber - 1 && i < allLines.length; i++) {
            offset += allLines[i].length + 1;
        }
        return offset + Math.max(0, pos.column - 1);
    };

    const model = {
        version: 1,
        disposed: false,
        getVersionId() { return this.version; },
        isDisposed() { return this.disposed; },
        getValue: () => textRef.value,
        getLineCount: () => lines().length,
        getLineContent: (lineNumber) => lines()[lineNumber - 1] ?? '',
        getOffsetAt,
        getValueInRange: (range) => textRef.value.slice(getOffsetAt(range.getStartPosition()), getOffsetAt(range.getEndPosition())),
    };

    const editor = {
        model,
        selection: createSelectionFromOffsets(initialText, 0, 0),
        addAction: action => actions.set(action.id, action),
        focus: () => {},
        trigger: () => {},
        getModel() { return this.model; },
        getSelection() { return this.selection; },
        getPosition() { return this.selection.getStartPosition(); },
    };

    const outputModel = { version: 1, disposed: false, getVersionId() { return this.version; }, isDisposed() { return this.disposed; } };
    const outputEditor = { getModel: () => outputModel };
    const settingsTxt = new Proxy({ ctxDecodeJwt: '解析 JWT', msgDecodeJwtSuccess: 'JWT 解析成功', msgDecodeJwtFail: '选中内容不是有效的 JWT Token' }, {
        get: (target, key) => (typeof key === 'string' && key in target ? target[key] : String(key)),
    });

    const menu = module.exports.useEditorContextMenu({
        settingsTxt: { value: settingsTxt },
        getInputEditor: () => editor,
        getOutputEditor: () => outputEditor,
        sortMethod: { value: 'dictionary' },
        sortOrder: { value: 'asc' },
        affix: {},
        showMessageSuccess: msg => fixture.successes.push(msg),
        showMessageWarning: () => {},
        showMessageError: msg => fixture.errors.push(msg),
        writeProcessingResultToOutput: (text, kind) => { fixture.outputs.push({ text, kind }); return true; },
        getEditorSelectedOrFullSource: () => null,
        transformLines: s => s,
        buildArrayFromTextLines: s => s,
        preprocessJSON: (input, opts) => engine.parse(input, opts),
        formatJsonValueForContextAction: (data, escapeMap) => engine.stringify(data, escapeMap, { arrayNewLine: true, encodingMode: false }, false),
        dedupeSimpleArray: arr => arr,
        extractValuesByKey: () => ({ values: [], skippedComplex: 0 }),
        sendInputContentToDiff: () => {},
        sendContentToDiff: () => {},
        setInputSendToDiffContextKeys: () => {},
        getJsonPathAtPosition: () => null,
        copyToClipboard: () => {},
    });

    const selectSubstring = (substring) => {
        const startOffset = textRef.value.indexOf(substring);
        assert.notEqual(startOffset, -1, `Expected substring not found: ${substring}`);
        editor.selection = createSelectionFromOffsets(textRef.value, startOffset, startOffset + substring.length);
    };

    return { menu, editor, model, actions, fixture, selectSubstring };
}

test('extractJwtCandidate and parseJwtParts validate Bearer prefix, UTF-8 claims, unsigned none JWT, and reject false positives', () => {
    const valid = makeJwt({ alg: 'HS256', typ: 'JWT' }, '{"sub":"用户_1","role":"admin"}');
    assert.equal(extractJwtCandidate(`  "Bearer ${valid}"  `), valid);
    assert.ok(parseJwtParts(`Bearer ${valid}`));

    const unsigned = makeJwt({ alg: 'none' }, '{"scope":"read"}', '');
    assert.ok(parseJwtParts(unsigned));

    assert.equal(parseJwtParts('1.2.3'), null);
    assert.equal(parseJwtParts('https://example.com/a.b.c'), null);
    assert.equal(parseJwtParts(`${toBase64Url({ foo: 1 })}.${toBase64Url({ bar: 2 })}.sig`), null);
    assert.equal(parseJwtParts(`${toBase64Url({ alg: 'HS256' })}.${toBase64Url([1, 2, 3])}.sig`), null);
});

test('buildJwtDecodeResult preserves 64-bit integer precision and generates local meta timestamps + expiration flag', () => {
    const engine = useJsonEngine({
        indentSize: { value: 2 },
        arrayNewLine: { value: true },
        preserveNumberLiterals: { value: true },
        encodingMode: { value: false },
    });
    const jwt = makeJwt(
        { alg: 'HS256', typ: 'JWT' },
        '{"uid":9007199254740993,"name":"测试用户","iat":1765500000,"exp":1765507200}',
        'sig_abc',
    );
    const active = buildJwtDecodeResult(`Bearer ${jwt}`, {
        parseJson: (text) => engine.parse(text, { preserveNumberLiterals: true, encodingMode: false }),
        nowMs: 1765503600 * 1000,
        tzOffsetMinutes: 480,
    });
    assert.ok(active);
    assert.equal(active.data.signature, 'sig_abc');
    assert.equal(active.data.meta.expired, false);
    assert.match(active.data.meta.issuedAt, /\(UTC\+08:00\)$/);
    assert.match(active.data.meta.expiresAt, /\(UTC\+08:00\)$/);

    const formatted = engine.stringify(active.data, active.escapeMap, { arrayNewLine: true, encodingMode: false }, false);
    assert.equal(formatted.includes('"uid": 9007199254740993'), true);

    const expired = buildJwtDecodeResult(jwt, { nowMs: 1765510000 * 1000, tzOffsetMinutes: 480 });
    assert.equal(expired.data.meta.expired, true);

    const noClaimsJwt = makeJwt({ alg: 'HS256', typ: 'JWT' }, '{"sub":"abc"}');
    const noMeta = buildJwtDecodeResult(noClaimsJwt);
    assert.equal('meta' in noMeta.data, false);
});

test('resolveJwtReplacementSpan expands enclosing quotes and optional Bearer prefix without disturbing raw selections', () => {
    const token = 'aaa.bbb.ccc';

    const doubleQuoted = `{"token":"${token}"}`;
    const dqStart = doubleQuoted.indexOf(token);
    assert.deepEqual(
        resolveJwtReplacementSpan(doubleQuoted, dqStart, dqStart + token.length),
        { startOffset: dqStart - 1, endOffset: dqStart + token.length + 1 },
    );

    const singleQuoted = `{'token':'${token}'}`;
    const sqStart = singleQuoted.indexOf(token);
    assert.deepEqual(
        resolveJwtReplacementSpan(singleQuoted, sqStart, sqStart + token.length),
        { startOffset: sqStart - 1, endOffset: sqStart + token.length + 1 },
    );

    const bearerDoc = `{"authorization":"Bearer ${token}"}`;
    const bearerTokStart = bearerDoc.indexOf(token);
    assert.deepEqual(
        resolveJwtReplacementSpan(bearerDoc, bearerTokStart, bearerTokStart + token.length),
        { startOffset: bearerDoc.indexOf(`"Bearer ${token}"`), endOffset: bearerTokStart + token.length + 1 },
    );

    const alreadyQuotedStart = doubleQuoted.indexOf(`"${token}"`);
    assert.deepEqual(
        resolveJwtReplacementSpan(doubleQuoted, alreadyQuotedStart, alreadyQuotedStart + token.length + 2),
        { startOffset: alreadyQuotedStart, endOffset: alreadyQuotedStart + token.length + 2 },
    );

    const rawText = `token=${token}`;
    const rawStart = rawText.indexOf(token);
    assert.deepEqual(
        resolveJwtReplacementSpan(rawText, rawStart, rawStart + token.length),
        { startOffset: rawStart, endOffset: rawStart + token.length },
    );

    const escaped = `\\"Bearer ${token}\\"`;
    const escStart = escaped.indexOf(token);
    assert.deepEqual(
        resolveJwtReplacementSpan(escaped, escStart, escStart + token.length),
        { startOffset: escStart, endOffset: escStart + token.length },
    );
});

test('registerEncodingActions and registerReadonlyClipboardActions place JWT decode inside 3_encoding with editorHasSelection', () => {
    const diffHarness = setupJwtMenuHarness('{}');
    diffHarness.menu.registerEncodingActions(diffHarness.editor);
    assert.equal(diffHarness.actions.has('jwt-decode'), false);
    assert.equal(diffHarness.actions.has('base64-encode'), true);

    const normalHarness = setupJwtMenuHarness('{}');
    normalHarness.menu.registerEncodingActions(normalHarness.editor, { includeJwtDecode: true });
    const jwtAction = normalHarness.actions.get('jwt-decode');
    assert.ok(jwtAction);
    assert.equal(jwtAction.contextMenuGroupId, '3_encoding');
    assert.equal(jwtAction.contextMenuOrder, 5);
    assert.equal(jwtAction.precondition, 'editorHasSelection');

    normalHarness.menu.registerReadonlyClipboardActions(normalHarness.editor);
    const readonlyJwtAction = normalHarness.actions.get('json-tool-readonly-decode-jwt');
    assert.ok(readonlyJwtAction);
    assert.equal(readonlyJwtAction.contextMenuGroupId, '3_encoding');
    assert.equal(readonlyJwtAction.contextMenuOrder, 1);
    assert.equal(readonlyJwtAction.precondition, 'editorHasSelection');
});

test('jwt-decode merges decoded object into full preview document, preserves siblings & int64, handles invalid tokens, and aborts stale edits', async () => {
    const authJwt = makeJwt(
        { alg: 'HS256', typ: 'JWT' },
        '{"uid":9007199254740993,"exp":1765507200}',
        'sig_auth',
    );
    const unsignedJwt = makeJwt(
        { alg: 'none', typ: 'JWT' },
        '{"service":"internal-cron","readOnly":true}',
        '',
    );
    const doc = JSON.stringify({
        traceId: 'req_jwt_demo_001',
        authorization: `Bearer ${authJwt}`,
        unsigned_token: unsignedJwt,
        note: 'not.a.jwt',
    }, null, 2);

    const h = setupJwtMenuHarness(doc);
    h.menu.registerEncodingActions(h.editor, { includeJwtDecode: true });
    const jwtAction = h.actions.get('jwt-decode');

    // Stale model edit during async handler load aborts without touching output
    h.selectSubstring(unsignedJwt);
    const pendingStale = jwtAction.run(h.editor);
    h.model.version++;
    await pendingStale;
    assert.equal(h.fixture.outputs.length, 0);

    // Selecting inner unsigned JWT replaces only unsigned_token in preview and keeps all sibling fields
    h.selectSubstring(unsignedJwt);
    await jwtAction.run(h.editor);
    assert.equal(h.fixture.outputs.length, 1);
    assert.equal(h.fixture.outputs[0].kind, 'json');
    const parsedUnsignedPreview = JSON.parse(h.fixture.outputs[0].text);
    assert.equal(parsedUnsignedPreview.traceId, 'req_jwt_demo_001');
    assert.equal(parsedUnsignedPreview.authorization, `Bearer ${authJwt}`);
    assert.equal(parsedUnsignedPreview.note, 'not.a.jwt');
    assert.deepEqual(parsedUnsignedPreview.unsigned_token, {
        header: { alg: 'none', typ: 'JWT' },
        payload: { service: 'internal-cron', readOnly: true },
        signature: '',
    });

    // Selecting only the eyJ... portion after "Bearer " strips Bearer prefix + quotes cleanly and preserves 64-bit integer
    h.selectSubstring(authJwt);
    await jwtAction.run(h.editor);
    assert.equal(h.fixture.outputs.length, 2);
    assert.equal(h.fixture.outputs[1].kind, 'json');
    assert.equal(h.fixture.outputs[1].text.includes('"uid": 9007199254740993'), true);
    const parsedAuthPreview = JSON.parse(h.fixture.outputs[1].text);
    assert.equal(parsedAuthPreview.traceId, 'req_jwt_demo_001');
    assert.equal(parsedAuthPreview.unsigned_token, unsignedJwt);
    assert.equal(parsedAuthPreview.note, 'not.a.jwt');
    assert.equal(parsedAuthPreview.authorization.header.alg, 'HS256');
    assert.equal(parsedAuthPreview.authorization.signature, 'sig_auth');
    assert.equal(typeof parsedAuthPreview.authorization.meta.expired, 'boolean');

    // Selecting non-JWT text reports error without overwriting previous preview output
    h.selectSubstring('not.a.jwt');
    await jwtAction.run(h.editor);
    assert.equal(h.fixture.outputs.length, 2);
    assert.deepEqual(h.fixture.errors, ['选中内容不是有效的 JWT Token']);
});
