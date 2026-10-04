import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import React from 'react';
import { render } from 'ink';
import { validateConfig, VERSION } from '@traycer/sim-core';
import { loadEnvironment, settings } from './environment';
import { connect, bootstrapOperator, subscribe } from './connection';
import { Service } from './service';
import { resolveBackend } from './llm';
import { Tui } from './tui';
import { readRecording } from './archive';

loadEnvironment();
const {values,positionals}=parseArgs({allowPositionals:true,options:{population:{type:'string'},config:{type:'string'},run:{type:'string'},headless:{type:'boolean'},fake:{type:'boolean'},duration:{type:'string'},visits:{type:'string'},speed:{type:'string'},bootstrap:{type:'boolean'},value:{type:'string'},observer:{type:'boolean'},identity:{type:'string'},uri:{type:'string'},database:{type:'string'}}});
if(values.uri)process.env.SPACETIMEDB_URI=values.uri;
if(values.database)process.env.SPACETIMEDB_DATABASE=values.database;
const command=positionals[0]??'start';
async function main(){
  if(command==='grant'){if(!values.identity||!/^[a-fA-F0-9]{64}$/.test(values.identity))throw Error('--identity must be a 64-digit hexadecimal SpacetimeDB identity');const s=settings();execFileSync('spacetime',['call',s.database,'grant_operator',JSON.stringify(values.identity),'--server',s.uri.replace(/^ws:/,'http:').replace(/^wss:/,'https:'),'--no-config'],{stdio:'inherit'});return;}
  if(command==='replay'){if(!positionals[1])throw Error('Specify an archive .ndjson file');for(const record of await readRecording(resolve(positionals[1]))){console.log(JSON.stringify({visit:record.visitId,reason:record.summary.reason,events:record.events,messages:record.messages},null,2));}return;}
  if(command==='doctor'){console.log(JSON.stringify({node:process.version,spacetime:execFileSync('spacetime',['--version'],{encoding:'utf8'}).trim(),...settings(),keyLoaded:!!(process.env.OPENAI_API_KEY||process.env.OPENROUTER_API_KEY),engineVersion:VERSION}));const conn=await connect({observer:true});await subscribe(conn);console.log(JSON.stringify({connected:true,runs:[...conn.db.run.iter()].map(r=>({id:r.runId,status:r.status,active:r.active}))}));conn.disconnect();return;}
  const conn=await connect({observer:values.observer});
  if(command==='start'||values.bootstrap)await bootstrapOperator(conn);
  if(command==='control'){if(!values.run)throw Error('--run required');await conn.reducers.controlRun({runId:values.run,command:positionals[1],value:Number(values.value??0)});conn.disconnect();return;}
  if(command==='attach'){
    await subscribe(conn,values.run,!values.observer);const runId=values.run??[...conn.db.run.iter()].slice(-1)[0]?.runId;if(!runId)throw Error('No run to attach');
    const app=render(React.createElement(Tui,{conn,runId,errors:()=>[],onDetach:()=>{app.unmount();conn.disconnect();}}));return;
  }
  if(command!=='start')throw Error('Commands: start, attach, control, doctor, replay');
  let config=validateConfig(values.config?JSON.parse(await readFile(resolve(values.config),'utf8')):{});
  if(values.population)config=validateConfig({...config,population:Number(values.population)});
  const backend=values.fake?undefined:await resolveBackend();
  const runId=values.run??`lunch-${randomUUID().slice(0,8)}`;
  await subscribe(conn,runId,true);
  const existing=conn.db.run.runId.find(runId);
  if(!existing)await conn.reducers.createRun({runId,configJson:JSON.stringify(config)});else {if(existing.version!==VERSION)throw Error('Engine version mismatch');config=validateConfig(JSON.parse(existing.configJson));}
  const service=new Service(conn,runId,config,values.fake,backend);await service.start();if(values.speed)await conn.reducers.controlRun({runId,command:'speed',value:Number(values.speed)});
  let app:ReturnType<typeof render>|undefined;
  if(!values.headless&&process.stdin.isTTY)app=render(React.createElement(Tui,{conn,getConnection:()=>service.conn,runId,errors:()=>service.errors,onDetach:()=>{app?.unmount();app=undefined;console.log(`TUI detached; service ${runId} continues. Ctrl-C checkpoints and pauses.`);}}));
  console.log(JSON.stringify({started:runId,population:config.population,model:backend?`${backend.name}:${backend.model}`:'deterministic-fixture',database:settings().database}));
  let shuttingDown=false;
  const stop=async()=>{if(shuttingDown)return;shuttingDown=true;clearInterval(status);clearInterval(limit);app?.unmount();await service.stop();const r=service.conn.db.run.runId.find(runId);console.log(JSON.stringify({stopped:runId,status:r?.status,metrics:r?JSON.parse(r.metricsJson):null,errors:service.errors}));service.conn.disconnect();};
  process.once('SIGINT',()=>void stop());process.once('SIGTERM',()=>void stop());
  const began=Date.now();let last=-1;
  const status=setInterval(()=>{if(app)return;const r=service.conn.db.run.runId.find(runId);if(r&&Math.floor(r.time/10000)!==last){last=Math.floor(r.time/10000);console.log(JSON.stringify({run:runId,time:r.time,status:r.status,active:r.active,metrics:JSON.parse(r.metricsJson)}));}},1000);
  const limit=setInterval(()=>{const r=service.conn.db.run.runId.find(runId);if(values.duration&&Date.now()-began>=Number(values.duration)*1000||values.visits&&r&&JSON.parse(r.metricsJson).exited>=Number(values.visits)||(r?.status==='draining'||r?.status==='stopped')&&r.active===0)void stop();},250);
}
main().catch(e=>{console.error((e as Error).message);process.exit(1);});
