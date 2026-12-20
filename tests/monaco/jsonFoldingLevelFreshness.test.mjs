import assert from 'node:assert/strict';
import test from 'node:test';

import { bundleModule } from '../../scripts/benchmarks/compare-json-repair.mjs';

const { useJsonFoldingLevels }=await bundleModule('src/components/workbench/folding/useJsonFoldingLevels.ts');
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function fixture(){
 const pending=deferred();let toggles=0;
 const model={version:1,disposed:false,getVersionId(){return this.version;},isDisposed(){return this.disposed;},getLanguageId:()=> 'json'};
 const editor={getModel:()=>model,getContribution:()=>({getFoldingModel:()=>pending.promise})};
 let current=editor;const selectedLevel={value:1},maxFoldableLevel={value:null};
 const api=useJsonFoldingLevels({selectedLevel,maxFoldableLevel,getOutputEditor:()=>current});
 const result={regions:{length:1,getStartLineNumber:()=>1,getEndLineNumber:()=>5,isCollapsed:()=>false,toRegion:()=>({})},toggleCollapseState:()=>toggles++};
 return {api,pending,model,selectedLevel,maxFoldableLevel,result,get toggles(){return toggles;},replace:()=>{current={...editor};}};
}
test('folding composable does not toggle regions after content/model/disposal/level changes',async()=>{
 for(const change of [f=>f.model.version++,f=>f.replace(),f=>f.model.disposed=true,f=>f.selectedLevel.value=2]){
  const f=fixture(),task=f.api.foldByIndentation();change(f);f.pending.resolve(f.result);assert.equal((await task).targetRegionCount,0);assert.equal(f.toggles,0);
 }
});
test('folding composable preserves successful folds and does not publish stale max levels',async()=>{
 const f=fixture(),task=f.api.foldByIndentation();f.pending.resolve(f.result);assert.equal((await task).targetRegionCount,1);assert.equal(f.toggles,1);
 const g=fixture();g.maxFoldableLevel.value=15;
 const refresh=g.api.refreshMaxFoldableLevel();
 assert.equal(g.maxFoldableLevel.value,null);
 g.replace();g.pending.resolve(g.result);await refresh;assert.equal(g.maxFoldableLevel.value,null);

 const emptyModel={version:1,disposed:false,getVersionId(){return this.version;},isDisposed(){return this.disposed;},getLanguageId:()=> 'json',getValueLength:()=>0};
 const emptyEditor={getModel:()=>emptyModel,getContribution:()=>assert.fail('empty model should not poll folding model')};
 const hMax={value:15};
 const hApi=useJsonFoldingLevels({selectedLevel:{value:0},maxFoldableLevel:hMax,getOutputEditor:()=>emptyEditor});
 await hApi.refreshMaxFoldableLevel('json');
 assert.equal(hMax.value,0);
});

test('single-line JSON models short-circuit resolveMaxFoldableLevel to 0 without polling folding model', async () => {
 const singleLineModel={version:1,disposed:false,getVersionId:()=>1,isDisposed:()=>false,getLanguageId:()=> 'json',getValueLength:()=>128,getLineCount:()=>1};
 const singleLineEditor={getModel:()=>singleLineModel,getContribution:()=>assert.fail('single-line model should not poll folding model')};
 const api=useJsonFoldingLevels({selectedLevel:{value:1},maxFoldableLevel:{value:null},getOutputEditor:()=>singleLineEditor});
 assert.equal(await api.resolveMaxFoldableLevel(singleLineEditor),0);
});

test('foldByIndentation uses a single toggleCollapseState batch and only materializes changed regions', async () => {
 let toRegionCalls=0;
 const toggles=[];
 const startLines=[1,2,3];
 const endLines=[10,5,4];
 const collapsed=[true,false,true];
 const regions={
  length:3,
  getStartLineNumber:i=>startLines[i],
  getEndLineNumber:i=>endLines[i],
  isCollapsed:i=>collapsed[i],
  toRegion:i=>{toRegionCalls++;return {index:i};},
 };
 const model={version:1,disposed:false,getVersionId:()=>1,isDisposed:()=>false,getLanguageId:()=>'json'};
 const editor={getModel:()=>model,getContribution:()=>({getFoldingModel:async()=>({regions,toggleCollapseState:batch=>toggles.push(batch)})})};
 const api=useJsonFoldingLevels({selectedLevel:{value:2},maxFoldableLevel:{value:3},getOutputEditor:()=>editor});
 const result=await api.foldByIndentation();
 assert.equal(result.targetRegionCount,1);
 assert.equal(result.firstCollapsedLine,2);
 assert.equal(toRegionCalls,2);
 assert.equal(toggles.length,1);
 assert.deepEqual(toggles[0],[{index:0},{index:1}]);
});
