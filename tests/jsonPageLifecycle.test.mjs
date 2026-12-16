import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { transform } from 'esbuild';

import { createLatestOperationGuard } from '../src/components/utils/asyncOperationGuard.ts';

const source = await readFile('src/components/workbench/useWorkbenchLayoutAndTabs.ts', 'utf8');
const start = source.indexOf('let tabInitialization:');
const end = source.indexOf('// 页面生命周期结束', start);
assert.ok(start >= 0 && end > start, 'Expected page lifecycle slice markers');
const code = (await transform(source.slice(start, end), { loader: 'ts' })).code;
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture(opts = {}) {
    const events = new Map(), documentEvents = new Map(), mounts = [], unmounts = [], calls = [];
    const target = handlers => ({ addEventListener(name, fn) { handlers.set(name, fn); }, removeEventListener(name) { handlers.delete(name); } });
    const persistedData = { value: opts.persisted ?? true };
    const ctx = {
        window: target(events), document: { ...target(documentEvents), visibilityState: 'visible' },
        onMounted: fn => mounts.push(fn), onBeforeUnmount: fn => unmounts.push(fn),
        createLatestOperationGuard,
        runtime: { restoringLocaleDiff: false },
        isTabPageClosing: { value: false }, comparisonMode: { value: false },
        hasPersistedTabData: persistedData,
        markTabHasPersistedData: v => { persistedData.value = v; calls.push(['mark-data', v]); },
        hasTabPersistedContent: () => (opts.hasContent ? opts.hasContent() : persistedData.value),
        runtimeInstanceId: 'instance', retainTabData: () => calls.push('retain'), releaseRetainedTabData: () => calls.push('release'),
        tabId: { value: 'original' }, IDB_STORE_TAB_HEARTBEATS: 'heartbeat',
        setupTabIdChannel: () => calls.push('id-open'), disposeTabIdChannel: () => calls.push('id-close'),
        setupTabGcChannel: () => calls.push('gc-open'), disposeTabGcChannel: () => calls.push('gc-close'),
        startTabHeartbeat: () => calls.push('heartbeat-start'), stopTabHeartbeat: () => calls.push('heartbeat-stop'),
        suspendTabLifecycle: () => calls.push('tab-suspend'), refreshTabHeartbeat: async () => calls.push('heartbeat-refresh'),
        suspendJsonToolDb: () => calls.push('db-suspend'), resumeJsonToolDb: () => calls.push('db-resume'),
        ensureUniqueTabIdForThisPage: async () => calls.push('identity'),
        idbDelete: async () => calls.push('heartbeat-delete'), garbageCollectClosedTabs: async () => {},
        scheduleIdleTask: () => () => calls.push('idle-cancel'),
        loadArchives: async onlyMissing => calls.push(['archive-load', onlyMissing]),
        saveArchives: async onlyLoaded => calls.push(['archive-save', onlyLoaded]),
        diffMode: {
            loadDiffDraftSnapshot: async onlyMissing => calls.push(['draft-load', onlyMissing]),
            captureDiffDraftFromEditors: () => calls.push('draft-capture'),
            saveDiffDraft: async (_reason, saveOpts) => calls.push(saveOpts?.force ? 'draft-save-force' : 'draft-save'),
        },
    };
    const lifecycle = new Function('ctx', `with(ctx) { ${code}; return { syncTabPersistence }; }`)(ctx);
    return { ctx, calls, events, documentEvents, syncTabPersistence: lifecycle.syncTabPersistence, async mount() { mounts.forEach(fn => fn()); await tick(); }, unmount() { unmounts.forEach(fn => fn()); } };
}
test('cached page remains usable, retains its heartbeat, and restores storage without reloading initialized content', async () => {
    const c = fixture(); await c.mount(); c.calls.length = 0;
    assert.equal(c.events.has('beforeunload'), false, 'cancelled navigation must never mark the page closed');
    assert(c.events.has('pagehide') && c.events.has('pageshow'));
    c.events.get('pagehide')({ persisted: true });
    assert.equal(c.ctx.isTabPageClosing.value, false);
    assert(!c.calls.includes('heartbeat-delete'));
    assert(c.calls.includes('retain'));
    assert(!c.calls.includes('release'));
    assert(c.calls.includes('db-suspend'));
    c.events.get('pageshow')({ persisted: true }); await tick();
    assert.equal(c.ctx.isTabPageClosing.value, false);
    assert(c.calls.indexOf('heartbeat-refresh') < c.calls.lastIndexOf('identity'));
    assert(c.calls.lastIndexOf('identity') < c.calls.findIndex(v => Array.isArray(v) && v[0] === 'archive-load'));
    assert(c.calls.some(v => Array.isArray(v) && v[0] === 'archive-load' && v[1] === true));
    assert(c.calls.some(v => Array.isArray(v) && v[0] === 'archive-save' && v[1] === true));
    c.unmount(); assert.equal(c.events.size, 0); assert.equal(c.documentEvents.size, 0);
});
test('hiding a tab saves the Diff draft while leaving the workbench available on return', async () => {
    const c = fixture();
    await c.mount();
    c.calls.length = 0;
    c.ctx.document.visibilityState = 'hidden';
    c.documentEvents.get('visibilitychange')();
    c.ctx.document.visibilityState = 'visible';
    c.documentEvents.get('visibilitychange')();
    assert.deepEqual(c.calls, ['draft-capture', 'draft-save']);
    assert.equal(c.ctx.isTabPageClosing.value, false);
    c.unmount();
});
test('repair comparison recovery does not read or replace ordinary drafts and archives', async () => {
    const c = fixture();
    c.ctx.comparisonMode.value = true;
    await c.mount();
    c.events.get('pagehide')({ persisted: true });
    c.events.get('pageshow')({ persisted: true });
    await tick();
    assert(!c.calls.some(call => Array.isArray(call) || call === 'draft-save'));
    assert(!c.calls.includes('heartbeat-start'));
    c.unmount();
});
test('real departure closes the page, while a cancelled beforeunload leaves it active', async () => {
    const c = fixture(); await c.mount();
    c.events.get('beforeunload')?.({ defaultPrevented: true });
    assert.equal(c.ctx.isTabPageClosing.value, false);
    c.events.get('pagehide')({ persisted: false }); await tick();
    assert.equal(c.ctx.isTabPageClosing.value, true);
    assert(c.calls.includes('heartbeat-delete'));
    assert(c.calls.includes('release'));
    assert(c.calls.includes('draft-save'));
    c.unmount();
});
test('a late resume cannot save or restart services after another departure or unmount', async () => {
    for (const leave of ['hide', 'unmount']) {
        const c = fixture(); await c.mount();
        c.events.get('pagehide')({ persisted: true });
        let finish;
        c.ctx.ensureUniqueTabIdForThisPage = () => new Promise(resolve => { finish = resolve; });
        c.events.get('pageshow')({ persisted: true }); await tick();
        if (leave === 'hide') c.events.get('pagehide')({ persisted: true }); else c.unmount();
        c.calls.length = 0; finish(); await tick();
        assert(!c.calls.includes('heartbeat-start'));
        assert(!c.calls.some(v => Array.isArray(v) && v[0] === 'archive-save'));
        if (leave === 'hide') c.unmount();
    }
});


