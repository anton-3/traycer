import type { Layout, Vec2 } from '../config/layout'
import type { Menu } from '../config/menus'
import type { SimParams } from '../config/sim'
import { NavGrid } from './nav'
import { Rng } from './rng'
import { buildWorld, type World } from './world'

export interface SimConfig {
  layout: Layout
  menu: Menu
  params: SimParams
  agentColors: string[]
  seed: number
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

const ARRIVE_EPS = 1e-6

/**
 * The cafeteria simulation. Pure logic with no rendering: construct it from a
 * config, call step() repeatedly, and read agents, stats, and wasteEvents.
 * A given config always produces the same run.
 */
export class SimEngine {
  readonly world: World
  readonly agents: Agent[] = []
  readonly stats: SimStats
  readonly wasteEvents: WasteEvent[] = []
  time = 0
  finished = false

  private readonly rng: Rng
  private readonly nav: NavGrid
  private readonly arrivals: number[] = []
  private nextArrival = 0
  private nextAgentId = 0
  /** Agent id holding each line slot, or -1. */
  private readonly lineOccupant: number[]
  /** Agent id holding each seat, or -1. */
  readonly seatOccupant: number[]

  constructor(readonly config: SimConfig) {
    const { layout, menu, params, seed } = config
    this.world = buildWorld(layout, menu)
    this.nav = new NavGrid(layout.room, this.world.obstacles)
    this.rng = new Rng(seed)
    this.lineOccupant = this.world.linePositions.map(() => -1)
    this.seatOccupant = this.world.seats.map(() => -1)
    this.stats = {
      dinersEntered: 0,
      traysReturned: 0,
      byFood: Object.fromEntries(menu.items.map((item) => [item.foodId, { servedGrams: 0, wastedGrams: 0 }])),
    }
    for (let t = this.rng.exponential(params.meanInterarrivalSec); t < params.serviceDurationSec; ) {
      this.arrivals.push(t)
      t += this.rng.exponential(params.meanInterarrivalSec)
    }
  }

  get stationCount(): number {
    return this.world.stations.length
  }

  /** Diners who have not arrived yet, including any waiting outside a full queue. */
  get dinersRemaining(): number {
    return this.arrivals.length - this.nextArrival
  }

  step(): void {
    if (this.finished) return
    const dt = this.config.params.fixedDt
    this.time += dt

    while (this.nextArrival < this.arrivals.length && this.arrivals[this.nextArrival] <= this.time) {
      const slot = this.queueTail()
      if (slot < 0) break
      this.spawn(slot)
      this.nextArrival++
    }

    for (let i = this.agents.length - 1; i >= 0; i--) {
      if (this.update(this.agents[i], dt)) this.agents.splice(i, 1)
    }

    this.finished = this.nextArrival >= this.arrivals.length && this.agents.length === 0
  }

  /** The line slot directly behind the last occupied one, or -1 when the queue is full. */
  private queueTail(): number {
    let slot = this.lineOccupant.length
    while (slot > 0 && this.lineOccupant[slot - 1] === -1) slot--
    if (slot >= this.lineOccupant.length) return -1
    // New arrivals join the queue, never a station directly.
    return Math.max(slot, this.stationCount)
  }

  private spawn(slot: number): void {
    const { entrance } = this.config.layout
    const agent: Agent = {
      id: this.nextAgentId++,
      color: this.rng.pick(this.config.agentColors),
      x: entrance.spawn.x,
      z: entrance.spawn.z,
      hx: 0,
      hz: -1,
      phase: 'entering',
      path: [entrance.inside],
      lineIndex: slot,
      servedAt: -1,
      timer: 0,
      eatDuration: 0,
      tray: [],
      seatId: -1,
    }
    this.lineOccupant[slot] = agent.id
    this.agents.push(agent)
    this.stats.dinersEntered++
  }

  /** Walks the agent along its path. Returns true once the path is used up. */
  private walk(agent: Agent, dt: number): boolean {
    let budget = this.config.params.walkSpeed * dt
    while (agent.path.length > 0 && budget > 0) {
      const target = agent.path[0]
      const dx = target.x - agent.x
      const dz = target.z - agent.z
      const dist = Math.hypot(dx, dz)
      if (dist <= ARRIVE_EPS) {
        agent.path.shift()
        continue
      }
      agent.hx = dx / dist
      agent.hz = dz / dist
      if (dist <= budget) {
        agent.x = target.x
        agent.z = target.z
        agent.path.shift()
        budget -= dist
      } else {
        agent.x += agent.hx * budget
        agent.z += agent.hz * budget
        budget = 0
      }
    }
    return agent.path.length === 0
  }

