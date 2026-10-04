import { schema, table, t, SenderError, type InferSchema, type ReducerCtx } from 'spacetimedb/server';
import { ScheduleAt } from 'spacetimedb';
import { normalizeCharacters, createState, advance, applyDecision, fallback, addUsage, worldFor, VERSION, type State, type Action } from '@traycer/sim-core';
const grant=table({name:'sim_grant'},{identity:t.identity().primaryKey()});
const checkpoint=table({name:'sim_checkpoint'},{runId:t.string().primaryKey(),json:t.string()});
const run=table({name:'sim_run',public:true},{runId:t.string().primaryKey(),status:t.string(),version:t.string(),time:t.f64(),speed:t.f64(),active:t.u32(),target:t.u32(),configJson:t.string(),worldJson:t.string(),metricsJson:t.string(),lastWall:t.f64(),leaseUntil:t.f64(),workerEpoch:t.string(),workerIdentity:t.string()});
const student=table({name:'sim_student',public:true},{id:t.string().primaryKey(),runId:t.string().index('btree'),name:t.string(),phase:t.string(),activity:t.string(),x:t.f64(),z:t.f64(),heading:t.f64(),stateJson:t.string()});
const inspection=table({name:'sim_inspection',public:true},{id:t.string().primaryKey(),runId:t.string().index('btree'),personaJson:t.string(),memoryJson:t.string()});
const tray=table({name:'sim_tray_item',public:true},{id:t.string().primaryKey(),runId:t.string().index('btree'),studentId:t.string().index('btree'),foodId:t.string(),served:t.u32(),consumed:t.u32(),remaining:t.u32(),deposited:t.bool()});
const conversation=table({name:'sim_conversation',public:true},{id:t.string().primaryKey(),runId:t.string().index('btree'),json:t.string()});
const invitation=table({name:'sim_invitation',public:true},{id:t.string().primaryKey(),runId:t.string().index('btree'),json:t.string()});
const message=table({name:'sim_message',public:true},{id:t.string().primaryKey(),runId:t.string().index('btree'),conversationId:t.string().index('btree'),time:t.f64(),wall:t.f64(),json:t.string()});
const waste=table({name:'sim_waste_event',public:true},{id:t.string().primaryKey(),runId:t.string().index('btree'),studentId:t.string().index('btree'),time:t.f64(),wall:t.f64(),json:t.string()});
const journal=table({name:'sim_activity_event',public:true},{id:t.string().primaryKey(),runId:t.string().index('btree'),studentId:t.string(),time:t.f64(),wall:t.f64(),json:t.string()});
const summary=table({name:'sim_visit_summary',public:true},{id:t.string().primaryKey(),runId:t.string().index('btree'),wall:t.f64(),json:t.string(),archived:t.bool()});
const job=table({name:'sim_decision_job'},{id:t.string().primaryKey(),runId:t.string().index('btree'),studentId:t.string(),status:t.string().index('btree'),revision:t.u32(),contextJson:t.string(),resultJson:t.string(),source:t.string(),owner:t.string(),epoch:t.string(),generation:t.u32(),deadline:t.f64(),wall:t.f64()});
const attempt=table({name:'sim_api_attempt'},{id:t.string().primaryKey(),runId:t.string().index('btree'),jobId:t.string(),studentId:t.string(),tokens:t.u32(),latencyMs:t.u32(),status:t.string(),model:t.string(),requestId:t.string(),estimated:t.bool(),wall:t.f64()});
const timer=table({name:'sim_tick_schedule'},{scheduledId:t.u64().primaryKey().autoInc(),scheduledAt:t.scheduleAt(),runId:t.string()});
const spacetimedb=schema({grant,checkpoint,run,student,inspection,tray,conversation,invitation,message,waste,journal,summary,job,attempt,timer});
export default spacetimedb;
type Ctx=ReducerCtx<InferSchema<typeof spacetimedb>>;
const ActionPayload=t.object('StudentAction',{kind:t.string(),explanation:t.string(),portions:t.array(t.object('FoodPortion',{foodId:t.string(),grams:t.u32()})),targets:t.array(t.string()),invitationId:t.string(),join:t.bool(),message:t.string(),topic:t.string()});
function now(ctx:Ctx){return Number(ctx.timestamp.microsSinceUnixEpoch/1000n);}
function authorize(ctx:Ctx){if(!ctx.db.grant.identity.find(ctx.sender))throw new SenderError('Operator/worker grant required');}
function load(ctx:Ctx,runId:string):State {const row=ctx.db.checkpoint.runId.find(runId);if(!row)throw new SenderError('Unknown run');return normalizeCharacters(JSON.parse(row.json));}
function worker(ctx:Ctx,runId:string,epoch:string){authorize(ctx);const r=ctx.db.run.runId.find(runId);if(!r||r.workerEpoch!==epoch||r.workerIdentity!==ctx.sender.toHexString()||r.leaseUntil<now(ctx))throw new SenderError('Worker lease lost');return r;}
function deleteRun(ctx:Ctx,runId:string){
  if(!ctx.db.run.runId.find(runId))throw new SenderError('Unknown run');
  for(const table of [ctx.db.student,ctx.db.inspection,ctx.db.tray,ctx.db.conversation,ctx.db.invitation,ctx.db.message,ctx.db.waste,ctx.db.journal,ctx.db.summary,ctx.db.job,ctx.db.attempt]){
    for(const row of table.runId.filter(runId))table.id.delete(row.id);
  }
  for(const row of ctx.db.timer.iter())if(row.runId===runId)ctx.db.timer.scheduledId.delete(row.scheduledId);
  ctx.db.checkpoint.runId.delete(runId);
  ctx.db.run.runId.delete(runId);
}
function persist(ctx:Ctx,s:State){
  const wall=now(ctx),old=ctx.db.run.runId.find(s.runId);
  const r={runId:s.runId,status:s.status,version:VERSION,time:s.time,speed:s.speed,active:Object.keys(s.students).length,target:s.config.population,configJson:JSON.stringify(s.config),worldJson:JSON.stringify({...worldFor(s.config),reservations:Object.entries(s.seats)}),metricsJson:JSON.stringify(s.metrics),lastWall:old?.lastWall??wall,leaseUntil:old?.leaseUntil??0,workerEpoch:old?.workerEpoch??'',workerIdentity:old?.workerIdentity??''};
  if(old)ctx.db.run.runId.update(r);else ctx.db.run.insert(r);
  for(const a of Object.values(s.students)){
    const {memory,persona,tray:items,...rest}=a;
    const row={id:a.id,runId:s.runId,name:a.name,phase:a.phase,activity:a.activity,x:a.position.x,z:a.position.z,heading:a.heading,stateJson:JSON.stringify({...rest,chosenPortions:Object.fromEntries(items.map(p=>[p.foodId,p.chosen]))})};
    if(ctx.db.student.id.find(a.id))ctx.db.student.id.update(row);else ctx.db.student.insert(row);
    const i={id:a.id,runId:s.runId,personaJson:JSON.stringify(persona),memoryJson:JSON.stringify(memory)},previous=ctx.db.inspection.id.find(a.id);
    if(!previous)ctx.db.inspection.insert(i);else if(previous.memoryJson!==i.memoryJson)ctx.db.inspection.id.update(i);
    for(const p of items){const row={id:`${a.id}:${p.foodId}`,runId:s.runId,studentId:a.id,foodId:p.foodId,served:p.served,consumed:p.consumed,remaining:p.remaining,deposited:p.deposited},previous=ctx.db.tray.id.find(row.id);if(!previous)ctx.db.tray.insert(row);else if(previous.consumed!==row.consumed||previous.served!==row.served||previous.deposited!==row.deposited)ctx.db.tray.id.update(row);}
  }
  for(const a of ctx.db.student.runId.filter(s.runId))if(!s.students[a.id]){ctx.db.student.id.delete(a.id);ctx.db.inspection.id.delete(a.id);for(const p of ctx.db.tray.studentId.filter(a.id))ctx.db.tray.id.delete(p.id);}
  for(const [key,table] of [[s.conversations,ctx.db.conversation],[s.invitations,ctx.db.invitation]] as const){for(const [id,value]of Object.entries(key)){const row={id,runId:s.runId,json:JSON.stringify(value)},old=table.id.find(id);if(!old)table.insert(row);else if(old.json!==row.json)table.id.update(row);}for(const row of table.runId.filter(s.runId))if(!key[row.id])table.id.delete(row.id);}
  for(const j of Object.values(s.jobs))if(!ctx.db.job.id.find(j.id))ctx.db.job.insert({id:j.id,runId:s.runId,studentId:j.studentId,status:'pending',revision:j.revision,contextJson:JSON.stringify(j.context),resultJson:'',source:'',owner:'',epoch:'',generation:0,deadline:0,wall});
  for(const j of ctx.db.job.runId.filter(s.runId))if(!s.jobs[j.id]&&['pending','claimed','ready'].includes(j.status))ctx.db.job.id.update({...j,status:'stale',contextJson:'',wall});
  for(const m of s.messages)ctx.db.message.insert({id:m.id,runId:s.runId,conversationId:m.conversationId,time:m.started,wall,json:JSON.stringify(m)});
  for(const w of s.waste)if(!ctx.db.waste.id.find(w.id))ctx.db.waste.insert({id:w.id,runId:s.runId,studentId:w.studentId,time:w.time,wall,json:JSON.stringify(w)});
  for(const e of s.events)ctx.db.journal.insert({id:e.id,runId:s.runId,studentId:e.studentId??'',time:e.time,wall,json:JSON.stringify(e)});
  for(const v of s.completed)ctx.db.summary.insert({id:v.id,runId:s.runId,wall,json:JSON.stringify(v),archived:false});
  s.messages=[];s.waste=[];s.events=[];s.completed=[];
  const cp={runId:s.runId,json:JSON.stringify(s)};if(ctx.db.checkpoint.runId.find(s.runId))ctx.db.checkpoint.runId.update(cp);else ctx.db.checkpoint.insert(cp);
}
export const init=spacetimedb.init(ctx=>{ctx.db.grant.insert({identity:ctx.sender});});
export const grantOperator=spacetimedb.reducer({identity:t.identity()},(ctx,{identity})=>{authorize(ctx);if(!ctx.db.grant.identity.find(identity))ctx.db.grant.insert({identity});});
export const createRun=spacetimedb.reducer({runId:t.string(),configJson:t.string()},(ctx,{runId,configJson})=>{authorize(ctx);if(!/^[-a-zA-Z0-9_]{1,80}$/.test(runId)||ctx.db.run.runId.find(runId))throw new SenderError('Invalid/existing run ID');const s=createState(runId,JSON.parse(configJson));s.status='paused';persist(ctx,s);ctx.db.timer.insert({scheduledId:0n,scheduledAt:ScheduleAt.interval(BigInt(s.config.tickMs)*1000n),runId});});
export const registerWorker=spacetimedb.reducer({runId:t.string(),epoch:t.string()},(ctx,{runId,epoch})=>{authorize(ctx);const r=ctx.db.run.runId.find(runId);if(!r)throw new SenderError('Unknown run');if(r.leaseUntil>now(ctx)&&r.workerEpoch!==epoch)throw new SenderError('Run already has a worker');if(!epoch||epoch.length>100)throw new SenderError('Invalid epoch');ctx.db.run.runId.update({...r,workerEpoch:epoch,workerIdentity:ctx.sender.toHexString(),leaseUntil:now(ctx)+15000,lastWall:now(ctx)});});
export const heartbeatWorker=spacetimedb.reducer({runId:t.string(),epoch:t.string()},(ctx,{runId,epoch})=>{const r=worker(ctx,runId,epoch);ctx.db.run.runId.update({...r,leaseUntil:now(ctx)+15000});});
export const releaseWorker=spacetimedb.reducer({runId:t.string(),epoch:t.string()},(ctx,{runId,epoch})=>{const r=worker(ctx,runId,epoch);ctx.db.run.runId.update({...r,leaseUntil:0});});
export const controlRun=spacetimedb.reducer({runId:t.string(),command:t.string(),value:t.f64()},(ctx,{runId,command,value})=>{authorize(ctx);if(command==='delete'){deleteRun(ctx,runId);return;}const s=load(ctx,runId);if(command==='resume'){const r=ctx.db.run.runId.find(runId)!;if(r.leaseUntil<now(ctx))throw new SenderError('Attach a worker before resuming');s.status=s.resumeStatus??'running';s.resumeStatus=null;}else if(command==='pause'){if(s.status==='running'||s.status==='draining')s.resumeStatus=s.status;s.status='paused';}else if(command==='drain'){s.status='draining';s.resumeStatus=null;}else if(command==='stop'){s.status='stopped';s.resumeStatus=null;}else if(command==='speed'){if(![.5,1,2,4,8].includes(value))throw new SenderError('Unsupported speed');s.speed=value;}else if(command==='population'){const check=createState('validation',{...s.config,population:value});s.config=check.config;s.admissionTarget=Math.min(s.admissionTarget,value);}else throw new SenderError('Unknown command');persist(ctx,s);const r=ctx.db.run.runId.find(runId)!;ctx.db.run.runId.update({...r,lastWall:now(ctx)});});
export const claimDecision=spacetimedb.reducer({runId:t.string(),epoch:t.string(),jobId:t.string()},(ctx,{runId,epoch,jobId})=>{worker(ctx,runId,epoch);const j=ctx.db.job.id.find(jobId);if(!j||j.runId!==runId||j.status!=='pending')throw new SenderError('Job unavailable');const s=load(ctx,runId);if(!['running','draining'].includes(s.status))throw new SenderError('Paused');ctx.db.job.id.update({...j,status:'claimed',owner:ctx.sender.toHexString(),epoch,generation:j.generation+1,deadline:now(ctx)+s.config.jobMs});});
export const recordAttempt=spacetimedb.reducer({runId:t.string(),epoch:t.string(),attemptId:t.string(),jobId:t.string(),tokens:t.u32(),latencyMs:t.u32(),status:t.string(),model:t.string(),requestId:t.string(),estimated:t.bool()},(ctx,args)=>{worker(ctx,args.runId,args.epoch);if(ctx.db.attempt.id.find(args.attemptId))return;const j=ctx.db.job.id.find(args.jobId);if(!j||j.runId!==args.runId||j.owner!==ctx.sender.toHexString()||j.epoch!==args.epoch)throw new SenderError('Attempt job not owned');ctx.db.attempt.insert({id:args.attemptId,runId:args.runId,jobId:args.jobId,studentId:j.studentId,tokens:args.tokens,latencyMs:args.latencyMs,status:args.status.slice(0,100),model:args.model.slice(0,80),requestId:args.requestId.slice(0,120),estimated:args.estimated,wall:now(ctx)});const s=load(ctx,args.runId);addUsage(s,j.studentId,args.tokens);persist(ctx,s);});
export const submitDecision=spacetimedb.reducer({runId:t.string(),epoch:t.string(),jobId:t.string(),generation:t.u32(),action:ActionPayload,source:t.string()},(ctx,{runId,epoch,jobId,generation,action,source})=>{
  worker(ctx,runId,epoch);const j=ctx.db.job.id.find(jobId),json=JSON.stringify(action);if(!j||j.runId!==runId||j.owner!==ctx.sender.toHexString()||j.epoch!==epoch||j.generation!==generation)throw new SenderError('Claim mismatch');
  if(j.status==='applied'){if(j.resultJson!==json)throw new SenderError('Conflicting duplicate');return;}if(!['claimed','ready'].includes(j.status))throw new SenderError('Stale claim');
  if(!['model','fallback'].includes(source))throw new SenderError('Unknown decision source');const s=load(ctx,runId);
  if(['running','draining'].includes(s.status)){try{applyDecision(s,jobId,action as Action,source);}catch(e){throw new SenderError((e as Error).message);}ctx.db.job.id.update({...j,status:'applied',contextJson:'',resultJson:json,source,wall:now(ctx)});persist(ctx,s);}
  else ctx.db.job.id.update({...j,status:'ready',resultJson:json,source,wall:now(ctx)});
});
export const tickWorld=spacetimedb.reducer({onSchedule:timer},{timer:timer.rowType},(ctx,{timer:scheduled})=>{
  if(!ctx.sender.equals(ctx.identity))throw new SenderError('Scheduled invocation only');
  const r=ctx.db.run.runId.find(scheduled.runId);if(!r)return;const s=load(ctx,r.runId),wall=now(ctx);
  if((s.status==='running'||s.status==='draining')&&r.leaseUntil<wall){s.resumeStatus=s.status;s.status='awaiting_worker';}
  if(['running','draining'].includes(s.status)){
    for(const j of ctx.db.job.runId.filter(r.runId)){
      if(!s.jobs[j.id])continue;
      if(j.status==='ready'){try{applyDecision(s,j.id,JSON.parse(j.resultJson),j.source);ctx.db.job.id.update({...j,status:'applied',contextJson:'',wall});}catch{ctx.db.job.id.update({...j,status:'pending',resultJson:'',owner:'',epoch:'',deadline:0});}}
      else if(j.status==='claimed'&&j.deadline<wall){applyDecision(s,j.id,fallback(s.jobs[j.id].context),'fallback');ctx.db.job.id.update({...j,status:'applied',contextJson:'',source:'fallback',wall});}
    }
    const pending=[...ctx.db.summary.runId.filter(r.runId)].filter(v=>!v.archived).length;if(pending>=s.config.maxPendingArchives){s.resumeStatus=s.status==='draining'?'draining':'running';s.status='storage_blocked';}
    advance(s,Math.min(500,Math.max(0,wall-r.lastWall))*s.speed);
  }
  persist(ctx,s);const updated=ctx.db.run.runId.find(r.runId)!;ctx.db.run.runId.update({...updated,lastWall:wall});
});
export const acknowledgeArchive=spacetimedb.reducer({runId:t.string(),epoch:t.string(),visitIds:t.array(t.string())},(ctx,{runId,epoch,visitIds})=>{worker(ctx,runId,epoch);if(visitIds.length>100)throw new SenderError('Batch too large');for(const id of visitIds){const v=ctx.db.summary.id.find(id);if(!v||v.runId!==runId)throw new SenderError('Unknown visit');ctx.db.summary.id.update({...v,archived:true});}});
export const pruneArchive=spacetimedb.reducer({runId:t.string(),epoch:t.string()},(ctx,{runId,epoch})=>{worker(ctx,runId,epoch);const s=load(ctx,runId),cutoff=now(ctx)-s.config.retentionMs;let n=0;
  for(const v of ctx.db.summary.runId.filter(runId)){if(n>=50)break;if(!v.archived||v.wall>cutoff)continue;n++;
    for(const row of ctx.db.waste.studentId.filter(v.id))ctx.db.waste.id.delete(row.id);
    for(const row of ctx.db.journal.runId.filter(runId))if(row.studentId===v.id)ctx.db.journal.id.delete(row.id);
    for(const j of ctx.db.job.runId.filter(runId))if(j.studentId===v.id)ctx.db.job.id.delete(j.id);
    for(const a of ctx.db.attempt.runId.filter(runId))if(a.studentId===v.id)ctx.db.attempt.id.delete(a.id);ctx.db.summary.id.delete(v.id);
  }
  for(const m of ctx.db.message.runId.filter(runId))if(m.wall<cutoff){const data=JSON.parse(m.json);if(data.recipients.every((id:string)=>!s.students[id]&&!ctx.db.summary.id.find(id)))ctx.db.message.id.delete(m.id);}
  for(const e of ctx.db.journal.runId.filter(runId))if(!e.studentId&&e.wall<cutoff)ctx.db.journal.id.delete(e.id);
});
export const workerJobs=spacetimedb.view({name:'worker_jobs',public:true},t.array(job.rowType),ctx=>ctx.db.grant.identity.find(ctx.sender)?['pending','claimed','ready'].flatMap(status=>[...ctx.db.job.status.filter(status)]):[]);
export const workerAttempts=spacetimedb.view({name:'worker_attempts',public:true},t.array(attempt.rowType),ctx=>ctx.db.grant.identity.find(ctx.sender)?[...ctx.db.attempt.iter()]:[]);
export const myAccess=spacetimedb.view({name:'my_access',public:true},t.array(t.row('AccessInfo',{id:t.string().primaryKey(),allowed:t.bool()})),ctx=>[{id:'self',allowed:!!ctx.db.grant.identity.find(ctx.sender)}]);
