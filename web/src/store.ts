import { create } from 'zustand'
import { LAYOUT } from './config/layout'
import { MENUS, menuById } from './config/menus'
import { AGENT_COLORS, SIM_PARAMS } from './config/sim'
import { LocalSimulationSource, type SimulationSource } from './data/source'
import { type SimConfig } from './sim/engine'
import { summarize, type Summary } from './sim/metrics'
import { cachedDemo, loadDemo, type DemoBundle } from './data/demo'
import { resetLiveFoods } from './config/foods'
import { RemoteSimulationSource } from './data/remote'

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
  demo: DemoBundle|null
  loadDemo():Promise<void>
  mode: 'local' | 'remote'
  remoteStatus: string
  remoteAllowed: boolean
  remoteError: string
  selectedStudentId: number | null
  connectLive(): void
  useLocal(): void
  setRemoteRun(runId: string): void
  selectStudent(id: number | null): void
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
    clockLabel: formatClock(source.time / SIM_PARAMS.clockSecondsPerSimSecond),
    finished: source.finished,
    summary: source.remote ? { ...summarize(source.stats), co2eKg: 0, foods: summarize(source.stats).foods.map(f => ({...f, co2eKg: 0})) } : summarize(source.stats),
    dinersInside: source.agents.length,
    wasteEventCount: source.wasteEvents.length,
    tableOccupancy,
  }
}

const comparisonCache = new Map<number, Record<string, Summary>>()

const pendingComparisons = new Map<number,Promise<Record<string,Summary>>>()
function compareMenus(seed:number):Promise<Record<string,Summary>> {
  const cached=comparisonCache.get(seed)
  if(cached)return Promise.resolve(cached)
  const pending=pendingComparisons.get(seed)
  if(pending)return pending
  const promise=new Promise<Record<string,Summary>>((resolve,reject)=>{
    const worker=new Worker(new URL('./sim/comparison.worker.ts',import.meta.url),{type:'module'})
    worker.onmessage=event=>{
      worker.terminate()
      if(event.data.error)reject(Error(event.data.error))
      else {comparisonCache.set(seed,event.data.result);resolve(event.data.result)}
    }
    worker.onerror=event=>{worker.terminate();reject(Error(event.message))}
  }).finally(()=>pendingComparisons.delete(seed))
  pendingComparisons.set(seed,promise)
  return promise
}

export const useSim = create<SimState>((set, get) => {
  const start = (menuId: string, seed: number) => {
    get().source?.dispose?.()
    const demo=get().demo??cachedDemo()
    resetLiveFoods()
    const config=configFor(menuId,seed)
    if(demo){config.coreConfig=demo.previewConfiguration;config.menu={id:demo.recommendationId,name:'Candidate menu',description:'Saved recommendation',items:demo.previewConfiguration.menu.map(f=>({foodId:f.id,portionGrams:f.maxGrams,takeRate:1,meanEaten:1}))}}
    const source = new LocalSimulationSource(config)
    const cached = comparisonCache.get(seed) ?? null
    set({ mode: 'local', remoteStatus: 'offline demo', remoteError: '', menuId, seed, source, hud: snapshot(source), playing: true, selectedTableId: null, selectedStudentId: null, comparison: cached })
    // The headless runs take a moment, so let the new scene paint first.
    if (!cached && !demo) {
      setTimeout(() => {
        void compareMenus(seed).then(comparison=>{ if(get().mode==='local'&&get().seed===seed)set({comparison}) }).catch(error=>{if(get().mode==='local'&&get().seed===seed)set({remoteError:error.message})})
      }, 50)
    }
  }

  const live = () => {
    const source = new RemoteSimulationSource(() => {
      if (get().source === source) {if(source.status==='disconnected'&&get().demo){console.warn('Simulation unavailable, using cached candidate');start(get().menuId,get().seed);return}set({ hud: snapshot(source), playing: source.status === 'running' || source.status === 'draining', speed: source.speed, seed: source.config?.seed??get().seed, remoteStatus: source.status, remoteAllowed: source.allowed, remoteError: source.error || source.controlError })}
    })
    return source
  }
  const remoteControl = (command: string, value = 0) => {
    const source = get().source
    if (source instanceof RemoteSimulationSource) void source.control(command, value).catch(e => set({remoteError: e.message}))
  }
  const initialMode = import.meta.env.VITE_SIM_MODE === 'local' ? 'local' : 'remote'
  const initialSource = initialMode === 'remote' ? live() : new LocalSimulationSource(configFor(MENUS[0].id, SIM_PARAMS.defaultSeed))
  if (initialMode === 'local') setTimeout(() => {void compareMenus(SIM_PARAMS.defaultSeed).then(comparison=>{if(get().mode==='local'&&get().seed===SIM_PARAMS.defaultSeed)set({comparison})}).catch(error=>set({remoteError:error.message}))}, 50)

  return {
    demo: cachedDemo(),
    loadDemo: async () => {
      // A requested live run takes precedence over the dashboard's saved preview.
      const liveSource = get().source
      if (get().mode === 'remote' && (new URLSearchParams(location.search).get('run') || import.meta.env.VITE_SIM_RUN
        || liveSource instanceof RemoteSimulationSource && liveSource.hasRequestedRun)) {
        set({demo: null})
        return
      }
      const demo=await loadDemo();if(demo){set({demo});if(get().mode==='remote'&&demo.previewRunId)get().setRemoteRun(demo.previewRunId);else if(get().mode==='local')start(get().menuId,get().seed)}
    },
    mode: initialMode, remoteStatus: 'connecting', remoteAllowed: false, remoteError: '', selectedStudentId: null,
    connectLive: () => { get().source.dispose?.(); const source = live(); set({mode: 'remote', source, hud: snapshot(source), comparison: null, playing: false, selectedTableId: null, selectedStudentId: null}) },
    useLocal: () => start(MENUS[0].id, get().seed),
    setRemoteRun: (id) => { const source=get().source; if(source instanceof RemoteSimulationSource){source.selectRun(id);set({selectedTableId:null,selectedStudentId:null})} },
    selectStudent: (selectedStudentId) => set({selectedStudentId,selectedTableId:null}),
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
    togglePlaying: () => { if(get().mode === 'remote') remoteControl(get().playing ? 'pause' : 'resume'); else set((s) => ({ playing: !s.playing })) },
    setSpeed: (speed) => { if(get().mode === 'remote') remoteControl('speed', speed); else set({ speed }) },
    selectTable: (selectedTableId) => set({ selectedTableId, selectedStudentId: null }),
    setShowAssumptions: (showAssumptions) => set({ showAssumptions }),
    refreshHud: () => set({ hud: snapshot(get().source) }),
  }
})
