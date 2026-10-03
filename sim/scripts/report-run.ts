import {loadEnvironment} from '../src/environment';
import {connect,subscribe} from '../src/connection';
loadEnvironment();const c=await connect({observer:true});await subscribe(c,process.argv[2]);
for(const r of c.db.run.iter()){
 const students=[...c.db.student.iter()].filter(a=>a.runId===r.runId),summaries=[...c.db.summary.iter()].filter(a=>a.runId===r.runId).map(a=>JSON.parse(a.json)),messages=[...c.db.message.iter()].filter(a=>a.runId===r.runId).map(a=>JSON.parse(a.json));
 const visits=summaries.map(v=>v.student),all=[...visits,...students.map(a=>({...JSON.parse(a.stateJson),memory:JSON.parse(c.db.inspection.id.find(a.id)!.memoryJson)}))];
 const joins=all.flatMap(a=>a.memory.filter((m:{type:string;detail?:{reason?:string}})=>m.type==='conversation_joined')),declines=all.flatMap(a=>a.memory.filter((m:{type:string;detail?:{reason?:string}})=>m.type==='invitation_ended'&&m.detail?.reason==='declined'));
 console.log(JSON.stringify({run:r.runId,status:r.status,timeSec:r.time/1000,active:r.active,metrics:JSON.parse(r.metricsJson),completed:summaries.length,archived:[...c.db.summary.iter()].filter(v=>v.runId===r.runId&&v.archived).length,normal:summaries.filter(s=>s.reason==='normal').length,forced:summaries.filter(s=>s.reason!=='normal').length,meanVisitSec:summaries.length?summaries.reduce((n,s)=>n+(s.exited-s.entered)/1000,0)/summaries.length:0,messages:messages.length,groups:new Set(messages.map(m=>m.conversationId)).size,joins:joins.length,declines:declines.length,phases:Object.fromEntries([...new Set(students.map(a=>a.phase))].map(p=>[p,students.filter(a=>a.phase===p).length])),sampleDialogue:messages.slice(-3).map(m=>({speaker:m.speakerName,text:m.text}))}));
}c.disconnect();
