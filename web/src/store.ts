import { create } from 'zustand'
import { LAYOUT } from './config/layout'
import { MENUS, menuById } from './config/menus'
import { AGENT_COLORS, SIM_PARAMS } from './config/sim'
import { LocalSimulationSource, type SimulationSource } from './data/source'
import { runToCompletion, type SimConfig } from './sim/engine'
import { summarize, type Summary } from './sim/metrics'

/** What the HUD shows. Refreshed a few times a second, not every frame. */
export interface HudSnapshot {
  clockLabel: string
  finished: boolean
  summary: Summary
  dinersInside: number
  wasteEventCount: number
  /** Seated diners per table id. */
  tableOccupancy: Record<string, number>
}

interface SimState {
  menuId: string
  seed: number
  speed: number
  playing: boolean
  source: SimulationSource
  hud: HudSnapshot
  /** Full-service totals per menu for the current seed. Null while computing. */
  comparison: Record<string, Summary> | null
  selectedTableId: string | null
  showAssumptions: boolean

  setMenu(menuId: string): void
  setSeed(seed: number): void
  restart(): void
  togglePlaying(): void
  setSpeed(speed: number): void
  selectTable(tableId: string | null): void
  setShowAssumptions(show: boolean): void
  /** Re-read the source into the HUD snapshot. */
  refreshHud(): void
}

const configFor = (menuId: string, seed: number): SimConfig => ({
  layout: LAYOUT,
  menu: menuById(menuId),
  params: SIM_PARAMS,
  agentColors: AGENT_COLORS,
  seed,
})

function formatClock(simSeconds: number): string {
  const totalMinutes = Math.floor(SIM_PARAMS.clockStartMinutes + (simSeconds * SIM_PARAMS.clockSecondsPerSimSecond) / 60)
  const hours24 = Math.floor(totalMinutes / 60) % 24
  const minutes = totalMinutes % 60
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12
  return `${hours12}:${String(minutes).padStart(2, '0')} ${hours24 < 12 ? 'AM' : 'PM'}`
}

function snapshot(source: SimulationSource): HudSnapshot {
  const tableOccupancy: Record<string, number> = {}
  source.world.seats.forEach((seat, i) => {
    const occupant = source.seatOccupant[i]
    if (occupant === -1) return
    if (source.agents.find((a) => a.id === occupant)?.phase !== 'eating') return
    tableOccupancy[seat.tableId] = (tableOccupancy[seat.tableId] ?? 0) + 1
  })
  return {
    clockLabel: formatClock(source.time),
    finished: source.finished,
    summary: summarize(source.stats),
    dinersInside: source.agents.length,
    wasteEventCount: source.wasteEvents.length,
    tableOccupancy,
  }
}

const comparisonCache = new Map<number, Record<string, Summary>>()

function compareMenus(seed: number): Record<string, Summary> {
  let result = comparisonCache.get(seed)
  if (!result) {
    result = Object.fromEntries(MENUS.map((menu) => [menu.id, summarize(runToCompletion(configFor(menu.id, seed)))]))
    comparisonCache.set(seed, result)
  }
  return result
}

export const useSim = create<SimState>((set, get) => {
  const start = (menuId: string, seed: number) => {
    const source = new LocalSimulationSource(configFor(menuId, seed))
    const cached = comparisonCache.get(seed) ?? null
    set({ menuId, seed, source, hud: snapshot(source), playing: true, selectedTableId: null, comparison: cached })
    // The headless runs take a moment, so let the new scene paint first.
    if (!cached) {
      setTimeout(() => {
        const comparison = compareMenus(seed)
        if (get().seed === seed) set({ comparison })
      }, 50)
    }
  }

  const initialSource = new LocalSimulationSource(configFor(MENUS[0].id, SIM_PARAMS.defaultSeed))
  setTimeout(() => set({ comparison: compareMenus(SIM_PARAMS.defaultSeed) }), 50)

  return {
    menuId: MENUS[0].id,
    seed: SIM_PARAMS.defaultSeed,
    speed: 1,
    playing: true,
    source: initialSource,
    hud: snapshot(initialSource),
    comparison: null,
    selectedTableId: null,
    showAssumptions: false,

    setMenu: (menuId) => start(menuId, get().seed),
    setSeed: (seed) => start(get().menuId, seed),
    restart: () => start(get().menuId, get().seed),
    togglePlaying: () => set((s) => ({ playing: !s.playing })),
    setSpeed: (speed) => set({ speed }),
    selectTable: (selectedTableId) => set({ selectedTableId }),
    setShowAssumptions: (showAssumptions) => set({ showAssumptions }),
    refreshHud: () => set({ hud: snapshot(get().source) }),
  }
})
