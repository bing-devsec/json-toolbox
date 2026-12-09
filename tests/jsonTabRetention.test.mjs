import assert from 'node:assert/strict';
import test from 'node:test';

import { isTabDataRetained, releaseRetainedTabData, retainTabData, TAB_RETENTION_MS } from '../src/components/utils/storage/tabRetention.ts';

function setup(t, storage) {
    const previous = globalThis.window;
    t.after(() => { globalThis.window = previous; });
    const values = new Map();
    const localStorage = storage ?? {
        get length() { return values.size; },
        key: index => [...values.keys()][index] ?? null,
        getItem: key => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value),
        removeItem: key => values.delete(key),
    };
    globalThis.window = { localStorage };
    return { values, localStorage };
}

test('retention stores only owner/tab/expiry metadata with a 24 hour lifetime', (t) => {
    const { values } = setup(t);
    t.mock.method(Date, 'now', () => 1_000_000);
    assert.equal(TAB_RETENTION_MS, 24 * 60 * 60_000);
    assert.equal(retainTabData('tab-a', 'runtime-a'), true);
    assert.deepEqual(JSON.parse([...values.values()][0]), { tabId: 'tab-a', runtimeInstanceId: 'runtime-a', expiresAt: 1_000_000 + TAB_RETENTION_MS });
    assert.equal(isTabDataRetained('tab-a'), true);
    assert.equal(isTabDataRetained('tab-b'), false);
});

test('one owner releasing a shared tab ID does not release another runtime', (t) => {
    const { values } = setup(t);
    retainTabData('shared-tab', 'owner-a');
    retainTabData('shared-tab', 'owner-b');
    releaseRetainedTabData('owner-a');
    assert.equal(values.size, 1);
    assert.equal(isTabDataRetained('shared-tab'), true);
    releaseRetainedTabData('owner-b');
    assert.equal(isTabDataRetained('shared-tab'), false);
});

test('renewal replaces only the owner record and expired markers are removed during lookup', (t) => {
    const { values } = setup(t);
    let now = 1_000;
    t.mock.method(Date, 'now', () => now);
    retainTabData('old-tab-id', 'runtime');
    now += TAB_RETENTION_MS - 1;
    retainTabData('new-tab-id', 'runtime');
    assert.equal(values.size, 1);
    assert.equal(isTabDataRetained('old-tab-id'), false);
    assert.equal(isTabDataRetained('new-tab-id'), true);
    now += TAB_RETENTION_MS;
    assert.equal(isTabDataRetained('new-tab-id'), false);
    assert.equal(values.size, 0);
});

test('invalid retention metadata is removed without touching unrelated application keys', (t) => {
    const { values } = setup(t);
    values.set('json-tool:tab-retention:invalid', '{broken');
    values.set('json-tool:tab-retention:mismatch', JSON.stringify({ tabId: 'tab', runtimeInstanceId: 'someone-else', expiresAt: Date.now() + 10_000 }));
    values.set('json-tool:settings', 'preserved');
    assert.equal(isTabDataRetained('tab'), false);
    assert.deepEqual([...values], [['json-tool:settings', 'preserved']]);
});

test('a quota error conservatively disables local GC until a later lease write succeeds', (t) => {
    const { localStorage } = setup(t);
    const setItem = localStorage.setItem;
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    assert.equal(retainTabData('tab', 'owner'), false);
    assert.equal(isTabDataRetained('another-tab'), true);
    localStorage.setItem = setItem;
    assert.equal(retainTabData('tab', 'owner'), true);
    assert.equal(isTabDataRetained('another-tab'), false);
});

test('storage access failures preserve data instead of granting permission to GC', (t) => {
    setup(t);
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage blocked'); } });
    assert.equal(isTabDataRetained('tab'), true);
    assert.equal(retainTabData('tab', 'owner'), false);
    assert.doesNotThrow(() => releaseRetainedTabData('owner'));
});

test('SSR without window has no browser retention state', (t) => {
    const previous = globalThis.window;
    t.after(() => { globalThis.window = previous; });
    delete globalThis.window;
    assert.equal(isTabDataRetained('tab'), false);
    assert.equal(retainTabData('tab', 'owner'), false);
    assert.doesNotThrow(() => releaseRetainedTabData('owner'));
});
