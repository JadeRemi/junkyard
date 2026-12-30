import { stream, type Random } from '../../core/rng'
import { valueNoise, type Blob, cityAt } from './terrain'
import type { Terrain, Track } from './types'

export const WATER = {
  /** What the level grid holds where there is no water. */
  dry: -1e6,
  /** Rivers looked for on a map; fewer are kept where the land gives no room. */
  rivers: 2,
  /** Metres between the points of a course. */
  step: 12,
  /** The tightest a river turns, metres. */
  radius: 190,
  /** Width of the water at the spring end and at the mouth, metres. */
  width: [96, 150] as [number, number],
  /** Deepest water over a riffle and in a pool, metres. */
  riffle: 0.3,
  pool: 2.7,
  /** The bank: how far it reaches back from the waterline, and how far its top stands over the water, metres. */
  bank: 64,
  freeboard: 1.2,
  /** The water mesh runs this far under the bank, so the waterline is where ground and water meet. */
  under: 38,
  /** A course shorter than this is not a river, metres. */
  shortest: 1900,
  /** The steepest a river runs, fall over run. */
  steepest: 0.05,
  /** A road's surface over water stands this far above it, metres. */
  bridge: 5.4,
  /** Water over the bed where an old road fords, metres. */
  ford: 0.24,
  /** Speed of the stream in a riffle and in a pool, m/s. */
  fast: 2.1,
  slow: 0.6,
}

/** A river as points an even step apart, spring first. */
export interface River {
  count: number
  spacing: number
  x: Float32Array
  z: Float32Array
  /** Height of the water's surface: never rises toward the mouth. */
  level: Float32Array
  /** Width of the water, and its depth where it is deepest, metres. */
  width: Float32Array
  depth: Float32Array
  /** Where across the channel the deepest water runs, −1 left bank .. 1 right bank. */
  thalweg: Float32Array
  /** The lake it ends in, as an index into `Water.lakes`. */
  lake: number
}

export interface Lake {
  x: number
  z: number
  level: number
  /** Its mean radius, and its depth in the middle, metres. */
  radius: number
  depth: number
  /** What bends its shore in and out. */
  shape: number
}

export interface Water {
  rivers: River[]
  lakes: Lake[]
}

type P = [number, number]

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** The level of the water over a point, or `WATER.dry`: read from the nearest sample, never between two. */
export function waterAt(terrain: Terrain, x: number, z: number): number {
  if (!terrain.water) return WATER.dry
  const n = terrain.resolution
  const i = Math.min(n - 1, Math.max(0, Math.round((x / terrain.size + 0.5) * (n - 1))))
  const j = Math.min(n - 1, Math.max(0, Math.round((z / terrain.size + 0.5) * (n - 1))))
  return terrain.water[j * n + i]
}

/**
 * The water's surface over a point as it is drawn: between the four samples of the drawn lattice
 * round it, split as the ground is. `WATER.dry` where any of the four has none — there is no sheet there.
 */
export function surfaceAt(terrain: Terrain, x: number, z: number): number {
  if (!terrain.water) return WATER.dry
  const n = terrain.resolution
  const u = Math.min(n - 1.001, Math.max(0, (x / terrain.size + 0.5) * (n - 1)))
  const v = Math.min(n - 1.001, Math.max(0, (z / terrain.size + 0.5) * (n - 1)))
  const i0 = Math.floor(u / 2) * 2
  const j0 = Math.floor(v / 2) * 2
  const i1 = Math.min(n - 1, i0 + 2)
  const j1 = Math.min(n - 1, j0 + 2)
  const a = terrain.water[j0 * n + i0]
  const b = terrain.water[j0 * n + i1]
  const c = terrain.water[j1 * n + i0]
  const d = terrain.water[j1 * n + i1]
  if (a <= WATER.dry || b <= WATER.dry || c <= WATER.dry || d <= WATER.dry) return WATER.dry
  const fu = (u - i0) / Math.max(1, i1 - i0)
  const fv = (v - j0) / Math.max(1, j1 - j0)
  return fu + fv <= 1 ? a + (b - a) * fu + (c - a) * fv : d + (c - d) * (1 - fu) + (b - d) * (1 - fv)
}

