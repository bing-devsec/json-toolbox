import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { monacoPasteGuardPlugin, patchMonacoPasteGuard } from '../../scripts/vite/monaco-paste-guard.mjs';

const source = await readFile(new URL(
  '../../node_modules/monaco-editor/esm/vs/editor/browser/controller/textAreaInput.js',
  import.meta.url,
), 'utf8');

const pasteStart = 'this._register(this._textArea.onPaste((e) => {';
const focusStart = 'this._register(this._textArea.onFocus(() => {';

// Execute the installed Monaco handler, not a hand-written copy of its logic.
// Its DOM and clipboard dependencies are recorded so original/patched behavior
// can be compared without treating a synthetic event as a real browser paste.
function runPasteHandler(handlerSource, {
  clipboardData = {},
  text = '',
  metadata = null,
  storedMetadata = null,
} = {}) {
  const start = handlerSource.indexOf(pasteStart);
  const end = handlerSource.indexOf(focusStart, start);
  assert.ok(start >= 0 && end > start, 'installed Monaco paste handler can be located');
  const registration = handlerSource.slice(start, end);
  const calls = [];
  const pasteEvents = [];
  let callback;
  const context = {
    _register(value) { return value; },
    _textArea: {
      onPaste(listener) { callback = listener; },
      setIgnoreSelectionChangeTime(reason) { calls.push(['ignore-selection', reason]); },
    },
    _onPaste: {
      fire(payload) { pasteEvents.push(payload); calls.push(['paste', payload]); },
    },
  };
  const clipboardUtils = {
    getTextData(data) {
      assert.equal(data, clipboardData, 'original DataTransfer reaches Monaco helper');
      calls.push(['read-clipboard']);
      return [text, metadata];
    },
  };
  const metadataManager = {
    INSTANCE: {
      get(value) { calls.push(['read-metadata', value]); return storedMetadata; },
    },
  };
  new Function('ClipboardEventUtils', 'InMemoryClipboardMetadataManager', registration)
    .call(context, clipboardUtils, metadataManager);
  assert.equal(typeof callback, 'function');
  const event = {
    clipboardData,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; calls.push(['prevent-default']); },
  };
  callback(event);
  return { defaultPrevented: event.defaultPrevented, pasteEvents, calls };
}

test('an event without clipboard data is allowed without changing the model', () => {
  const original = runPasteHandler(source, { clipboardData: null });
  const patched = runPasteHandler(patchMonacoPasteGuard(source), { clipboardData: null });
  assert.equal(original.defaultPrevented, true, 'reproduces the original audit trigger');
  assert.equal(patched.defaultPrevented, false);
  assert.deepEqual(patched.pasteEvents, []);
  assert.deepEqual(patched.calls, original.calls.filter(([name]) => name !== 'prevent-default'));
  assert.equal(patched.calls.some(([name]) => name === 'read-clipboard'), false);
});

test('an empty DataTransfer keeps the original cancellation and no-edit behavior', () => {
  const original = runPasteHandler(source, { text: '' });
  const patched = runPasteHandler(patchMonacoPasteGuard(source), { text: '' });
  assert.deepEqual(patched, original);
  assert.equal(patched.defaultPrevented, true);
  assert.deepEqual(patched.pasteEvents, []);
  assert.equal(patched.calls.some(([name]) => name === 'read-metadata'), false);
});

test('text and explicit multicursor/whole-line metadata still use the native paste event', () => {
  const metadata = {
    version: 1,
    isFromEmptySelection: true,
    multicursorText: ['第一行', '第二行 😀'],
    mode: 'json',
  };
  const input = { text: '第一行\n第二行 😀', metadata };
  const original = runPasteHandler(source, input);
  const patched = runPasteHandler(patchMonacoPasteGuard(source), input);
  assert.deepEqual(patched, original);
  assert.equal(patched.defaultPrevented, true);
  assert.deepEqual(patched.pasteEvents, [{ text: input.text, metadata }]);
  assert.equal(patched.pasteEvents[0].metadata, metadata, 'metadata is passed through unchanged');
  assert.equal(patched.calls.some(([name]) => name === 'read-metadata'), false);
  assert.ok(
    patched.calls.findIndex(([name]) => name === 'prevent-default')
      < patched.calls.findIndex(([name]) => name === 'paste'),
    'native paste stays cancelled before the editor handles the text',
  );
});

test('plain text preserves the existing in-memory metadata fallback and one paste event', () => {
  const storedMetadata = { version: 1, isFromEmptySelection: false, mode: 'json' };
  const input = { text: '{\n  "中文": "😀"\n}\n', storedMetadata };
  const original = runPasteHandler(source, input);
  const patched = runPasteHandler(patchMonacoPasteGuard(source), input);
  assert.deepEqual(patched, original);
  assert.deepEqual(patched.pasteEvents, [{ text: input.text, metadata: storedMetadata }]);
  assert.deepEqual(
    patched.calls.filter(([name]) => name === 'read-metadata'),
    [['read-metadata', input.text]],
  );
});

test('text without any metadata still reaches the editor unchanged', () => {
  const input = { text: 'plain text', metadata: null, storedMetadata: null };
  const original = runPasteHandler(source, input);
  const patched = runPasteHandler(patchMonacoPasteGuard(source), input);
  assert.deepEqual(patched, original);
  assert.deepEqual(patched.pasteEvents, [{ text: input.text, metadata: null }]);
});

test('a changed upstream clipboard guard is rejected instead of silently skipping the patch', () => {
  const changed = source.replace('if (!e.clipboardData) {', 'if (e.clipboardData === null) {');
  assert.notEqual(changed, source);
  assert.throws(() => patchMonacoPasteGuard(changed));
});

test('ambiguous duplicate source matches are rejected', () => {
  assert.throws(() => patchMonacoPasteGuard(`${source}\n${source}`));
});

test('already patched source is rejected rather than patched a second time', () => {
  assert.throws(() => patchMonacoPasteGuard(patchMonacoPasteGuard(source)));
});


test('Vite transform only patches the Monaco textarea input module', () => {
  const plugin = monacoPasteGuardPlugin();
  assert.equal(plugin.transform(source, '/node_modules/other-editor/textAreaInput.js'), null);
  assert.equal(plugin.transform(source, '/node_modules/monaco-editor/esm/vs/editor/editor.api.js'), null);
  const result = plugin.transform(source, '/node_modules/monaco-editor/esm/vs/editor/browser/controller/textAreaInput.js');
  assert.equal(result.code, patchMonacoPasteGuard(source));
});

test('Vite transform normalizes Windows paths and strips module queries', () => {
  const plugin = monacoPasteGuardPlugin();
  const id = 'C:/app/node_modules/monaco-editor/esm/vs/editor/browser/controller/textAreaInput.js'.replaceAll('/', String.fromCharCode(92));
  assert.equal(plugin.transform(source, id + '?v=cache-key').code, patchMonacoPasteGuard(source));
});
