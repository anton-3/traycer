import { DbConnection } from '../../../sim/src/module_bindings'
import type { Config, Student, World as CoreWorld, Message, Waste, Persona, Memory } from '../../../packages/sim-core/src/types'
import { interpolateMotion, motionSnapshot, type MotionSnapshot } from '../../../packages/sim-core/src/snapshot'
import { LAYOUT } from '../config/layout'
import { registerLiveFoods, foodById } from '../config/foods'
import { MENUS } from '../config/menus'
import { buildWorld, type World } from '../sim/world'
import type { Agent, SimStats, WasteEvent } from '../sim/engine'
import type { SimulationSource } from './source'

export class RemoteSimulationSource implements SimulationSource {
  readonly remote=true
  readonly uri=import.meta.env.VITE_SPACETIMEDB_URI??'ws://127.0.0.1:3100'
  readonly database=import.meta.env.VITE_SPACETIMEDB_DATABASE??'traycer-agent-sim'
  accessError=''
  world:World=buildWorld(LAYOUT,MENUS[0]);agents:Agent[]=[];seatOccupant:number[]=[];wasteEvents:WasteEvent[]=[];
  stats:SimStats={dinersEntered:0,traysReturned:0,byFood:{}};time=0;finished=false;dinersRemaining=0;
  status='connecting';connected=false;allowed=false;error='';controlError='';identity='';runId='';speed=1;
  runs:{id:string;status:string;active:number;target:number}[]=[];messages:Message[]=[];
  details=new Map<string,{student:Student;persona:Persona;memory:Memory[]}>();
  config:Config|null=null;
  private conn:DbConnection|null=null;private disposed=false;private generation=0;private reconnect:ReturnType<typeof setTimeout>|undefined;
  private poll:ReturnType<typeof setInterval>;private receivedAt=0;private frames=new Map<string,{a:MotionSnapshot;b:MotionSnapshot}>();
  private worldKey='';private requestedRun=import.meta.env.VITE_SIM_RUN??new URLSearchParams(location.search).get('run')??'';
  private attempt=0;
  constructor(private changed:()=>void){this.poll=setInterval(()=>{this.hydrate();this.changed()},200);this.connect();}
  private connect(){
    const {uri,database}=this;
    const key=`traycer:identity:${uri}:${database}`,generation=++this.generation;
    let token:string|undefined;try{token=localStorage.getItem(key)??undefined}catch{/* storage may be disabled */}
    this.conn=DbConnection.builder().withUri(uri).withDatabaseName(database).withToken(token).onConnect((conn,identity,token)=>{
      if(this.disposed||generation!==this.generation){conn.disconnect();return}this.identity=identity.toHexString();try{localStorage.setItem(key,token)}catch{/* session identity still works */}
      conn.subscriptionBuilder().onApplied(()=>{this.frames.clear();this.connected=true;this.error='';this.attempt=0;this.hydrate();this.changed();if(!this.allowed)void this.grantLocalAccess(generation)}).onError(ctx=>{this.error=String(ctx.event);this.changed()}).subscribe(['SELECT * FROM sim_run','SELECT * FROM sim_student','SELECT * FROM sim_inspection','SELECT * FROM sim_tray_item','SELECT * FROM sim_message','SELECT * FROM sim_waste_event','SELECT * FROM my_access']);
    }).onConnectError((_ctx,error)=>this.lost(error,generation)).onDisconnect((_ctx,error)=>this.lost(error,generation)).build();
  }
  private async grantLocalAccess(generation:number){
    if(!import.meta.env.DEV||import.meta.env.VITE_AUTO_GRANT==='false')return;
    try{
      const response=await fetch('/__traycer/operator',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({identity:this.identity,uri:this.uri,database:this.database})});
      const result=await response.json();if(!response.ok)throw Error(result.error??'Automatic access failed');
      if(this.disposed||generation!==this.generation)return;
      this.accessError='';this.hydrate();this.changed();
    }catch(error){if(!this.disposed&&generation===this.generation){this.accessError=(error as Error).message;this.changed()}}
  }
  private lost(error:unknown,generation:number){if(this.disposed||generation!==this.generation)return;this.connected=false;this.status='disconnected';this.error=(error as Error)?.message??'Connection lost';this.changed();if(!this.reconnect)this.reconnect=setTimeout(()=>{this.reconnect=undefined;this.connect()},Math.min(10000,500*2**this.attempt++));}
  selectRun(id:string){this.requestedRun=id;this.runId='';this.controlError='';this.frames.clear();this.worldKey='';this.hydrate();this.changed()}
  private hydrate(){
    const conn=this.conn;if(!conn||!this.connected)return;
    this.runs=[...conn.db.run.iter()].map(r=>({id:r.runId,status:r.status,active:r.active,target:r.target}));
    const rows=[...conn.db.run.iter()],run=rows.find(r=>r.runId===(this.requestedRun||this.runId))??(!this.requestedRun?rows.filter(r=>['running','draining'].includes(r.status)).slice(-1)[0]??rows.slice(-1)[0]:undefined);
    this.allowed=[...conn.db.myAccess.iter()].some(r=>r.allowed);
    if(!run){this.status=this.requestedRun?'run not found':'waiting for a run';return}
    this.runId=run.runId;this.status=run.status;this.speed=run.speed;this.finished=run.status==='stopped';
    const key=run.runId+run.configJson;if(key!==this.worldKey){this.worldKey=key;this.config=JSON.parse(run.configJson);registerLiveFoods(this.config!.menu);const w=JSON.parse(run.worldJson) as CoreWorld;
      this.world={layout:this.config!.layout,seats:w.seats.map((p,i)=>({id:i,tableId:p.tableId,x:p.x,z:p.z,facing:Math.cos(p.heading)>0?1:-1})),stations:w.stations,bins:[{id:'trays',kind:'trays',label:'Trays',color:'#8a93a6',x:this.config!.layout.wasteStation.minX,z:this.config!.layout.wasteStation.minZ},...w.bins.map(p=>({id:p.foodId,kind:'food' as const,foodId:p.foodId,label:foodById(p.foodId).name,color:foodById(p.foodId).color,x:p.x,z:this.config!.layout.wasteStation.minZ+.5}))],linePositions:w.queue,standPoints:w.bins,obstacles:[]};this.frames.clear();}
    const core=JSON.parse(run.worldJson) as CoreWorld,seatIndex=new Map(core.seats.map((p,i)=>[p.id,i]));
    const records=[...conn.db.student.iter()].filter(r=>r.runId===run.runId);
    const changedTime=this.time!==run.time/1000;this.time=run.time/1000;if(changedTime)this.receivedAt=performance.now();
    this.details.clear();this.seatOccupant=this.world.seats.map(()=>-1);
    this.agents=records.map(r=>{const base=JSON.parse(r.stateJson),inspection=conn.db.inspection.id.find(r.id);const persona=inspection?JSON.parse(inspection.personaJson):null,memory=inspection?JSON.parse(inspection.memoryJson):[];
      const items=[...conn.db.tray.iter()].filter(t=>t.studentId===r.id),s={...base,persona,memory,tray:items.map(t=>({foodId:t.foodId,chosen:base.chosenPortions?.[t.foodId]??t.served,served:t.served,consumed:t.consumed,remaining:t.remaining,deposited:t.deposited}))} as Student;
      this.details.set(r.id,{student:s,persona,memory});const id=Number(r.id.split(':').slice(-1)[0]),seatId=s.seatId?seatIndex.get(s.seatId)??-1:-1;
      if(seatId>=0&&s.phase!=='walking_to_return'&&s.phase!=='depositing'&&s.phase!=='exiting')this.seatOccupant[seatId]=id;
      const snap=motionSnapshot(s,run.time),previous=this.frames.get(r.id);if(!previous)this.frames.set(r.id,{a:snap,b:snap});else if(previous.b.time!==snap.time)this.frames.set(r.id,{a:previous.b,b:snap});
      const phases:Record<Student['phase'],Agent['phase']>={entering:'entering',queueing:'queue',selecting_food:'queue',collecting_food:'queue',waiting_for_seat:'toSeat',walking_to_seat:'toSeat',dining:'eating',walking_to_return:'toReturn',depositing:'dumping',exiting:'exiting'};
      return {id,serverId:r.id,name:r.name,activity:r.activity,explanation:s.explanation,color:s.color,x:s.position.x,z:s.position.z,hx:Math.sin(s.heading),hz:Math.cos(s.heading),phase:phases[s.phase],path:s.activity==='walking'?s.path:[],lineIndex:s.queueId??-1,servedAt:s.station-1,timer:0,eatDuration:0,tray:items.filter(t=>t.served>0&&!t.deposited).map(t=>({foodId:t.foodId,servedGrams:t.served,eatenFraction:t.served?t.consumed/t.served:0,remainingGrams:t.remaining})),seatId};
    });
    for(const key of this.frames.keys())if(!this.details.has(key))this.frames.delete(key);
    const m=JSON.parse(run.metricsJson);this.stats={dinersEntered:m.entered,traysReturned:m.trays,byFood:Object.fromEntries(Object.entries(m.byFood).map(([id,value])=>{const v=value as {served:number;waste:number};return [id,{servedGrams:v.served,wastedGrams:v.waste}]}))};
    this.messages=[...conn.db.message.iter()].filter(m=>m.runId===run.runId).map(m=>JSON.parse(m.json)).sort((a,b)=>a.started-b.started);
    this.wasteEvents=[...conn.db.waste.iter()].filter(w=>w.runId===run.runId).map(w=>{const x=JSON.parse(w.json) as Waste;return {time:x.time/1000,foodId:x.foodId,grams:x.grams,tableId:'',seat:x.seat??x.bin,bin:x.bin}}).sort((a,b)=>a.time-b.time);
    this.dinersRemaining=Math.max(0,run.target-run.active);
  }
  /** Presentation interpolation only; never advance the authoritative world. */
  advance(){if(!this.connected)return;const wall=performance.now()-this.receivedAt;const time=this.time*1000-200*this.speed+Math.min(200,wall)*this.speed;for(const a of this.agents){const frame=this.frames.get(a.serverId!);if(frame){const p=interpolateMotion(frame.a,frame.b,this.status==='paused'?frame.b.time:time);a.x=p.x;a.z=p.z}}}
  async control(command:string,value=0){
    try{
      if(!this.allowed)throw Error('This browser has read-only access');
      if(!this.connected||!this.runId)throw Error('No connected run');
      await this.conn!.reducers.controlRun({runId:this.runId,command,value});
      this.controlError='';
    }catch(error){
      this.controlError=error instanceof Error?error.message:String(error);
      throw error;
    }finally{this.changed()}
  }
  dispose(){this.disposed=true;clearInterval(this.poll);if(this.reconnect)clearTimeout(this.reconnect);this.conn?.disconnect()}
}
