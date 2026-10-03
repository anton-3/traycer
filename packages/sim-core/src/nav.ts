import type { Rect, Vec2 } from './layout'

const SQRT2 = Math.SQRT2

/**
 * Walkability grid over the room with A* pathfinding. Built from the layout's
 * obstacle footprints, so routes follow the floor plan without hand-placed
 * waypoints.
 */
export class NavGrid {
  readonly cols: number
  readonly rows: number
  private readonly blocked: Uint8Array
  private readonly cache = new Map<string, Vec2[]>()

  constructor(
    private readonly bounds: Rect,
    obstacles: Rect[],
    private readonly cell = 0.4,
    /** Clearance kept around obstacles and walls, roughly a diner's radius. */
    clearance = 0.3,
  ) {
    this.cols = Math.ceil((bounds.maxX - bounds.minX) / cell)
    this.rows = Math.ceil((bounds.maxZ - bounds.minZ) / cell)
    this.blocked = new Uint8Array(this.cols * this.rows)
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const x = this.cellX(c)
        const z = this.cellZ(r)
        const nearWall =
          x < bounds.minX + clearance || x > bounds.maxX - clearance || z < bounds.minZ + clearance || z > bounds.maxZ - clearance
        const inObstacle = obstacles.some(
          (o) => x > o.minX - clearance && x < o.maxX + clearance && z > o.minZ - clearance && z < o.maxZ + clearance,
        )
        if (nearWall || inObstacle) this.blocked[r * this.cols + c] = 1
      }
    }
  }

  private cellX(c: number): number {
    return this.bounds.minX + (c + 0.5) * this.cell
  }

  private cellZ(r: number): number {
    return this.bounds.minZ + (r + 0.5) * this.cell
  }

  private cellAt(p: Vec2): number {
    const c = Math.floor((p.x - this.bounds.minX) / this.cell)
    const r = Math.floor((p.z - this.bounds.minZ) / this.cell)
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return -1
    return r * this.cols + c
  }

  isFree(p: Vec2): boolean {
    const i = this.cellAt(p)
    return i >= 0 && this.blocked[i] === 0
  }

  /** Closest walkable cell to a point, searching outward. -1 if the grid has none. */
  private nearestFree(p: Vec2): number {
    const c0 = Math.min(this.cols - 1, Math.max(0, Math.floor((p.x - this.bounds.minX) / this.cell)))
    const r0 = Math.min(this.rows - 1, Math.max(0, Math.floor((p.z - this.bounds.minZ) / this.cell)))
    let best = -1
    let bestDist = Infinity
    const maxRing = Math.max(this.cols, this.rows)
    for (let ring = 0; ring < maxRing; ring++) {
      // A cell on a later ring is at least (ring - 1) cells away, so stop once that cannot win.
      if (best >= 0 && (ring - 1) * this.cell > bestDist) break
      for (let r = r0 - ring; r <= r0 + ring; r++) {
        for (let c = c0 - ring; c <= c0 + ring; c++) {
          if (Math.max(Math.abs(r - r0), Math.abs(c - c0)) !== ring) continue
          if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) continue
          const i = r * this.cols + c
          if (this.blocked[i]) continue
          const d = Math.hypot(this.cellX(c) - p.x, this.cellZ(r) - p.z)
          if (d < bestDist) {
            bestDist = d
            best = i
          }
        }
      }
    }
    return best
  }

  private lineOfSight(a: Vec2, b: Vec2): boolean {
    const dist = Math.hypot(b.x - a.x, b.z - a.z)
    const steps = Math.max(1, Math.ceil(dist / (this.cell / 4)))
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      if (!this.isFree({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })) return false
    }
    return true
  }

  private astar(start: number, goal: number): number[] | null {
    const { cols, rows, blocked } = this
    const g = new Float32Array(cols * rows).fill(Infinity)
    const came = new Int32Array(cols * rows).fill(-1)
    const closed = new Uint8Array(cols * rows)
    const gc = goal % cols
    const gr = Math.floor(goal / cols)
    const h = (i: number) => {
      const dc = Math.abs((i % cols) - gc)
      const dr = Math.abs(Math.floor(i / cols) - gr)
      return Math.max(dc, dr) + (SQRT2 - 1) * Math.min(dc, dr)
    }

    // Binary heap of [f, cell] pairs.
    const heapF: number[] = []
    const heapI: number[] = []
    const push = (f: number, i: number) => {
      let n = heapF.length
      heapF.push(f)
      heapI.push(i)
      while (n > 0) {
        const parent = (n - 1) >> 1
        if (heapF[parent] <= heapF[n]) break
        ;[heapF[parent], heapF[n]] = [heapF[n], heapF[parent]]
        ;[heapI[parent], heapI[n]] = [heapI[n], heapI[parent]]
        n = parent
      }
    }
    const pop = (): number => {
      const top = heapI[0]
      const lastF = heapF.pop()!
      const lastI = heapI.pop()!
      if (heapF.length > 0) {
        heapF[0] = lastF
        heapI[0] = lastI
        let n = 0
        for (;;) {
          const l = 2 * n + 1
          const r = l + 1
          let m = n
          if (l < heapF.length && heapF[l] < heapF[m]) m = l
          if (r < heapF.length && heapF[r] < heapF[m]) m = r
          if (m === n) break
          ;[heapF[m], heapF[n]] = [heapF[n], heapF[m]]
          ;[heapI[m], heapI[n]] = [heapI[n], heapI[m]]
          n = m
        }
      }
      return top
    }

    g[start] = 0
    push(h(start), start)
    while (heapF.length > 0) {
      const cur = pop()
      if (cur === goal) {
        const path = [cur]
        let at = cur
        while (came[at] >= 0) {
          at = came[at]
          path.push(at)
        }
        return path.reverse()
      }
      if (closed[cur]) continue
      closed[cur] = 1
      const c = cur % cols
      const r = Math.floor(cur / cols)
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue
          const nc = c + dc
          const nr = r + dr
          if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue
          const ni = nr * cols + nc
          if (blocked[ni] || closed[ni]) continue
          // No cutting corners past a blocked cell.
          if (dr !== 0 && dc !== 0 && (blocked[r * cols + nc] || blocked[nr * cols + c])) continue
          const cost = g[cur] + (dr !== 0 && dc !== 0 ? SQRT2 : 1)
          if (cost < g[ni]) {
            g[ni] = cost
            came[ni] = cur
            push(cost + h(ni), ni)
          }
        }
      }
    }
    return null
  }

  /**
   * Waypoints from `from` to `to`, ending exactly at `to`. Endpoints may sit
   * inside a blocked cell (a seat tucked under a table): the route then runs
   * between the nearest walkable cells and the end segments go straight.
   */
  findPath(from: Vec2, to: Vec2): Vec2[] {
    // Diners travel between a small set of fixed points, so routes repeat.
    const key = `${from.x},${from.z}>${to.x},${to.z}`
    let path = this.cache.get(key)
    if (!path) {
      path = this.computePath(from, to)
      if (this.cache.size >= 512) this.cache.clear()
      this.cache.set(key, path)
    }
    return path.slice()
  }

  private computePath(from: Vec2, to: Vec2): Vec2[] {
    const start = this.nearestFree(from)
    const goal = this.nearestFree(to)
    if (start < 0 || goal < 0) throw new Error('No walkable path endpoints')
    const cells = this.astar(start, goal)
    if (!cells) throw new Error('Destination is unreachable')

    const points: Vec2[] = [from]
    for (const i of cells) points.push({ x: this.cellX(i % this.cols), z: this.cellZ(Math.floor(i / this.cols)) })
    points.push(to)

    // Drop waypoints that a straight walk can skip.
    const path: Vec2[] = []
    let i = 0
    while (i < points.length - 1) {
      let next = i + 1
      for (let j = points.length - 1; j > i + 1; j--) {
        if (this.lineOfSight(points[i], points[j])) {
          next = j
          break
        }
      }
      path.push(points[next])
      i = next
    }
    return path
  }
}
