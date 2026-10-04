import {readFile,writeFile} from 'node:fs/promises';
import {validateConfig} from '@traycer/sim-core';
import {loadEnvironment} from '../src/environment';
import {connect,subscribe,bootstrapOperator} from '../src/connection';
import {resolveBackend} from '../src/llm';
import {runtime} from './core-loop-client';
import {resolve} from 'node:path';
import {Service} from '../src/service';
loadEnvironment();process.env.SPACETIMEDB_URI??='wss://maincloud.spacetimedb.com';process.env.SPACETIMEDB_DATABASE??='traycer-agent-sim';
const runId=process.argv[2],config=validateConfig(JSON.parse(await readFile(process.argv[3],'utf8'))),conn=await connect();
await bootstrapOperator(conn);await subscribe(conn,runId,true);
const existing=conn.db.run.runId.find(runId);if(!existing)await conn.reducers.createRun({runId,configJson:JSON.stringify(config)});
else if(JSON.stringify(validateConfig(JSON.parse(existing.configJson)))!==JSON.stringify(config))throw Error('Preview config mismatch');
const service=new Service(conn,runId,config,false,await resolveBackend());const alreadyWarm=existing&&JSON.parse(existing.metricsJson).completedReturns?.trays>=8;await service.start(!alreadyWarm);
await writeFile(resolve(runtime,runId+'-attached.json'),JSON.stringify({runId,epoch:service.epoch,pid:process.pid}));
const stateFile=resolve(runtime,runId+'-preview-state.json');
let saved:{activity?:number}={};try{saved=JSON.parse(await readFile(stateFile,'utf8'))}catch{}
let warm=!!alreadyWarm,lastWall=Date.now(),activity=saved.activity??0,closing=false,busy=false,lastSave=0;
async function stop(){if(closing)return;closing=true;clearInterval(timer);await service.stop();service.conn.disconnect();}
const timer=setInterval(()=>{if(busy)return;busy=true;void (async()=>{
  const r=service.conn.db.run.runId.find(runId);if(!r)return;
  const m=JSON.parse(r.metricsJson);
  if(!warm&&m.completedReturns?.trays>=8&&r.active>0){warm=true;lastWall=Date.now();await service.conn.reducers.controlRun({runId,command:'pause',value:0});console.log(JSON.stringify({ready:true,runId,returned:m.completedReturns.trays}));return;}
  const wall=Date.now();if(warm&&['running','draining'].includes(r.status))activity+=Math.max(0,wall-lastWall);lastWall=wall;
  if(wall-lastSave>=5000){lastSave=wall;await writeFile(stateFile,JSON.stringify({runId,warm,activity}));}
  if(warm&&activity>=300000||r.status==='stopped'){await service.conn.reducers.controlRun({runId,command:'stop',value:0});await stop();}
})().catch(e=>console.error(e)).finally(()=>busy=false);},500);
process.once('SIGINT',()=>void stop());process.once('SIGTERM',()=>void stop());
