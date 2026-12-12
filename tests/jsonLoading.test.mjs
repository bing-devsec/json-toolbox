import assert from 'node:assert/strict';
import test from 'node:test';

import { build } from 'esbuild';

import { getJsonToolManualChunk } from '../scripts/vite/monaco-chunks.mjs';
import { scheduleIdleTask } from '../src/components/utils/idleTask.ts';

const bundled = await build({ entryPoints: ['src/components/composables/useTabLifecycle.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const importLifecycle = () => import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text + `\n// ${Math.random()}`).toString('base64')}`);

function fakeStorage(records, calls) {
    const request = (result) => {
        const req = { result };
        queueMicrotask(() => req.onsuccess?.());
        return req;
    };
    const db = {
        close() {},
        objectStoreNames: { contains: (name) => records.has(name) },
        transaction: (names) => {
            const tx = { objectStore: (name = names) => ({
            get(key) { return request(records.get(name).get(key)); },
            getAll() {
                calls.push(['getAll', name]);
                assert.equal(name, 'tabHeartbeats', 'GC must never clone archive or Diff bodies');
                return request([...records.get(name).values()]);
            },
            getAllKeys() { calls.push(['getAllKeys', name]); return request([...records.get(name).keys()]); },
            delete(key) {
                const storeMap = records.get(name);
                if (key && typeof key === 'object' && typeof key.lower === 'string' && typeof key.upper === 'string') {
                    for (const existingKey of [...storeMap.keys()]) {
                        if (existingKey >= key.lower && existingKey <= key.upper) storeMap.delete(existingKey);
                    }
                } else {
                    storeMap.delete(key);
                }
                return request();
            },
            put(value) { records.get(name).set(value.key ?? value.tabId, value); return request(); },
            }) };
            // A successful request precedes transaction completion in IndexedDB.
            queueMicrotask(() => queueMicrotask(() => tx.oncomplete?.()));
            return tx;
        },
    };
    return { open: () => request(db) };
}

test('GC reads only keys for large bodies, preserves live tabs, removes expired and orphan tabs', async (t) => {
    const calls=[];
    const fresh=Date.now(), stale=fresh-600_000;
    const records=new Map([
        ['tabHeartbeats', new Map(['current','fresh','live','closed'].map(tabId=>[tabId,{tabId,updatedAt:tabId==='closed'||tabId==='live'?stale:fresh}]))],
        ['archivesByTab', new Map(['current','fresh','live','closed','orphan'].map(tabId=>[tabId,{tabId,archives:[]}]))],
        ['archiveContents', new Map(['current','fresh','live','closed','orphan'].map(tabId=>[`${tabId}:a1`,{key:`${tabId}:a1`,tabId,id:'a1',content:'large archive body'}]))],
        ['diffDraftByTab', new Map(['current','fresh','live','closed','orphan'].map(tabId=>[tabId,{tabId,body:'large Diff body'}]))],
    ]);
    t.mock.method(globalThis, 'setTimeout', (fn) => { queueMicrotask(fn); return 1; });
    const original={window:globalThis.window,indexedDB:globalThis.indexedDB,BroadcastChannel:globalThis.BroadcastChannel};
    globalThis.window={localStorage:{length:0,key(){return null;},getItem(){return null;},removeItem(){}}};globalThis.indexedDB=fakeStorage(records,calls);
    globalThis.BroadcastChannel=class {
        addEventListener(_type,fn){this.listener=fn;}
        removeEventListener(){} close(){}
        postMessage(message){if(message.tabId==='live')this.listener({data:{type:'tab-alive-pong',tabId:'live',requesterInstanceId:message.requesterInstanceId,responderInstanceId:'other'}});}
    };
    t.after(()=>Object.assign(globalThis,original));
    const {useTabLifecycle}=await importLifecycle();
    const lifecycle=useTabLifecycle({tabId:{value:'current'},runtimeInstanceId:'test',isTabPageClosing:{value:false}});
    lifecycle.setupTabGcChannel();
    await lifecycle.garbageCollectClosedTabs();
    assert.deepEqual([...records.get('tabHeartbeats').keys()].sort(),['current','fresh','live']);
    assert.deepEqual([...records.get('archivesByTab').keys()].sort(),['current','fresh','live']);
    assert.deepEqual([...records.get('diffDraftByTab').keys()].sort(),['current','fresh','live']);
    assert.deepEqual([...records.get('archiveContents').keys()].sort(),['current:a1','fresh:a1','live:a1']);
    assert(records.get('tabHeartbeats').get('live').updatedAt>=fresh);
    assert.deepEqual(calls.sort(),[['getAll','tabHeartbeats'],['getAllKeys','archiveContents'],['getAllKeys','archivesByTab'],['getAllKeys','diffDraftByTab']].sort());
    lifecycle.disposeTabGcChannel();
});

test('GC stops if the page unmounts during a liveness probe', async (t) => {
    const closing={value:false}; const calls=[];
    const records=new Map([
        ['tabHeartbeats',new Map([['closed',{tabId:'closed',updatedAt:0}]])],
        ['archivesByTab',new Map([['closed',{tabId:'closed',archives:[]}]])],
        ['archiveContents',new Map([['closed:a1',{key:'closed:a1',tabId:'closed',id:'a1',content:'body'}]])],
        ['diffDraftByTab',new Map([['closed',{tabId:'closed',body:'draft'}]])],
    ]);
    const original={window:globalThis.window,indexedDB:globalThis.indexedDB,BroadcastChannel:globalThis.BroadcastChannel};
    globalThis.window={localStorage:{length:0,key(){return null;},getItem(){return null;},removeItem(){}}};globalThis.indexedDB=fakeStorage(records,calls);
    globalThis.BroadcastChannel=class {addEventListener(){}removeEventListener(){}close(){}postMessage(){closing.value=true;}};
    t.mock.method(globalThis,'setTimeout',(fn)=>{queueMicrotask(fn);return 1;});
    t.after(()=>Object.assign(globalThis,original));
    const {useTabLifecycle}=await importLifecycle();
    const lifecycle=useTabLifecycle({tabId:{value:'current'},runtimeInstanceId:'test',isTabPageClosing:closing});
    lifecycle.setupTabGcChannel(); await lifecycle.garbageCollectClosedTabs();
    for(const name of ['tabHeartbeats','archivesByTab','diffDraftByTab'])assert(records.get(name).has('closed'));
    assert(records.get('archiveContents').has('closed:a1'));
    lifecycle.disposeTabGcChannel();
});

test('idle cleanup can be cancelled with and without requestIdleCallback', (t) => {
    const original=globalThis.window; t.after(()=>{globalThis.window=original;});
    let callback, cancelledHandle, runs=0;
    globalThis.window={requestIdleCallback(fn){callback=fn;return 42;},cancelIdleCallback(id){cancelledHandle=id;}};
    scheduleIdleTask(()=>runs++)();callback();assert.equal(runs,0);assert.equal(cancelledHandle,42);
    scheduleIdleTask(()=>runs++);callback();assert.equal(runs,1);
    globalThis.window={setTimeout(fn){callback=fn;return 7;},clearTimeout(id){cancelledHandle=id;}};
    scheduleIdleTask(()=>runs++)();callback();assert.equal(runs,1);assert.equal(cancelledHandle,7);
    delete globalThis.window;scheduleIdleTask(()=>runs++)();assert.equal(runs,1);
});

test('Monaco core keeps optional language mode chunks lazy', () => {
    assert.equal(getJsonToolManualChunk('/node_modules/monaco-editor/esm/vs/editor/editor.api.js'),'monaco-core');
    assert.equal(getJsonToolManualChunk('/node_modules/monaco-editor/esm/vs/language/json/monaco.contribution.js'),'monaco-core');
    assert.equal(getJsonToolManualChunk('/node_modules/monaco-editor/esm/vs/language/json/jsonMode.js'),undefined);
    assert.equal(getJsonToolManualChunk('/node_modules/monaco-editor/esm/vs/basic-languages/yaml/yaml.js'),undefined);
    assert.equal(getJsonToolManualChunk('\0vite/preload-helper.js'),'module-runtime');
    assert.equal(getJsonToolManualChunk('/node_modules/vue/dist/vue.runtime.esm-bundler.js'), 'vue-runtime');
    assert.equal(getJsonToolManualChunk('/node_modules/@vue/runtime-core/dist/runtime-core.esm-bundler.js'), 'vue-runtime');
    assert.equal(getJsonToolManualChunk('/repo/src/themes/metadata.ts'), 'workbench-shared');
    assert.equal(getJsonToolManualChunk('/repo/src/components/utils/monaco/editorEdits.ts'), 'workbench-shared');
    assert.equal(getJsonToolManualChunk('/repo/src/components/utils/jsonEngine/numberLiteral.ts'), 'workbench-shared');
    assert.equal(getJsonToolManualChunk('/repo/src/components/utils/jsonToolLoadController.ts'), undefined);
    assert.equal(getJsonToolManualChunk('/node_modules/element-plus/es/hooks/use-namespace/index.mjs'), 'ep-shared');
    assert.equal(getJsonToolManualChunk('/node_modules/element-plus/es/components/dialog/src/dialog.mjs'), 'ep-shared');
    assert.equal(getJsonToolManualChunk('/node_modules/element-plus/es/components/select/src/select.mjs'), undefined);
    assert.equal(getJsonToolManualChunk('/node_modules/element-plus/es/components/focus-trap/style/css.mjs'), undefined);
    assert.equal(getJsonToolManualChunk('/node_modules/element-plus/theme-chalk/el-dialog.css'), 'ep-shared');
    assert.equal(getJsonToolManualChunk('/node_modules/element-plus/theme-chalk/el-select.css'), undefined);
    assert.equal(getJsonToolManualChunk('/src/components/styles/dialogs.css'), 'ep-shared');
    assert.equal(getJsonToolManualChunk('/node_modules/element-plus/es/components/button/src/button.mjs'), 'ep-shared');
    assert.equal(getJsonToolManualChunk('/src/components/JsonToolWorkbench.vue'),undefined);
});
