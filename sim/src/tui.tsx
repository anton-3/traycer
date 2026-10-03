import { useEffect, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import type { Connection } from './connection';
export function Tui({conn:initial,getConnection,runId,onDetach,errors}:{conn:Connection;getConnection?:()=>Connection;runId:string;onDetach:()=>void;errors:()=>string[]}){
  const conn=getConnection?.()??initial;
  const [,refresh]=useState(0),[selected,setSelected]=useState(0),[view,setView]=useState('students'),[offset,setOffset]=useState(0),[error,setError]=useState('');
  useEffect(()=>{const t=setInterval(()=>refresh(n=>n+1),250);return()=>clearInterval(t);},[]);
  const run=conn.db.run.runId.find(runId),students=[...conn.db.student.iter()].filter(a=>a.runId===runId),a=students[Math.min(selected,students.length-1)],detail=a?JSON.parse(a.stateJson):null;
  const data=a?conn.db.inspection.id.find(a.id):null,memory=data?JSON.parse(data.memoryJson):[],metrics=run?JSON.parse(run.metricsJson):null;
  const jobs=[...conn.db.workerJobs.iter()].filter(j=>j.runId===runId),attempts=[...conn.db.workerAttempts.iter()].filter(a=>a.runId===runId).slice(-100),latency=attempts.length?Math.round(attempts.reduce((n,a)=>n+a.latencyMs,0)/attempts.length):0;
  const control=(command:string,value=0)=>void conn.reducers.controlRun({runId,command,value}).catch(e=>setError(e.message));
  useInput((input,key)=>{if(key.upArrow){setSelected(n=>Math.max(0,n-1));setOffset(0);}if(key.downArrow){setSelected(n=>Math.min(students.length-1,n+1));setOffset(0);}if(key.pageUp)setOffset(n=>n+8);if(key.pageDown)setOffset(n=>Math.max(0,n-8));if(input==='p')control(run?.status==='running'?'pause':'resume');if(input==='+')control('speed',Math.min(8,(run?.speed??1)*2));if(input==='-')control('speed',Math.max(.5,(run?.speed??1)/2));if(input==='d')control('drain');if(input==='i')setView('inspection');if(input==='c')setView('conversations');if(input==='s')setView('students');if(input==='q')onDetach();});
  return <Box flexDirection="column"><Text bold>Traycer · {runId} · {run?.status} · {run?.active}/{run?.target} students · {((run?.time??0)/1000).toFixed(1)}s · {run?.speed}×</Text>
    <Text dimColor>Simulated behavior · p pause/resume · +/- speed · ↑↓ select · i inspect · c conversations · s students · PgUp/PgDn memory · d drain · q detach</Text>
    {view==='students'&&students.slice(0,24).map((s,i)=><Text key={s.id} color={i===selected?'cyan':undefined}>{i===selected?'›':' '} {s.name.padEnd(15)} {s.phase.padEnd(18)} {s.activity.padEnd(12)} {JSON.parse(s.stateJson).explanation.slice(0,70)}</Text>)}
    {view==='inspection'&&a&&<Box flexDirection="column"><Text bold>{a.name} · {detail.decisions} decisions · {detail.tokens} tokens · {detail.fallbacks} fallbacks</Text><Text>{JSON.parse(data!.personaJson).description}</Text><Text>{[...conn.db.tray.iter()].filter(t=>t.studentId===a.id).map(t=>`${t.foodId}: ${t.served}g served / ${t.consumed}g eaten / ${t.remaining}g left`).join(' · ')}</Text>{memory.slice(Math.max(0,memory.length-8-offset),Math.max(0,memory.length-offset)).map((m:{sequence:number;time:number;type:string;detail:unknown})=><Text key={m.sequence}>{(m.time/1000).toFixed(1)}s {m.type}: {JSON.stringify(m.detail).slice(0,180)}</Text>)}</Box>}
    {view==='conversations'&&<Box flexDirection="column">{[...conn.db.conversation.iter()].filter(c=>c.runId===runId).map(c=><Text key={c.id}>{JSON.stringify(JSON.parse(c.json))}</Text>)}{[...conn.db.message.iter()].filter(m=>m.runId===runId).slice(-10).map(m=>{const x=JSON.parse(m.json);return <Text key={m.id}>{x.speakerName}: {x.text}</Text>;})}</Box>}
    <Text bold>Returned trays: {metrics?.trays??0} · completed visits: {metrics?.exited??0} · tokens: {metrics?.tokens??0} · model/fallback: {metrics?.modelDecisions??0}/{metrics?.fallbackDecisions??0}</Text>
    <Text dimColor>Jobs pending/claimed/ready: {['pending','claimed','ready'].map(status=>jobs.filter(j=>j.status===status).length).join('/')} · recent API latency: {latency}ms · recent non-success attempts: {attempts.filter(a=>a.status!=='success').length}</Text>
    <Text>{metrics&&Object.entries(metrics.byFood).map(([food,m])=>{const v=m as {served:number;waste:number};return `${food}: ${v.waste}g wasted (${v.served?Math.round(v.waste/v.served*100):0}% of returned served mass)`;}).join(' · ')}</Text>
    <Text color="yellow">{error||errors().slice(-1)[0]||''}</Text>
  </Box>;
}
