import assert from 'node:assert/strict';
import { test } from 'node:test';

import { detectNativeScrollbarOverlay, hasNativeScrollbarPresentation, shouldKeepNativeScrollbar } from '../src/utils/nativeScrollbarPreference.ts';

const standard = { width: 'auto', color: 'auto', gutter: 'auto', webkitWidth: 'auto', webkitHeight: 'auto', webkitDisplay: 'inline' };
test('an unmodified native overlay scrollbar is preserved', () => {
    assert.equal(shouldKeepNativeScrollbar({ x: true, y: true }, standard), true);
});
test('classic scrollbars and mixed-axis environments retain the overlay fallback', () => {
    for (const overlaid of [{ x: false, y: false }, { x: true, y: false }, { x: false, y: true }]) {
        assert.equal(shouldKeepNativeScrollbar(overlaid, standard), false);
    }
});
test('Firefox can use native overlays without WebKit pseudo-element support', () => {
    assert.equal(shouldKeepNativeScrollbar({ x: true, y: true }, { ...standard, webkitWidth: '', webkitHeight: '', webkitDisplay: '' }), true);
});
test('author styling cannot be mistaken for an unmodified native scrollbar', () => {
    for (const patch of [
        { width: 'thin' }, { width: 'none' }, { color: 'transparent transparent' },
        { gutter: 'stable' }, { webkitWidth: '8px' }, { webkitHeight: '8px' },
        { webkitDisplay: 'none' },
    ]) {
        assert.equal(shouldKeepNativeScrollbar({ x: true, y: true }, { ...standard, ...patch }), false);
    }
});
test('native presentation remains eligible when an environment later changes to overlays', () => {
    assert.equal(hasNativeScrollbarPresentation(standard), true);
    assert.equal(shouldKeepNativeScrollbar({ x: false, y: false }, standard), false);
    assert.equal(shouldKeepNativeScrollbar({ x: true, y: true }, standard), true);
});

// Minimal geometry fixture: page rules apply outside the shadow tree; the
// browser's own scrollbar dimensions remain available inside it.
function measurementDocument({ vertical = 0, horizontal = 0, measurable = true, fail = false } = {}) {
    let created = 0;
    let removed = false;
    let inserted = false;
    let isolated = false;
    const element = () => ({ style: { cssText: '' }, setAttribute() {}, append() {}, remove() { removed = true; } });
    const host = element();
    host.attachShadow = () => ({ append() { isolated = true; } });
    const probe = element();
    Object.defineProperties(probe, {
        offsetWidth: { get() { if (fail) throw new Error('layout unavailable'); return measurable ? 100 : 0; } },
        offsetHeight: { get() { return measurable ? 100 : 0; } },
        clientWidth: { get() { return measurable ? 100 - (isolated ? vertical : 0) : 0; } },
        clientHeight: { get() { return measurable ? 100 - (isolated ? horizontal : 0) : 0; } },
    });
    const document = {
        createElement() { return [host, probe, element()][created++]; },
        body: { append() { inserted = true; } },
    };
    return { document, probe, state: () => ({ removed, inserted, isolated }) };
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
        assert.ok(fixture.probe.style.cssText.includes(reset));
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