/** The stream at a point: its velocity along x and z, m/s. Nothing in a lake. */
export function streamAt(water: Water, x: number, z: number): { vx: number; vz: number } {
  for (const lake of water.lakes) if (Math.hypot(x - lake.x, z - lake.z) < shoreOf(lake, x - lake.x, z - lake.z) * 0.9) return { vx: 0, vz: 0 }
  const reach = reachAt(water, x, z, 160)
  if (!reach) return { vx: 0, vz: 0 }
  const across = Math.min(1, Math.abs(reach.across) / (reach.width / 2))
  const speed = streamSpeed(reach.depth) * (1 - 0.65 * across * across)
  return { vx: reach.fx * speed, vz: reach.fz * speed }
}

/** The highest water within `reach` metres of a point, or `WATER.dry`. */
export function waterNear(terrain: Terrain, x: number, z: number, reach: number): number {
  let most = waterAt(terrain, x, z)
  if (!terrain.water) return most
  for (const share of [0.5, 1]) {
    for (let a = 0; a < 8; a++) {
      const level = waterAt(terrain, x + Math.cos((a * Math.PI) / 4) * reach * share, z + Math.sin((a * Math.PI) / 4) * reach * share)
      if (level > most) most = level
    }
  }
  return most
}

/** The shore of a lake: how far from its middle the waterline lies in a direction. */
export function shoreOf(lake: Lake, dx: number, dz: number): number {
  const len = Math.hypot(dx, dz) || 1
  const noise = valueNoise(lake.shape)
  const a = noise((dx / len) * 1.4 + 7.3, (dz / len) * 1.4 + 2.9)
  const b = noise((dx / len) * 3.1 + 19.1, (dz / len) * 3.1 + 5.7)
  return lake.radius * (0.74 + a * 0.4 + b * 0.16)
}

interface Field {
  cells: number
  step: number
  size: number
  height: Float32Array
  /** 0 free .. 1 where no river may run, eased over a few hundred metres. */
  shut: Float32Array
}

function read(field: Field, grid: Float32Array, x: number, z: number): number {
  const u = Math.min(field.cells - 1.001, Math.max(0, (x + field.size / 2) / field.step - 0.5))
  const v = Math.min(field.cells - 1.001, Math.max(0, (z + field.size / 2) / field.step - 0.5))
  const i = Math.floor(u)
  const j = Math.floor(v)
  const fu = u - i
  const fv = v - j
  const k = j * field.cells + i
  return (grid[k] * (1 - fu) + grid[k + 1] * fu) * (1 - fv) + (grid[k + field.cells] * (1 - fu) + grid[k + field.cells + 1] * fu) * fv
}

function blur(grid: Float32Array, cells: number, passes: number): Float32Array {
  let now = grid
  for (let pass = 0; pass < passes; pass++) {
    const next = new Float32Array(now.length)
    for (let j = 0; j < cells; j++) {
      for (let i = 0; i < cells; i++) {
        let sum = 0
        let count = 0
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            const a = i + di
            const b = j + dj
            if (a < 0 || b < 0 || a >= cells || b >= cells) continue
            sum += now[b * cells + a]
            count++
          }
        }
        next[j * cells + i] = sum / count
      }
    }
    now = next
  }
  return now
}

/** The land as a river meets it: its broad shape without the ripples, and where it is closed to water. */
function survey(terrain: Terrain, blobs: Blob[]): Field {
  const cells = 256
  const size = terrain.size
  const step = size / cells
  const n = terrain.resolution
  const per = Math.floor(n / cells)
  const height = new Float32Array(cells * cells)
  const shut = new Float32Array(cells * cells)
  const rough = new Float32Array(cells * cells)
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      let sum = 0
      let rock = 0
      for (let b = 0; b < per; b++) {
        for (let a = 0; a < per; a++) {
          const k = Math.min(n - 1, j * per + b) * n + Math.min(n - 1, i * per + a)
          sum += terrain.height[k]
          rock = Math.max(rock, terrain.rock[k])
        }
      }
      height[j * cells + i] = sum / (per * per)
      const x = (i + 0.5) * step - size / 2
      const z = (j + 0.5) * step - size / 2
      const edge = Math.max(Math.abs(x), Math.abs(z)) > size / 2 - 900
      shut[j * cells + i] = edge || cityAt(blobs, x, z) > 0.01 ? 1 : 0
      rough[j * cells + i] = rock > 0.12 ? 1 : 0
    }
  }
  // Shut ground is spread a few cells, so a course is turned before it arrives and keeps a bank's width clear.
  const spread = new Float32Array(cells * cells)
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      let any = 0
      for (let dj = -3; dj <= 3 && !any; dj++) {
        for (let di = -3; di <= 3; di++) {
          const a = i + di
          const b = j + dj
          if (a >= 0 && b >= 0 && a < cells && b < cells && shut[b * cells + a]) {
            any = 1
            break
          }
        }
      }
      spread[j * cells + i] = any
    }
  }
  // Rock is not closed to a river, only hard going: it will cut a face where there is no way round.
  const closed = blur(spread, cells, 3)
  const hard = blur(rough, cells, 1)
  for (let k = 0; k < closed.length; k++) closed[k] = Math.max(closed[k], Math.min(0.42, hard[k] * 0.6))
  return { cells, step, size, height: blur(height, cells, 3), shut: closed }
}

