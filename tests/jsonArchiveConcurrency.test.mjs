import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';

const { outputFiles } = await build({entryPoints:['src/components/composables/useJsonArchives.ts'],bundle:true,write:false,format:'cjs',platform:'node',plugins:[{name:'boundaries',setup(b){
 b.onResolve({filter:/^(vue|@\/utils\/jsonToolMessage)$|\/utils\/(?:storage\/)?(idb|byteUtils|common)$/},args=>({path:args.path,namespace:'mock'}));
 b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:`export const ref=v=>({value:v}); export const watch=(s,c,o)=>{watches.push([s,c,o]);}; export const onBeforeUnmount=f=>unmounts.push(f); export const nextTick=f=>Promise.resolve().then(f); export const IDB_STORE_ARCHIVES='archives'; export const idbGet=(...a)=>get(...a); export const idbPut=(...a)=>put(...a); export const showMessageError=e=>errors.push(e); export const formatFileSize=String; export const measureTextWidth=s=>s.length; export const getErrorName=e=>e?.name||''; export const getErrorMessage=e=>e?.message||'';`,loader:'js'}));
}}]});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject}};
function setup(){const reads=[],writes=[],errors=[],unmounts=[],watches=[];const module={exports:{}};runInNewContext(outputFiles[0].text,{module,exports:module.exports,window:{},document:{body:{style:{}}},errors,unmounts,watches,get:()=>{const d=deferred();reads.push(d);return d.promise},put:()=>{const d=deferred();writes.push(d);return d.promise}});const tabId={value:'one'};const api=module.exports.useJsonArchives({tabId,settingsTxt:{value:{msgArchiveLoadFail:String,msgArchiveSaveFail:String}},inputEditorContainer:{value:null},updateEditorLayouts(){}});return{api,tabId,reads,writes,errors,unmounts,watches};}
const item=id=>({id,name:id,size:1,content:'{}'});
test('archive loads ignore old tabs, superseded reads and disposed completions',async()=>{for(const mode of ['tab','newer','dispose']){const c=setup();const first=c.api.loadArchives();if(mode==='tab')c.tabId.value='two';if(mode==='newer'){const second=c.api.loadArchives();c.reads[1].resolve({archives:[item('new')]});await second;}if(mode==='dispose')c.unmounts.forEach(f=>f());c.reads[0].resolve({archives:[item('old')]});await first;assert.notEqual(c.api.archives.value[0]?.id,'old',mode);}});
test('failed archive move never removes a concurrent insertion or resurrects removed object',async()=>{for(const removed of [false,true]){const c=setup(),a=item('a'),b=item('b'),d=item('d'),n=item('new');c.api.archives.value=[a,b,d];c.api.draggingArchiveId.value='a';c.api.dropIndicatorIndex.value=3;const pending=c.api.onArchiveDrop('d');c.api.archives.value.unshift(n);if(removed)c.api.archives.value.splice(c.api.archives.value.indexOf(a),1);c.writes[0].reject(Error('storage'));await pending;assert(c.api.archives.value.includes(n));assert.equal(c.api.archives.value.includes(a),!removed);}});
test('archive move preserves successful order and restores original order on isolated failure',async()=>{for(const success of [false,true]){const c=setup(),a=item('a'),b=item('b'),d=item('d');c.api.archives.value=[a,b,d];c.api.draggingArchiveId.value='a';c.api.dropIndicatorIndex.value=3;const pending=c.api.onArchiveDrop('d');if(success)c.writes[0].resolve();else c.writes[0].reject(Error('storage'));await pending;assert.deepEqual(c.api.archives.value.map(x=>x.id),success?['b','d','a']:['a','b','d']);}});
test('older failed move cannot undo a later move or mutate another tab',async()=>{for(const mode of ['move','tab']){const c=setup();c.api.archives.value=[item('a'),item('b'),item('d')];c.api.draggingArchiveId.value='a';c.api.dropIndicatorIndex.value=3;const first=c.api.onArchiveDrop('d');let second;if(mode==='move'){c.api.draggingArchiveId.value='b';c.api.dropIndicatorIndex.value=3;second=c.api.onArchiveDrop('a');}else c.tabId.value='two';const expected=[...c.api.archives.value];c.writes[0].reject(Error('storage'));await first;assert.deepEqual(c.api.archives.value,expected);if(second){c.writes[1].resolve();await second;}}});

test('bfcache recovery saves the loaded archive snapshot without reading reclaimed storage', async () => {
 const c=setup();const load=c.api.loadArchives();c.reads[0].resolve({archives:[item('kept')]});await load;
 await c.api.loadArchives(true);assert.equal(c.reads.length,1);
 const save=c.api.saveArchives(true);assert.equal(c.api.archives.value[0].id,'kept');c.writes[0].resolve();assert.equal(await save,true);
});
test('an interrupted initial archive read cannot clear memory or persist an unread empty snapshot', async () => {
 const c=setup();const load=c.api.loadArchives();c.reads[0].reject(Object.assign(Error('suspended'),{name:'AbortError'}));await load;
 assert.deepEqual(c.errors,[]);assert.equal(await c.api.saveArchives(true),false);assert.equal(c.writes.length,0);
 const retry=c.api.loadArchives(true);c.reads[1].resolve({archives:[item('restored')]});await retry;
 const save=c.api.saveArchives(true);c.writes[0].resolve();assert.equal(await save,true);assert.equal(c.api.archives.value[0].id,'restored');
});

test('unavailable IndexedDB silently clears startup archives and keeps background saves silent', async () => {
 const c=setup();const unavailable=Object.assign(Error('IndexedDB unavailable'),{name:'IndexedDbUnavailableError'});
 const load=c.api.loadArchives();c.reads[0].reject(unavailable);await load;
 assert.equal(c.api.archives.value.length,0);
 assert.equal(c.errors.length,0);
 const bgSave=c.api.saveArchives(true);c.writes[0].reject(unavailable);assert.equal(await bgSave,false);
 assert.equal(c.errors.length,0);
 const explicitSave=c.api.saveArchives(false);c.writes[1].reject(unavailable);assert.equal(await explicitSave,false);
 assert.equal(c.errors.length,1);
});
