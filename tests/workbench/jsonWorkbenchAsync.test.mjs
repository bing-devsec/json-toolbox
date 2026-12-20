import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { build, transform } from 'esbuild';

import { createLatestOperationGuard } from '../../src/utils/asyncOperationGuard.ts';
import { getErrorMessage, getErrorName } from '../../src/utils/common.ts';
import { getEffectiveLargeCharThreshold } from '../../src/utils/jsonComplexity.ts';
import { captureEditorSnapshot } from '../../src/utils/monaco/editorSnapshot.ts';

const source = await readFile('src/components/workbench/useWorkbenchActions.ts','utf8');
const convertActionsSource = await readFile('src/components/workbench/useWorkbenchConvertActions.ts','utf8');
const fileImportSource = await readFile('src/components/workbench/useWorkbenchFileImport.ts','utf8');
const deferred = () => {let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function editor(text='{}') {const model={version:1,disposed:false,getVersionId(){return this.version;},isDisposed(){return this.disposed;}};return {model,text,getModel(){return this.model;},getValue(){return this.text;}};}
async function handlerFrom(moduleSource,start,end,name,ctx) {
 const code=(await transform(moduleSource.slice(moduleSource.indexOf(start),moduleSource.indexOf(end,moduleSource.indexOf(start))),{loader:'ts',format:'cjs'})).code;
 return new Function('ctx',`with(ctx){${code};return ${name};}`)(ctx);
}
const handler = (start,end,name,ctx) => handlerFrom(source,start,end,name,ctx);
function context() {
 const writes=[],errors=[];
 const ctx = {writes,errors,inputEditor:editor(),outputEditor:editor(),isTabPageClosing:{value:false},captureEditorSnapshot,createLatestOperationGuard,getEffectiveLargeCharThreshold,outputType:{value:'json'},
  ensureProcessingFeatureAvailable:()=>true,getErrorMessage,getErrorName,repair:{busy:{value:false}},settingsTxt:{value:new Proxy({}, {get:(_,k)=>(...args)=>[k,...args].join(':')})},
  preprocessJSON:()=>({data:{},escapeMap:new Map()}),prepareHighPrecisionConversion:data=>({data,restoreOutput:s=>s}),
  setOutputEditorValue(text,language){writes.push([text,language]);this.outputEditor.model.version++;},
  showMessageError:m=>errors.push(m),showMessageSuccess:()=>{},localizeConvertError:e=>e.message,
  loadMonacoLanguageContribution:async()=>{},MAX_FILE_SIZE:100000,clearOutputFoldingInfo:()=>{},clearParseErrorMarker:()=>{},
  maxLevel:{value:0},selectedLevel:{value:0},maxFoldableLevel:{value:null},
  setInputEditorValue(text){writes.push(text);this.inputEditor.text=text;this.inputEditor.model.version++;},
  shallowRef: v => ({ value: v }), watch: () => {}, dataMaskingDialogVisible: { value: false },
 };
 ctx.runtime = ctx;
 return ctx;
}

test('snapshot uses identity/version/disposal and never copies editor text', () => {
 let current=editor();current.getValue=()=>assert.fail('no text reads');const check=captureEditorSnapshot(()=>current);
 assert.equal(check(),true);current.model.version++;assert.equal(check(),false);
 const check2=captureEditorSnapshot(()=>current);current.model.disposed=true;assert.equal(check2(),false);
 current=editor();const check3=captureEditorSnapshot(()=>current);current=editor();assert.equal(check3(),false);
});

test('actual conversion handler rejects older completions and does not publish a pending output type', async () => {
 const ctx=context();const yaml=deferred(),toml=deferred();ctx.loadJsonConvertModule=async()=>({convertToYAML:()=>yaml.promise,convertToTOML:()=>toml.promise});
 const run=await handlerFrom(convertActionsSource,'const conversionGuard =','// handleConvert 结束','handleConvert',ctx);
 const first=run('yaml');await Promise.resolve();const second=run('toml');await Promise.resolve();
 assert.equal(ctx.outputType.value,'json');toml.resolve('new');await second;yaml.resolve('old');await first;
 assert.deepEqual(ctx.writes,[['new','toml']]);assert.equal(ctx.outputType.value,'toml');
});

test('the workbench preserves exact hex values for data and Go and infers TypeScript number fields', async () => {
    const bundled = await build({
        stdin: { contents: `
            export * from './src/utils/convert/jsonConvert';
            export { parseJsonInput } from './src/utils/jsonEngine/service';
            export { prepareHighPrecisionConversion } from './src/utils/jsonEngine/numberLiteral';
        `, resolveDir: process.cwd(), loader: 'ts' },
        bundle: true, platform: 'node', format: 'esm', write: false,
    });
    const api = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));
    const ctx = context();
    ctx.inputEditor.text = '{id:0xffffffffffffffff,scale:2.00,label:"0xffffffffffffffff"}';
    ctx.preprocessJSON = (text, options) => api.parseJsonInput(text, { indentSize: 2, arrayNewLine: true, ...options });
    ctx.prepareHighPrecisionConversion = api.prepareHighPrecisionConversion;
    ctx.loadJsonConvertModule = async () => api;
    const run = await handlerFrom(convertActionsSource, 'const conversionGuard =', '// handleConvert 结束', 'handleConvert', ctx);
    for (const [command, checks] of [
        ['go', [/ID uint64/, /Label string/]],
        ['typescript', [/id: number/, /scale: number/, /label: string/]],
        ['yaml', [/id: 18446744073709551615/, /scale: 2\.00/]],
        ['toml', [/id = 18446744073709551615/, /scale = 2\.00/]],
        ['xml', [/<id>18446744073709551615<\/id>/, /<scale>2\.00<\/scale>/]],
    ]) {
        await run(command);
        assert.deepEqual(ctx.errors, []);
        const [output, language] = ctx.writes.at(-1);
        assert.equal(language, command);
        for (const pattern of checks) assert.match(output, pattern);
    }
});