  /** Advances one agent. Returns true when the agent has left and should be removed. */
  private update(agent: Agent, dt: number): boolean {
    const { params, layout } = this.config
    switch (agent.phase) {
      case 'entering':
        if (this.walk(agent, dt)) {
          agent.phase = 'queue'
          agent.path = [this.world.linePositions[agent.lineIndex]]
        }
        return false

      case 'queue':
        this.updateInLine(agent, dt)
        return false

      case 'toSeat':
        if (this.walk(agent, dt)) {
          agent.phase = 'eating'
          agent.eatDuration = this.rng.range(params.eatSecRange[0], params.eatSecRange[1])
          agent.timer = agent.eatDuration
          agent.hx = 0
          agent.hz = this.world.seats[agent.seatId].facing
        }
        return false

      case 'eating':
        agent.timer -= dt
        if (agent.timer <= 0) {
          agent.phase = 'toReturn'
          this.seatOccupant[agent.seatId] = -1
          agent.path = this.nav.findPath(this.world.seats[agent.seatId], this.rng.pick(this.world.standPoints))
        }
        return false

      case 'toReturn':
        if (this.walk(agent, dt)) {
          agent.phase = 'dumping'
          agent.timer = params.dumpSec
          agent.hx = 0
          agent.hz = -1
        }
        return false

      case 'dumping':
        agent.timer -= dt
        if (agent.timer <= 0) {
          this.returnTray(agent)
          agent.phase = 'exiting'
          agent.path = [...this.nav.findPath({ x: agent.x, z: agent.z }, layout.entrance.inside), layout.entrance.spawn]
        }
        return false

      case 'exiting':
        return this.walk(agent, dt)
    }
  }

  private updateInLine(agent: Agent, dt: number): void {
    if (!this.walk(agent, dt)) return
    const atStation = agent.lineIndex < this.stationCount
    if (atStation && agent.servedAt !== agent.lineIndex) {
      // Face the counter while being served.
      agent.hx = -1
      agent.hz = 0
      agent.timer -= dt
      if (agent.timer > 0) return
      this.serve(agent, this.stationCount - 1 - agent.lineIndex)
      agent.servedAt = agent.lineIndex
    }

    if (agent.lineIndex === 0) {
      const seatId = this.pickSeat()
      if (seatId < 0) return
      this.lineOccupant[0] = -1
      agent.lineIndex = -1
      agent.seatId = seatId
      this.seatOccupant[seatId] = agent.id
      agent.phase = 'toSeat'
      agent.path = this.nav.findPath(this.world.linePositions[0], this.world.seats[seatId])
      return
    }

    const ahead = agent.lineIndex - 1
    if (this.lineOccupant[ahead] !== -1) return
    this.lineOccupant[agent.lineIndex] = -1
    this.lineOccupant[ahead] = agent.id
    agent.lineIndex = ahead
    agent.path = [this.world.linePositions[ahead]]
    agent.timer = this.config.params.stationServiceSec
  }

  private serve(agent: Agent, stationIndex: number): void {
    const item = this.config.menu.items[stationIndex]
    if (this.rng.next() >= item.takeRate) return
    // Leftovers are skewed: most diners leave little, a few leave a lot. An
    // exponential keeps the average leftover at 1 - meanEaten (the cap at a
    // full portion trims it by under half a point for these menus).
    const leftover = Math.min(1, this.rng.exponential(1 - item.meanEaten))
    agent.tray.push({ foodId: item.foodId, servedGrams: item.portionGrams, eatenFraction: 1 - leftover })
  }

  private pickSeat(): number {
    const free: number[] = []
    for (let i = 0; i < this.seatOccupant.length; i++) if (this.seatOccupant[i] === -1) free.push(i)
    return free.length === 0 ? -1 : this.rng.pick(free)
  }

  private returnTray(agent: Agent): void {
    const seat = this.world.seats[agent.seatId]
    for (const serving of agent.tray) {
      const wasted = serving.servedGrams * (1 - serving.eatenFraction)
      const food = this.stats.byFood[serving.foodId]
      food.servedGrams += serving.servedGrams
      food.wastedGrams += wasted
      if (wasted > 0) {
        const bin = this.world.bins.find((b) => b.foodId === serving.foodId)!
        this.wasteEvents.push({
          time: this.time,
          foodId: serving.foodId,
          grams: wasted,
          tableId: seat.tableId,
          seat: { x: seat.x, z: seat.z },
          bin: { x: bin.x, z: bin.z },
        })
      }
    }
    this.stats.traysReturned++
    agent.tray = []
  }
}

/** Runs a whole service without rendering and returns the final totals. */
export function runToCompletion(config: SimConfig): SimStats {
  const engine = new SimEngine(config)
  // Generous cap: the service window plus an hour of sim time for stragglers.
  const maxSteps = Math.ceil((config.params.serviceDurationSec + 3600) / config.params.fixedDt)
  for (let i = 0; i < maxSteps && !engine.finished; i++) engine.step()
  if (!engine.finished) throw new Error('Simulation did not finish: diners are stuck')
  return engine.stats
}
