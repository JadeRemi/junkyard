import { crossSlope, type Road, type Terrain, type Track } from '../gen/types'
import { groundAt } from '../gen/scatter'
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
  /** Expansion joints: a narrow steel strip across the deck over each pier, its top just proud of the tarmac. */
  joints: BoxSoup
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
  const slope = crossSlope(road, i)
  return { x: road.x[i], y: road.y[i], z: road.z[i], rx, rz, slope }
}

/** Builds one road from its station table: surface, concrete, what can be hit, and the piers under it. */
/** Stations either side of an exit's own where the parapet is left out. */
export const EXIT_SPAN = 2

/** Which stretches of a road's parapets are left open, by the station each stretch starts at. */
export interface Openings {
  left: Set<number>
  right: Set<number>
  /** Stations where the divider down the middle is missing. */
  median: Set<number>
}

/** The openings every road needs for the exits onto it. */
export function openingsFor(roads: Road[], exits: Array<{ road: number; station: number; side: 1 | -1; span?: number }>): Openings[] {
  const all = roads.map((road) => {
    const median = new Set<number>()
    for (const [a, b] of road.gaps ?? []) for (let i = a; i < b; i++) median.add(i)
    return { left: new Set<number>(), right: new Set<number>(), median }
  })
  for (const exit of exits) {
    const road = roads[exit.road]
    const span = exit.span ?? EXIT_SPAN
    for (let k = -span; k < span; k++) {
      const i = exit.station + k
      if (i >= 0 && i < road.count) (exit.side > 0 ? all[exit.road].right : all[exit.road].left).add(i)
    }
  }
  return all
}

/** How an open road ends: over how many stations it runs down into the ground, and how far down it is by its last one, metres. */
const ENDING = { stations: 8, dive: 1.8 }

