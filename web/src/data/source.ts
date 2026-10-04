import type { Config, Message } from '../../../packages/sim-core/src/types'
import type { StudentDetail } from './projection'
import { SimEngine, type Agent, type SimConfig, type SimStats, type WasteEvent } from '../sim/engine'
import type { World } from '../sim/world'

/**
 * Where the scene and HUD get simulation state. The UI only talks to this
 * interface, so the in-browser engine can later be swapped for a source that
 * mirrors runs stored in SpacetimeDB without touching scene or HUD code.
 */
export interface SimulationSource {
  readonly remote?: boolean
  readonly config: Config|null
  readonly details: ReadonlyMap<string,StudentDetail>
  readonly messages: readonly Message[]
  readonly world: World
  readonly agents: readonly Agent[]
  /** Agent id per seat, or -1. Indexed like world.seats. */
  readonly seatOccupant: readonly number[]
  readonly wasteEvents: readonly WasteEvent[]
  readonly stats: SimStats
  /** Sim seconds since the service started. */
  readonly time: number
  readonly finished: boolean
  readonly dinersRemaining: number
  /** Move the simulation forward. A remote-backed source can ignore this. */
  advance(simSeconds: number): void
  dispose?(): void
}

/** Runs the engine in the browser. */
export class LocalSimulationSource implements SimulationSource {
  private readonly engine: SimEngine
  private pending = 0

  constructor(private readonly simConfig: SimConfig) {
    this.engine = new SimEngine(simConfig)
  }

  get config() { return this.engine.coreConfig }
  get details() { return this.engine.details }
  get messages() { return this.engine.messages }

  get world() {
    return this.engine.world
  }
  get agents() {
    return this.engine.agents
  }
  get seatOccupant() {
    return this.engine.seatOccupant
  }
  get wasteEvents() {
    return this.engine.wasteEvents
  }
  get stats() {
    return this.engine.stats
  }
  get time() {
    return this.engine.time
  }
  get finished() {
    return this.engine.finished
  }
  get dinersRemaining() {
    return this.engine.dinersRemaining
  }

  advance(simSeconds: number): void {
    const dt = this.simConfig.params.fixedDt
    // After a stall (a background tab), catch up by at most a second of sim time.
    this.pending = Math.min(this.pending + simSeconds, 1)
    while (this.pending >= dt) {
      this.engine.step()
      this.pending -= dt
    }
  }
}
