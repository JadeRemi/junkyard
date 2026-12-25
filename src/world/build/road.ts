import type { Road, Terrain, Track } from '../gen/types'
import { sampleGrid } from '../gen/terrain'
import { BoxSoup, type MeshArrays } from './boxes'

export interface RoadMeshes {
  /** The driven surface. UV x is metres across from the left edge, UV y metres along. */
  surface: MeshArrays
  /** Parapets, median, deck sides and underside. */
  structure: MeshArrays
  /** What the car can touch: the surface plus the inner faces of parapets and median. */
  collision: { vertices: Float32Array; indices: Uint32Array }
  piers: BoxSoup
}

const PARAPET = { height: 1.0, width: 0.45 }
const MEDIAN = { height: 0.9, half: 0.3 }

class Strip {
  readonly positions: number[] = []
  readonly uvs: number[] = []
  readonly indices: number[] = []
  readonly colors: number[] = []

  /** A quad between two stations along one edge of the cross-section; vertices given station by station. */
  quad(a0: number[], b0: number[], a1: number[], b1: number[], u0: number, u1: number, v0: number, v1: number): void {
    const base = this.positions.length / 3
    this.positions.push(...a0, ...b0, ...a1, ...b1)
    this.uvs.push(u0, v0, u1, v0, u0, v1, u1, v1)
    this.indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2)
  }

  /** Per-vertex data for the quad just added: one triple for its near edge, one for its far edge. */
  tint(near: [number, number, number], far: [number, number, number]): void {
    this.colors.push(...near, ...near, ...far, ...far)
  }

  arrays(): MeshArrays {
    const arrays: MeshArrays = { positions: new Float32Array(this.positions), normals: new Float32Array(this.positions.length), uvs: new Float32Array(this.uvs), indices: new Uint32Array(this.indices) }
    if (this.colors.length > 0) arrays.colors = new Float32Array(this.colors)
    return arrays
  }
}

/** One station's frame: where the centre is, which way is across, and how the surface tilts. */
function frame(road: Road, i: number): { x: number; y: number; z: number; rx: number; rz: number; slope: number } {
  const n = road.count
  const a = road.closed ? (i - 1 + n) % n : Math.max(0, i - 1)
  const b = road.closed ? (i + 1) % n : Math.min(n - 1, i + 1)
  const tx = road.x[b] - road.x[a]
  const tz = road.z[b] - road.z[a]
  const len = Math.hypot(tx, tz) || 1
  const rx = -tz / len
  const rz = tx / len
  // Which way the road is bending, read from the points themselves: the inside edge is the low one.
  const c = road.closed ? (i + 6) % n : Math.min(n - 1, i + 6)
  const p = road.closed ? (i - 6 + n) % n : Math.max(0, i - 6)
  const bendRight = (road.x[c] + road.x[p] - 2 * road.x[i]) * rx + (road.z[c] + road.z[p] - 2 * road.z[i]) * rz
  const slope = -Math.sign(bendRight) * Math.abs(road.bank[i])
  return { x: road.x[i], y: road.y[i], z: road.z[i], rx, rz, slope }
}

/** Builds one road from its station table: surface, concrete, what can be hit, and the piers under it. */
/** Stations either side of an exit's own where the parapet is left out. */
export const EXIT_SPAN = 2

/** Which stretches of a road's parapets are left open, by the station each stretch starts at. */
export interface Openings {
  left: Set<number>
  right: Set<number>
}

/** The openings every road needs for the exits onto it. */
export function openingsFor(roads: Road[], exits: Array<{ road: number; station: number; side: 1 | -1 }>): Openings[] {
  const all = roads.map(() => ({ left: new Set<number>(), right: new Set<number>() }))
  for (const exit of exits) {
    const road = roads[exit.road]
    for (let k = -EXIT_SPAN; k < EXIT_SPAN; k++) {
      const i = exit.station + k
      if (i >= 0 && i < road.count) (exit.side > 0 ? all[exit.road].right : all[exit.road].left).add(i)
    }
  }
  return all
}

