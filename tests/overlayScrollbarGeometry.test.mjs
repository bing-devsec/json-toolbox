import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getOverlayScrollbarGeometry as geometry } from '../src/utils/overlayScrollbarGeometry.ts';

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