export function buildRoad(road: Road, terrain: Terrain, open?: Openings): RoadMeshes {
  const surface = new Strip()
  const structure = new Strip()
  const hit = new Strip()
  const piers = new BoxSoup()
  const joints = new BoxSoup()
  const half = road.width / 2
  const divided = road.kind === 'loop'
  const last = road.closed ? road.count : road.count - 1

  // A road that is not a ring has two ends, and neither is a clean cut across it: over its last stations it runs down
  // into the ground it lies on, its parapets stop short with a closed end, and sand lies deeper on it the nearer the end.
  // Only the highways that cross the map have loose ends; a slip road's ends are where it joins another road.
  const fromEnd = (i: number): number => (road.kind === 'secondary' ? Math.min(i, road.count - 1 - i) : Infinity)
  const framed = (i: number): ReturnType<typeof frame> => {
    const f = frame(road, i)
    const e = fromEnd(i)
    if (e < ENDING.stations && road.carriage[i] !== 3) f.y -= ENDING.dive * (1 - e / ENDING.stations) ** 2
    return f
  }
  const bare = (i: number): boolean => fromEnd(i) < ENDING.stations - 2
  const sanded = (i: number): number => Math.max(road.sand[i], 1 - fromEnd(i) / (ENDING.stations * 1.6))

  const at = (f: ReturnType<typeof frame>, across: number, rise: number): number[] => [f.x + f.rx * across, f.y + f.slope * across + rise, f.z + f.rz * across]
  // How far below the surface the concrete goes. On a bridge, the depth of its deck. Anywhere else, down into the
  // ground under both edges: a road on a bank has sides that reach the ground, and no gap under them to drive into.
  const depthAt = (i: number): number => {
    const k = i % road.count
    if (road.carriage[k] === 3) return 2.4
    const f = frame(road, k)
    const reach = road.width / 2 + PARAPET.width
    const lowest = Math.min(sampleGrid(terrain, terrain.height, f.x - f.rx * reach, f.z - f.rz * reach), sampleGrid(terrain, terrain.height, f.x + f.rx * reach, f.z + f.rz * reach))
    return Math.max(2.3, road.y[k] - lowest + 1)
  }

  // A span that has come down: a slab in one piece, still hanging on its pier at one end, its other end on the ground,
  // rolled a little to one side as it fell.
  const fallIn = (i: number): [number, number] | null => road.fallen?.find(([a, b]) => i >= a && i < b) ?? null
  const dropped = (f: ReturnType<typeof frame>, i: number, [a, b]: [number, number]): ReturnType<typeof frame> => {
    const foot = sampleGrid(terrain, terrain.height, road.x[b], road.z[b]) + depthAt(b) + 0.35
    const t = (i - a) / (b - a)
    const roll = (a % 2 === 0 ? 1 : -1) * 0.055
    return { ...f, y: road.y[a] + (foot - road.y[a]) * t, slope: f.slope + roll * Math.min(1, t * 4) }
  }
  // A slip road's two ends are closed faces of concrete, not the open end of a shell.
  if (road.kind === 'ramp') {
    for (const i of [0, road.count - 1]) {
      const f = framed(i)
      piers.addTurned(f.x, f.y - depthAt(i) / 2 + 0.02, f.z, road.width + PARAPET.width * 2, depthAt(i), 0.4, Math.atan2(-f.rz, f.rx))
    }
  }
  let f0 = framed(0)
  for (let i = 0; i < last; i++) {
    const j = (i + 1) % road.count
    let f1 = framed(j)
    const fall = fallIn(i)
    if (fall) {
      f0 = dropped(framed(i), i, fall)
      f1 = dropped(f1, j, fall)
    } else if (i > 0 && fallIn(i - 1)) f0 = framed(i)
    const v0 = i * road.spacing
    const v1 = (i + 1) * road.spacing
    const d0 = depthAt(i)
    const d1 = depthAt(j)

    surface.quad(at(f0, -half, 0), at(f0, half, 0), at(f1, -half, 0), at(f1, half, 0), 0, road.width, v0, v1)
    surface.tint([road.wear[i], sanded(i), 0], [road.wear[j], sanded(j), 0])
    hit.quad(at(f0, -half, 0), at(f0, half, 0), at(f1, -half, 0), at(f1, half, 0), 0, 0, 0, 0)

    // The cross-section in concrete, as a chain of edges swept along the road.
    const outer = half + PARAPET.width
    const tail = bare(i) || bare(j)
    // Where the parapets stop before the road's end, each shows a closed end of concrete, set a little into the deck.
    if (!road.closed && tail !== (bare(j) || bare(Math.min(road.count - 1, j + 1))) && !fall) {
      for (const side of [-1, 1]) {
        const across = side * (half + PARAPET.width / 2)
        piers.addTurned(f1.x + f1.rx * across, f1.y + f1.slope * across + PARAPET.height / 2 - 0.3, f1.z + f1.rz * across, PARAPET.width, PARAPET.height + 0.6, 0.3, Math.atan2(-f1.rz, f1.rx))
      }
    }
    // Where a lane comes on, the parapet is left out and the deck runs level to its outer edge.
    const chain: Array<[number, number, number, number, boolean]> = [
      ...((open?.left.has(i) || fall || tail
        ? [
            [-outer, -1, -outer, 0, false],
            [-outer, 0, -half, 0, true],
          ]
        : [
            [-outer, -1, -outer, PARAPET.height, true],
            [-outer, PARAPET.height, -half, PARAPET.height, true],
            [-half, PARAPET.height, -half, 0, true],
          ]) as Array<[number, number, number, number, boolean]>),
      ...((open?.right.has(i) || fall || tail
        ? [
            [half, 0, outer, 0, true],
            [outer, 0, outer, -1, false],
          ]
        : [
            [half, 0, half, PARAPET.height, true],
            [half, PARAPET.height, outer, PARAPET.height, true],
            [outer, PARAPET.height, outer, -1, true],
          ]) as Array<[number, number, number, number, boolean]>),
      // The underside is as solid as the top: nothing comes up through a road from below.
      [outer, -1, -outer, -1, true],
    ]
    if (divided && !open?.median.has(i)) {
      chain.push([-MEDIAN.half, 0, -MEDIAN.half, MEDIAN.height, true], [-MEDIAN.half, MEDIAN.height, MEDIAN.half, MEDIAN.height, true], [MEDIAN.half, MEDIAN.height, MEDIAN.half, 0, true])
    }
    // Where the divider stops and starts again it shows a broken end, not the inside of a shell.
    if (divided && open && open.median.has(i) !== open.median.has(j)) {
      piers.addTurned(f1.x, f1.y + MEDIAN.height / 2, f1.z, MEDIAN.half * 2, MEDIAN.height, 0.2, Math.atan2(-f1.rz, f1.rx))
    }
    // Where a parapet is left out for a way on or off, each of its ends is closed: a face of concrete, not the inside of a shell.
    if (open && !fall) {
      for (const [side, gaps] of [[-1, open.left], [1, open.right]] as Array<[number, Set<number>]>) {
        if (gaps.has(i) === gaps.has(j) || tail) continue
        const across = side * (half + PARAPET.width / 2)
        piers.addTurned(f1.x + f1.rx * across, f1.y + f1.slope * across + PARAPET.height / 2 - 0.3, f1.z + f1.rz * across, PARAPET.width, PARAPET.height + 0.6, 0.3, Math.atan2(-f1.rz, f1.rx))
      }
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

    // What makes a bridge read as one. Along the deck: a steel rail on posts above each parapet.
    const yaw = Math.atan2(-f0.rz, f0.rx)
    if (road.carriage[i] === 3 && !fall) {
      for (const side of [-1, 1]) {
        const across = side * (half + PARAPET.width / 2)
        const px = f0.x + f0.rx * across
        const pz = f0.z + f0.rz * across
        const py = f0.y + f0.slope * across + PARAPET.height
        if (i % 2 === 0) piers.addTurned(px, py + 0.22, pz, 0.1, 0.44, 0.1, yaw)
        const qx = f1.x + f1.rx * across
        const qz = f1.z + f1.rz * across
        const qy = f1.y + f1.slope * across + PARAPET.height
        // The rail runs from the top of one post to the top of the next: up a hill it climbs with the road, and
        // round a bend it turns with it, so each length meets the one before.
        const run = Math.hypot(qx - px, qz - pz)
        piers.addTurned((px + qx) / 2, (py + qy) / 2 + 0.42, (pz + qz) / 2, 0.07, 0.07, Math.hypot(run, qy - py) + 0.06, Math.atan2(px - qx, pz - qz), Math.atan2(qy - py, run))
      }
    }
    // At each end of the span: an abutment, a wall of concrete the deck lands on, with wings holding back the fill.
    const before = road.carriage[Math.max(0, i - 1)]
    const after = road.carriage[j]
    if ((road.carriage[i] === 3) !== (after === 3) || (i === 0 && before === 3)) {
      const ground = sampleGrid(terrain, terrain.height, f1.x, f1.z)
      const under = f1.y - d1
      if (under - ground > 0.6) {
        const tall = under - ground + 1.5
        piers.addTurned(f1.x, ground - 1.5 + tall / 2, f1.z, road.width + 3.2, tall, 3.2, yaw)
        piers.addTurned(f1.x, under + 0.25, f1.z, road.width + 3.6, 0.5, 3.8, yaw)
        for (const side of [-1, 1]) {
          const across = side * (half + 2.6)
          piers.addTurned(f1.x + f1.rx * across, ground - 1.5 + (tall + 1.6) / 2, f1.z + f1.rz * across, 1, tall + 1.6, 9, yaw + side * 0.5)
        }
      }
    }
    // Where a bridge comes down to the ground the space under its deck narrows to nothing. Wherever there is less of
    // it than a car is tall, it is filled: concrete from the ground to the deck, the width of the road.
    if (road.carriage[i] === 3 && !fall) {
      const ground = sampleGrid(terrain, terrain.height, f1.x, f1.z)
      const under = f1.y - d1
      if (under - ground < 2.8 && under - ground > -1) piers.addTurned(f1.x, (under + ground - 1) / 2, f1.z, road.width + PARAPET.width * 2, under - ground + 1, road.spacing + 0.3, yaw)
    }
    // A pier every 40 m wherever the deck is in the air, and over each pier a joint across the deck.
    if (fall && j === fall[1]) {
      // The standing deck beyond ends in a broken face; so does the low end of the slab lying on the ground.
      const edge = framed(j)
      piers.addTurned(edge.x, edge.y - d1 / 2, edge.z, road.width + PARAPET.width * 2, d1, 0.5, yaw)
      piers.addTurned(f1.x, f1.y - d1 / 2, f1.z, road.width + PARAPET.width * 2, d1, 0.5, yaw)
    }
    if (road.carriage[i] === 3 && i % 10 === 0 && !(fall && i > fall[0])) {
      const ground = sampleGrid(terrain, terrain.height, f0.x, f0.z)
      const top = f0.y - d0
      if (top - ground > 2) {
        for (const across of divided ? [-half * 0.5, half * 0.5] : [0]) {
          const px = f0.x + f0.rx * across
          const pz = f0.z + f0.rz * across
          // A column with a footing showing at the ground and a cap that spreads to carry the deck.
          piers.addTurned(px, ground - 0.2, pz, 4.4, 1.6, 4.4, yaw)
          piers.addTurned(px, (ground - 1 + top - 1.1) / 2, pz, 2.6, top - 1.1 - (ground - 1), 2.2, yaw)
          piers.addTurned(px, top - 0.8, pz, divided ? half * 0.92 : road.width * 0.86, 0.7, 2.8, yaw)
          piers.addTurned(px, top - 0.22, pz, divided ? half * 0.98 : road.width * 0.94, 0.45, 3.2, yaw)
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
    joints,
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
      return [x, groundAt(terrain, x, z) + lift, z]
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
/** How a lane's loose end is lost: over how many stations, and how far under the ground it is by the last, metres. */
const LANE_END = { stations: 9, sink: 0.5 }

/**
 * Lanes lie on the ground *as it is drawn and driven on* — every second sample, joined in triangles — and not on the
 * smooth surface through all of them: the two differ by a hand's breadth in most places and by metres beside a
 * face, and a ribbon laid on the smooth one stands in the air with the car running along under it.
 */

/**
 * A lane — an old road or a street — as a ribbon on the ground, and where an end of it meets a
 * highway, a ramp: the ribbon leaves the ground and climbs to the highway's deck at its open edge,
 * on a solid wedge of concrete. The ramp is long enough never to be steeper than about one in eleven.
 */
export function buildLane(lane: Track, terrain: Terrain, joins: LaneJoin[] = [], loose: [boolean, boolean] = [true, true]): LaneMeshes {
  const surface = new Strip()
  const sides = new Strip()
  const hit = new Strip()
  const half = lane.width / 2
  const ramps = joins.map((join) => {
    const f = frame(join.road, join.station)
    // How far along the lane the highway's outer edge is: further, the more slanted the lane leaves.
    let edge = join.road.width / 2 + PARAPET.width
    for (let k = 1; k < Math.min(60, lane.count); k++) {
      const p = join.end === 0 ? k : lane.count - 1 - k
      let least = Infinity
      for (let j = Math.max(0, join.station - 60); j <= Math.min(join.road.count - 1, join.station + 60); j++) least = Math.min(least, Math.hypot(join.road.x[j] - lane.x[p], join.road.z[j] - lane.z[p]))
      if (least < join.road.width / 2 + PARAPET.width) continue
      edge = k * lane.spacing
      break
    }
    const foot = join.end === 0 ? Math.min(lane.count - 1, Math.round((edge + RAMP.least) / lane.spacing)) : Math.max(0, lane.count - 1 - Math.round((edge + RAMP.least) / lane.spacing))
    const drop = Math.max(0, f.y - groundAt(terrain, lane.x[foot], lane.z[foot]))
    // Sand lying on the highway where the lane comes onto it lies on the head of the lane too: one does not stop at the other's edge.
    return { end: join.end, deck: f.y + 0.03, edge, length: Math.max(RAMP.least, drop * RAMP.perMetre), sand: join.road.sand[join.station] }
  })
  /** How much of the way from the ground up to a deck a station is, and which deck. */
  const raised = (i: number): { share: number; deck: number; under: boolean; sand: number } => {
    let best = { share: 0, deck: 0, under: false, sand: 0 }
    for (const ramp of ramps) {
      const along = (ramp.end === 0 ? i : lane.count - 1 - i) * lane.spacing
      const t = Math.min(1, Math.max(0, (along - ramp.edge) / ramp.length))
      const share = 1 - t * t * (3 - 2 * t)
      // Inside the highway's own width there is nothing to draw: the deck is the road there.
      if (share > best.share) best = { share, deck: ramp.deck, under: along < ramp.edge - lane.spacing, sand: ramp.sand * Math.min(1, share * 1.6) }
    }
    return best
  }
  // An end that meets no highway does not stop at a line: over its last stations the tarmac goes under the sand and
  // down into the ground. 0 where the lane is whole .. 1 at such an end.
  // `loose` says of each end whether it meets nothing at all — not a highway, not another lane, not a crossing.
  const free = [loose[0] && !joins.some((join) => join.end === 0), loose[1] && !joins.some((join) => join.end === 1)]
  const lost = (i: number): number => Math.max(free[0] ? 1 - i / LANE_END.stations : 0, free[1] ? 1 - (lane.count - 1 - i) / LANE_END.stations : 0, 0)
  const edge = (i: number): { left: number[]; right: number[]; share: number; under: boolean; ground: [number, number]; sand: number } => {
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
      ground[k] = groundAt(terrain, x, z)
      return [x, ground[k] + RAMP.lift - LANE_END.sink * lost(i) ** 2 + (up.deck - ground[k] - RAMP.lift) * up.share, z]
    }
    return { left: at(-1, 0), right: at(1, 1), share: up.share, under: up.under, ground, sand: Math.min(1, Math.max(lost(i) * 1.5, up.sand)) }
  }
  let from = edge(0)
  for (let i = 0; i < lane.count - 1; i++) {
    const to = edge(i + 1)
    if (!(from.under && to.under)) {
      // Between two stations the ground may dip or rise: a ribbon laid straight from one to the next would stand in
      // the air over a dip, at the height of a car's sills, with nothing under it. Where the ground leaves the straight
      // line by more than a few centimetres the ribbon is laid in short lengths, three points across, each on the ground. (Five points across and a metre and a half along: the drawn ground is creased where its triangles meet.)
      const flat = from.share <= 0.002 && to.share <= 0.002
      let slices = 1
      if (flat) {
        for (const t of [0.25, 0.5, 0.75]) {
          const x = (from.left[0] + from.right[0]) / 2 + ((to.left[0] + to.right[0]) / 2 - (from.left[0] + from.right[0]) / 2) * t
          const z = (from.left[2] + from.right[2]) / 2 + ((to.left[2] + to.right[2]) / 2 - (from.left[2] + from.right[2]) / 2) * t
          const straight = (from.left[1] + from.right[1]) / 2 + ((to.left[1] + to.right[1]) / 2 - (from.left[1] + from.right[1]) / 2) * t
          const sunk = LANE_END.sink * (lost(i) + (lost(i + 1) - lost(i)) * t) ** 2
          if (Math.abs(groundAt(terrain, x, z) + RAMP.lift - sunk - straight) > 0.05) slices = Math.max(2, Math.ceil(lane.spacing / 1.5))
        }
      }
      if (slices === 1) {
        surface.quad(from.left, from.right, to.left, to.right, 0, lane.width, i * lane.spacing, (i + 1) * lane.spacing)
        surface.tint([0, from.sand, 0], [0, to.sand, 0])
      } else {
        const row = (t: number): number[][] => {
          const sunk = LANE_END.sink * (lost(i) + (lost(i + 1) - lost(i)) * t) ** 2
          return [0, 0.25, 0.5, 0.75, 1].map((a) => {
            const x = from.left[0] + (to.left[0] - from.left[0]) * t + (from.right[0] + (to.right[0] - from.right[0]) * t - from.left[0] - (to.left[0] - from.left[0]) * t) * a
            const z = from.left[2] + (to.left[2] - from.left[2]) * t + (from.right[2] + (to.right[2] - from.right[2]) * t - from.left[2] - (to.left[2] - from.left[2]) * t) * a
            return [x, groundAt(terrain, x, z) + RAMP.lift - sunk, z]
          })
        }
        let near = row(0)
        for (let k = 0; k < slices; k++) {
          const t0 = k / slices
          const t1 = (k + 1) / slices
          const far = row(t1)
          const sand0 = from.sand + (to.sand - from.sand) * t0
          const sand1 = from.sand + (to.sand - from.sand) * t1
          for (const a of [0, 1, 2, 3]) {
            surface.quad(near[a], near[a + 1], far[a], far[a + 1], (a * lane.width) / 4, ((a + 1) * lane.width) / 4, (i + t0) * lane.spacing, (i + t1) * lane.spacing)
            surface.tint([0, sand0, 0], [0, sand1, 0])
          }
          near = far
        }
      }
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
