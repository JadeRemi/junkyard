import { LAND } from '../gen/landform'
import { isClear, type Clear } from '../gen/scatter'
import type { Terrain } from '../gen/types'
import { MarchingCubes } from './march'

export const CRAG = {
  /** Metres between samples of the rock, and cells along a side of one piece of it: a piece is 96 m square. */
  cell: 3,
  cells: 32,
  /** Ground this steep, rise over run, begins to be treated as a rock face; at the second number it fully is. */
  steep: [0.8, 1.6] as [number, number],
  /** The rock differs from the plain ground only within this far, up or down, of where the plain ground would be. */
  inner: 14,
  outer: 24,
  /** How far, metres, a face leans, bulges and folds as it goes up. */
  warp: 15,
  /** How far a hard bed stands out of the face and a soft one is eaten back into it. */
  ledge: 5,
  /** The depth of the lumps on the rock itself. */
  lump: 3.5,
  /** How strongly hollows are eaten into the soft beds. */
  hollow: 46,
  /** Where the ground under the rock is lowered less than this, no rock is made: it is the ground. */
  least: 0.04,
  /** Out at its edge the rock is sunk this far, metres, so it ends under the ground; where the ground was lowered by the second number it is at its own height. */
  sink: 2.6,
  rise: 2.2,
  /** A separate bit of rock with fewer corners than this, hanging in the air, is a crumb and is left out. */
  crumb: 260,
  /** Nothing is made rock within this far of a road, an old road, a street or a site. */
  keep: 30,
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Fast smooth noise in −1..1 through space, summed over a few sizes. */
function fractal3(seed: number, octaves: number): (x: number, y: number, z: number) => number {
  const s = seed >>> 0
  const at = (ix: number, iy: number, iz: number, o: number): number => {
    let h = (Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iy, 0x165667b1) ^ Math.imul(iz, 0x1b873593) ^ Math.imul(o + 1, 0x9e3779b1) ^ s) >>> 0
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0
    return ((h ^ (h >>> 15)) >>> 0) / 2147483648 - 1
  }
  return (x, y, z) => {
    let sum = 0
    let amp = 1
    let norm = 0
    for (let o = 0; o < octaves; o++) {
      const ix = Math.floor(x)
      const iy = Math.floor(y)
      const iz = Math.floor(z)
      const fx = x - ix
      const fy = y - iy
      const fz = z - iz
      const ux = fx * fx * (3 - 2 * fx)
      const uy = fy * fy * (3 - 2 * fy)
      const uz = fz * fz * (3 - 2 * fz)
      const a = at(ix, iy, iz, o)
      const b = at(ix + 1, iy, iz, o)
      const c = at(ix, iy + 1, iz, o)
      const d = at(ix + 1, iy + 1, iz, o)
      const e = at(ix, iy, iz + 1, o)
      const f = at(ix + 1, iy, iz + 1, o)
      const g = at(ix, iy + 1, iz + 1, o)
      const h = at(ix + 1, iy + 1, iz + 1, o)
      const near = a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
      const far = e + (f - e) * ux + (g - e) * uy + (e - f - g + h) * ux * uy
      sum += (near + (far - near) * uz) * amp
      norm += amp
      amp *= 0.5
      x = x * 2.03 + 11.3
      y = y * 2.03 + 5.7
      z = z * 2.03 + 23.1
    }
    return sum / norm
  }
}

/**
 * Where the land is rock that stands as a face: 0 on ordinary ground, 1 on a face, for every sample
 * of the terrain. Read from how steep the ground is, spread a sample each way so the top edge and the
 * foot of a face belong to it, and softened at its border. Nothing near a road, an old road, a street
 * or a site is rock: what was built keeps the ground it was built on.
 */
