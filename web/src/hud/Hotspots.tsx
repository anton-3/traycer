import { useEffect, useRef } from 'react'
import type { Rect, Vec2 } from '../config/layout'
import type { SimulationSource } from '../data/source'
import { useSim } from '../store'

const CELL = 0.25
/** Spread of each waste event on the map, in meters. */
const SIGMA = 0.7
const PX_PER_METER = 16

/** Low to high: green, yellow, red. */
const RAMP = [
  [70, 205, 130],
  [250, 210, 70],
  [240, 65, 55],
]

function rampColor(t: number): [number, number, number] {
  const scaled = Math.min(0.9999, Math.max(0, t)) * (RAMP.length - 1)
  const i = Math.floor(scaled)
  const f = scaled - i
  return [0, 1, 2].map((c) => RAMP[i][c] + (RAMP[i + 1][c] - RAMP[i][c]) * f) as [number, number, number]
}

/** Accumulated waste mass over the floor plan, updated as events arrive. */
class HeatGrid {
  readonly cols: number
  readonly rows: number
  readonly cells: Float32Array
  processed = 0
  fingerprint = ''

  constructor(
    readonly source: SimulationSource,
    private readonly room: Rect,
  ) {
    // The map is drawn rotated: z runs across, x runs down.
    this.cols = Math.ceil((room.maxZ - room.minZ) / CELL)
    this.rows = Math.ceil((room.maxX - room.minX) / CELL)
    this.cells = new Float32Array(this.cols * this.rows)
  }

  private splat(p: Vec2, grams: number) {
    const u = (this.room.maxZ - p.z) / CELL
    const v = (p.x - this.room.minX) / CELL
    const radius = Math.ceil((SIGMA * 3) / CELL)
    for (let r = Math.max(0, Math.floor(v) - radius); r <= Math.min(this.rows - 1, Math.floor(v) + radius); r++) {
      for (let c = Math.max(0, Math.floor(u) - radius); c <= Math.min(this.cols - 1, Math.floor(u) + radius); c++) {
        const d2 = ((c + 0.5 - u) ** 2 + (r + 0.5 - v) ** 2) * CELL * CELL
        this.cells[r * this.cols + c] += grams * Math.exp(-d2 / (2 * SIGMA * SIGMA))
      }
    }
  }

  /** Adds events that arrived since the last call. */
  update() {
    const events = this.source.wasteEvents
    if(this.source.remote){const key=events.map(e=>`${e.time}:${e.foodId}:${e.grams}:${e.seat.x}:${e.seat.z}`).join('|');if(key===this.fingerprint)return;this.fingerprint=key;this.cells.fill(0);this.processed=0;}
    for (; this.processed < events.length; this.processed++) {
      const e = events[this.processed]
      // Waste shows up both where it was left uneaten and where it was binned.
      this.splat(e.seat, e.grams)
      if(!this.source.remote)this.splat(e.bin, e.grams)
    }
  }
}

export function Hotspots() {
  const source = useSim((s) => s.source)
  const eventCount = useSim((s) => s.hud.wasteEventCount)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const gridRef = useRef<HeatGrid | null>(null)

  const { room } = source.world.layout
  const width = (room.maxZ - room.minZ) * PX_PER_METER
  const height = (room.maxX - room.minX) * PX_PER_METER

  useEffect(() => {
    if (gridRef.current?.source !== source) gridRef.current = new HeatGrid(source, room)
    const grid = gridRef.current
    grid.update()

    const ctx = canvasRef.current!.getContext('2d')!
    ctx.clearRect(0, 0, width, height)

    let max = 0
    for (const value of grid.cells) if (value > max) max = value
    if (max > 0) {
      const heat = document.createElement('canvas')
      heat.width = grid.cols
      heat.height = grid.rows
      const heatCtx = heat.getContext('2d')!
      const image = heatCtx.createImageData(grid.cols, grid.rows)
      for (let i = 0; i < grid.cells.length; i++) {
        // Square root keeps the tables visible next to the much busier bins.
        const t = Math.sqrt(grid.cells[i] / max)
        const [r, g, b] = rampColor(t)
        image.data[i * 4] = r
        image.data[i * 4 + 1] = g
        image.data[i * 4 + 2] = b
        image.data[i * 4 + 3] = Math.min(1, t * 1.5) * 235
      }
      heatCtx.putImageData(image, 0, 0)
      ctx.imageSmoothingEnabled = true
      ctx.drawImage(heat, 0, 0, width, height)
    }

    // Floor plan outline on top.
    const outline = (rect: Rect) => {
      const x = (room.maxZ - rect.maxZ) * PX_PER_METER
      const y = (rect.minX - room.minX) * PX_PER_METER
      ctx.strokeRect(x, y, (rect.maxZ - rect.minZ) * PX_PER_METER, (rect.maxX - rect.minX) * PX_PER_METER)
    }
    ctx.strokeStyle = 'rgba(190, 215, 255, 0.75)'
    ctx.lineWidth = 1.5
    outline(room)
    ctx.lineWidth = 1
    const { layout } = source.world
    outline(layout.counter)
    outline(layout.wasteStation)
    for (const t of layout.tables) {
      outline({ minX: t.x - t.width / 2, maxX: t.x + t.width / 2, minZ: t.z - t.depth / 2, maxZ: t.z + t.depth / 2 })
    }
    ctx.strokeStyle = 'rgba(190, 215, 255, 0.35)'
    for (const p of layout.planters) {
      outline({ minX: p.x - p.width / 2, maxX: p.x + p.width / 2, minZ: p.z - p.depth / 2, maxZ: p.z + p.depth / 2 })
    }
  }, [source, eventCount, room, width, height])

  return (
    <section className="panel panel-dark hotspots">
      <div className="hotspots-head">
        <h2>Waste Hotspots</h2>
        <div className="legend">
          Low <span className="legend-ramp" /> High
        </div>
      </div>
      <canvas ref={canvasRef} width={width} height={height} />
      {source.remote&&<p className="footnote">Recent returned waste by dining location; safety completions without a seat use the return location. Relative intensity, retained for one hour.</p>}
      <div className="map-labels">
        <span>Entrance</span>
        <span>Tray return</span>
      </div>
    </section>
  )
}