test('actual conversion handler rejects changed input, output, disposal and unmount through each await',async()=>{
 for(const change of [ctx=>ctx.inputEditor.model.version++,ctx=>ctx.outputEditor.model.version++,ctx=>ctx.inputEditor=editor(),ctx=>ctx.outputEditor.model.disposed=true,ctx=>ctx.isTabPageClosing.value=true,ctx=>ctx.repair.busy.value=true]){
  const ctx=context(),pending=deferred();ctx.loadJsonConvertModule=()=>pending.promise;
  const run=await handlerFrom(convertActionsSource,'const conversionGuard =','// handleConvert 结束','handleConvert',ctx);
  const task=run('cookie');change(ctx);pending.resolve({cookieToJSON:()=>'{"stale":true}'});await task;
  assert.deepEqual(ctx.writes,[]);assert.equal(ctx.outputType.value,'json');
 }
 const ctx=context(),pending=deferred();ctx.loadJsonConvertModule=async()=>({convertToYAML:async()=> 'yaml'});ctx.loadMonacoLanguageContribution=()=>pending.promise;
 const run=await handlerFrom(convertActionsSource,'const conversionGuard =','// handleConvert 结束','handleConvert',ctx);const task=run('yaml');await new Promise(r=>setImmediate(r));ctx.outputEditor.model.version++;pending.resolve();await task;assert.deepEqual(ctx.writes,[]);
});

test('actual upload handler keeps the latest file and ignores edits made during FileReader',async()=>{
 for(const scenario of ['repeated','input-edit','output-edit','close']){
  const ctx=context(),readers=[];ctx.FileReader=class {readAsText(){readers.push(this);}};
  const run=await handlerFrom(fileImportSource,'const inputFileGuard =','// 文件上传','processInputFileUpload',ctx);
  const file={name:'a.json',size:20,type:'application/json'};const first=run(file);
  if(scenario==='repeated'){const second=run(file);readers[1].onload({target:{result:'new'}});await second;}
  else if(scenario==='input-edit')ctx.inputEditor.model.version++;
  else if(scenario==='output-edit')ctx.outputEditor.model.version++;
  else ctx.isTabPageClosing.value=true;
  readers[0].onload({target:{result:'old'}});await first;
  assert.deepEqual(ctx.writes,scenario==='repeated'?['new',['','json']]:[]);
 }
});

test('actual upload handler falls back cleanly when FileReader is unavailable',async()=>{
 {
  const ctx=context();ctx.FileReader=undefined;ctx.Response=undefined;
  const run=await handlerFrom(fileImportSource,'const inputFileGuard =','// 文件上传','processInputFileUpload',ctx);
  await run({name:'a.json',size:12,type:'application/json',text:async()=>'{"ok":true}'});
  assert.deepEqual(ctx.writes,['{"ok":true}',['','json']]);
  assert.deepEqual(ctx.errors,[]);
 }
 {
  const ctx=context();ctx.FileReader=undefined;
  ctx.Response=class {constructor(file){this.file=file;} async text(){return this.file.raw;}};
  const run=await handlerFrom(fileImportSource,'const inputFileGuard =','// 文件上传','processInputFileUpload',ctx);
  await run({name:'b.json',size:14,type:'application/json',raw:'{"via":"resp"}'});
  assert.deepEqual(ctx.writes,['{"via":"resp"}',['','json']]);
  assert.deepEqual(ctx.errors,[]);
 }
 {
  const ctx=context();ctx.FileReader=undefined;ctx.Response=undefined;
  const run=await handlerFrom(fileImportSource,'const inputFileGuard =','// 文件上传','processInputFileUpload',ctx);
  await run({name:'c.json',size:10,type:'application/json'});
  assert.deepEqual(ctx.writes,[]);
  assert.equal(ctx.errors.length,1);
 }
});