export function buildRoad(road: Road, terrain: Terrain, open?: Openings): RoadMeshes {
  const surface = new Strip()
  const structure = new Strip()
  const hit = new Strip()
  const piers = new BoxSoup()
  const half = road.width / 2
  const divided = road.kind === 'loop'
  const last = road.closed ? road.count : road.count - 1

  const at = (f: ReturnType<typeof frame>, across: number, rise: number): number[] => [f.x + f.rx * across, f.y + f.slope * across + rise, f.z + f.rz * across]
  const depthAt = (i: number): number => (road.carriage[i % road.count] === 3 ? 2.4 : 2.3)

  let f0 = frame(road, 0)
  for (let i = 0; i < last; i++) {
    const j = (i + 1) % road.count
    const f1 = frame(road, j)
    const v0 = i * road.spacing
    const v1 = (i + 1) * road.spacing
    const d0 = depthAt(i)
    const d1 = depthAt(j)

    surface.quad(at(f0, -half, 0), at(f0, half, 0), at(f1, -half, 0), at(f1, half, 0), 0, road.width, v0, v1)
    surface.tint([road.wear[i], road.sand[i], 0], [road.wear[j], road.sand[j], 0])
    hit.quad(at(f0, -half, 0), at(f0, half, 0), at(f1, -half, 0), at(f1, half, 0), 0, 0, 0, 0)

    // The cross-section in concrete, as a chain of edges swept along the road.
    const outer = half + PARAPET.width
    // Where a lane comes on, the parapet is left out and the deck runs level to its outer edge.
    const chain: Array<[number, number, number, number, boolean]> = [
      ...((open?.left.has(i)
        ? [
            [-outer, -1, -outer, 0, false],
            [-outer, 0, -half, 0, true],
          ]
        : [
            [-outer, -1, -outer, PARAPET.height, false],
            [-outer, PARAPET.height, -half, PARAPET.height, false],
            [-half, PARAPET.height, -half, 0, true],
          ]) as Array<[number, number, number, number, boolean]>),
      ...((open?.right.has(i)
        ? [
            [half, 0, outer, 0, true],
            [outer, 0, outer, -1, false],
          ]
        : [
            [half, 0, half, PARAPET.height, true],
            [half, PARAPET.height, outer, PARAPET.height, false],
            [outer, PARAPET.height, outer, -1, false],
          ]) as Array<[number, number, number, number, boolean]>),
      [outer, -1, -outer, -1, false],
    ]
    if (divided) {
      chain.push([-MEDIAN.half, 0, -MEDIAN.half, MEDIAN.height, true], [-MEDIAN.half, MEDIAN.height, MEDIAN.half, MEDIAN.height, false], [MEDIAN.half, MEDIAN.height, MEDIAN.half, 0, true])
    }
    let u = 0
    for (const [a0, r0, a1, r1, solid] of chain) {
      const rise = (r: number, depth: number): number => (r < 0 ? -depth : r)
      const run = Math.hypot(a1 - a0, rise(r1, d0) - rise(r0, d0))
      const p0 = at(f0, a0, rise(r0, d0))
      const p1 = at(f0, a1, rise(r1, d0))
      const q0 = at(f1, a0, rise(r0, d1))
      const q1 = at(f1, a1, rise(r1, d1))
      structure.quad(p0, p1, q0, q1, u, u + run, v0, v1)
      if (solid) hit.quad(p0, p1, q0, q1, 0, 0, 0, 0)
      u += run
    }

    // A pier every 40 m wherever the deck is in the air.
    if (road.carriage[i] === 3 && i % 10 === 0) {
      const ground = sampleGrid(terrain, terrain.height, f0.x, f0.z)
      const top = f0.y - d0
      if (top - ground > 2) {
        for (const across of divided ? [-half * 0.5, half * 0.5] : [0]) {
          const px = f0.x + f0.rx * across
          const pz = f0.z + f0.rz * across
          piers.add(px - 1.4, ground - 1, pz - 1.4, px + 1.4, top - 0.9, pz + 1.4)
          piers.add(px - 2.6, top - 0.9, pz - 2.6, px + 2.6, top, pz + 2.6)
        }
      }
    }
    f0 = f1
  }
  return {
    surface: surface.arrays(),
    structure: structure.arrays(),
    collision: { vertices: new Float32Array(hit.positions), indices: new Uint32Array(hit.indices) },
    piers,
  }
}