export function cragGate(terrain: Terrain, clear: Clear): Float32Array {
  const n = terrain.resolution
  const cell = terrain.size / (n - 1)
  const h = terrain.height
  const steep = new Float32Array(n * n)
  for (let j = 1; j < n - 1; j++) {
    for (let i = 1; i < n - 1; i++) {
      const k = j * n + i
      const slope = Math.hypot(h[k + 1] - h[k - 1], h[k + n] - h[k - n]) / (2 * cell)
      if (slope > CRAG.steep[0]) steep[k] = smooth(CRAG.steep[0], CRAG.steep[1], slope)
    }
  }
  const spread = new Float32Array(n * n)
  for (let j = 2; j < n - 2; j++) {
    for (let i = 2; i < n - 2; i++) {
      let most = 0
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) most = Math.max(most, steep[(j + dj) * n + i + di])
      spread[j * n + i] = most
    }
  }
  const gate = new Float32Array(n * n)
  for (let j = 3; j < n - 3; j++) {
    for (let i = 3; i < n - 3; i++) {
      let sum = 0
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) sum += spread[(j + dj) * n + i + di]
      if (sum === 0) continue
      // Asked last, of the samples that would be rock: is anything built here or within reach of here?
      const x = i * cell - terrain.size / 2
      const z = j * cell - terrain.size / 2
      let built = isClear(clear, terrain.size, x, z)
      for (let a = 0; a < 16 && !built; a++) built = isClear(clear, terrain.size, x + Math.cos((a * Math.PI) / 4) * CRAG.keep * (a < 8 ? 1 : 0.5), z + Math.sin((a * Math.PI) / 4) * CRAG.keep * (a < 8 ? 1 : 0.5))
      if (!built) gate[j * n + i] = sum / 9
    }
  }
  return gate
}

/**
 * Lowers the terrain under the rock and says by how much.
 *
 * The rock is a solid shape that the terrain — one height for every place — cannot be: a face that
 * leans out over its own foot has two surfaces above the same spot. So wherever there is rock the
 * terrain is taken down to lie under everything the rock could be, and the rock is made as a shape
 * of its own on top (`cragSource`). From far off, and for a moment on arriving, only the lowered
 * ground is there: a plainer cliff set a little back, never a hole. Returns the lowering, metres,
 * for every sample; the terrain as it was is its height now plus this.
 */
export function lowerForCrags(terrain: Terrain, gate: Float32Array): Float32Array {
  const n = terrain.resolution
  const before = terrain.height.slice()
  const lowered = new Float32Array(n * n)
  for (let j = 2; j < n - 2; j++) {
    for (let i = 2; i < n - 2; i++) {
      const k = j * n + i
      const g = gate[k]
      if (g <= 0) continue
      // The lowest ground within reach of the face's leaning: the rock is eaten back about that far. No further out than
      // the next sample — taken wider, a narrow tableland would have no ground left under it at all, and from far off,
      // where only the ground is drawn, it would not be there.
      let least = before[k]
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) least = Math.min(least, before[k + dj * n + di])
      const share = smooth(0, 0.35, g)
      lowered[k] = (before[k] - least) * share + (CRAG.lump + 1.5) * share + 8 * g * g
      terrain.height[k] = before[k] - lowered[k]
    }
  }
  return lowered
}

/** Free-standing rock: one to a square of this side at most, as often as the chance says, where the land is this much a face. */
export const STACKS = { square: 58, chance: 0.5, by: [0.03, 0.45] as [number, number], radius: [3.2, 6.4] as [number, number], tall: [14, 34] as [number, number], arch: 0.45 }

interface Stack {
  x: number
  z: number
  /** The height of the ground it stands on, its radius at its fullest, and how tall it is. */
  foot: number
  radius: number
  tall: number
  arched: boolean
  /** The stack its arch goes to, if it has one. */
  to: Stack | null
}

export interface CragMesh {
  positions: Float32Array
  normals: Float32Array
  indices: Uint32Array
}

export interface CragSource {
  /** Whether any rock stands in the piece of the map with this number: pieces are `CRAG.cells × CRAG.cell` metres square, counted from the middle of the map. */
  has(cx: number, cz: number): boolean
  /** The rock of one piece as a mesh, or null where there is none. `coarse` makes it of cells twice the size, an eighth of the work, for rock seen from far off. */
  piece(cx: number, cz: number, coarse?: boolean): CragMesh | null
  /** The free-standing rock in a stretch of the map: where each stands, how tall, and whether an arch goes from it. */
  stacks(x0: number, z0: number, x1: number, z1: number): Array<{ x: number; z: number; foot: number; tall: number; arch: boolean }>
  /** The height of the top of the rock at a place, for laying things on it; null where there is no rock and the ground is the ground. */
  top(x: number, z: number): number | null
  /** How solid a point is: above 0 rock, below 0 air. For telling what the shape is without making it. */
  density(x: number, y: number, z: number): number
}

