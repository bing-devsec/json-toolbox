import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getOverlayScrollbarGeometry as geometry, reconcileViewportTargetScrollbarOverflow } from '../src/utils/overlayScrollbarGeometry.ts';

test('large content retains a usable thumb and reaches the last scroll position', () => {
    const result = geometry(120, 1_000_000, 100, 999_880);
    assert.equal(result.length, 24);
    assert.equal(result.position, 76);
    assert.equal(result.position / result.travel * result.maxOffset, 999_880);
});
test('short tracks cannot produce a thumb longer than their rail', () => {
    const result = geometry(20, 1000, 12, 980);
    assert.equal(result.length, 12);
    assert.equal(result.travel, 0);
});
test('empty and nonoverflowing text have finite, stationary geometry', () => {
    for (const [viewport, content, track] of [[0, 0, 0], [120, 80, 100], [120, 120, 100]]) {
        const result = geometry(viewport, content, track, 0);
        assert.equal(result.maxOffset, 0);
        assert.equal(result.position, 0);
        assert.ok(Object.values(result).every(Number.isFinite));
    }
});
test('overscroll offsets stay within the visible rail', () => {
    assert.equal(geometry(100, 1000, 100, -40).position, 0);
    const result = geometry(100, 1000, 100, 2000);
    assert.equal(result.position, result.travel);
});

function createFakeViewportTargetHost({ clientWidth = 108, clientHeight = 800, contentWidth = 108, contentHeight = 350, scrollLeft = 0, scrollTop = 0, hTransform = '', vTransform = '' }) {
    const hBar = { style: { transform: hTransform } };
    const vBar = { style: { transform: vTransform } };
    const parseTranslate = (transform) => {
        const m = /translate\(\s*(-?[\d.]+)px,\s*(-?[\d.]+)px\s*\)/.exec(transform || '');
        return m ? { x: Number(m[1]), y: Number(m[2]) } : { x: 0, y: 0 };
    };
    const element = {
        scrollLeft,
        scrollTop,
        get scrollWidth() {
            const offset = parseTranslate(hBar.style.transform);
            return Math.max(clientWidth, contentWidth, clientWidth + offset.x);
        },
        get scrollHeight() {
            const offset = parseTranslate(vBar.style.transform);
            return Math.max(clientHeight, contentHeight, clientHeight + offset.y);
        },
    };
    let updateCalls = 0;
    let measured = {
        hasOverflow: { x: element.scrollWidth > clientWidth, y: element.scrollHeight > clientHeight },
        overflowEdge: { x: clientWidth, y: clientHeight },
        overflowAmount: { x: Math.max(0, element.scrollWidth - clientWidth), y: Math.max(0, element.scrollHeight - clientHeight) },
    };
    const instance = {
        state: () => measured,
        elements: () => ({ scrollbarHorizontal: { scrollbar: hBar }, scrollbarVertical: { scrollbar: vBar } }),
        update: (force) => {
            assert.equal(force, true);
            updateCalls++;
            const maxX = Math.max(0, element.scrollWidth - clientWidth);
            const maxY = Math.max(0, element.scrollHeight - clientHeight);
            element.scrollLeft = Math.min(element.scrollLeft, maxX);
            element.scrollTop = Math.min(element.scrollTop, maxY);
            measured = {
                hasOverflow: { x: maxX > 0, y: maxY > 0 },
                overflowEdge: { x: clientWidth, y: clientHeight },
                overflowAmount: { x: maxX, y: maxY },
            };
            return true;
        },
    };
    return { element, hBar, vBar, instance, getUpdateCalls: () => updateCalls };
}

test('viewport-target phantom vertical overflow after window expansion triggers re-measurement and clears scrollbar', () => {
    const mock = createFakeViewportTargetHost({
        clientHeight: 800,
        contentHeight: 350,
        scrollTop: 150,
        vTransform: 'translate(0px, 150px)',
    });
    assert.equal(mock.instance.state().hasOverflow.y, true);
    assert.equal(mock.instance.state().overflowAmount.y, 150);

    const reconciled = reconcileViewportTargetScrollbarOverflow(mock.element, mock.instance, {
        sizeChanged: true,
        contentMutation: false,
    });
    assert.equal(reconciled, true);
    assert.equal(mock.getUpdateCalls(), 1);
    assert.equal(mock.vBar.style.transform, '');
    assert.equal(mock.element.scrollHeight, 800);
    assert.equal(mock.instance.state().hasOverflow.y, false);
});

test('viewport-target phantom overflow after content shrinks clears stale vertical scrollbar', () => {
    const mock = createFakeViewportTargetHost({
        clientHeight: 600,
        contentHeight: 280,
        scrollTop: 220,
        vTransform: 'translate(0px, 220px)',
    });
    const reconciled = reconcileViewportTargetScrollbarOverflow(mock.element, mock.instance, {
        sizeChanged: false,
        contentMutation: true,
    });
    assert.equal(reconciled, true);
    assert.equal(mock.getUpdateCalls(), 1);
    assert.equal(mock.instance.state().hasOverflow.y, false);
});

test('viewport-target phantom horizontal overflow after widening triggers re-measurement', () => {
    const mock = createFakeViewportTargetHost({
        clientWidth: 900,
        contentWidth: 500,
        scrollLeft: 120,
        hTransform: 'translate(120px, 0px)',
    });
    const reconciled = reconcileViewportTargetScrollbarOverflow(mock.element, mock.instance, {
        sizeChanged: true,
        contentMutation: false,
    });
    assert.equal(reconciled, true);
    assert.equal(mock.getUpdateCalls(), 1);
    assert.equal(mock.instance.state().hasOverflow.x, false);
});

test('genuine overflow and subpixel jitter preserve scrollbar transforms without redundant updates', () => {
    const genuine = createFakeViewportTargetHost({
        clientHeight: 400,
        contentHeight: 900,
        scrollTop: 150,
        vTransform: 'translate(0px, 150px)',
    });
    assert.equal(
        reconcileViewportTargetScrollbarOverflow(genuine.element, genuine.instance, {
            sizeChanged: true,
            contentMutation: false,
        }),
        false,
    );
    assert.equal(genuine.getUpdateCalls(), 0);
    assert.equal(genuine.vBar.style.transform, 'translate(0px, 150px)');
    assert.equal(genuine.element.scrollTop, 150);

    // Pure scroll without size/content/host/appear changes never clears transforms.
    assert.equal(
        reconcileViewportTargetScrollbarOverflow(genuine.element, genuine.instance, {
            sizeChanged: false,
            contentMutation: false,
        }),
        false,
    );
    assert.equal(genuine.getUpdateCalls(), 0);
});