interface Course {
  points: P[]
  ground: number[]
  /** The deepest the bed is cut below the land's broad shape anywhere along it, metres. */
  cut: number
}

function length(points: P[]): number {
  let sum = 0
  for (let i = 1; i < points.length; i++) sum += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
  return sum
}

function resample(points: P[], spacing: number): P[] {
  const out: P[] = [points[0]]
  let carry = spacing
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1]
    const [bx, bz] = points[i]
    const run = Math.hypot(bx - ax, bz - az)
    let d = carry
    for (; d <= run; d += spacing) out.push([ax + ((bx - ax) * d) / run, az + ((bz - az) * d) / run])
    carry = d - run
  }
  return out
}

function bend(a: P, b: P, c: P): number {
  const ux = b[0] - a[0]
  const uz = b[1] - a[1]
  const vx = c[0] - b[0]
  const vz = c[1] - b[1]
  return Math.abs(Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz))
}

/** Eases a course until it nowhere turns tighter than a river does. */
function ease(points: P[], spacing: number): P[] {
  let now = points
  const limit = (spacing / WATER.radius) * 0.72
  for (let pass = 0; pass < 4000; pass++) {
    let worst = 0
    for (let i = 1; i < now.length - 1; i++) worst = Math.max(worst, bend(now[i - 1], now[i], now[i + 1]))
    if (worst <= limit) break
    const next: P[] = now.map((p, i) => {
      if (i === 0 || i === now.length - 1) return p
      return [p[0] + ((now[i - 1][0] + now[i + 1][0]) / 2 - p[0]) * 0.5, p[1] + ((now[i - 1][1] + now[i + 1][1]) / 2 - p[1]) * 0.5]
    })
    now = pass % 30 === 29 ? resample(next, spacing) : next
  }
  return resample(now, spacing)
}

/**
 * The way water would find from a spring to a low place: the cheapest path over the land's broad
 * shape, where running downhill costs nothing but the distance and every metre climbed costs dear —
 * so it goes round a rise where it can and cuts through only where it must. That path is then given
 * a river's line: swung from side to side, and eased until no bend is tighter than a river makes.
 */
