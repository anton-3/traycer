import type { AgentAppearance, State, Message, Config, World as CoreWorld } from '../../../packages/sim-core/src/types'
import { createState, advance, applyDecision, contextFor, scriptedDecision, worldFor } from '../../../packages/sim-core/src/index'
import type { Layout, Vec2 } from '../config/layout'
import type { Menu } from '../config/menus'
import type { SimParams } from '../config/sim'
import { foodById, registerLiveFoods } from '../config/foods'
import { buildWorld, type World } from './world'
import { projectStudent, projectWorld, projectWaste, type StudentDetail } from '../data/projection'

export interface SimConfig {
  layout: Layout
  menu: Menu
  params: SimParams
  agentColors: string[]
  seed: number
  population?: number
  coreConfig?: Config
}

export interface Serving {
  foodId: string
  servedGrams: number
  /** Fraction of the portion this diner eats, decided when served. */
  eatenFraction: number
  /** Authoritative remaining mass when subscribed to the agent service. */
  remainingGrams?: number
}

export type Phase = 'entering' | 'queue' | 'toSeat' | 'eating' | 'toReturn' | 'dumping' | 'exiting'

export interface Agent {
  characterId?: string|null
  appearance?: AgentAppearance
  serverId?: string
  activity?: string
  explanation?: string
  name?: string
  id: number
  color: string
  x: number
  z: number
  /** Facing direction on the ground plane, as a unit vector. */
  hx: number
  hz: number
  phase: Phase
  path: Vec2[]
  /** Position in the serving line, or -1 once past it. */
  lineIndex: number
  /** Line index of the last station that finished serving this diner. */
  servedAt: number
  timer: number
  /** Total time this diner spends eating, set when they sit down. */
  eatDuration: number
  tray: Serving[]
  seatId: number
}

export interface FoodStats {
  servedGrams: number
  wastedGrams: number
}

/** Totals over returned trays only, mirroring what a tray-return camera would see. */
export interface SimStats {
  dinersEntered: number
  traysReturned: number
  byFood: Record<string, FoodStats>
}

export interface WasteEvent {
  time: number
  foodId: string
  grams: number
  tableId: string
  /** Where the food was left uneaten. */
  seat: Vec2
  /** Where it was thrown away. */
  bin: Vec2
}

/** Offline adapter: the same authoritative rules as live mode, with scripted decisions. */
export class SimEngine {
  readonly state:State
  readonly world:World
  readonly coreConfig:Config
  agents:Agent[]=[]
  seatOccupant:number[]=[]
  stats:SimStats
  wasteEvents:WasteEvent[]=[]
  messages:Message[]=[]
  details=new Map<string,StudentDetail>()
  time=0
  finished=false
  private readonly coreWorld:CoreWorld
  private stepIndex=0
  private readonly seatIndex:Map<string,number>

  constructor(readonly config:SimConfig){
    const menu=config.menu.items.map(item=>({id:item.foodId,name:foodById(item.foodId).name,description:foodById(item.foodId).name,maxGrams:item.portionGrams,tags:[]}))
    this.state=createState('offline',config.coreConfig ?? {population:config.population??20,seed:config.seed,layout:config.layout,menu,
      arrivalMs:config.params.meanInterarrivalSec*1000,walkSpeed:config.params.walkSpeed,serviceMs:config.params.stationServiceSec*1000})
    this.coreConfig=this.state.config
    registerLiveFoods(this.coreConfig.menu)
    const core=this.coreWorld=worldFor(this.coreConfig)
    this.world=projectWorld(this.coreConfig,core,buildWorld(config.layout,config.menu).obstacles)
    this.seatIndex=new Map(core.seats.map((p,i)=>[p.id,i]))
    this.stats={dinersEntered:0,traysReturned:0,byFood:{}}
    this.project()
  }
  get stationCount(){return this.coreConfig.menu.length}
  get dinersRemaining(){return this.finished||this.state.status==='draining'?0:Math.max(0,this.coreConfig.population-this.agents.length)}
  step(project=true){
    if(this.finished)return
    const target=++this.stepIndex*this.config.params.fixedDt*1000
    const serviceEnd=this.config.params.serviceDurationSec*1000
    // Cross the admission deadline exactly, independent of frame rate.
    if(!this.coreConfig.cohortSize&&this.state.time<serviceEnd&&target>=serviceEnd){advance(this.state,serviceEnd-this.state.time);this.state.status='draining'}
    if(!this.coreConfig.cohortSize&&target>=serviceEnd)this.state.status='draining'
    advance(this.state,Math.max(0,target-this.state.time))
    for(const job of Object.values(this.state.jobs)){
      if(this.state.jobs[job.id])applyDecision(this.state,job.id,scriptedDecision(contextFor(this.state,this.state.students[job.studentId])),'scripted')
    }
    this.time=this.state.time/1000
    this.finished=(this.state.status==='draining'||this.state.status==='stopped')&&Object.keys(this.state.students).length===0
    if(this.finished)this.state.status='stopped'
    const core=this.coreWorld
    this.wasteEvents.push(...this.state.waste.map(w=>projectWaste(w,core)))
    this.messages.push(...this.state.messages)
    // Match database persistence: consume emitted events without growing checkpoints.
    this.state.waste=[];this.state.messages=[];this.state.events=[];this.state.completed=[]
    if(project)this.project()
    else this.updateStats()
  }
  private project(){
    this.details.clear()
    const students=Object.values(this.state.students)
    this.agents=students.map(s=>{this.details.set(s.id,{student:s,persona:s.persona,memory:s.memory});return projectStudent(s,this.seatIndex)})
    this.seatOccupant=this.world.seats.map(()=>-1)
    for(const a of this.agents)if(a.seatId>=0&&!['toReturn','dumping','exiting'].includes(a.phase))this.seatOccupant[a.seatId]=a.id
    this.updateStats()
  }
  private updateStats(){
    const metrics=this.state.metrics, completed=metrics.completedReturns
    this.stats={dinersEntered:metrics.entered,traysReturned:completed?.trays??metrics.trays,byFood:Object.fromEntries(Object.entries(completed?.byFood??metrics.byFood).map(([id,m])=>[id,{servedGrams:m.served,wastedGrams:m.waste}]))}
  }
}

export function runToCompletion(config:SimConfig):SimStats {
  const engine=new SimEngine(config)
  const limit=Math.ceil((config.params.serviceDurationSec+3600)/config.params.fixedDt)
  for(let i=0;i<limit&&!engine.finished;i++)engine.step(false)
  if(!engine.finished)throw Error('Simulation did not finish: diners are stuck')
  return engine.stats
}
