/** Isolated fake-provider rehearsal: no cloud writes, model calls, or selected demo changes. */
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {createState,advance,applyDecision,validateConfig,type Config} from '@traycer/sim-core';
import {FakeProvider} from '../src/llm';
const config=validateConfig({population:20,cohortSize:40,seed:42,menu:[{id:'pizza',name:'Pizza',description:'Cheese pizza',maxGrams:140,tags:['vegetarian']},{id:'rice',name:'Rice',description:'Rice',maxGrams:180,tags:['vegan']},{id:'salad',name:'Salad',description:'Salad',maxGrams:90,tags:['vegan']},{id:'hot_dog',name:'Hot dog',description:'Hot dog',maxGrams:120,tags:[]} ]});
async function run(id:string,c:Config){const s=createState(id,c),provider=new FakeProvider();const quotes:unknown[]=[];
 for(let i=0;i<18000&&s.status!=='stopped';i++){advance(s,200);for(const j of Object.values(s.jobs)){if(!s.jobs[j.id])continue;const result=await provider.decide(j.context,c,j.id,async()=>{});applyDecision(s,j.id,result.action,result.source)}quotes.push(...s.messages);s.waste=[];s.events=[];s.messages=[];s.completed=[];}
 assert.equal(s.metrics.entered,40);assert.equal(s.metrics.exited,40);assert.equal(s.metrics.completedReturns!.trays,40);assert.equal(s.status,'stopped');
 return {runId:id,status:s.status,config:c,metrics:s.metrics,quotes:quotes.slice(-10)};
}
const runs=[await run('fixture-baseline',config),await run('fixture-repeat',config),await run('fixture-candidate',validateConfig({...config,menu:config.menu.map(f=>f.id==='pizza'?{...f,id:'flatbread',name:'Small flatbread',maxGrams:100,preferenceKey:'pizza'}:f)}))];
assert.deepEqual(runs[0].metrics.completedReturns,runs[1].metrics.completedReturns);
await writeFile('/tmp/traycer-core-loop-fixture.json',JSON.stringify({runs}));console.log(JSON.stringify({verified:true,admissions:runs.map(r=>r.metrics.entered),returns:runs.map(r=>r.metrics.completedReturns!.trays),pairedRepeat:true,replacementId:runs[2].config.menu[0].id,modelCalls:0}));