function route(field: Field, rng: Random, from: P, to: P): Course | null {
  const cells = field.cells
  const at = (p: P): number => Math.min(cells - 1, Math.max(0, Math.floor((p[1] + field.size / 2) / field.step))) * cells + Math.min(cells - 1, Math.max(0, Math.floor((p[0] + field.size / 2) / field.step)))
  const start = at(from)
  const goal = at(to)
  const best = new Float32Array(cells * cells).fill(Infinity)
  const came = new Int32Array(cells * cells).fill(-1)
  const done = new Uint8Array(cells * cells)
  const heap: number[] = []
  const push = (k: number): void => {
    heap.push(k)
    let c = heap.length - 1
    while (c > 0) {
      const parent = (c - 1) >> 1
      if (best[heap[parent]] <= best[heap[c]]) break
      ;[heap[parent], heap[c]] = [heap[c], heap[parent]]
      c = parent
    }
  }
  const pop = (): number => {
    const top = heap[0]
    const last = heap.pop()!
    if (heap.length > 0) {
      heap[0] = last
      let c = 0
      for (;;) {
        const l = c * 2 + 1
        const r = l + 1
        let least = c
        if (l < heap.length && best[heap[l]] < best[heap[least]]) least = l
        if (r < heap.length && best[heap[r]] < best[heap[least]]) least = r
        if (least === c) break
        ;[heap[least], heap[c]] = [heap[c], heap[least]]
        c = least
      }
    }
    return top
  }
  best[start] = 0
  push(start)
  while (heap.length > 0) {
    const k = pop()
    if (done[k]) continue
    done[k] = 1
    if (k === goal) break
    const ki = k % cells
    const kj = Math.floor(k / cells)
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (di === 0 && dj === 0) continue
        const ni = ki + di
        const nj = kj + dj
        if (ni < 0 || nj < 0 || ni >= cells || nj >= cells) continue
        const next = nj * cells + ni
        if (done[next] || field.shut[next] > 0.5) continue
        const run = Math.hypot(di, dj) * field.step
        const rise = field.height[next] - field.height[k]
        // Climbing costs dear; so does falling faster than a river runs — it does not go over the edge of a tableland.
        const cost = best[k] + run * (1 + field.shut[next] * 9) + Math.max(0, rise) * 60 + Math.max(0, -rise - run * 0.03) * 45
        if (cost < best[next]) {
          best[next] = cost
          came[next] = k
          push(next)
        }
      }
    }
  }
  if (!done[goal]) return null
  const chain: number[] = [goal]
  while (chain[0] !== start) chain.unshift(came[chain[0]])
  let points: P[] = chain.map((k) => [((k % cells) + 0.5) * field.step - field.size / 2, (Math.floor(k / cells) + 0.5) * field.step - field.size / 2])
  if (points.length < 8) return null
  for (let pass = 0; pass < 3; pass++) {
    const rounded: P[] = [points[0]]
    for (let i = 0; i < points.length - 1; i++) {
      const [ax, az] = points[i]
      const [bx, bz] = points[i + 1]
      rounded.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75])
    }
    rounded.push(points[points.length - 1])
    points = rounded
  }
  points = resample(points, WATER.step)
  // Meanders: swung to one side and then the other, less at each end.
  const total = length(points)
  const swing = 620 + rng() * 520
  const reach = 55 + rng() * 60
  const phase = rng() * Math.PI * 2
  const swung: P[] = points.map((p, i) => {
    const a = points[Math.max(0, i - 4)]
    const b = points[Math.min(points.length - 1, i + 4)]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const along = i * WATER.step
    const ends = smooth(0, 320, along) * smooth(0, 320, total - along)
    const off = (Math.sin(phase + (along / swing) * Math.PI * 2) + 0.4 * Math.sin(phase * 1.7 + (along / (swing * 0.43)) * Math.PI * 2)) * reach * ends
    return [p[0] + (-(b[1] - a[1]) / len) * off, p[1] + ((b[0] - a[0]) / len) * off]
  })
  points = ease(resample(swung, WATER.step), WATER.step)
  const ground = points.map(([x, z]) => read(field, field.height, x, z))
  if (points.some(([x, z]) => read(field, field.shut, x, z) > 0.7)) return null
  let bed = ground[0]
  let cut = 0
  for (let i = 1; i < ground.length; i++) {
    bed = Math.min(bed - 0.0004 * WATER.step, ground[i])
    cut = Math.max(cut, ground[i] - bed)
    // No falls: nowhere does it drop faster than a rapid.
    if (i >= 16 && ground[i - 16] - ground[i] > 16 * WATER.step * WATER.steepest) return null
  }
  return { points, ground, cut }
}

function meet(a: P, b: P, c: P, d: P): number | null {
  const rx = b[0] - a[0]
  const rz = b[1] - a[1]
  const sx = d[0] - c[0]
  const sz = d[1] - c[1]
  const den = rx * sz - rz * sx
  if (Math.abs(den) < 1e-9) return null
  const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den
  const w = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den
  if (t < 0 || t >= 1 || w < 0 || w >= 1) return null
  return Math.abs(den) / ((Math.hypot(rx, rz) || 1) * (Math.hypot(sx, sz) || 1))
}

