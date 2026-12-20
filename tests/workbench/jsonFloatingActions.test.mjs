import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { getDockedPosition, getExpandedPosition, getReleasedPosition, restoreFloatingActionsPosition } from '../../src/components/floating/floatingActionsPosition.ts';
import { getFloatingActionsTxt } from '../../src/utils/i18n/floatingActions.ts';

test('position restoration tolerates missing, invalid and old preferences', () => {
    for (const value of [null, '', '{bad', '{}', 'null', '{"side":"top","ratio":0.4}', '{"side":"left","ratio":"0.4"}']) {
        assert.deepEqual(restoreFloatingActionsPosition(value), { side: 'right', ratio: 0.6 });
    }
    assert.deepEqual(restoreFloatingActionsPosition('{"side":"left","ratio":2}'), { side: 'left', ratio: 1 });
    assert.deepEqual(restoreFloatingActionsPosition('{"side":"right","ratio":-1}'), { side: 'right', ratio: 0 });
});

test('a released position snaps to its nearest edge and survives resized viewports', () => {
    const position = getReleasedPosition(180, 320, 1200, 800, 140, 40);
    assert.equal(position.side, 'left');
    assert.deepEqual(getDockedPosition(position, 1200, 800, 140, 40), { x: 10, y: 320 });
    const resized = getDockedPosition(position, 940, 400, 180, 40);
    assert.equal(resized.x, 10);
    assert.ok(resized.y >= 5 && resized.y + 40 <= 395);
    const right = getReleasedPosition(950, 900, 1200, 800, 140, 40);
    assert.deepEqual(right, { side: 'right', ratio: 1 });
    assert.deepEqual(getDockedPosition(right, 940, 400, 180, 40), { x: 750, y: 355 });
});

test('dragging beyond viewport bounds never persists an offscreen position', () => {
    assert.deepEqual(getReleasedPosition(-100, -500, 1000, 500, 140, 40), { side: 'left', ratio: 0 });
    assert.deepEqual(getReleasedPosition(2000, 900, 1000, 500, 140, 40), { side: 'right', ratio: 1 });
    assert.deepEqual(getDockedPosition({ side: 'right', ratio: 1 }, 100, 30, 140, 40), { x: 10, y: 5 });
});

test('expanding stays attached to the same edge and clamps at the top and bottom', () => {
    const rightAnchor = getDockedPosition({ side: 'right', ratio: 1 }, 1000, 500, 40, 40);
    const rightPanel = getExpandedPosition(rightAnchor, 'right', 500, 40, 280, 300);
    assert.deepEqual(rightPanel, { x: 710, y: 195 });
    assert.equal(rightPanel.x + 280, rightAnchor.x + 40);
    assert.equal(rightPanel.y + 300, 495);
    const leftAnchor = getDockedPosition({ side: 'left', ratio: 0 }, 1000, 500, 40, 40);
    assert.deepEqual(getExpandedPosition(leftAnchor, 'left', 500, 40, 280, 300), { x: 10, y: 5 });
    assert.deepEqual(getDockedPosition({ side: 'right', ratio: 1 }, 1000, 500, 40, 40), rightAnchor);
});

test('the icon can align with the settings button above the old eight-pixel boundary', () => {
    const released = getReleasedPosition(10, 5, 1280, 720, 32, 32);
    assert.deepEqual(getDockedPosition(released, 1280, 720, 32, 32), { x: 10, y: 5 });
    const fractional = getReleasedPosition(10, 4.8, 1280, 720, 32, 32);
    assert.deepEqual(getDockedPosition(fractional, 1280, 720, 32, 32), { x: 10, y: 5 });
    assert.deepEqual(getDockedPosition({ side: 'left', ratio: 0 }, 1280, 720, 32, 32), { x: 10, y: 5 });
});

test('top and bottom share one margin, and left and right share another', () => {
    for (const [x, y, expected] of [
        [-100, -100, { x: 10, y: 5 }],
        [2000, -100, { x: 1238, y: 5 }],
        [-100, 2000, { x: 10, y: 683 }],
        [2000, 2000, { x: 1238, y: 683 }],
    ]) {
        const released = getReleasedPosition(x, y, 1280, 720, 32, 32);
        assert.deepEqual(getDockedPosition(released, 1280, 720, 32, 32), expected);
    }
});

test('extension workbench exposes tips and Chrome Web Store reviews via 5-skin floating mascot and retires timed popup', () => {
    const workbench = readFileSync('src/components/JsonToolWorkbench.vue', 'utf8');
    const floatingActions = readFileSync('src/components/floating/JsonToolFloatingActions.vue', 'utf8');
    const floatingMascot = readFileSync('src/components/floating/JsonToolFloatingMascot.vue', 'utf8');
    const settingsDialog = readFileSync('src/components/dialogs/settings/SettingsDialog.vue', 'utf8');

    assert.equal(workbench.includes('<JsonToolFloatingActions'), true);
    assert.equal(workbench.includes(':interface-style="interfaceStyle"'), true);
    assert.equal(workbench.includes(':theme-mode="themeMode"'), true);
    assert.equal(workbench.includes('@tips="tips.openTipsManual()"'), true);
    assert.equal(workbench.includes('@open-tips'), false);

    assert.equal(floatingActions.includes('<JsonToolFloatingMascot'), true);
    assert.equal(floatingActions.includes('ICON_SIZE = 52'), true);
    assert.equal(floatingActions.includes('class="floating-hint"'), true);
    assert.equal(floatingActions.includes('https://chromewebstore.google.com/detail/json-%E5%B7%A5%E5%85%B7%E7%AE%B1/gjodfccabjefjicpjbbhfkgkddapafbh/reviews'), true);
    assert.equal(floatingActions.includes('liubing.xyz'), false);
    assert.equal(floatingActions.includes('/api/'), false);
    for (const skin of ['default', 'ide', 'paper', 'glass', 'brutal']) {
        assert.equal(floatingMascot.includes(`data-skin="${skin}"`), true);
    }

    assert.equal(existsSync('src/components/ExtensionReviewInvitation.vue'), false);
    assert.equal(existsSync('public/json-review-background.js'), false);
    assert.equal(existsSync('public/json-review-policy.js'), false);

    assert.equal(settingsDialog.includes('settings-tips-btn'), false);
    assert.equal(settingsDialog.includes('openTips'), false);

    const zh = getFloatingActionsTxt('zh');
    const en = getFloatingActionsTxt('en');
    assert.equal(zh.tips, '使用技巧');
    assert.equal(en.tips, 'Tips & shortcuts');
    assert.equal(zh.feedback, '评价与反馈');
    assert.equal(en.feedback, 'Reviews & feedback');
    assert.ok(zh.tipsHint.length > 0 && en.tipsHint.length > 0);
    assert.ok(zh.feedbackHint.length > 0 && en.feedbackHint.length > 0);
});
