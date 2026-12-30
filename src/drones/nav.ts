import { sampleGrid } from '../world/gen/terrain'
import type { WorldData } from '../world/gen/types'

export interface NavNode {
  x: number
  y: number
  z: number
  /** `lane` over a road, `open` over the waste, `perch` above a site. */
  kind: 'lane' | 'open' | 'perch'
  /** Neighbours, as indices into the node list. */
  links: number[]
}

export interface Vec3 {
  x: number
  y: number
  z: number
}

/** How high above the ground anything flying must stay, metres. */
export const CLEARANCE = 14
const LANE_HEIGHTS = [18, 46]
const LANE_STEP = 120
const GRID = 600
const CRUISE = 70

/**
 * Where drones may fly. The city is solid with towers, so inside it the only free air is above the
 * highways: two lanes at different heights follow every road. Outside it the sky is open: a coarse
 * lattice at cruising height, joined to the lanes and to a perch above every site.
 */
export class NavGraph {
  readonly nodes: NavNode[] = []

  constructor(private readonly world: WorldData) {
    this.build()
  }

  ground(x: number, z: number): number {
    return sampleGrid(this.world.terrain, this.world.terrain.height, x, z)
  }

  city(x: number, z: number): number {
    return sampleGrid(this.world.terrain, this.world.terrain.city, x, z)
  }