test('actual fold handler locks before its timer, rejects stale output and releases on failure', async () => {
 for (const scenario of ['success','changed','closed','rejected']) {
  const ctx=context(),timers=[],unmount=[];let folds=0,reveals=0;const pending=deferred();
  ctx.outputEditor.getVisibleRanges=()=>[{startLineNumber:1,endLineNumber:5}];ctx.outputEditor.revealLineInCenter=()=>reveals++;
  Object.assign(ctx,{setTimeout:fn=>{timers.push(fn);return timers.length;},clearTimeout:()=>{},onBeforeUnmount:fn=>unmount.push(fn),
    isFoldOperationLocked:false,ensureCollapseFeatureAvailable:()=>true,prepareJsonOutputForFolding:async()=>'{"a":{}}',
    selectedLevel:{value:1},maxFoldableLevel:{value:null},resolveMaxFoldableLevel:()=>pending.promise,
    foldByIndentation:async()=>{folds++;return {targetRegionCount:1,firstTargetLevelLine:10};},showMessageWarning:()=>{},
    shouldPrecomputeFoldingInfo:()=>false});
  const run=await handler('// 折叠定时器归属于当前工作台','// handleLevelAction 结束','handleLevelAction',ctx);
  run();run();assert.equal(timers.length,1,'second click must not enqueue another fold');assert.equal(ctx.isFoldOperationLocked,true);
  timers.shift()();await Promise.resolve();
  if(scenario==='changed')ctx.outputEditor.model.version++;
  if(scenario==='closed'){ctx.isTabPageClosing.value=true;for(const dispose of unmount)dispose();}
  if(scenario==='rejected')pending.reject(new Error('fold failed'));else pending.resolve(3);
  await new Promise(r=>setImmediate(r));
  assert.equal(folds,scenario==='success'?1:0);assert.equal(ctx.isFoldOperationLocked,false);
  if(scenario==='success'){ctx.outputEditor.model.version++;timers.shift()();assert.equal(reveals,0,'delayed refresh must not touch newer output');}
  assert.equal(ctx.errors.length,scenario==='rejected'?1:0);
 }
});

test('actual fold preparation reuses JSON output without flattening text and preserves whitespace fallback', async () => {
 for (const lines of [['{', '"a": 1', '}'], ['', '  ', '{', '}'], [' ', '\t', '\u00a0', '\uFEFF'], [' '.repeat(1024 * 1024) + '{}']]) {
  const ctx=context();let lineReads=0,configs=[],formats=0;
  ctx.outputEditor.getValue=()=>assert.fail('fold preparation must not read the full preview');
  Object.assign(ctx.outputEditor.model,{getLineCount:()=>lines.length,getLineContent:line=>{lineReads++;return lines[line-1];}});
  ctx.updateOutputEditorConfig=(...args)=>configs.push(args);
  ctx.jsonEngine={formatInput:()=>{formats++;return {formatted:'{}'};},formatText:()=>{formats++;return '{}';}};
  const prepare=await handler('const prepareJsonOutputForFolding =','// 折叠定时器归属于当前工作台','prepareJsonOutputForFolding',ctx);
  assert.equal(await prepare(),true);
  const blank=lines.every(line=>!line.trim());
  assert.equal(formats,blank?1:0);
  if (blank) assert.equal(configs.length,0);
  else assert.deepEqual(configs,[['json',true,undefined,{skipTokenization:true,skipRefreshFoldableLevel:true}]]);
  assert.equal(lineReads,blank?lines.length:lines.findIndex(line=>line.trim())+1);
 }
});

