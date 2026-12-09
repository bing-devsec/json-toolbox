import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';

import { transformSync } from 'esbuild';

const entry = new URL('../src/utils/initOverlayScrollbars.ts', import.meta.url);
const { code } = transformSync(readFileSync(entry, 'utf8'), {
    loader: 'ts', format: 'cjs', target: 'es2022', supported: { 'dynamic-import': false }, logLevel: 'silent',
});

function startScrollbar({ native = false, fail = false, idle = false, elements, computedStyle } = {}) {
    class Element {
        attributes = new Map();
        clientWidth = 800;
        clientHeight = 600;
        scrollWidth = 800;
        scrollHeight = 1200;
        isConnected = true;
        _matches = new Set();
        matches(sel) {
            return sel.split(',').some(part => this._matches.has(part.trim()));
        }
        hasAttribute(name) { return this.attributes.has(name); }
        getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
        setAttribute(name, value = '') { this.attributes.set(name, String(value)); }
        removeAttribute(name) { this.attributes.delete(name); }
        closest() { return null; }
    }
    class Observer { observe() {} unobserve() {} disconnect() {} }
    const defaultElement = new Element();
    const list = elements ? elements(Element) : [defaultElement];
    const doc = {
        body: { isConnected: true, closest: () => null, querySelectorAll: () => list },
        querySelectorAll: () => list,
    };
    const state = { imports: 0, attached: 0, events: [], idleCancelled: false };
    let idleCallback;
    const modules = {
        './nativeScrollbarPreference': {
            detectNativeScrollbarOverlay: () => ({ x: native, y: native }),
            readNativeScrollbarPresentation(node) {
                state.events.push(['read', node]);
                return {};
            },
            shouldKeepNativeScrollbar: () => native,
        },
        './overlayScrollbarCompatibility': {
            attachCompatibleScrollbar(node) {
                state.events.push(['attach', node]);
                state.attached++;
                return () => {};
            },
        },
    };
    const win = {
        addEventListener() {},
        removeEventListener() {},
        ...(idle ? {
            requestIdleCallback(cb) { idleCallback = cb; return 1; },
            cancelIdleCallback() { idleCallback = undefined; state.idleCancelled = true; },
        } : {}),
    };
    const module = { exports: {} };
    runInNewContext(code, {
        module, exports: module.exports,
        require(name) {
            if (name === './overlayScrollbarCompatibility') {
                state.imports++;
                if (fail) throw Error('Unavailable');
            }
            return modules[name];
        },
        HTMLElement: Element, HTMLTextAreaElement: class {}, ResizeObserver: Observer, MutationObserver: Observer,
        getComputedStyle: computedStyle ?? (() => ({ overflowX: 'hidden', overflowY: 'auto', visibility: 'visible' })),
        document: doc, window: win, setTimeout, clearTimeout, console: { warn() {} },
    });
    const dispose = module.exports.initOverlayScrollbars();
    return { element: defaultElement, elements: list, state, dispose, runIdle: () => idleCallback?.() };
}

test('classic scrollbar attaches via compatibility module; native overlay skips compatibility download; failed import falls back cleanly', async () => {
    const classic = startScrollbar();
    assert.equal(classic.state.imports, 0);
    await setImmediate();
    assert.equal(classic.state.imports, 1);
    assert.equal(classic.state.attached, 1);

    const native = startScrollbar({ native: true });
    await setImmediate();
    assert.equal(native.state.imports, 0);
    assert.equal(native.state.attached, 0);
    assert.equal(native.element.getAttribute('data-portal-scrollbar'), 'native');

    const failed = startScrollbar({ fail: true });
    await setImmediate();
    assert.equal(failed.state.imports, 1);
    assert.equal(failed.state.attached, 0);
});

test('requestIdleCallback defers startup work and dispose cancels pending idle callback', async () => {
    const { state, runIdle } = startScrollbar({ idle: true });
    assert.equal(state.imports, 0);
    assert.equal(state.events.length, 0);
    runIdle();
    await setImmediate();
    assert.equal(state.imports, 1);
    assert.equal(state.attached, 1);

    const cancelled = startScrollbar({ idle: true });
    cancelled.dispose();
    assert.equal(cancelled.state.idleCancelled, true);
    cancelled.runIdle();
    await setImmediate();
    assert.equal(cancelled.state.imports, 0);
});

test('hidden, inert, and non-overflowing shell auto containers skip compatibility downloads', async () => {
    const res = startScrollbar({
        elements(Element) {
            const inertEl = new Element();
            inertEl.setAttribute('inert');
            const hiddenEl = new Element();
            hiddenEl._visibility = 'hidden';
            const nonOverflowEl = new Element();
            nonOverflowEl.scrollHeight = 600;
            return [inertEl, hiddenEl, nonOverflowEl];
        },
        computedStyle: el => ({ overflowX: 'auto', overflowY: 'auto', visibility: el._visibility || 'visible' }),
    });
    await setImmediate();
    assert.equal(res.state.imports, 0);
    assert.equal(res.state.attached, 0);
});

test('visible non-overflowing dialog body still attaches eagerly to avoid expand width shift', async () => {
    const res = startScrollbar({
        elements(Element) {
            const dialogBody = new Element();
            dialogBody.scrollHeight = 600;
            dialogBody._matches.add('.el-dialog__body');
            return [dialogBody];
        },
    });
    await setImmediate();
    assert.equal(res.state.imports, 1);
    assert.equal(res.state.attached, 1);
});

test('batched containers complete all presentation reads before attaching scrollbars', async () => {
    const res = startScrollbar({
        elements(Element) {
            return [new Element(), new Element()];
        },
    });
    await setImmediate();
    assert.equal(res.state.attached, 2);
    const attachIndex = res.state.events.findIndex(([kind]) => kind === 'attach');
    const lastReadIndex = res.state.events.findLastIndex(([kind]) => kind === 'read');
    assert.ok(lastReadIndex > -1 && attachIndex > lastReadIndex, 'all reads must finish before first attach');
});