  /** True when a straight flight between two points stays clear of the ground and out of the city's towers. */
  free(a: Vec3, b: Vec3): boolean {
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
    const steps = Math.max(1, Math.ceil(length / 30))
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const x = a.x + (b.x - a.x) * t
      const z = a.z + (b.z - a.z) * t
      const y = a.y + (b.y - a.y) * t
      if (this.city(x, z) > 0.42) return false
      if (y - this.ground(x, z) < CLEARANCE) return false
    }
    return true
  }

  nearest(p: Vec3, kind?: NavNode['kind']): number {
    let best = -1
    let least = Infinity
    this.nodes.forEach((n, i) => {
      if (kind && n.kind !== kind) return
      const d = (n.x - p.x) ** 2 + (n.y - p.y) ** 2 + (n.z - p.z) ** 2
      if (d < least) {
        least = d
        best = i
      }
    })
    return best
  }

  /** The shortest way through the graph from one node to another, as node indices; empty if there is none. */
  route(from: number, to: number): number[] {
    // Asked from nowhere, or to nowhere — a place that is not a number has no nearest node — there is no way.
    if (!(from >= 0 && to >= 0 && from < this.nodes.length && to < this.nodes.length)) return []
    if (from === to) return [from]
    const count = this.nodes.length
    const cost = new Float32Array(count).fill(Infinity)
    const came = new Int32Array(count).fill(-1)
    const closed = new Uint8Array(count)
    const goal = this.nodes[to]
    const reach = (i: number): number => Math.hypot(this.nodes[i].x - goal.x, this.nodes[i].y - goal.y, this.nodes[i].z - goal.z)
    // A binary heap of [estimate, node].
    const heap: Array<[number, number]> = []
    const push = (item: [number, number]): void => {
      heap.push(item)
      let i = heap.length - 1
      while (i > 0) {
        const parent = (i - 1) >> 1
        if (heap[parent][0] <= heap[i][0]) break
        ;[heap[parent], heap[i]] = [heap[i], heap[parent]]
        i = parent
      }
    }
    const pop = (): [number, number] => {
      const top = heap[0]
      const last = heap.pop()!
      if (heap.length > 0) {
        heap[0] = last
        let i = 0
        for (;;) {
          const l = i * 2 + 1
          const r = l + 1
          let least = i
          if (l < heap.length && heap[l][0] < heap[least][0]) least = l
          if (r < heap.length && heap[r][0] < heap[least][0]) least = r
          if (least === i) break
          ;[heap[least], heap[i]] = [heap[i], heap[least]]
          i = least
        }
      }
      return top
    }
    cost[from] = 0
    push([reach(from), from])
    while (heap.length > 0) {
      const [, at] = pop()
      if (at === to) break
      if (closed[at]) continue
      closed[at] = 1
      const a = this.nodes[at]
      for (const next of a.links) {
        if (closed[next]) continue
        const b = this.nodes[next]
        // Climbing costs more than cruising, so routes stay level where they can.
        const step = Math.hypot(b.x - a.x, b.z - a.z) + Math.abs(b.y - a.y) * 2.5
        const total = cost[at] + step
        if (total < cost[next]) {
          cost[next] = total
          came[next] = at
          push([total + reach(next), next])
        }
      }
    }
    if (came[to] < 0) return []
    const path = [to]
    // Back along the way it came — and never further than there are nodes: a chain that does not lead home is no route.
    while (path[0] !== from) {
      const back = came[path[0]]
      if (back === undefined || back < 0 || path.length > count) return []
      path.unshift(back)
    }
    return path
  }

  /**
   * A route as points to fly through, with every corner that can safely be cut, cut. Stretches along a
   * road's lane are kept as they are: that air is free only because the road is under it.
   */
  flight(route: number[]): Vec3[] {
    const points: Vec3[] = []
    let i = 0
    while (i < route.length) {
      const here = this.nodes[route[i]]
      points.push({ x: here.x, y: here.y, z: here.z })
      let far = i + 1
      for (let j = route.length - 1; j > i + 1; j--) {
        if (this.free(here, this.nodes[route[j]])) {
          far = j
          break
        }
      }
      i = far
    }
    return points
  }

  private add(x: number, y: number, z: number, kind: NavNode['kind']): number {
    this.nodes.push({ x, y, z, kind, links: [] })
    return this.nodes.length - 1
  }

  private link(a: number, b: number): void {
    if (a === b || this.nodes[a].links.includes(b)) return
    this.nodes[a].links.push(b)
    this.nodes[b].links.push(a)
  }

  private build(): void {
    const world = this.world
    const half = world.size / 2

    // Lanes above every road.
    const lanes: number[] = []
    for (const road of world.roads) {
      const stride = Math.max(1, Math.round(LANE_STEP / road.spacing))
      const levels: number[][] = LANE_HEIGHTS.map(() => [])
      for (let i = 0; i < road.count; i += stride) {
        LANE_HEIGHTS.forEach((height, level) => {
          // A lane keeps above the road and above the ground beside it, whichever is higher.
          const y = Math.max(road.y[i], this.ground(road.x[i], road.z[i])) + height
          const node = this.add(road.x[i], y, road.z[i], 'lane')
          levels[level].push(node)
          lanes.push(node)
        })
      }
      levels.forEach((row, level) => {
        for (let k = 0; k < row.length - 1; k++) this.link(row[k], row[k + 1])
        if (road.closed && row.length > 2) this.link(row[row.length - 1], row[0])
        if (level > 0) for (let k = 0; k < row.length; k += 3) this.link(row[k], levels[level - 1][k])
      })
    }

    // Open sky over the waste.
    const columns = Math.floor((world.size - 600) / GRID)
    const open = new Map<string, number>()
    for (let j = 0; j <= columns; j++) {
      for (let i = 0; i <= columns; i++) {
        const x = -half + 300 + i * GRID
        const z = -half + 300 + j * GRID
        if (this.city(x, z) > 0.3) continue
        open.set(`${i},${j}`, this.add(x, this.ground(x, z) + CRUISE, z, 'open'))
      }
    }
    for (const [key, node] of open) {
      const [i, j] = key.split(',').map(Number)
      for (const [di, dj] of [
        [1, 0],
        [0, 1],
        [1, 1],
        [1, -1],
      ]) {
        const other = open.get(`${i + di},${j + dj}`)
        if (other !== undefined && this.free(this.nodes[node], this.nodes[other])) this.link(node, other)
      }
    }
    const openNodes = [...open.values()]

    // Each lane node outside the city joins the open sky near it.
    for (const lane of lanes) {
      const a = this.nodes[lane]
      if (this.city(a.x, a.z) > 0.3) continue
      let joined = 0
      for (const other of openNodes) {
        const b = this.nodes[other]
        if (Math.abs(b.x - a.x) > GRID || Math.abs(b.z - a.z) > GRID) continue
        if (this.free(a, b)) {
          this.link(lane, other)
          if (++joined >= 2) break
        }
      }
    }

    // A perch above every site.
    for (const site of world.sites) {
      const perch = this.add(site.x, this.ground(site.x, site.z) + 16 + site.radius * 0.12, site.z, 'perch')
      const a = this.nodes[perch]
      const near = openNodes
        .map((n) => ({ n, d: Math.hypot(this.nodes[n].x - a.x, this.nodes[n].z - a.z) }))
        .sort((p, q) => p.d - q.d)
        .slice(0, 4)
      let joined = 0
      for (const { n } of near) {
        if (joined < 2 && this.free(a, this.nodes[n])) {
          this.link(perch, n)
          joined++
        }
      }
    }
  }
}