/**
 * The rock of the faces as a solid.
 *
 * Every point in space is rock or air by one rule: take the height the ground had there — but look
 * it up a little to one side, and how far to the side changes with how high the point is. So a face
 * leans, bulges and folds over itself as it goes up, which a height for every place can never do.
 * On top of that the beds show: a hard bed stands out of the face as a ledge with an overhang under
 * it, a soft bed is eaten back, and in the soft beds hollows are eaten deeper still — alcoves and
 * shallow caves open to the air. The rock itself is lumpy. All of it only near the surface of a face:
 * away from one the rule is the plain ground, so the rock meets the ground it stands on exactly.
 * The surface between rock and air is then found a cell at a time (marching cubes) a piece of the
 * map at a time, each piece made of the same samples along its edges as its neighbours, so pieces
 * join without a crack.
 */
export function cragSource(seed: number, terrain: Terrain): CragSource {
  const n = terrain.resolution
  const size = terrain.size
  const lowered = terrain.crag ?? new Float32Array(n * n)
  const gate = terrain.gate ?? new Float32Array(n * n)
  const solid = new Float32Array(n * n)
  for (let k = 0; k < n * n; k++) solid[k] = terrain.height[k] + lowered[k]

  const read = (grid: Float32Array, x: number, z: number): number => {
    let u = (x / size + 0.5) * (n - 1)
    let v = (z / size + 0.5) * (n - 1)
    if (u < 0) u = 0
    else if (u > n - 1.001) u = n - 1.001
    if (v < 0) v = 0
    else if (v > n - 1.001) v = n - 1.001
    const i = Math.floor(u)
    const j = Math.floor(v)
    const fu = u - i
    const fv = v - j
    const k = j * n + i
    const a = grid[k]
    const b = grid[k + 1]
    const c = grid[k + n]
    const d = grid[k + n + 1]
    return a + (b - a) * fu + (c - a) * fv + (a - b - c + d) * fu * fv
  }

  const leanX = fractal3(seed ^ 0x20000001, 3)
  const leanZ = fractal3(seed ^ 0x20000002, 3)
  const lumps = fractal3(seed ^ 0x20000003, 3)
  const hollows = fractal3(seed ^ 0x20000004, 2)
  const wobble = fractal3(seed ^ 0x20000005, 1)

  /** How hard the rock is at a height, 0 a soft bed .. 1 a hard one: the hard part is the top of each bed. */
  const hardAt = (x: number, y: number, z: number): number => {
    const bed = (y + wobble(x * 0.011, 3.3, z * 0.011) * 5) / LAND.bed
    const within = bed - Math.floor(bed)
    return smooth(1 - LAND.hardShare - 0.05, 1 - LAND.hardShare + 0.03, within) * (1 - smooth(0.965, 1, within))
  }

  /**
   * Rock that stands by itself. Where a face has gone back, what was hardest is left standing out in front of
   * it: a stack — a column of the same beds as the face, thick where its beds are hard, waisted where they are
   * soft, a cap of hard rock on top wider than the neck under it. Two near each other and of a height may still
   * be joined at the top by the bed that capped them both: an arch. One to a square of the land at most, and
   * only by a face, never on one and never out on the plain.
   */
  const stackIn = (gx: number, gz: number): Stack | null => {
    const roll = (salt: number): number => {
      let h = (Math.imul(gx, 0x27d4eb2d) ^ Math.imul(gz, 0x165667b1) ^ Math.imul(salt, 0x9e3779b1) ^ (seed >>> 0)) >>> 0
      h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0
      h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0
      return ((h ^ (h >>> 15)) >>> 0) / 4294967296
    }
    if (roll(1) > STACKS.chance) return null
    const x = (gx + 0.2 + 0.6 * roll(2)) * STACKS.square
    const z = (gz + 0.2 + 0.6 * roll(3)) * STACKS.square
    const by = read(gate, x, z)
    if (by < STACKS.by[0] || by > STACKS.by[1]) return null
    return { x, z, foot: read(solid, x, z), radius: STACKS.radius[0] + (STACKS.radius[1] - STACKS.radius[0]) * roll(4), tall: STACKS.tall[0] + (STACKS.tall[1] - STACKS.tall[0]) * roll(5), arched: roll(6) < STACKS.arch, to: null }
  }
  const stacksBy = (x0: number, z0: number, x1: number, z1: number): Stack[] => {
    const out: Stack[] = []
    const reach = STACKS.square + 12
    for (let gz = Math.floor((z0 - reach) / STACKS.square); gz <= Math.floor((z1 + reach) / STACKS.square); gz++) {
      for (let gx = Math.floor((x0 - reach) / STACKS.square); gx <= Math.floor((x1 + reach) / STACKS.square); gx++) {
        const stack = stackIn(gx, gz)
        if (!stack) continue
        // An arch goes to the stack in the next square along, if there is one and the two are nearly of a height.
        const next = stack.arched ? stackIn(gx + 1, gz) : null
        if (next && Math.abs(next.foot + next.tall - stack.foot - stack.tall) < 9 && Math.hypot(next.x - stack.x, next.z - stack.z) < STACKS.square * 1.1) stack.to = next
        out.push(stack)
      }
    }
    return out
  }
  /** How solid a point is on account of one stack: above 0 inside it or inside its arch. */
  const stackAt = (stack: Stack, x: number, y: number, z: number): number => {
    const up = y - stack.foot
    if (up < -6 || up > stack.tall + 5) return -100
    const lumpy = lumps(x / 7, y / 7, z / 7) * 1.3
    const hard = hardAt(x, y, z)
    // Waisted in the soft beds, full in the hard ones; a cap at the top wider than the neck; nothing above the cap.
    let radius = stack.radius * (0.66 + 0.38 * hard) + lumpy
    if (up > stack.tall * 0.84) radius += stack.radius * 0.3
    if (up > stack.tall) radius -= (up - stack.tall) * 2.4
    let d = radius - Math.hypot(x - stack.x, z - stack.z)
    if (stack.to) {
      // The arch: the capping bed still spanning from this stack's top to the other's, thick as a room, sagging a little.
      const ax = stack.x
      const ay = stack.foot + stack.tall * 0.9
      const az = stack.z
      const bx = stack.to.x - ax
      const by = stack.to.foot + stack.to.tall * 0.9 - ay
      const bz = stack.to.z - az
      const t = Math.min(1, Math.max(0, ((x - ax) * bx + (y - ay) * by + (z - az) * bz) / (bx * bx + by * by + bz * bz)))
      const sag = Math.sin(t * Math.PI) * 1.6
      d = Math.max(d, 2.7 + lumpy * 0.6 - Math.hypot(x - ax - bx * t, y - (ay + by * t - sag), z - az - bz * t))
    }
    return d
  }

  /** `ground`, `face` and the way downhill belong to the column the point is in; they are worked out once a column. */
  const densityAt = (x: number, y: number, z: number, ground: number, face: number, downX: number, downZ: number): number => {
    const away = Math.abs(ground - y)
    let near = 1 - (away - CRAG.inner) / (CRAG.outer - CRAG.inner)
    near = near <= 0 ? 0 : near >= 1 ? 1 : near * (2 - near)
    const g = near * face
    if (g < 1e-4) return ground - y

    const hard = hardAt(x, y, z)
    const out = CRAG.ledge * g * (hard * 1.6 - 0.8)

    const lean = CRAG.warp * g
    const sx = lean * leanX(x / 34, y / 26, z / 34) + downX * out
    const sz = lean * leanZ(x / 34 + 37.3, y / 26 + 11.7, z / 34 + 53.9) + downZ * out
    let d = read(solid, x - sx, z - sz) - y + CRAG.lump * g * lumps(x / 9, y / 9, z / 9)
    if (hard < 0.5) {
      const eaten = hollows(x / 27, y / 10, z / 27) - 0.22
      if (eaten > 0) d -= eaten * CRAG.hollow * g * face * (1 - hard * 2)
    }
    return d
  }

  const column = (x: number, z: number): [number, number, number, number] => {
    const ground = read(solid, x, z)
    const face = read(gate, x, z)
    if (face < 1e-4) return [ground, 0, 0, 0]
    const gx = read(solid, x + 4, z) - read(solid, x - 4, z)
    const gz = read(solid, x, z + 4) - read(solid, x, z - 4)
    const len = Math.hypot(gx, gz)
    // The way downhill. A hard bed must stand out of the face: for it the ground is looked up further uphill, where it is higher.
    return len < 0.2 ? [ground, face, 0, 0] : [ground, face, -gx / len, -gz / len]
  }

  // The rock has to end somewhere, and where it ends it must not show an edge. So towards its border — where the
  // ground was hardly lowered — it is sunk, and passes down through the ground it is drawn over: the line where rock
  // gives way to ground is then where two surfaces cross, which is a smooth line and has nothing under it.
  const sinkAt = (drop: number): number => CRAG.sink * (1 - smooth(CRAG.least, CRAG.rise, drop))

  const span = CRAG.cells * CRAG.cell
  const per = size / (n - 1)
  const has = (cx: number, cz: number): boolean => {
    const i0 = Math.max(0, Math.floor((cx * span + size / 2) / per) - 1)
    const i1 = Math.min(n - 1, Math.ceil(((cx + 1) * span + size / 2) / per) + 1)
    const j0 = Math.max(0, Math.floor((cz * span + size / 2) / per) - 1)
    const j1 = Math.min(n - 1, Math.ceil(((cz + 1) * span + size / 2) / per) + 1)
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (lowered[j * n + i] > CRAG.least) return true
    return false
  }

  const mesher = new MarchingCubes()
  const piece = (cx: number, cz: number, coarse = false): CragMesh | null => {
    const cell = coarse ? CRAG.cell * 2 : CRAG.cell
    const s = Math.round(span / cell) + 3
    const x0 = cx * span - cell
    const z0 = cz * span - cell
    const stacks = stacksBy(x0, z0, x0 + s * cell, z0 + s * cell)
    if (!has(cx, cz) && stacks.length === 0) return null
    const ground = new Float32Array(s * s)
    const sunk = new Float32Array(s * s)
    const face = new Float32Array(s * s)
    const downX = new Float32Array(s * s)
    const downZ = new Float32Array(s * s)
    const cover = new Uint8Array(s * s)
    const under = new Uint8Array(s * s)
    /** Which columns a stack or its arch stands over: only there are the stacks asked about. */
    const stacked = new Uint8Array(s * s)
    let low = Infinity
    let floor = Infinity
    let high = -Infinity
    let peak = -Infinity
    for (let k = 0; k < s; k++) {
      for (let i = 0; i < s; i++) {
        const x = x0 + i * cell
        const z = z0 + k * cell
        const c = column(x, z)
        const at = k * s + i
        ground[at] = c[0]
        face[at] = c[1]
        downX[at] = c[2]
        downZ[at] = c[3]
        const drop = read(lowered, x, z)
        sunk[at] = sinkAt(drop)
        for (const stack of stacks) {
          let near = Math.hypot(x - stack.x, z - stack.z) < stack.radius * 1.5 + cell + 2
          if (!near && stack.to) {
            const bx = stack.to.x - stack.x
            const bz = stack.to.z - stack.z
            const t = Math.min(1, Math.max(0, ((x - stack.x) * bx + (z - stack.z) * bz) / (bx * bx + bz * bz)))
            near = Math.hypot(x - stack.x - bx * t, z - stack.z - bz * t) < 5 + cell
          }
          if (!near) continue
          stacked[at] = 1
          under[at] = 1
          low = Math.min(low, stack.foot - 6)
          floor = Math.min(floor, c[0])
          peak = Math.max(peak, stack.foot + stack.tall + 6)
        }
        if (drop <= CRAG.least) continue
        under[at] = 1
        low = Math.min(low, c[0] - drop)
        floor = Math.min(floor, c[0])
        high = Math.max(high, c[0])
      }
    }
    if (low === Infinity) return null
    // A cell is made where the ground under any of its corners was lowered: there the rock is the surface.
    for (let k = 0; k < s - 1; k++) for (let i = 0; i < s - 1; i++) cover[k * s + i] = under[k * s + i] | under[k * s + i + 1] | under[(k + 1) * s + i] | under[(k + 1) * s + i + 1]
    // Heights on one lattice for the whole map, so the samples two pieces share are the same samples.
    // And all the heights the rock can be at: it stands as much as the band above the ground of a column — a shelf out
    // from a face is higher than the ground under it — and is eaten as far below; a stack stands as tall as it is.
    const y0 = (Math.floor((Math.min(low, floor - CRAG.outer) - cell) / cell) - 1) * cell
    const sy = Math.ceil((Math.max(high + CRAG.outer + CRAG.lump, peak) + cell * 2 - y0) / cell) + 3
    const density = new Float32Array(s * sy * s)
    let at = 0
    for (let k = 0; k < s; k++) {
      const z = z0 + k * cell
      for (let j = 0; j < sy; j++) {
        const y = y0 + j * cell
        for (let i = 0; i < s; i++, at++) {
          const col = k * s + i
          let d = (face[col] < 1e-4 ? ground[col] - y : densityAt(x0 + i * cell, y, z, ground[col], face[col], downX[col], downZ[col])) - sunk[col]
          if (stacked[col]) for (const stack of stacks) d = Math.max(d, stackAt(stack, x0 + i * cell, y, z))
          density[at] = d
        }
      }
    }
    const made = mesher.march(density, s, sy, s, { originX: x0, originY: y0, originZ: z0, scale: cell, cover })
    if (made.indexCount === 0) return null
    // Where the rule turns from rock to air and back within a cell or two it leaves crumbs: specks of rock hanging in
    // the air, joined to nothing. Whatever is small and does not reach the edge of the piece — where it might be the
    // corner of something larger next door — is left out.
    const count = made.vertexCount
    const parent = new Int32Array(count)
    for (let v = 0; v < count; v++) parent[v] = v
    const root = (a: number): number => {
      while (parent[a] !== a) a = parent[a] = parent[parent[a]]
      return a
    }
    for (let t = 0; t < made.indexCount; t += 3) {
      const a = root(made.indices[t])
      parent[root(made.indices[t + 1])] = a
      parent[root(made.indices[t + 2])] = a
    }
    const sizes = new Int32Array(count)
    const edged = new Uint8Array(count)
    const x1 = (cx + 1) * span
    const z1 = (cz + 1) * span
    for (let v = 0; v < count; v++) {
      const r = root(v)
      sizes[r]++
      const x = made.positions[v * 3]
      const z = made.positions[v * 3 + 2]
      if (x - cx * span < 1e-3 || x1 - x < 1e-3 || z - cz * span < 1e-3 || z1 - z < 1e-3) edged[r] = 1
    }
    const kept = new Int32Array(count).fill(-1)
    const positions: number[] = []
    const normals: number[] = []
    for (let v = 0; v < count; v++) {
      const r = root(v)
      if (sizes[r] < (coarse ? CRAG.crumb / 4 : CRAG.crumb) && edged[r] === 0) continue
      kept[v] = positions.length / 3
      positions.push(made.positions[v * 3], made.positions[v * 3 + 1], made.positions[v * 3 + 2])
      normals.push(made.normals[v * 3], made.normals[v * 3 + 1], made.normals[v * 3 + 2])
    }
    const indices: number[] = []
    for (let t = 0; t < made.indexCount; t += 3) {
      const a = kept[made.indices[t]]
      if (a < 0) continue
      indices.push(a, kept[made.indices[t + 1]], kept[made.indices[t + 2]])
    }
    if (indices.length === 0) return null
    return { positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices) }
  }

  const top = (x: number, z: number): number | null => {
    const c = column(x, z)
    if (c[1] < 1e-4) return null
    // Down from above everything the rock could be, to the first of it.
    const drop = read(lowered, x, z)
    const sunk = sinkAt(drop)
    const from = c[0] + CRAG.outer
    let last = densityAt(x, from, z, c[0], c[1], c[2], c[3]) - sunk
    for (let y = from - 1.5; y > c[0] - CRAG.outer - 2; y -= 1.5) {
      const d = densityAt(x, y, z, c[0], c[1], c[2], c[3]) - sunk
      if (d > 0) return Math.max(y + (1.5 * d) / (d - last), c[0] - drop)
      last = d
    }
    // Where the rock is sunk under the ground, the ground is the top.
    return c[0] - drop
  }

  return {
    has,
    piece,
    stacks: (x0, z0, x1, z1) => stacksBy(x0, z0, x1, z1).map((st) => ({ x: st.x, z: st.z, foot: st.foot, tall: st.tall, arch: st.to !== null })),
    top,
    density: (x, y, z) => {
      const c = column(x, z)
      return densityAt(x, y, z, c[0], c[1], c[2], c[3]) - sinkAt(read(lowered, x, z))
    },
  }
}