/** How well a course sits among the highways: long, crossing them squarely and seldom, away from where they meet, never alongside one. */
function judge(course: Course, lines: P[][], junctions: P[]): number {
  const every = 4
  const pts: P[] = []
  for (let i = 0; i < course.points.length; i += every) pts.push(course.points[i])
  let score = (course.points.length * WATER.step) / 1000 - course.cut * 0.35
  const crossings: P[] = []
  for (const line of lines) {
    for (let j = 0; j + 1 < line.length; j++) {
      const c = line[j]
      const d = line[j + 1]
      for (let i = 0; i + 1 < pts.length; i++) {
        if (Math.abs(pts[i][0] - c[0]) > 120 || Math.abs(pts[i][1] - c[1]) > 120) continue
        const square = meet(pts[i], pts[i + 1], c, d)
        if (square === null) continue
        crossings.push(pts[i])
        score += square > 0.8 ? (crossings.length <= 3 ? 1.4 : -0.8) : -6
        if (junctions.some((q) => Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1]) < 520)) score -= 7
      }
    }
  }
  for (const p of pts) {
    if (crossings.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 260)) continue
    for (const line of lines) {
      let beside = false
      for (let j = 0; j < line.length; j += 2) {
        if (Math.abs(line[j][0] - p[0]) < 100 && Math.abs(line[j][1] - p[1]) < 100) {
          beside = true
          break
        }
      }
      if (beside) score -= 0.1
    }
  }
  return score
}

/**
 * Where the water is. Rivers are followed down the land from springs on its higher ground, several of
 * them, and the ones that suit the map are kept; each ends where the land stops falling, in a lake.
 * Nothing is carved here: see `carveWater`.
 */
export function findWater(seed: number, terrain: Terrain, highways: P[][], blobs: Blob[]): Water {
  const field = survey(terrain, blobs)
  const rng = stream(seed, 'rivers')
  // The highways at forty metres a point: enough to tell where a course crosses one.
  const lines = highways.map((line) => line.filter((_, i) => i % 10 === 0))
  const junctions: P[] = []
  for (let a = 0; a < lines.length; a++) {
    for (let b = a + 1; b < lines.length; b++) {
      for (let i = 0; i + 1 < lines[a].length; i++) {
        for (let j = 0; j + 1 < lines[b].length; j++) {
          if (Math.abs(lines[a][i][0] - lines[b][j][0]) > 90 || Math.abs(lines[a][i][1] - lines[b][j][1]) > 90) continue
          if (meet(lines[a][i], lines[a][i + 1], lines[b][j], lines[b][j + 1]) !== null) junctions.push(lines[a][i])
        }
      }
    }
  }
  // Springs rise on the floor of the waste, toward its higher side: not up on a tableland, which water leaves over a cliff.
  const open: number[] = []
  for (let k = 0; k < field.height.length; k++) if (field.shut[k] < 0.1) open.push(field.height[k])
  open.sort((p, q) => p - q)
  const from = open[Math.floor(open.length * 0.22)] ?? 0
  const upTo = open[Math.floor(open.length * 0.58)] ?? 0
  const tried: Array<{ course: Course; score: number }> = []
  for (let attempt = 0; attempt < 200 && tried.length < 10; attempt++) {
    const x = (rng() - 0.5) * (terrain.size - 2400)
    const z = (rng() - 0.5) * (terrain.size - 2400)
    const rises = read(field, field.height, x, z)
    if (read(field, field.shut, x, z) > 0.1 || rises < from || rises > upTo) continue
    // It ends in the lowest open place it could reach, a few kilometres off.
    let end: P | null = null
    let low = read(field, field.height, x, z) - 3
    for (let k = 0; k < 30; k++) {
      const far = 2600 + rng() * 3600
      const way = rng() * Math.PI * 2
      const ex = x + Math.cos(way) * far
      const ez = z + Math.sin(way) * far
      if (Math.max(Math.abs(ex), Math.abs(ez)) > terrain.size / 2 - 1300 || read(field, field.shut, ex, ez) > 0.03) continue
      const h = read(field, field.height, ex, ez)
      if (h < low) {
        low = h
        end = [ex, ez]
      }
    }
    if (!end) continue
    const course = route(field, rng, [x, z], end)
    if (course && course.cut < 11 && course.points.length * WATER.step >= WATER.shortest) tried.push({ course, score: judge(course, lines, junctions) })
  }
  tried.sort((a, b) => b.score - a.score)
  const kept: Course[] = []
  for (const one of tried) {
    if (kept.length >= WATER.rivers || one.score < -1.5) break
    // Two rivers keep a kilometre of country between them.
    const apart = kept.every((other) => one.course.points.every((p, i) => i % 6 !== 0 || other.points.every((q, j) => j % 6 !== 0 || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1000)))
    if (apart) kept.push(one.course)
  }

  const water: Water = { rivers: [], lakes: [] }
  kept.forEach((course, r) => {
    const n = course.points.length
    const shape = stream(seed, 'river', r)
    const pools = valueNoise(shape() * 2 ** 32)
    const river: River = { count: n, spacing: WATER.step, x: new Float32Array(n), z: new Float32Array(n), level: new Float32Array(n), width: new Float32Array(n), depth: new Float32Array(n), thalweg: new Float32Array(n), lake: r }
    let bed = course.ground[0]
    for (let i = 0; i < n; i++) {
      const along = i * WATER.step
      bed = i === 0 ? bed : Math.min(bed - 0.0004 * WATER.step, course.ground[i])
      river.x[i] = course.points[i][0]
      river.z[i] = course.points[i][1]
      river.level[i] = bed - WATER.freeboard
      river.width[i] = (WATER.width[0] + (WATER.width[1] - WATER.width[0]) * (i / (n - 1))) * (0.9 + pools(along / 420, 9.5) * 0.2)
      const pool = pools(along / 190, 2.5)
      // It rises out of the ground: nothing at the spring, its full depth a couple of hundred metres on.
      river.depth[i] = (WATER.riffle + (WATER.pool - WATER.riffle) * pool * pool) * smooth(0, 16, i)
      river.thalweg[i] = Math.sin(along / 150 + r * 2.1) * 0.35 + (pools(along / 90, 5.5) - 0.5) * 0.4
    }
    const last = n - 1
    const ex = river.x[last] - river.x[last - 6]
    const ez = river.z[last] - river.z[last - 6]
    const el = Math.hypot(ex, ez) || 1
    const radius = 170 + shape() * 150
    water.rivers.push(river)
    water.lakes.push({ x: river.x[last] + (ex / el) * radius * 0.5, z: river.z[last] + (ez / el) * radius * 0.5, level: river.level[last], radius, depth: 3 + shape() * 3.5, shape: Math.floor(shape() * 2 ** 31) })
  })
  return water
}

