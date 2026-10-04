import { describe, expect, it } from 'vitest'
import { LAYOUT } from '../config/layout'
import { MENUS, menuById } from '../config/menus'
import { AGENT_COLORS, SIM_PARAMS } from '../config/sim'
import { SimEngine, runToCompletion, type SimConfig } from './engine'
import { summarize } from './metrics'
import { NavGrid } from './nav'
import { buildWorld } from './world'
import { segmentIntersectsRect, stanchionFootprint } from '../../../packages/sim-core/src/layout'

const config = (menuId: string, seed: number): SimConfig => ({
  layout: LAYOUT,
  menu: menuById(menuId),
  params: SIM_PARAMS,
  agentColors: AGENT_COLORS,
  seed,
})

describe('SimEngine', () => {
  it('produces the same run for the same seed', () => {
    expect(runToCompletion(config('baseline', 7))).toEqual(runToCompletion(config('baseline', 7)))
  })

  it('produces different runs for different seeds', () => {
    expect(runToCompletion(config('baseline', 7))).not.toEqual(runToCompletion(config('baseline', 8)))
  })

  it('finishes with every diner having returned a tray', () => {
    for (const menu of MENUS) {
      const stats = runToCompletion(config(menu.id, 42))
      expect(stats.dinersEntered).toBeGreaterThan(50)
      expect(stats.traysReturned).toBe(stats.dinersEntered)
    }
  })

  it('never wastes more than was served, and waste events add up to the totals', () => {
    const engine = new SimEngine(config('baseline', 42))
    while (!engine.finished) engine.step()
    for (const [foodId, food] of Object.entries(engine.stats.byFood)) {
      expect(food.servedGrams).toBeGreaterThan(0)
      expect(food.wastedGrams).toBeLessThanOrEqual(food.servedGrams)
      const fromEvents = engine.wasteEvents.filter((e) => e.foodId === foodId).reduce((sum, e) => sum + e.grams, 0)
      expect(fromEvents).toBeCloseTo(food.wastedGrams, 6)
    }
  })

  it('keeps walking diners out of obstacles and inside the room', () => {
    const engine = new SimEngine(config('baseline', 42))
    const { room } = LAYOUT
    // Strictly inside the footprint: seats and stand points sit right at the edges.
    const inside = (x: number, z: number) =>
      engine.world.obstacles.some((o) => x > o.minX + 0.05 && x < o.maxX - 0.05 && z > o.minZ + 0.05 && z < o.maxZ - 0.05)
    const tableZones = new Set(engine.world.obstacles.slice(3, 3 + LAYOUT.tables.length))
    for (let i = 0; i < 12000; i++) {
      engine.step()
      for (const a of engine.agents) {
        if (a.phase === 'entering' || a.phase === 'exiting') continue
        expect(a.x).toBeGreaterThan(room.minX)
        expect(a.x).toBeLessThan(room.maxX)
        expect(a.z).toBeGreaterThan(room.minZ)
        expect(a.z).toBeLessThan(room.maxZ)
        if (a.phase === 'queue' || a.phase === 'dumping') expect(inside(a.x, a.z)).toBe(false)
        // Diners heading to or from a seat may cross their own table's chair zone, but nothing else.
        if (a.phase === 'toSeat' || a.phase === 'toReturn') {
          const hit = engine.world.obstacles.find(
            (o) => a.x > o.minX + 0.05 && a.x < o.maxX - 0.05 && a.z > o.minZ + 0.05 && a.z < o.maxZ - 0.05,
          )
          if (hit) expect(tableZones.has(hit)).toBe(true)
        }
      }
    }
  })

  it('wastes less under the proposed menu on the same seed', () => {
    const baseline = summarize(runToCompletion(config('baseline', 42)))
    const proposed = summarize(runToCompletion(config('proposed', 42)))
    expect(proposed.wastedKg).toBeLessThan(baseline.wastedKg)
    expect(proposed.wasteRate).toBeLessThan(baseline.wasteRate)
  })
})

describe('NavGrid', () => {
  const world = buildWorld(LAYOUT, menuById('baseline'))
  const nav = new NavGrid(LAYOUT.room, world.obstacles)

  it('routes from the serving line to every seat and on to every bin', () => {
    const lineEnd = world.linePositions[0]
    for (const seat of world.seats) {
      const toSeat = nav.findPath(lineEnd, seat)
      expect(toSeat[toSeat.length - 1]).toMatchObject({ x: seat.x, z: seat.z })
      // A route that could not be found collapses to a single straight hop.
      expect(toSeat.length).toBeGreaterThan(1)
      for (const stand of world.standPoints) {
        const toBin = nav.findPath(seat, stand)
        expect(toBin[toBin.length - 1]).toEqual(stand)
      }
    }
  })

  it('keeps intermediate waypoints on walkable cells', () => {
    for (const seat of world.seats) {
      const path = nav.findPath(world.linePositions[0], seat)
      for (const p of path.slice(0, -1)) expect(nav.isFree(p)).toBe(true)
    }
  })

  it('routes around the tape and post bases on the way from salad to every seat', () => {
    const barrier = stanchionFootprint(LAYOUT.stanchions)
    for (const seat of world.seats) {
      let previous = world.linePositions[0]
      for (const point of nav.findPath(previous, seat)) {
        expect(segmentIntersectsRect(previous, point, barrier)).toBe(false)
        previous = point
      }
    }
  })
})