test('actual fold preparation formats empty preview asynchronously via worker and releases formatted result', async () => {
 const ctx=context();
 Object.assign(ctx.outputEditor.model,{getLineCount:()=>1,getLineContent:()=>''});
 const formattedPayload={formatted:'{\n  "a": 1\n}'};
 Object.assign(ctx,{
  indentSize:{value:2},arrayNewLine:{value:true},encodingMode:{value:false},cancelPendingLevelAnalysis:()=>{},
  repair:{busy:{value:false},format:async()=>formattedPayload},
 });
 ctx.inputEditor.text='{"a":1}';
 const prepare=await handler('const prepareJsonOutputForFolding =','// 折叠定时器归属于当前工作台','prepareJsonOutputForFolding',ctx);
 assert.equal(await prepare(),true);
 assert.equal(formattedPayload.formatted,'');
 assert.deepEqual(ctx.writes,[['{\n  "a": 1\n}','json']]);

 const abortedCtx=context();
 Object.assign(abortedCtx.outputEditor.model,{getLineCount:()=>1,getLineContent:()=>''});
 Object.assign(abortedCtx,{
  indentSize:{value:2},arrayNewLine:{value:true},encodingMode:{value:false},cancelPendingLevelAnalysis:()=>{},
  repair:{busy:{value:false},format:async()=>{const err=new Error('aborted');err.name='AbortError';throw err;}},
 });
 abortedCtx.inputEditor.text='{"a":1}';
 const abortedPrepare=await handler('const prepareJsonOutputForFolding =','// 折叠定时器归属于当前工作台','prepareJsonOutputForFolding',abortedCtx);
 assert.equal(await abortedPrepare(),false);
 assert.deepEqual(abortedCtx.errors,[]);
});

test('actual fold handler does not schedule summary work when a level has no target regions', async () => {
 const ctx=context(),timers=[];
 Object.assign(ctx,{setTimeout:fn=>{timers.push(fn);return timers.length;},clearTimeout:()=>{},onBeforeUnmount:()=>{},
  isFoldOperationLocked:false,ensureCollapseFeatureAvailable:()=>true,prepareJsonOutputForFolding:()=>true,
  selectedLevel:{value:7},maxFoldableLevel:{value:null},resolveMaxFoldableLevel:async()=>10,
  foldByIndentation:async()=>({targetRegionCount:0}),showMessageWarning:()=>{},
  precomputeFoldingInfo:()=>assert.fail('a targetless fold must not start summary work')});
 const run=await handler('// 折叠定时器归属于当前工作台','// handleLevelAction 结束','handleLevelAction',ctx);
 run();timers.shift()();await new Promise(r=>setImmediate(r));
 assert.equal(timers.length,0);
 assert.equal(ctx.isFoldOperationLocked,false);
});

test('actual upload handler resets stale level state on valid upload and leaves it intact on failure or supersession', async () => {
 {
  const ctx=context();ctx.maxLevel.value=15;ctx.selectedLevel.value=15;ctx.maxFoldableLevel.value=15;
  const run=await handlerFrom(fileImportSource,'const inputFileGuard =','// 文件上传','processInputFileUpload',ctx);
  await run({name:'small.json',size:10,type:'application/json',text:async()=>'{"a":1}'});
  assert.equal(ctx.maxLevel.value,0);
  assert.equal(ctx.selectedLevel.value,0);
  assert.equal(ctx.maxFoldableLevel.value,null);
 }
 {
  const ctx=context();ctx.maxLevel.value=15;ctx.selectedLevel.value=15;ctx.maxFoldableLevel.value=15;
  const run=await handlerFrom(fileImportSource,'const inputFileGuard =','// 文件上传','processInputFileUpload',ctx);
  await run({name:'bad.txt',size:10,type:'text/plain',text:async()=>'oops'});
  assert.equal(ctx.maxLevel.value,15);
  assert.equal(ctx.selectedLevel.value,15);
  assert.equal(ctx.maxFoldableLevel.value,15);
 }
 {
  const ctx=context();ctx.maxLevel.value=15;ctx.selectedLevel.value=15;ctx.maxFoldableLevel.value=15;
  const pending=deferred();
  const run=await handlerFrom(fileImportSource,'const inputFileGuard =','// 文件上传','processInputFileUpload',ctx);
  const first=run({name:'first.json',size:10,type:'application/json',text:()=>pending.promise});
  ctx.inputEditor.model.version++;
  pending.resolve('{"a":1}');
  await first;
  assert.equal(ctx.maxLevel.value,15);
  assert.equal(ctx.selectedLevel.value,15);
  assert.equal(ctx.maxFoldableLevel.value,15);
 }
});

