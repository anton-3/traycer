import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {readdir,readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createState,advance,applyDecision,scriptedDecision,contextFor,validateConfig,type Config,type State} from '@traycer/sim-core';
import {loadEnvironment,ROOT_DIR} from '../src/environment';
import {connect,subscribe,bootstrapOperator} from '../src/connection';
import {Service} from '../src/service';
import {resolveBackend} from '../src/llm';
import {archiveVisits,ARCHIVES} from '../src/archive';
import {api,runtime} from './core-loop-client';
loadEnvironment();
process.env.SPACETIMEDB_URI??='wss://maincloud.spacetimedb.com';process.env.SPACETIMEDB_DATABASE??='traycer-agent-sim';
let capabilityProcess:ReturnType<typeof spawn>|undefined;
const jid=process.argv[2];let job=await api('/jobs/'+jid);const options=job.options;
let deadline=Date.now()+(options.preparationMinutes??60)*60000;
const python=process.env.CORE_LOOP_PYTHON??(existsSync(resolve(ROOT_DIR,'.venv/bin/python'))?resolve(ROOT_DIR,'.venv/bin/python'):'python');
async function capability(command:string,input?:unknown):Promise<any>{
  return new Promise((resolveResult,reject)=>{const p=capabilityProcess=spawn(python,['-m','core_loop.capabilities',command],{cwd:ROOT_DIR,stdio:['pipe','pipe','pipe']});let out='',err='';p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>err+=d);p.on('error',reject);p.on('close',code=>{if(code)reject(Error(err));else try{resolveResult(JSON.parse(out))}catch(e){reject(e)}});p.stdin.end(input?JSON.stringify(input):'');});
}
async function checkpoint(stage:string){job.stage=stage;job.status='running';job.error=null;job.updatedAt=new Date().toISOString();await api('/jobs/'+jid,job);if(Date.now()>deadline)throw Error('Preparation timeout');}
async function record(kind:string,payload:unknown,parent?:string,evidenceId?:string){return (await api('/records/'+kind,{role:kind==='finding'?'lebron':kind==='recommendation'?'gordon':'coordinator',payload,parent,evidenceId,id:`${jid}-${kind}`})).id;}
function scripted(config:Config):State{
  const s=createState('calibration',config);
  for(let i=0;i<18000&&s.status!=='stopped';i++){
    advance(s,200);for(const j of Object.values(s.jobs))if(s.jobs[j.id])applyDecision(s,j.id,scriptedDecision(contextFor(s,s.students[j.studentId])),'scripted');
    s.waste=[];s.messages=[];s.events=[];s.completed=[];
  }
  if(s.status!=='stopped')throw Error('Calibration cohort stuck');return s;
}
function residuals(metrics:State['metrics'],e:any){return Object.fromEntries(Object.entries(e.totals).map(([id,t]:[string,any])=>[id,(metrics.completedReturns?.byFood[id]?.waste??0)/(metrics.completedReturns?.trays||1)-t.gramsPerTray]));}
function fit(config:Config,e:any){
  let best=config;let achieved=scripted(best).metrics;const score=(m:State['metrics'])=>Object.entries(residuals(m,e)).reduce((n,[id,error])=>n+(error/Math.max(e.totals[id].gramsPerTray,5))**2,0);let loss=score(achieved),evaluations=1;
  for(let pass=0;pass<3;pass++)for(const food of config.menu){
    const center=best.preferenceShiftByFood[food.id]??0,grid=pass===0?[-.75,-.5,-.25,0,.25,.5,.75]:[center-.125/(pass),center,center+.125/(pass)];
    for(const shift of grid){if(shift<-.75||shift>.75)continue;const c=validateConfig({...best,preferenceShiftByFood:{...best.preferenceShiftByFood,[food.id]:shift}}),m=scripted(c).metrics;const value=score(m);evaluations++;if(value<loss){best=c;achieved=m;loss=value;}}
  }
  return {config:best,metrics:achieved,residuals:residuals(achieved,e),loss,evaluations};
}
let active:Service|undefined;
async function measured(label:string,config:Config){
  const runId=`${jid}-${label}`;job.runs[label]??=runId;await checkpoint(label);
  const conn=await connect();let service:Service;
  try{await bootstrapOperator(conn);await subscribe(conn,runId,true);
  const existing=conn.db.run.runId.find(runId);
  if(!existing)await conn.reducers.createRun({runId,configJson:JSON.stringify(config)});
  else if(JSON.stringify(validateConfig(JSON.parse(existing.configJson)))!==JSON.stringify(validateConfig(config)))throw Error('Existing run configuration mismatch');
  const backend=options.fake?undefined:await resolveBackend();
  service=active=new Service(conn,runId,config,!!options.fake,backend);
  }catch(error){conn.disconnect();throw error}
  let timedOut=false;
  try{
    if(conn.db.run.runId.find(runId)?.status!=='stopped'){
      await service.start();const limit=Math.min(deadline,Date.now()+(options.runMinutes??15)*60000);
      while(conn.db.run.runId.find(runId)?.status!=='stopped'){
        if(Date.now()>limit){timedOut=true;await conn.reducers.controlRun({runId,command:'pause',value:0});throw Error('Measured run timeout: '+runId)}
        await new Promise(r=>setTimeout(r,500));
      }
    }
    // Freeze evidence before simulation retention can prune the visits.
    const r=service.conn.db.run.runId.find(runId)!;const metrics=JSON.parse(r.metricsJson);
    const summaries=[...service.conn.db.summary.iter()].filter(v=>v.runId===runId).map(v=>JSON.parse(v.json));
    const messages=[...service.conn.db.message.iter()].filter(v=>v.runId===runId).map(v=>JSON.parse(v.json));
    await archiveVisits(service.conn,runId,service.epoch).catch(()=>{});
    const dir=resolve(ARCHIVES,runId);if(existsSync(dir))for(const file of await readdir(dir)){if(!file.endsWith('.ndjson'))continue;const record=JSON.parse((await readFile(resolve(dir,file),'utf8')).trim()).record;if(!summaries.some(s=>s.id===record.summary.id))summaries.push(record.summary);for(const m of record.messages)if(!messages.some(x=>x.id===m.id))messages.push(m);}
    if(metrics.entered!==40||metrics.exited!==40||metrics.completedReturns?.trays!==40)throw Error('Incomplete cohort');
    return {runId,status:r.status,metrics,config:JSON.parse(r.configJson),forcedExits:summaries.filter(s=>s.reason!=='normal').length,quotes:messages.slice(-20).map(m=>({speaker:m.speakerName,text:m.text})),summaries,timedOut};
  }finally{await service.stop();service.conn.disconnect();active=undefined;}
}
const interrupt=()=>{capabilityProcess?.kill('SIGTERM');void (async()=>{await active?.stop();process.exit(1)})()};process.once('SIGTERM',interrupt);process.once('SIGINT',interrupt);
try{
  if(job.status==='complete')process.exit(0);
  await mkdir(runtime,{recursive:true});
  await checkpoint('evidence');let e;
  if(job.records.evidence)e=await api('/records/'+job.records.evidence);
  else{e=options.evidenceFile?JSON.parse(await readFile(options.evidenceFile,'utf8')):await capability('evidence');job.records.evidence=await record('evidence',e);await checkpoint('finding');}
  if(!job.records.finding){const target=Object.keys(e.totals).sort((a,b)=>e.totals[b].gramsPerTray-e.totals[a].gramsPerTray)[0];job.records.finding=await record('finding',{evidenceId:job.records.evidence,targetFood:target,gramsPerTray:e.totals[target].gramsPerTray,supportingFigures:e.totals[target],explanation:`${target} has the highest eligible leftover mass per accepted tray (${e.totals[target].gramsPerTray.toFixed(1)} g/tray).`},undefined,job.records.evidence);}
  await checkpoint('calibration');
  const base=validateConfig({seed:42,population:20,cohortSize:40,menu:Object.entries(e.referencePortions).map(([id,maxGrams])=>({id,name:id.replace('_',' '),description:`Standard ${id.replace('_',' ')}.`,maxGrams,tags:id==='hot_dog'?[]:['vegetarian']}))});
  job.calibration??=fit(base,e);await checkpoint('baseline');
  job.results??={};if(!job.results.baseline)job.results.baseline=await measured('baseline',job.calibration.config);await checkpoint('recommendation');
  if(!job.records.recommendation){
    const finding=await api('/records/'+job.records.finding);
    const assumptions={pizza:['dough','tomato sauce','cheese'],rice:['rice','cooking water','basic seasoning'],salad:['leafy greens','vegetables','dressing ingredients'],hot_dog:['sausage','bun','condiments'],pantry:['water','salt','pepper','cooking oil']};
    const draft=resolve(runtime,`${jid}-recommendation-draft.json`);
    const rec=existsSync(draft)?JSON.parse(await readFile(draft,'utf8')):options.recommendationFile?JSON.parse(await readFile(options.recommendationFile,'utf8')):await capability('recommend',{_attemptLog:resolve(runtime,`${jid}-recipe-attempts.jsonl`),finding,ingredientAssumptions:assumptions,servingCeilings:e.referencePortions,baselineQuotes:job.results.baseline.quotes});
    await writeFile(draft,JSON.stringify(rec));
    job.records.recommendation=await record('recommendation',rec,job.records.finding,job.records.evidence);
  }
  const rec=await api('/records/'+job.records.recommendation);const candidate=validateConfig({...job.calibration.config,menu:rec.menu.map((d:any)=>({id:d.id,name:d.displayName,description:d.description,maxGrams:d.maxGrams,tags:d.tags,preferenceKey:d.preferenceKey}))});
  await checkpoint('repeat');if(!job.results.repeat)job.results.repeat=await measured('repeat',job.calibration.config);
  await checkpoint('candidate');if(!job.results.candidate)job.results.candidate=await measured('candidate',candidate);
  await checkpoint('test');
  const runs=[job.results.baseline,job.results.repeat,job.results.candidate];const means=runs.map(r=>Object.values(r.metrics.completedReturns.byFood).reduce((n:number,v:any)=>n+v.waste,0)/r.metrics.completedReturns.trays);const [b,r,c]=means,noiseGap=Math.abs(b-r),reduction=b-c;
  const comparison={baseline:b,repeat:r,candidate:c,noiseGap,reduction,savingsPercent:b?100*reduction/b:null,verdict:!b?'no percentage comparison':reduction<0?'increased waste':reduction>noiseGap?'reduction observed':'inconclusive'};
  const test={recommendationId:job.records.recommendation,evidenceId:job.records.evidence,seed:42,runIds:runs.map(r=>r.runId),runs,configurations:{baseline:job.calibration.config,repeat:job.calibration.config,candidate},scriptedCalibration:job.calibration,modelResiduals:{baseline:residuals(runs[0].metrics,e),repeat:residuals(runs[1].metrics,e)},comparison,completedAt:new Date().toISOString(),provider:options.fake?'fake':'model'};
  job.records.test=await record('test',test,job.records.recommendation,job.records.evidence);
  await api('/select',{testId:job.records.test});job.stage='complete';job.status='complete';await api('/jobs/'+jid,job);console.log(JSON.stringify(job));
}catch(error){job.status='failed';job.error=String(error);await api('/jobs/'+jid,job);console.error(error);process.exitCode=1;}