/** What a river is at a point: how far along, how far to the side, and its measures there. */
export interface Reach {
  river: number
  /** Stations along the course, with the part between two of them. */
  along: number
  /** Metres from the middle of the channel: negative on the left looking downstream. */
  across: number
  level: number
  width: number
  depth: number
  thalweg: number
  /** Unit vector downstream. */
  fx: number
  fz: number
}

/** The nearest point of any river to a place, if one is within `reach` metres. */
export function reachAt(water: Water, x: number, z: number, reach: number): Reach | null {
  let best: Reach | null = null
  let least = reach
  water.rivers.forEach((river, r) => {
    for (let i = 0; i + 1 < river.count; i++) {
      const ax = river.x[i]
      const az = river.z[i]
      if (Math.abs(ax - x) > least + river.spacing || Math.abs(az - z) > least + river.spacing) continue
      const dx = river.x[i + 1] - ax
      const dz = river.z[i + 1] - az
      const len2 = dx * dx + dz * dz || 1
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / len2))
      const px = x - ax - dx * t
      const pz = z - az - dz * t
      const d = Math.hypot(px, pz)
      if (d >= least) continue
      least = d
      const len = Math.sqrt(len2)
      const mixed = (a: Float32Array): number => a[i] + (a[i + 1] - a[i]) * t
      best = { river: r, along: i + t, across: (dx * pz - dz * px) / len, level: mixed(river.level), width: mixed(river.width), depth: mixed(river.depth), thalweg: mixed(river.thalweg), fx: dx / len, fz: dz / len }
    }
  })
  return best
}

/** How deep the designed bed lies under the water at a place across the channel, `s` from −1 at one waterline to 1 at the other. */
export function bedDepth(depth: number, thalweg: number, s: number): number {
  const m = Math.max(-0.7, Math.min(0.7, thalweg))
  const u = s > m ? (s - m) / (1 - m) : (m - s) / (1 + m)
  return depth * Math.max(0, 1 - u * u)
}

/**
 * Cuts the water into the land and records where it stands. A river lies in a bed it has made: under
 * the water the ground is the bed's own shape — deepest along a line that wanders from bank to bank,
 * shallow over the bars — and beside it the bank rises to its top and eases back into the country.
 * A lake is a bowl with a shelf round its edge. May be run again after other work has moved the
 * ground: the water takes back what is its own.
 */