test('parse error markers clear on model disposal and never retain a previous model when clearing another', async () => {
 class MockParseError extends Error {
  constructor(message,lineNumber,columnNumber){super(message);this.lineNumber=lineNumber;this.columnNumber=columnNumber;}
 }
 function trackableModel(){
  const listeners={change:[],dispose:[]},disposedListeners=[];
  return {
   disposed:false,listeners,disposedListeners,
   isDisposed(){return this.disposed;},
   getLineCount:()=>10,getLineMaxColumn:()=>20,
   onDidChangeContent(cb){listeners.change.push(cb);return {dispose(){disposedListeners.push('change');}};},
   onWillDispose(cb){listeners.dispose.push(cb);return {dispose(){disposedListeners.push('dispose');}};},
  };
 }
 const markers=[];
 const ctx=context();
 Object.assign(ctx,{
  props:{locale:'zh'},JsonInputParseError:MockParseError,formatJsonParseErrorMessage:err=>err.message,
  monacoApi:{MarkerSeverity:{Error:8},editor:{setModelMarkers:(model,owner,entries)=>markers.push({model,owner,entries})}},
 });
 const {clearParseErrorMarker,revealParseErrorInInputEditor}=await handler(
  'const FORMAT_PARSE_ERROR_MARKER_OWNER =',
  '// 格式化 JSON',
  '{ clearParseErrorMarker, revealParseErrorInInputEditor }',
  ctx,
 );

 const model1=trackableModel();
 ctx.inputEditor={getModel:()=>model1,setPosition(){},revealPositionInCenterIfOutsideViewport(){},focus(){}};
 revealParseErrorInInputEditor(new MockParseError('bad json',2,5));
 assert.equal(model1.listeners.change.length,1);
 assert.equal(model1.listeners.dispose.length,1);
 assert.equal(markers.length,1);

 model1.listeners.dispose[0]();
 assert.deepEqual(model1.disposedListeners,['change','dispose']);
 assert.equal(markers.length,2);
 assert.deepEqual(markers[1],{model:model1,owner:'json-tool-parse-error',entries:[]});

 revealParseErrorInInputEditor(new MockParseError('bad json again',3,2));
 const model2=trackableModel();
 markers.length=0;
 model1.disposedListeners.length=0;
 clearParseErrorMarker(model2);
 assert.deepEqual(model1.disposedListeners,['change','dispose']);
 assert.deepEqual(markers,[
  {model:model1,owner:'json-tool-parse-error',entries:[]},
  {model:model2,owner:'json-tool-parse-error',entries:[]},
 ]);

 markers.length=0;
 clearParseErrorMarker();
 assert.deepEqual(markers,[]);
});

test('clearInput clears parse markers, clears input edits, and replaces read-only output via setOutputEditorValue', async () => {
 const ctx=context(),clearEditorCalls=[],clearMarkerCalls=[],foldingClearCalls=[],setOutputCalls=[],scheduleCalls=[];
 ctx.clearEditorContent=(target,source)=>clearEditorCalls.push({target,source});
 ctx.clearParseErrorMarker=()=>clearMarkerCalls.push(true);
 ctx.clearOutputFoldingInfo=()=>foldingClearCalls.push(true);
 ctx.setOutputEditorValue=(text,lang,folding)=>{setOutputCalls.push([text,lang,folding]);return true;};
 ctx.scheduleFoldTask=(fn,delay)=>scheduleCalls.push({fn,delay});
 ctx.outputType.value='yaml';
 ctx.maxLevel.value=5;
 ctx.selectedLevel.value=3;

 const clearInput=await handler('const clearInput =','// 复制输出','clearInput',ctx);
 clearInput(false);

 assert.equal(clearMarkerCalls.length,1);
 assert.equal(foldingClearCalls.length,1);
 assert.deepEqual(clearEditorCalls,[{target:ctx.inputEditor,source:'clear-input'}]);
 assert.deepEqual(setOutputCalls,[['','json',true]]);
 assert.equal(ctx.outputType.value,'json');
 assert.equal(ctx.maxLevel.value,0);
 assert.equal(ctx.selectedLevel.value,0);
 assert.equal(scheduleCalls.length,1);
});

