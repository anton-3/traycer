import { randomUUID } from 'node:crypto';
import { fallback, type Config, type DecisionContext } from '@traycer/sim-core';
import { OpenAIProvider, FakeProvider, wireAction, type Backend } from './llm';
import { settings } from './environment';
import { archiveVisits } from './archive';
import type { Connection } from './connection';
import { connect, subscribe } from './connection';
export class Service {
  readonly epoch=randomUUID();private busy=new Set<string>();private closing=false;private archiveBusy=false;private intervals:ReturnType<typeof setInterval>[]=[];
  private tasks=new Set<Promise<void>>();private archiveTask:Promise<void>|undefined;
  private abort=new AbortController();private recovering=false;private nextReconnect=0;private reconnectDelay=500;private stalled=false;readonly errors:string[]=[];
  constructor(public conn:Connection,readonly runId:string,readonly config:Config,readonly fake=false,readonly backend?:Backend){}
  private warn(e:unknown){this.errors.push((e as Error).message.slice(0,240));if(this.errors.length>20)this.errors.shift();}
  async start(resume=true){await this.conn.reducers.registerWorker({runId:this.runId,epoch:this.epoch});if(resume)await this.conn.reducers.controlRun({runId:this.runId,command:'resume',value:0});
    const provider=this.fake?new FakeProvider():new OpenAIProvider(this.backend!.model,this.backend!.client,this.backend!.name==='openrouter');
    this.intervals.push(setInterval(()=>{
      if(this.closing||!this.conn.isActive||this.recovering)return;const r=this.conn.db.run.runId.find(this.runId);if(!r||!['running','draining'].includes(r.status))return;
      if(Date.now()-r.lastWall>5000){if(!this.stalled)this.warn(Error('Simulation clock stalled; inspect spacetime logs for reducer errors'));this.stalled=true;}else this.stalled=false;
      const jobs=[...this.conn.db.workerJobs.iter()].filter(j=>j.runId===this.runId&&j.status==='pending'&&!this.busy.has(j.id)).sort((a,b)=>a.wall-b.wall);
      for(const j of jobs){if(this.busy.size>=this.config.concurrency)break;this.busy.add(j.id);const task=this.process(j.id,provider).catch(e=>{if(!this.closing)this.warn(e);}).finally(()=>{this.busy.delete(j.id);this.tasks.delete(task);});this.tasks.add(task);}
    },100));
    this.intervals.push(setInterval(()=>{if(!this.closing&&this.conn.isActive)void this.conn.reducers.heartbeatWorker({runId:this.runId,epoch:this.epoch}).catch(e=>this.warn(e));},5000));
    this.intervals.push(setInterval(()=>{if(!this.closing&&!this.conn.isActive&&!this.recovering&&Date.now()>=this.nextReconnect)void this.recover();},500));
    this.intervals.push(setInterval(()=>{if(this.closing||!this.conn.isActive||this.recovering||this.archiveBusy)return;this.archiveBusy=true;this.archiveTask=archiveVisits(this.conn,this.runId,this.epoch).then(async()=>{const r=this.conn.db.run.runId.find(this.runId);if(r?.status==='storage_blocked'&&[...this.conn.db.summary.iter()].filter(v=>v.runId===this.runId&&!v.archived).length<this.config.maxPendingArchives)await this.conn.reducers.controlRun({runId:this.runId,command:'resume',value:0});}).catch(e=>this.warn(e)).finally(()=>this.archiveBusy=false);},5000));
  }
  private async recover(){
    this.recovering=true;this.abort.abort();this.abort=new AbortController();let next:Connection|undefined;
    try{next=await connect();await subscribe(next,this.runId,true);if(this.closing){next.disconnect();return;}
      await next.reducers.registerWorker({runId:this.runId,epoch:this.epoch});this.conn=next;
      if(next.db.run.runId.find(this.runId)?.status==='awaiting_worker')await next.reducers.controlRun({runId:this.runId,command:'resume',value:0});
      this.reconnectDelay=500;
    }catch(e){next?.disconnect();this.warn(e);this.nextReconnect=Date.now()+this.reconnectDelay;this.reconnectDelay=Math.min(10000,this.reconnectDelay*2);}
    finally{this.recovering=false;}
  }
  private async process(jobId:string,provider:OpenAIProvider|FakeProvider){
    try{await this.conn.reducers.claimDecision({runId:this.runId,epoch:this.epoch,jobId});}catch{return;}
    const j=this.conn.db.workerJobs.id.find(jobId);if(!j||j.owner!==this.conn.identity!.toHexString())return;
    const context=JSON.parse(j.contextJson) as DecisionContext;
    const result=await provider.decide(context,this.config,jobId,async a=>{
      await this.conn.reducers.recordAttempt({runId:this.runId,epoch:this.epoch,attemptId:a.id,jobId,tokens:a.tokens,latencyMs:a.latencyMs,status:a.status,model:a.model,requestId:a.requestId,estimated:a.estimated});
    },this.abort.signal);
    const current=this.conn.db.workerJobs.id.find(jobId);if(!current||current.status!=='claimed')return;
    try{await this.conn.reducers.submitDecision({runId:this.runId,epoch:this.epoch,jobId,generation:j.generation,action:wireAction(result.action),source:result.source});}
    catch(e){const still=this.conn.db.workerJobs.id.find(jobId);if(still?.status==='claimed'){this.warn(e);await this.conn.reducers.submitDecision({runId:this.runId,epoch:this.epoch,jobId,generation:j.generation,action:wireAction(fallback(context)),source:'fallback'});}}
  }
  async stop(){if(this.closing)return;this.closing=true;for(const timer of this.intervals)clearInterval(timer);this.abort.abort();
    try{if(['running','draining'].includes(this.conn.db.run.runId.find(this.runId)?.status??''))await this.conn.reducers.controlRun({runId:this.runId,command:'pause',value:0});await Promise.allSettled([...this.tasks]);await this.archiveTask;await archiveVisits(this.conn,this.runId,this.epoch);await this.conn.reducers.releaseWorker({runId:this.runId,epoch:this.epoch});}catch(e){this.warn(e);}
  }
}