export function carveWater(terrain: Terrain, water: Water): void {
  const n = terrain.resolution
  const size = terrain.size
  const cell = size / (n - 1)
  const level = (terrain.water ??= new Float32Array(n * n))
  level.fill(WATER.dry)
  if (water.rivers.length === 0 && water.lakes.length === 0) return
  const near = new Float32Array(n * n).fill(Infinity)
  const along = new Float32Array(n * n)
  const side = new Int8Array(n * n)
  const owner = new Int8Array(n * n).fill(-1)
  const wet = new Uint8Array(n * n)
  water.rivers.forEach((river, r) => {
    for (let i = 0; i + 1 < river.count; i++) {
      const ax = river.x[i]
      const az = river.z[i]
      const dx = river.x[i + 1] - ax
      const dz = river.z[i + 1] - az
      const len2 = dx * dx + dz * dz || 1
      const reach = Math.max(river.width[i], river.width[i + 1]) / 2 + WATER.bank + cell
      const i0 = Math.max(0, Math.floor((Math.min(ax, ax + dx) - reach + size / 2) / cell))
      const i1 = Math.min(n - 1, Math.ceil((Math.max(ax, ax + dx) + reach + size / 2) / cell))
      const j0 = Math.max(0, Math.floor((Math.min(az, az + dz) - reach + size / 2) / cell))
      const j1 = Math.min(n - 1, Math.ceil((Math.max(az, az + dz) + reach + size / 2) / cell))
      for (let j = j0; j <= j1; j++) {
        for (let c = i0; c <= i1; c++) {
          const x = c * cell - size / 2
          const z = j * cell - size / 2
          const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / len2))
          const px = x - ax - dx * t
          const pz = z - az - dz * t
          const d = Math.hypot(px, pz)
          const k = j * n + c
          if (d >= near[k]) continue
          near[k] = d
          along[k] = i + t
          side[k] = dx * pz - dz * px < 0 ? -1 : 1
          owner[k] = r
        }
      }
    }
  })
  for (let k = 0; k < n * n; k++) {
    if (owner[k] < 0) continue
    const river = water.rivers[owner[k]]
    const i = Math.min(river.count - 2, Math.floor(along[k]))
    const t = along[k] - i
    const mixed = (a: Float32Array): number => a[i] + (a[i + 1] - a[i]) * t
    const half = mixed(river.width) / 2
    const surface = mixed(river.level)
    const d = near[k]
    if (d < half) {
      const deep = bedDepth(mixed(river.depth), mixed(river.thalweg), (side[k] * d) / half)
      // At the spring the bed comes up to meet the water and a little past it.
      const rising = 1 - smooth(0, 16, along[k])
      terrain.height[k] = surface - deep + rising * 0.35
      terrain.rock[k] = 0
      wet[k] = 1
      level[k] = surface
      continue
    }
    const out = d - half
    if (out >= WATER.bank) continue
    const top = surface + WATER.freeboard * smooth(0, 20, out)
    const hold = 1 - smooth(WATER.under, WATER.bank, out)
    terrain.height[k] += (top - terrain.height[k]) * hold
    terrain.rock[k] *= 1 - hold
    if (out < WATER.under) level[k] = surface
  }
  for (const lake of water.lakes) {
    const reach = lake.radius * 1.35 + WATER.bank + cell
    const i0 = Math.max(0, Math.floor((lake.x - reach + size / 2) / cell))
    const i1 = Math.min(n - 1, Math.ceil((lake.x + reach + size / 2) / cell))
    const j0 = Math.max(0, Math.floor((lake.z - reach + size / 2) / cell))
    const j1 = Math.min(n - 1, Math.ceil((lake.z + reach + size / 2) / cell))
    for (let j = j0; j <= j1; j++) {
      for (let c = i0; c <= i1; c++) {
        const x = c * cell - size / 2
        const z = j * cell - size / 2
        const d = Math.hypot(x - lake.x, z - lake.z)
        const shore = shoreOf(lake, x - lake.x, z - lake.z)
        const k = j * n + c
        if (d < shore) {
          const t = d / shore
          // A shelf a wheel can stand on round the edge, then the bowl.
          const deep = Math.min(0.55 * smooth(1, 0.9, t) + lake.depth * smooth(0.88, 0.2, t), lake.depth)
          terrain.height[k] = Math.min(wet[k] ? terrain.height[k] : Infinity, lake.level - deep)
          terrain.rock[k] = 0
          wet[k] = 1
          level[k] = lake.level
          continue
        }
        const out = d - shore
        if (out >= WATER.bank || wet[k]) continue
        const top = lake.level + WATER.freeboard * smooth(0, 20, out)
        const hold = 1 - smooth(WATER.under, WATER.bank, out)
        terrain.height[k] += (top - terrain.height[k]) * hold
        terrain.rock[k] *= 1 - hold
        if (out < WATER.under) level[k] = Math.max(level[k], lake.level)
      }
    }
  }
  // Under a bank the sheet of water stays under it, whichever water shaped the bank last.
  // The sheet runs on under every bank for three samples beyond the last wet one, whatever the shape of the shore.
  const spread = level.slice()
  for (let j = 3; j < n - 3; j++) {
    for (let i = 3; i < n - 3; i++) {
      const k = j * n + i
      if (!wet[k]) continue
      for (let dj = -3; dj <= 3; dj++) for (let di = -3; di <= 3; di++) if (spread[k + dj * n + di] <= WATER.dry) spread[k + dj * n + di] = level[k]
    }
  }
  level.set(spread)
  for (let k = 0; k < n * n; k++) if (!wet[k] && level[k] > WATER.dry && terrain.height[k] < level[k]) terrain.height[k] = level[k]
}