test('a frozen initial identity probe cannot load another tab bucket after the page resumes', async () => {
    const c=fixture();let finishInitial;let checks=0;
    c.ctx.ensureUniqueTabIdForThisPage=()=>{
        if (++checks===1) return new Promise(resolve=>{finishInitial=resolve;});
        c.ctx.tabId.value='verified-new-id';return Promise.resolve();
    };
    c.ctx.loadArchives=async()=>c.calls.push(['loaded-id',c.ctx.tabId.value]);
    await c.mount();c.events.get('pagehide')({persisted:true});
    c.events.get('pageshow')({persisted:true});finishInitial();await tick();
    assert.deepEqual(c.calls.filter(v=>Array.isArray(v)&&v[0]==='loaded-id'),[['loaded-id','verified-new-id']]);
    c.unmount();
});

test('fresh tabs without persisted data never retain, start heartbeat, or query IDB across lifecycle transitions', async () => {
    const c = fixture({ persisted: false, hasContent: () => false });
    await c.mount();
    c.events.get('pagehide')({ persisted: true });
    c.events.get('pageshow')({ persisted: true });
    await tick();
    c.events.get('pagehide')({ persisted: false });
    await tick();
    c.unmount();
    for (const forbidden of ['retain', 'release', 'heartbeat-start', 'heartbeat-refresh', 'heartbeat-delete']) {
        assert.equal(c.calls.includes(forbidden), false, `fresh tab must not invoke ${forbidden}`);
    }
    assert.equal(c.calls.some(v => Array.isArray(v) && (v[0] === 'archive-load' || v[0] === 'draft-load')), false);
});

test('tab persistence activates on first persisted content and tears down when cleared', async () => {
    let hasContent = false;
    const c = fixture({ persisted: false, hasContent: () => hasContent });
    await c.mount();
    c.calls.length = 0;

    hasContent = true;
    c.syncTabPersistence();
    assert(c.calls.includes('retain'));
    assert(c.calls.includes('heartbeat-start'));
    assert.equal(c.ctx.hasPersistedTabData.value, true);

    c.calls.length = 0;
    hasContent = false;
    c.syncTabPersistence();
    assert(c.calls.includes('heartbeat-stop'));
    assert(c.calls.includes('release'));
    assert(c.calls.includes('heartbeat-delete'));
    assert.equal(c.ctx.hasPersistedTabData.value, false);
    c.unmount();
});