test('actual unescapeJSON runs via Worker, clears output on rejection (Option 1), reveals errors and guards stale edits', async () => {
 const ctx = context();
 const warnings = [], successes = [], clearMarkerCalls = [], revealCalls = [];
 const results = [];
 ctx.outputType.value = 'yaml';
 ctx.indentSize = { value: 2 };
 ctx.arrayNewLine = { value: false };
 ctx.encodingMode = { value: true };
 ctx.recursiveUnescape = { value: true };
 ctx.clearParseErrorMarker = () => clearMarkerCalls.push(true);
 ctx.revealParseErrorInInputEditor = (err, text) => revealCalls.push({ err, text });
 ctx.localizeFormatError = err => err.message || 'localized';
 ctx.showMessageWarning = m => warnings.push(m);
 ctx.showMessageSuccess = m => successes.push(m);
 ctx.writeProcessingResultToOutput = (text, kind) => { results.push([text, kind]); ctx.outputType.value = kind; return true; };

 let nextOutcome;
 const unescapeOptions = [];
 ctx.repair = {
  busy: { value: false },
  unescape: async (_value, opts) => {
   unescapeOptions.push(opts);
   return nextOutcome();
  },
 };

 const unescapeJSON = await handler('// 去除 JSON 转义字符（后台 Worker 执行）', '// 压缩并转义功能', 'unescapeJSON', ctx);

 // 1. Success path clears parse error markers and writes result
 ctx.inputEditor.text = '{"payload":"{\\"a\\":1}"}';
 const payloadObj = { text: '{\n  "payload": {\n    "a": 1\n  }\n}', messageKind: 'success', hasInconsistentEscape: false };
 nextOutcome = () => payloadObj;
 await unescapeJSON(true);
 assert.deepEqual(unescapeOptions, [{ indentSize: 2, arrayNewLine: true, preserveNumberLiterals: true, encodingMode: false }]);
 assert.equal(clearMarkerCalls.length, 1);
 assert.equal(payloadObj.text, '');
 assert.deepEqual(results, [['{\n  "payload": {\n    "a": 1\n  }\n}', 'json']]);
 assert.equal(successes.length, 1);

 // 2. Rejection path (invalid-json) clears preview (Option 1), reveals input error, and shows inconsistent warning
 ctx.outputType.value = 'yaml';
 ctx.writes.length = 0;
 nextOutcome = () => {
  const err = Object.assign(new Error('bad json'), { code: 'invalid-json', hasInconsistentEscape: true });
  throw err;
 };
 await unescapeJSON(true);
 assert.deepEqual(ctx.writes, [['', 'json']]);
 assert.equal(ctx.outputType.value, 'json');
 assert.equal(revealCalls.length, 1);
 assert.equal(ctx.errors.length, 1);
 assert.equal(warnings.length, 1);

 // 3. Rejection with illegal-escape clears preview without revealing parse error cursor
 ctx.writes.length = 0; revealCalls.length = 0; ctx.errors.length = 0; warnings.length = 0;
 nextOutcome = () => {
  const err = Object.assign(new Error('illegal'), { code: 'illegal-escape', hasInconsistentEscape: false });
  throw err;
 };
 await unescapeJSON(true);
 assert.deepEqual(ctx.writes, [['', 'json']]);
 assert.equal(revealCalls.length, 0);
 assert.equal(ctx.errors.length, 1);

 // 4. Stale edit / AbortError is ignored without wiping preview
 ctx.writes.length = 0; ctx.errors.length = 0;
 nextOutcome = () => {
  ctx.inputEditor.model.version++;
  throw Object.assign(new Error('invalid'), { code: 'invalid-json' });
 };
 await unescapeJSON(true);
 assert.deepEqual(ctx.writes, []);
 assert.deepEqual(ctx.errors, []);

 ctx.writes.length = 0; ctx.errors.length = 0;
 nextOutcome = () => {
  const err = new Error('Cancelled');
  err.name = 'AbortError';
  throw err;
 };
 await unescapeJSON(true);
 assert.deepEqual(ctx.writes, []);
 assert.deepEqual(ctx.errors, []);
});