/**
 * Where an old road goes through water it fords it: the bed there is firm and raised until only a
 * hand's depth of water runs over it, the width of the road and a little more. The road is then laid on that bed.
 */
export function ford(terrain: Terrain, tracks: Track[], dry: Array<{ x: number; z: number }> = []): void {
  if (!terrain.water) return
  const n = terrain.resolution
  const cell = terrain.size / (n - 1)
  const reach = 19
  const span = Math.ceil(reach / cell)
  const sample = (x: number, z: number): number => {
    const u = Math.min(n - 1.001, Math.max(0, (x / terrain.size + 0.5) * (n - 1)))
    const v = Math.min(n - 1.001, Math.max(0, (z / terrain.size + 0.5) * (n - 1)))
    const i = Math.floor(u)
    const j = Math.floor(v)
    const fu = u - i
    const fv = v - j
    const k = j * n + i
    return (terrain.height[k] * (1 - fu) + terrain.height[k + 1] * fu) * (1 - fv) + (terrain.height[k + n] * (1 - fu) + terrain.height[k + n + 1] * fu) * fv
  }
  for (const track of tracks) {
    let forded = false
    for (let p = 0; p < track.count; p++) {
      const surface = waterNear(terrain, track.x[p], track.z[p], 14)
      if (surface <= WATER.dry) continue
      // Where the road ends at a bridge the bed is left as it is: the bridge stands in it.
      if (dry.some((end) => Math.hypot(end.x - track.x[p], end.z - track.z[p]) < 46)) continue
      forded = true
      const gx = Math.round((track.x[p] / terrain.size + 0.5) * (n - 1))
      const gz = Math.round((track.z[p] / terrain.size + 0.5) * (n - 1))
      for (let dz = -span; dz <= span; dz++) {
        for (let dx = -span; dx <= span; dx++) {
          const cx = gx + dx
          const cz = gz + dz
          if (cx < 0 || cz < 0 || cx >= n || cz >= n) continue
          const k = cz * n + cx
          if (terrain.water[k] <= WATER.dry) continue
          const d = Math.hypot(cx * cell - terrain.size / 2 - track.x[p], cz * cell - terrain.size / 2 - track.z[p])
          if (d > reach) continue
          const firm = terrain.water[k] - WATER.ford
          if (terrain.height[k] < firm) terrain.height[k] = firm
        }
      }
    }
    if (forded) for (let p = 0; p < track.count; p++) track.y[p] = sample(track.x[p], track.z[p])
  }
}

/** How fast the stream runs at a place in a river, m/s: quick and shallow over a riffle, slow in a pool. */
export function streamSpeed(depth: number): number {
  const pool = Math.min(1, Math.max(0, (depth - WATER.riffle) / (WATER.pool - WATER.riffle)))
  return WATER.fast + (WATER.slow - WATER.fast) * Math.sqrt(pool)
}