/** The ground as one grid mesh at every `stride`-th terrain sample. UVs are world metres. */
export function buildGround(terrain: Terrain, stride: number): MeshArrays {
  const n = Math.floor((terrain.resolution - 1) / stride) + 1
  const positions = new Float32Array(n * n * 3)
  const uvs = new Float32Array(n * n * 2)
  const indices = new Uint32Array((n - 1) * (n - 1) * 6)
  const cell = (terrain.size / (terrain.resolution - 1)) * stride
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i
      const x = i * cell - terrain.size / 2
      const z = j * cell - terrain.size / 2
      positions[k * 3] = x
      positions[k * 3 + 1] = terrain.height[j * stride * terrain.resolution + i * stride]
      positions[k * 3 + 2] = z
      uvs[k * 2] = x
      uvs[k * 2 + 1] = z
    }
  }
  let o = 0
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i
      indices[o++] = a
      indices[o++] = a + n
      indices[o++] = a + 1
      indices[o++] = a + 1
      indices[o++] = a + n
      indices[o++] = a + n + 1
    }
  }
  return { positions, normals: new Float32Array(positions.length), uvs, indices }
}

/**
 * An old road as a ribbon lying on the ground: each edge takes the ground's own height, so it follows
 * every rise and dip, lifted just enough not to fight the ground for the same pixels.
 */
export function buildTrack(track: Track, terrain: Terrain): MeshArrays {
  const strip = new Strip()
  const half = track.width / 2
  const lift = 0.14
  const edge = (i: number): { left: number[]; right: number[] } => {
    const a = Math.max(0, i - 1)
    const b = Math.min(track.count - 1, i + 1)
    const tx = track.x[b] - track.x[a]
    const tz = track.z[b] - track.z[a]
    const len = Math.hypot(tx, tz) || 1
    const rx = -tz / len
    const rz = tx / len
    const at = (side: number): number[] => {
      const x = track.x[i] + rx * side * half
      const z = track.z[i] + rz * side * half
      return [x, sampleGrid(terrain, terrain.height, x, z) + lift, z]
    }
    return { left: at(-1), right: at(1) }
  }
  let from = edge(0)
  for (let i = 0; i < track.count - 1; i++) {
    const to = edge(i + 1)
    strip.quad(from.left, from.right, to.left, to.right, 0, track.width, i * track.spacing, (i + 1) * track.spacing)
    from = to
  }
  return strip.arrays()
}

/** Where a lane's end meets a highway. */
export interface LaneJoin {
  end: 0 | 1
  road: Road
  station: number
}

export interface LaneMeshes {
  /** The paved ribbon. */
  surface: MeshArrays
  /** The concrete sides of its ramps. */
  sides: MeshArrays
  /** What a wheel can stand on that the ground does not already provide: the ramps. */
  collision: { vertices: Float32Array; indices: Uint32Array }
}

const RAMP = { least: 32, perMetre: 11, lift: 0.14 }

/**
 * A lane — an old road or a street — as a ribbon on the ground, and where an end of it meets a
 * highway, a ramp: the ribbon leaves the ground and climbs to the highway's deck at its open edge,
 * on a solid wedge of concrete. The ramp is long enough never to be steeper than about one in eleven.
 */