test('whole-document replacement helper distinguishes Ctrl+A full replace from incremental edits and flushes', async () => {
 const { isWholeDocumentContentReplacement } = await (async () => {
  const built = await build({
   entryPoints: ['src/utils/monaco/editorEdits.ts'],
   bundle: true, write: false, platform: 'node', format: 'esm',
   plugins: [{ name: 'stub-monaco-runtime', setup(b) {
    b.onResolve({ filter: /monacoRuntime$/ }, () => ({ path: 'monacoRuntime', namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const monacoApi = {};', loader: 'js' }));
   } }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);
 })();

 assert.equal(isWholeDocumentContentReplacement({ isFlush: false, changes: [{ rangeOffset: 0, rangeLength: 10 }] }, 10), true);
 assert.equal(isWholeDocumentContentReplacement({ isFlush: false, changes: [{ rangeOffset: 0, rangeLength: 10 }] }, 25), false);
 assert.equal(isWholeDocumentContentReplacement({ isFlush: false, changes: [{ rangeOffset: 3, rangeLength: 10 }] }, 10), false);
 assert.equal(isWholeDocumentContentReplacement({ isFlush: true, changes: [{ rangeOffset: 0, rangeLength: 10 }] }, 10), false);
 assert.equal(isWholeDocumentContentReplacement({ isFlush: false, changes: [{ rangeOffset: 0, rangeLength: 0 }] }, 0), false);
});

test('compressJSON and compressAndEscapeJSON share guarded pipeline, disable folding, verify outputEditor, and clear preview on illegal-escape', async () => {
 const txt = {
  msgCompressSuccess: 'msgCompressSuccess',
  msgEscapeSuccess: 'msgEscapeSuccess',
  msgNoAvailableEditor: 'msgNoAvailableEditor',
  msgEscapeIllegalRejected: 'msgEscapeIllegalRejected',
  msgCompressFail: e => `compressFail:${e}`,
  msgEscapeFail: e => `escapeFail:${e}`,
 };
 {
  const ctx = context();
  ctx.settingsTxt = { value: txt };
  const successes = [], setCalls = [], clearMarkerCalls = [], foldingClearCalls = [];
  ctx.indentSize = { value: 2 };
  ctx.outputType.value = 'yaml';
  ctx.clearParseErrorMarker = () => clearMarkerCalls.push(true);
  ctx.clearOutputFoldingInfo = () => foldingClearCalls.push(true);
  ctx.showMessageSuccess = m => successes.push(m);
  ctx.setOutputEditorValue = (text, lang, folding) => { setCalls.push([text, lang, folding]); return true; };
  const payloadObj = { formatted: '{"a":1}' };
  const compressCalls = [];
  ctx.repair = {
   busy: { value: false },
   compress: async (_value, opts, escapeOutput) => {
    compressCalls.push({ opts, escapeOutput });
    return payloadObj;
   },
  };
  ctx.inputEditor.text = '{\n  "a": 1\n}';

  const { compressJSON, compressAndEscapeJSON } = await handler('// 压缩 JSON', '// 收缩只改变编辑器折叠状态', '{ compressJSON, compressAndEscapeJSON }', ctx);

  await compressJSON();
  assert.deepEqual(setCalls, [['{"a":1}', 'json', false]]);
  assert.equal(payloadObj.formatted, '');
  assert.equal(ctx.outputType.value, 'json');
  assert.equal(clearMarkerCalls.length, 1);
  assert.equal(foldingClearCalls.length, 1);
  assert.deepEqual(successes, ['msgCompressSuccess']);

  setCalls.length = 0; successes.length = 0;
  const escapedPayload = { formatted: '"{\\"a\\":1}"' };
  ctx.repair.compress = async (_value, opts, escapeOutput) => {
   compressCalls.push({ opts, escapeOutput });
   return escapedPayload;
  };
  await compressAndEscapeJSON();
  assert.deepEqual(setCalls, [['"{\\"a\\":1}"', 'json', false]]);
  assert.equal(escapedPayload.formatted, '');
  assert.deepEqual(successes, ['msgEscapeSuccess']);
  assert.deepEqual(compressCalls.map(c => c.escapeOutput), [false, true]);
 }

 {
  const ctx = context();
  ctx.settingsTxt = { value: txt };
  const successes = [], revealCalls = [];
  ctx.indentSize = { value: 2 };
  ctx.outputType.value = 'yaml';
  ctx.outputEditor = null;
  ctx.showMessageSuccess = m => successes.push(m);
  ctx.revealParseErrorInInputEditor = err => revealCalls.push(err);
  const payloadObj = { formatted: '{"a":1}' };
  ctx.repair = { busy: { value: false }, compress: async () => payloadObj };
  ctx.inputEditor.text = '{"a":1}';
  const compressJSON = await handler('// 压缩 JSON', '// 收缩只改变编辑器折叠状态', 'compressJSON', ctx);
  await compressJSON();
  assert.equal(payloadObj.formatted, '');
  assert.deepEqual(successes, []);
  assert.equal(ctx.outputType.value, 'yaml');
  assert.deepEqual(ctx.errors, ['msgNoAvailableEditor']);
  assert.equal(revealCalls.length, 0);
 }

 {
  const ctx = context();
  ctx.settingsTxt = { value: txt };
  const setCalls = [], revealCalls = [], foldingClearCalls = [];
  ctx.indentSize = { value: 2 };
  ctx.outputType.value = 'yaml';
  ctx.clearOutputFoldingInfo = () => foldingClearCalls.push(true);
  ctx.revealParseErrorInInputEditor = err => revealCalls.push(err);
  ctx.setOutputEditorValue = (text, lang, folding) => { setCalls.push([text, lang, folding]); return true; };
  ctx.repair = {
   busy: { value: false },
   compress: async () => { throw Object.assign(new Error('illegal'), { code: 'illegal-escape' }); },
  };
  ctx.inputEditor.text = '{"a":"\\q"}';
  const compressAndEscapeJSON = await handler('// 压缩 JSON', '// 收缩只改变编辑器折叠状态', 'compressAndEscapeJSON', ctx);
  await compressAndEscapeJSON();
  assert.deepEqual(setCalls, [['', 'json', false]]);
  assert.equal(ctx.outputType.value, 'json');
  assert.equal(foldingClearCalls.length, 1);
  assert.equal(revealCalls.length, 0);
  assert.deepEqual(ctx.errors, ['msgEscapeIllegalRejected']);
 }

 {
  const ctx = context();
  const setCalls = [];
  ctx.indentSize = { value: 2 };
  ctx.setOutputEditorValue = (text, lang, folding) => { setCalls.push([text, lang, folding]); return true; };
  ctx.repair = {
   busy: { value: false },
   compress: async () => {
    const err = new Error('Cancelled');
    err.name = 'AbortError';
    throw err;
   },
  };
  ctx.inputEditor.text = '{"a":1}';
  const compressAndEscapeJSON = await handler('// 压缩 JSON', '// 收缩只改变编辑器折叠状态', 'compressAndEscapeJSON', ctx);
  await compressAndEscapeJSON();
  assert.deepEqual(setCalls, []);
  assert.deepEqual(ctx.errors, []);
 }
});

test('upload triggers onAfterImport only on current valid upload, and setInputEditorValue setModel path notifies onInputContentChanged', async () => {
 {
  const ctx = context();
  const readers = [];
  let importFlushes = 0;
  ctx.FileReader = class { readAsText() { readers.push(this); } };
  ctx.onAfterImport = () => { importFlushes++; };
  const run = await handlerFrom(fileImportSource, 'const inputFileGuard =', '// 文件上传', 'processInputFileUpload', ctx);
  await run({ name: 'invalid.txt', size: 10, type: 'text/plain' });
  assert.equal(importFlushes, 0);

  const stale = run({ name: 'first.json', size: 12, type: 'application/json' });
  const active = run({ name: 'second.json', size: 12, type: 'application/json' });
  readers[1].onload({ target: { result: '{"fresh":1}' } });
  await active;
  readers[0].onload({ target: { result: '{"stale":1}' } });
  await stale;
  assert.equal(importFlushes, 1);
 }

 {
  const editorsSource = await readFile('src/components/workbench/editor/useWorkbenchEditors.ts', 'utf8');
  let changeCalls = 0;
  const oldModel = { disposed: false };
  const nextModel = { getVersionId: () => 2 };
  const ctx = context();
  ctx.shouldUsePreparedJsonModel = () => true;
  ctx.indentSize = { value: 2 };
  ctx.getDisplayIndentSizeForContent = () => 2;
  ctx.monacoApi = { editor: { createModel: () => nextModel } };
  ctx.updateModelDisplayOptions = () => {};
  ctx.forceJsonModelTokenization = () => {};
  ctx.disposeTextModel = (m) => { if (m) m.disposed = true; };
  ctx.refreshInputMarkersListener = () => {};
  ctx.inputContentLanguage = { value: 'json' };
  ctx.updateInputEditorConfig = () => {};
  ctx.getEditorLineCount = () => 3;
  ctx.currentInputLineCount = { value: 1 };
  ctx.inputHasContent = { value: false };
  ctx.scheduleInputLevelAnalysis = () => {};
  ctx.updateLineNumberWidth = () => {};
  ctx.layoutEditorToContainer = () => {};
  ctx.refreshEditorStatus = () => {};
  ctx.inputEditorStatus = {};
  ctx.onInputContentChanged = () => { changeCalls++; };
  ctx.runtime.inputEditor = {
   getModel: () => oldModel,
   setModel: (m) => { ctx.runtime.inputEditor.model = m; },
   model: oldModel,
  };
  const setInputEditorValue = await handlerFrom(editorsSource, 'const setInputEditorValue =', '// 自动保存设置到 localStorage', 'setInputEditorValue', ctx);
  assert.equal(setInputEditorValue('{"ok":true}', 'json'), true);
  assert.equal(changeCalls, 1);
  assert.equal(oldModel.disposed, true);
 }
});
