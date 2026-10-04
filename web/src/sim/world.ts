import { foodById } from '../config/foods'
import type { Layout, Rect, Vec2 } from '../config/layout'
import type { Menu } from '../config/menus'
import { stanchionFootprint } from '../../../packages/sim-core/src/layout'

export interface Seat {
  id: number
  tableId: string
  x: number
  z: number
  /** Direction along z from the seat toward its table: 1 or -1. */
  facing: 1 | -1
}

export interface Station {
  foodId: string
  /** Where the diner stands while being served. */
  x: number
  z: number
}

export interface Bin {
  id: string
  kind: 'food' | 'landfill' | 'trays'
  foodId?: string
  label: string
  color: string
  x: number
  z: number
}

/** Everything the engine and the scene need that is derived from layout + menu. */
export interface World {
  layout: Layout
  seats: Seat[]
  stations: Station[]
  /**
   * The serving line, front first: index 0 is the last station, the stations
   * run back to index stations.length - 1, and queue slots follow.
   */
  linePositions: Vec2[]
  bins: Bin[]
  /** Where diners stand to empty their tray. */
  standPoints: Vec2[]
  /** Footprints diners cannot walk through. */
  obstacles: Rect[]
}

const SEAT_OFFSET = 0.45
const CHAIR_ZONE = 0.95

export function buildWorld(layout: Layout, menu: Menu): World {
  const seats: Seat[] = []
  for (const table of layout.tables) {
    for (const side of [-1, 1] as const) {
      for (let i = 0; i < table.seatsPerSide; i++) {
        const along = ((i + 0.5) / table.seatsPerSide - 0.5) * table.width
        seats.push({
          id: seats.length,
          tableId: table.id,
          x: table.x + along,
          z: table.z + side * (table.depth / 2 + SEAT_OFFSET),
          facing: side === -1 ? 1 : -1,
        })
      }
    }
  }

  const lane = layout.serviceLane
  const count = menu.items.length
  const stations: Station[] = menu.items.map((item, i) => ({
    foodId: item.foodId,
    x: lane.x,
    z: count === 1 ? lane.firstStationZ : lane.firstStationZ + ((lane.lastStationZ - lane.firstStationZ) * i) / (count - 1),
  }))

  const linePositions: Vec2[] = [...stations].reverse().map((s) => ({ x: s.x, z: s.z }))
  for (let i = 0; i < lane.maxQueue; i++) {
    linePositions.push({ x: lane.x, z: lane.queueStartZ + i * lane.queueSpacing })
  }

  const ws = layout.wasteStation
  const binSpecs: Omit<Bin, 'x' | 'z'>[] = [
    { id: 'trays', kind: 'trays', label: 'Trays', color: '#8a93a6' },
    ...menu.items.map((item) => {
      const food = foodById(item.foodId)
      return { id: food.id, kind: 'food' as const, foodId: food.id, label: food.name, color: food.color }
    }),
    { id: 'landfill', kind: 'landfill', label: 'Landfill', color: '#3b4252' },
  ]
  const slot = (ws.maxX - ws.minX) / binSpecs.length
  const bins: Bin[] = binSpecs.map((spec, i) => ({
    ...spec,
    x: ws.minX + (i + 0.5) * slot,
    z: (ws.minZ + ws.maxZ) / 2,
  }))
  const standPoints = bins.filter((b) => b.kind === 'food').map((b) => ({ x: b.x, z: ws.standZ }))

  const st = layout.stanchions
  const obstacles: Rect[] = [
    layout.counter,
    ws,
    stanchionFootprint(st),
    ...layout.tables.map((t) => ({
      minX: t.x - t.width / 2,
      maxX: t.x + t.width / 2,
      minZ: t.z - t.depth / 2 - CHAIR_ZONE,
      maxZ: t.z + t.depth / 2 + CHAIR_ZONE,
    })),
    ...layout.planters.map((p) => ({
      minX: p.x - p.width / 2,
      maxX: p.x + p.width / 2,
      minZ: p.z - p.depth / 2,
      maxZ: p.z + p.depth / 2,
    })),
  ]

  return { layout, seats, stations, linePositions, bins, standPoints, obstacles }
}
