/**
 * Floor plan for the cafeteria demo. Units are meters on the ground plane:
 * x runs across the room, z runs from the back wall (min) to the entrance (max).
 * The 3D scene, the pathfinding grid, and the hotspot minimap are all derived
 * from this file, so moving something here moves it everywhere.
 */

export interface Vec2 {
  x: number
  z: number
}

export interface Rect {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

export interface TableSpec {
  id: string
  x: number
  z: number
  /** Extent along x. Seats line the two long sides. */
  width: number
  /** Extent along z. */
  depth: number
  seatsPerSide: number
}

export interface PlanterSpec {
  x: number
  z: number
  width: number
  depth: number
  height: number
}

export interface Layout {
  room: Rect & { wallHeight: number; lowWallHeight: number; wallThickness: number }
  /** Door in the front wall (z = room.maxZ). */
  entrance: { x: number; width: number; spawn: Vec2; inside: Vec2 }
  /** Serving counter along the left wall (x = room.minX). */
  counter: Rect & { height: number }
  /** Diners walk this lane past the counter, from firstStationZ to lastStationZ. */
  serviceLane: {
    x: number
    firstStationZ: number
    lastStationZ: number
    queueStartZ: number
    queueSpacing: number
    maxQueue: number
  }
  stanchions: { x: number; minZ: number; maxZ: number; posts: number }
  tables: TableSpec[]
  planters: PlanterSpec[]
  /** Tray return along the back wall (z = room.minZ). */
  wasteStation: Rect & { height: number; standZ: number }
}

/** Include the post bases as well as the tape in the walking footprint. */
export function stanchionFootprint(st: Layout['stanchions']): Rect {
  return { minX: st.x - 0.22, maxX: st.x + 0.22, minZ: st.minZ - 0.22, maxZ: st.maxZ + 0.22 }
}

export function segmentIntersectsRect(from: Vec2, to: Vec2, rect: Rect): boolean {
  let enter = 0, exit = 1
  for (const [start, delta, min, max] of [
    [from.x, to.x - from.x, rect.minX, rect.maxX],
    [from.z, to.z - from.z, rect.minZ, rect.maxZ],
  ]) {
    if (delta === 0) {
      if (start < min || start > max) return false
    } else {
      const a = (min - start) / delta, b = (max - start) / delta
      enter = Math.max(enter, Math.min(a, b))
      exit = Math.min(exit, Math.max(a, b))
      if (enter > exit) return false
    }
  }
  return true
}

export const LAYOUT: Layout = {
  room: { minX: -8, maxX: 8, minZ: -11, maxZ: 11, wallHeight: 3.2, lowWallHeight: 1, wallThickness: 0.4 },
  entrance: { x: -2.5, width: 3.2, spawn: { x: -2.5, z: 14.5 }, inside: { x: -2.5, z: 9.8 } },
  counter: { minX: -7.6, maxX: -6.1, minZ: -6.2, maxZ: 4.2, height: 1 },
  serviceLane: { x: -5.3, firstStationZ: 3, lastStationZ: -5, queueStartZ: 4.7, queueSpacing: 0.85, maxQueue: 7 },
  stanchions: { x: -4.3, minZ: -5.6, maxZ: 5.2, posts: 6 },
  tables: [
    { id: 'T1', x: 0.4, z: -4.2, width: 2.6, depth: 1.2, seatsPerSide: 3 },
    { id: 'T2', x: 4.8, z: -4.2, width: 2.6, depth: 1.2, seatsPerSide: 3 },
    { id: 'T3', x: 0.4, z: 1.8, width: 2.6, depth: 1.2, seatsPerSide: 3 },
    { id: 'T4', x: 4.8, z: 1.8, width: 2.6, depth: 1.2, seatsPerSide: 3 },
  ],
  planters: [
    // Long divider between the queue and the seating area.
    { x: -3.2, z: 0, width: 0.9, depth: 6, height: 0.7 },
    // Pots along the walls.
    { x: -7.2, z: -9.9, width: 0.9, depth: 0.9, height: 0.8 },
    { x: -4.2, z: -10.2, width: 0.9, depth: 0.9, height: 0.8 },
    { x: 7.25, z: -6.8, width: 0.9, depth: 0.9, height: 0.8 },
    { x: 7.25, z: 4.6, width: 0.9, depth: 0.9, height: 0.8 },
    { x: 7.25, z: 10.2, width: 0.9, depth: 0.9, height: 0.8 },
    { x: 2.6, z: 10.2, width: 0.9, depth: 0.9, height: 0.8 },
    { x: -7.2, z: 10.2, width: 0.9, depth: 0.9, height: 0.8 },
    { x: 2.6, z: 6.6, width: 2.4, depth: 0.8, height: 0.6 },
  ],
  wasteStation: { minX: -2, maxX: 6.4, minZ: -10.7, maxZ: -9.6, height: 1.1, standZ: -8.6 },
}