export function buildLane(lane: Track, terrain: Terrain, joins: LaneJoin[] = []): LaneMeshes {
  const surface = new Strip()
  const sides = new Strip()
  const hit = new Strip()
  const half = lane.width / 2
  const ramps = joins.map((join) => {
    const f = frame(join.road, join.station)
    const edge = join.road.width / 2 + PARAPET.width
    const foot = join.end === 0 ? Math.min(lane.count - 1, Math.round((edge + RAMP.least) / lane.spacing)) : Math.max(0, lane.count - 1 - Math.round((edge + RAMP.least) / lane.spacing))
    const drop = Math.max(0, f.y - sampleGrid(terrain, terrain.height, lane.x[foot], lane.z[foot]))
    return { end: join.end, deck: f.y + 0.03, edge, length: Math.max(RAMP.least, drop * RAMP.perMetre) }
  })
  /** How much of the way from the ground up to a deck a station is, and which deck. */
  const raised = (i: number): { share: number; deck: number; under: boolean } => {
    let best = { share: 0, deck: 0, under: false }
    for (const ramp of ramps) {
      const along = (ramp.end === 0 ? i : lane.count - 1 - i) * lane.spacing
      const t = Math.min(1, Math.max(0, (along - ramp.edge) / ramp.length))
      const share = 1 - t * t * (3 - 2 * t)
      // Inside the highway's own width there is nothing to draw: the deck is the road there.
      if (share > best.share) best = { share, deck: ramp.deck, under: along < ramp.edge - lane.spacing }
    }
    return best
  }
  const edge = (i: number): { left: number[]; right: number[]; share: number; under: boolean; ground: [number, number] } => {
    const a = Math.max(0, i - 1)
    const b = Math.min(lane.count - 1, i + 1)
    const tx = lane.x[b] - lane.x[a]
    const tz = lane.z[b] - lane.z[a]
    const len = Math.hypot(tx, tz) || 1
    const rx = -tz / len
    const rz = tx / len
    const up = raised(i)
    const ground: [number, number] = [0, 0]
    const at = (side: number, k: number): number[] => {
      const x = lane.x[i] + rx * side * half
      const z = lane.z[i] + rz * side * half
      ground[k] = sampleGrid(terrain, terrain.height, x, z)
      return [x, ground[k] + RAMP.lift + (up.deck - ground[k] - RAMP.lift) * up.share, z]
    }
    return { left: at(-1, 0), right: at(1, 1), share: up.share, under: up.under, ground }
  }
  let from = edge(0)
  for (let i = 0; i < lane.count - 1; i++) {
    const to = edge(i + 1)
    if (!(from.under && to.under)) {
      surface.quad(from.left, from.right, to.left, to.right, 0, lane.width, i * lane.spacing, (i + 1) * lane.spacing)
      if (from.share > 0.002 || to.share > 0.002) {
        hit.quad(from.left, from.right, to.left, to.right, 0, 0, 0, 0)
        // Each side of the wedge, from the ribbon's edge down into the ground.
        const below = (p: number[], ground: number): number[] => [p[0], ground - 1.2, p[2]]
        const v0 = i * lane.spacing
        const v1 = (i + 1) * lane.spacing
        sides.quad(below(from.left, from.ground[0]), from.left, below(to.left, to.ground[0]), to.left, 0, from.left[1] - from.ground[0] + 1.2, v0, v1)
        sides.quad(from.right, below(from.right, from.ground[1]), to.right, below(to.right, to.ground[1]), 0, from.right[1] - from.ground[1] + 1.2, v0, v1)
        hit.quad(below(from.left, from.ground[0]), from.left, below(to.left, to.ground[0]), to.left, 0, 0, 0, 0)
        hit.quad(from.right, below(from.right, from.ground[1]), to.right, below(to.right, to.ground[1]), 0, 0, 0, 0)
      }
    }
    from = to
  }
  return { surface: surface.arrays(), sides: sides.arrays(), collision: { vertices: new Float32Array(hit.positions), indices: new Uint32Array(hit.indices) } }
}
