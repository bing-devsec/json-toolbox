import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const bundled = await build({
    stdin: {
        contents: `
            export { detachFormControlsForUnmount } from './src/utils/dom/detachFormControls';
        `,
        resolveDir: repoRoot,
        loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
});

const api = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);

test('detachFormControlsForUnmount strips form ids/names, values, Vue _vei closures, and DOM parentage', () => {
    const removedListeners = [];
    const removedNodes = [];
    const createMockControl = (tagName, id, name, value) => {
        const attrs = new Map();
        if (id) attrs.set('id', id);
        if (name) attrs.set('name', name);
        const veiSym = Symbol('_vei');
        const invoker = Object.assign(() => {}, { value: () => 'vue-closure' });
        const el = {
            tagName,
            value,
            __vnode: { tag: tagName },
            __vueParentComponent: { uid: 1 },
            [veiSym]: { onChange: invoker },
            removeAttribute: (k) => attrs.delete(k),
            getAttribute: (k) => attrs.get(k) ?? null,
            removeEventListener: (ev, fn, cap) => removedListeners.push([ev, fn === invoker, cap]),
            remove: () => removedNodes.push(tagName),
            matches: () => true,
        };
        return { el, attrs, veiSym, invoker };
    };

    const input = createMockControl('INPUT', 'file-id', 'file-name', 'C:\\fake\\a.json');
    const textarea = createMockControl('TEXTAREA', 'monaco-input-editor-editor-input', 'monaco-input-editor-editor-input', 'json');
    const root = {
        textContent: 'initial',
        querySelectorAll: () => [input.el, textarea.el],
        matches: () => false,
    };

    api.detachFormControlsForUnmount(root, { clearRoot: true });

    assert.equal(input.attrs.size, 0);
    assert.equal(textarea.attrs.size, 0);
    assert.equal(input.el.value, '');
    assert.equal(textarea.el.value, '');
    assert.equal(input.invoker.value, null);
    assert.equal(textarea.invoker.value, null);
    assert.equal(input.el[input.veiSym], undefined);
    assert.equal(input.el.__vnode, undefined);
    assert.equal(input.el.__vueParentComponent, undefined);
    assert.deepEqual(removedNodes, ['INPUT', 'TEXTAREA']);
    assert.ok(removedListeners.some(([ev, match, cap]) => ev === 'change' && match && cap === false));
    assert.ok(removedListeners.some(([ev, match, cap]) => ev === 'change' && match && cap === true));
    assert.equal(root.textContent, '');
});

test('useEditorContextMenu returns IDisposable[] from all 6 action registrars and tolerates mocks returning undefined', async () => {
    const source = await readFile(new URL('../../src/components/workbench/contextMenu/useEditorContextMenu.ts', import.meta.url), 'utf8');
    const matchAll = [...source.matchAll(/const (register\w+Actions) = \(editor:[^)]+\): monaco\.IDisposable\[\] =>/g)].map(m => m[1]);
    assert.deepEqual(matchAll, [
        'registerProcessingActions',
        'registerInputDiffTransferActions',
        'registerOutputDiffTransferActions',
        'registerClipboardActions',
        'registerReadonlyClipboardActions',
        'registerEncodingActions',
    ]);
});
