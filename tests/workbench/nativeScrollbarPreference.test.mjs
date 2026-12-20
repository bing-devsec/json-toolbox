import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CLASSIC_SCROLLBAR_ATTR, detectNativeScrollbarOverlay, initClassicScrollbarStyle, syncClassicScrollbarAttribute } from '../../src/utils/nativeScrollbarPreference.ts';

function measurementDocument({ vertical = 0, horizontal = 0, measurable = true, fail = false } = {}) {
    let removed = false;
    let inserted = false;
    let isolated = false;
    const attrs = new Map();
    const documentElement = {
        getAttribute(name) { return attrs.get(name) ?? null; },
        setAttribute(name, value) { attrs.set(name, String(value)); },
        hasAttribute(name) { return attrs.has(name); },
        removeAttribute(name) { attrs.delete(name); },
    };
    const document = {
        documentElement,
        createElement() {
            const state = { style: { cssText: '' }, setAttribute() {}, append() {}, remove() { removed = true; } };
            if (!document._hostCreated) {
                document._hostCreated = true;
                state.attachShadow = () => ({ append() { isolated = true; } });
                return state;
            }
            if (!document._probeCreated) {
                document._probeCreated = true;
                Object.defineProperties(state, {
                    offsetWidth: { get() { if (fail) throw new Error('layout unavailable'); return measurable ? 100 : 0; } },
                    offsetHeight: { get() { return measurable ? 100 : 0; } },
                    clientWidth: { get() { return measurable ? 100 - (isolated ? vertical : 0) : 0; } },
                    clientHeight: { get() { return measurable ? 100 - (isolated ? horizontal : 0) : 0; } },
                });
                document._lastProbe = state;
                return state;
            }
            return state;
        },
        body: {
            append() {
                document._hostCreated = false;
                document._probeCreated = false;
                inserted = true;
            },
        },
    };
    return {
        document,
        probe: () => document._lastProbe,
        setScrollbarSize(nextVertical, nextHorizontal) {
            vertical = nextVertical;
            horizontal = nextHorizontal;
        },
        state: () => ({ removed, inserted, isolated }),
    };
}

test('the lightweight probe distinguishes native overlays and classic bars per axis', () => {
    for (const [dimensions, expected] of [
        [{}, { x: true, y: true }],
        [{ vertical: 15, horizontal: 15 }, { x: false, y: false }],
        [{ horizontal: 15 }, { x: false, y: true }],
        [{ vertical: 15 }, { x: true, y: false }],
    ]) {
        const fixture = measurementDocument(dimensions);
        assert.deepEqual(detectNativeScrollbarOverlay(fixture.document), expected);
        assert.deepEqual(fixture.state(), { removed: true, inserted: true, isolated: true });
    }
});

test('page scrollbar hiding rules cannot produce a false native-overlay result', () => {
    const fixture = measurementDocument({ vertical: 15, horizontal: 15 });
    assert.deepEqual(detectNativeScrollbarOverlay(fixture.document), { x: false, y: false });
    for (const reset of ['scrollbar-width:auto!important', 'scrollbar-color:auto!important', 'scrollbar-gutter:auto!important']) {
        assert.ok(fixture.probe().style.cssText.includes(reset));
    }
});

test('a failed or unavailable measurement never leaves an offscreen probe behind', () => {
    const zero = measurementDocument({ measurable: false });
    assert.deepEqual(detectNativeScrollbarOverlay(zero.document), { x: false, y: false });
    assert.equal(zero.state().removed, true);
    const failed = measurementDocument({ fail: true });
    assert.throws(() => detectNativeScrollbarOverlay(failed.document), /layout unavailable/);
    assert.equal(failed.state().removed, true);
});

test('macOS native overlay scrollbars keep html clean while classic scrollbars set data-classic-scrollbar', () => {
    const macFixture = measurementDocument({ vertical: 0, horizontal: 0 });
    assert.equal(syncClassicScrollbarAttribute(macFixture.document), false);
    assert.equal(macFixture.document.documentElement.getAttribute(CLASSIC_SCROLLBAR_ATTR), null);

    const winFixture = measurementDocument({ vertical: 15, horizontal: 15 });
    assert.equal(syncClassicScrollbarAttribute(winFixture.document), true);
    assert.equal(winFixture.document.documentElement.getAttribute(CLASSIC_SCROLLBAR_ATTR), '1');

    winFixture.setScrollbarSize(0, 0);
    assert.equal(syncClassicScrollbarAttribute(winFixture.document), false);
    assert.equal(winFixture.document.documentElement.getAttribute(CLASSIC_SCROLLBAR_ATTR), null);
});

test('initClassicScrollbarStyle refreshes on window resize and cleans up listener on dispose', async () => {
    const fixture = measurementDocument({ vertical: 0, horizontal: 0 });
    const listeners = new Map();
    const fakeWindow = {
        document: fixture.document,
        addEventListener(type, fn) { listeners.set(type, fn); },
        removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
    };

    const dispose = initClassicScrollbarStyle(fakeWindow);
    assert.equal(fixture.document.documentElement.getAttribute(CLASSIC_SCROLLBAR_ATTR), null);
    assert.equal(typeof listeners.get('resize'), 'function');

    fixture.setScrollbarSize(15, 15);
    listeners.get('resize')();
    await new Promise(resolve => setTimeout(resolve, 180));
    assert.equal(fixture.document.documentElement.getAttribute(CLASSIC_SCROLLBAR_ATTR), '1');

    dispose();
    assert.equal(listeners.has('resize'), false);
});
