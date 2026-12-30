import { stream, type Random } from '../../core/rng'
import { sampleGrid, valueNoise, type Blob } from './terrain'
import { WATER, waterNear } from './water'
import { bankFor, RULES, type Crossing, type Road, type RoadKind, type Terrain } from './types'

type P = [number, number]

const wrap = (i: number, n: number): number => ((i % n) + n) % n
const pick = (pts: P[], i: number, closed: boolean): P => (closed ? pts[wrap(i, pts.length)] : pts[Math.min(pts.length - 1, Math.max(0, i))])

/** Signed curvature through three points: positive when the path turns left. */
function curvature(a: P, b: P, c: P): number {
  const ux = b[0] - a[0]
  const uz = b[1] - a[1]
  const vx = c[0] - b[0]
  const vz = c[1] - b[1]
  const wx = c[0] - a[0]
  const wz = c[1] - a[1]
  const area = ux * vz - uz * vx
  const d = Math.hypot(ux, uz) * Math.hypot(vx, vz) * Math.hypot(wx, wz)
  return d < 1e-9 ? 0 : (-2 * area) / d
}

function length(pts: P[], closed: boolean): number {
  let sum = 0
  const last = closed ? pts.length : pts.length - 1
  for (let i = 0; i < last; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    sum += Math.hypot(b[0] - a[0], b[1] - a[1])
  }
  return sum
}

/** The same path as points an equal distance apart. */
function resample(pts: P[], spacing: number, closed: boolean): P[] {
  const total = length(pts, closed)
  const count = closed ? Math.round(total / spacing) : Math.floor(total / spacing) + 1
  const step = closed ? total / count : spacing
  const out: P[] = []
  let seg = 0
  let walked = 0
  let a = pts[0]
  let b = pts[1 % pts.length]
  let segLength = Math.hypot(b[0] - a[0], b[1] - a[1])
  const segments = closed ? pts.length : pts.length - 1
  for (let k = 0; k < count; k++) {
    const want = k * step
    while (walked + segLength < want && seg < segments - 1) {
      walked += segLength
      seg++
      a = pts[seg]
      b = pts[(seg + 1) % pts.length]
      segLength = Math.hypot(b[0] - a[0], b[1] - a[1])
    }
    const t = segLength < 1e-9 ? 0 : Math.min(1, (want - walked) / segLength)
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
  }
  return out
}

/** A smooth curve through control points (Catmull-Rom), for the first rough shape only. */
function through(pts: P[], closed: boolean, perSegment: number): P[] {
  const out: P[] = []
  const segments = closed ? pts.length : pts.length - 1
  for (let s = 0; s < segments; s++) {
    const p0 = pick(pts, s - 1, closed)
    const p1 = pick(pts, s, closed)
    const p2 = pick(pts, s + 1, closed)
    const p3 = pick(pts, s + 2, closed)
    for (let k = 0; k < perSegment; k++) {
      const t = k / perSegment
      const t2 = t * t
      const t3 = t2 * t
      const f = (a: number, b: number, c: number, d: number): number => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3)
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])])
    }
  }
  if (!closed) out.push(pts[pts.length - 1])
  return out
}

/**
 * A cubic B-spline over a control polygon. Unlike a curve forced through its points, its curvature
 * has no steps anywhere — which is what lets a driver wind the wheel on smoothly, as on a real
 * highway's transition curves.
 */
function spline(control: P[], closed: boolean, perSegment: number): P[] {
  const out: P[] = []
  const segments = closed ? control.length : control.length - 1
  for (let s = 0; s < segments; s++) {
    const p0 = pick(control, s - 1, closed)
    const p1 = pick(control, s, closed)
    const p2 = pick(control, s + 1, closed)
    const p3 = pick(control, s + 2, closed)
    for (let k = 0; k < perSegment; k++) {
      const t = k / perSegment
      const t2 = t * t
      const t3 = t2 * t
      const b0 = (1 - 3 * t + 3 * t2 - t3) / 6
      const b1 = (4 - 6 * t2 + 3 * t3) / 6
      const b2 = (1 + 3 * t + 3 * t2 - 3 * t3) / 6
      const b3 = t3 / 6
      out.push([p0[0] * b0 + p1[0] * b1 + p2[0] * b2 + p3[0] * b3, p0[1] * b0 + p1[1] * b1 + p2[1] * b2 + p3[1] * b3])
    }
  }
  return out
}

/** Eases a path's bends, a little everywhere each pass, until none is tighter than `minRadius`. */
function ease(pts: P[], closed: boolean, minRadius: number, spacing: number): P[] {
  let now = pts
  const limit = 1 / minRadius
  for (let pass = 0; pass < 6000; pass++) {
    let worst = 0
    const n = now.length
    for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) worst = Math.max(worst, Math.abs(curvature(pick(now, i - 1, closed), now[i], pick(now, i + 1, closed))))
    if (worst <= limit) break
    const next: P[] = now.map((p, i) => {
      if (!closed && (i === 0 || i === n - 1)) return p
      const a = pick(now, i - 1, closed)
      const b = pick(now, i + 1, closed)
      return [p[0] + ((a[0] + b[0]) / 2 - p[0]) * 0.5, p[1] + ((a[1] + b[1]) / 2 - p[1]) * 0.5]
    })
    now = pass % 40 === 39 ? resample(next, spacing, closed) : next
  }
  return now
}

function align(control: P[], closed: boolean, minRadius: number): P[] {
  const coarse = 40
  const rough = resample(through(control, closed, 24), coarse, closed)
  let eased = ease(rough, closed, minRadius * 1.12, coarse)
  // A few more passes spread every change of curvature over a couple of hundred metres of road.
  for (let pass = 0; pass < 70; pass++) {
    const now = eased
    eased = now.map((p, i): P => {
      if (!closed && (i === 0 || i === now.length - 1)) return p
      const a = pick(now, i - 1, closed)
      const b = pick(now, i + 1, closed)
      return [p[0] + ((a[0] + b[0]) / 2 - p[0]) * 0.5, p[1] + ((a[1] + b[1]) / 2 - p[1]) * 0.5]
    })
  }
  return resample(spline(eased, closed, 12), RULES.spacing, closed)
}

/** Smooths a height profile until no grade is too steep and no crest or dip too tight. */
function profile(target: Float32Array, closed: boolean, spacing: number): Float32Array {
  let y = Float32Array.from(target)
  const n = y.length
  const at = (a: Float32Array, i: number): number => a[closed ? wrap(i, n) : Math.min(n - 1, Math.max(0, i))]
  const maxBend = (1 / RULES.verticalRadius) * 0.9
  const maxGrade = RULES.grade * 0.95
  for (let pass = 0; pass < 20000; pass++) {
    if (pass % 25 === 0) {
      let grade = 0
      let bend = 0
      for (let i = 0; i < n; i++) {
        grade = Math.max(grade, Math.abs(at(y, i + 1) - y[i]) / spacing)
        bend = Math.max(bend, Math.abs(at(y, i + 1) - 2 * y[i] + at(y, i - 1)) / (spacing * spacing))
      }
      if (grade <= maxGrade && bend <= maxBend) break
    }
    const next = new Float32Array(n)
    for (let i = 0; i < n; i++) next[i] = (at(y, i - 1) + 2 * y[i] + at(y, i + 1)) / 4
    y = next
  }
  return y
}

function crossings(a: P[], b: P[], closedA: boolean, closedB: boolean): Array<{ ia: number; ib: number; x: number; z: number }> {
  const stride = 5
  const found: Array<{ ia: number; ib: number; x: number; z: number }> = []
  const endA = closedA ? a.length : a.length - stride
  const endB = closedB ? b.length : b.length - stride
  for (let i = 0; i < endA; i += stride) {
    const p = a[i]
    const q = a[(i + stride) % a.length]
    const rx = q[0] - p[0]
    const rz = q[1] - p[1]
    for (let j = 0; j < endB; j += stride) {
      const u = b[j]
      if (Math.abs(u[0] - p[0]) > 60 || Math.abs(u[1] - p[1]) > 60) continue
      const v = b[(j + stride) % b.length]
      const sx = v[0] - u[0]
      const sz = v[1] - u[1]
      const den = rx * sz - rz * sx
      if (Math.abs(den) < 1e-9) continue
      const t = ((u[0] - p[0]) * sz - (u[1] - p[1]) * sx) / den
      const w = ((u[0] - p[0]) * rz - (u[1] - p[1]) * rx) / den
      if (t >= 0 && t < 1 && w >= 0 && w < 1) found.push({ ia: Math.round(i + t * stride) % a.length, ib: Math.round(j + w * stride) % b.length, x: p[0] + rx * t, z: p[1] + rz * t })
    }
  }
  return found
}

interface Laid {
  kind: RoadKind
  closed: boolean
  width: number
  pts: P[]
  y: Float32Array
  /** Stations carried over water, with the approaches either side. */
  bridged: Uint8Array
}

function lay(kind: RoadKind, closed: boolean, width: number, pts: P[], terrain: Terrain, lift: number, earlier: Laid[], index: number, out: Crossing[]): Laid {
  const n = pts.length
  const ground = new Float32Array(n)
  const target = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    ground[i] = sampleGrid(terrain, terrain.height, pts[i][0], pts[i][1])
    target[i] = ground[i] + sampleGrid(terrain, terrain.city, pts[i][0], pts[i][1]) * lift
  }
  // Over water a highway is a bridge: its surface is held clear of the water, however the smoothing would have it.
  const need = new Float32Array(n).fill(-Infinity)
  const bridged = new Uint8Array(n)
  const wet: number[] = []
  for (let i = 0; i < n; i++) {
    const level = waterNear(terrain, pts[i][0], pts[i][1], width / 2 + 34)
    if (level <= WATER.dry) continue
    need[i] = level + WATER.bridge
    target[i] = Math.max(target[i], need[i])
    wet.push(i)
    const approach = Math.round(44 / RULES.spacing)
    for (let k = -approach; k <= approach; k++) {
      const j = closed ? wrap(i + k, n) : i + k
      if (j >= 0 && j < n) bridged[j] = 1
    }
  }
  const meets: Array<{ station: number; under: number; underStation: number; x: number; z: number }> = []
  earlier.forEach((other, o) => {
    for (const c of crossings(pts, other.pts, closed, other.closed)) meets.push({ station: c.ia, under: o, underStation: c.ib, x: c.x, z: c.z })
  })
  // This road goes over every road laid before it: raise it around each crossing until it clears.
  const raise = new Float32Array(n)
  let y = profile(target, closed, RULES.spacing)
  const reach = Math.round(420 / RULES.spacing)
  // Each stretch over water is lifted as one, by what its worst station lacks.
  const spans: Array<{ from: number; to: number; lift: number }> = []
  for (const i of wet) {
    const last = spans[spans.length - 1]
    if (last && i - last.to <= 3) last.to = i
    else spans.push({ from: i, to: i, lift: 0 })
  }
  const over = new Float32Array(n)
  for (let round = 0; round < 6 && (meets.length > 0 || wet.length > 0); round++) {
    let short = false
    for (const span of spans) {
      let lacks = 0
      for (let i = span.from; i <= span.to; i++) lacks = Math.max(lacks, need[i] - y[i])
      if (lacks <= 0) continue
      short = true
      span.lift += lacks * 1.5 + 0.3
    }
    over.fill(0)
    for (const span of spans) {
      if (span.lift === 0) continue
      for (let k = span.from - reach; k <= span.to + reach; k++) {
        const j = closed ? wrap(k, n) : k
        if (j < 0 || j >= n) continue
        const out = k < span.from ? span.from - k : k > span.to ? k - span.to : 0
        over[j] = Math.max(over[j], span.lift * 0.5 * (1 + Math.cos((Math.PI * out) / reach)))
      }
    }
    for (const m of meets) {
      const gap = y[m.station] - earlier[m.under].y[m.underStation]
      const want = RULES.clearance + 2.5
      if (gap >= want) continue
      short = true
      const more = (want - gap) * 1.6 + 1
      for (let k = -reach; k <= reach; k++) {
        const i = closed ? wrap(m.station + k, n) : m.station + k
        if (i < 0 || i >= n) continue
        raise[i] = Math.max(raise[i], (raise[m.station] + more) * 0.5 * (1 + Math.cos((Math.PI * k) / reach)))
      }
    }
    if (!short) break
    const lifted = new Float32Array(n)
    for (let i = 0; i < n; i++) lifted[i] = target[i] + raise[i] + over[i]
    y = profile(lifted, closed, RULES.spacing)
  }
  for (const m of meets) out.push({ over: index, overStation: m.station, under: m.under, underStation: m.underStation, x: m.x, z: m.z })
  return { kind, closed, width, pts, y, bridged }
}

/**
 * How each stretch has aged. Wear comes and goes over a few hundred metres with shorter bad patches
 * inside it; sand lies only in the open, only on roads on the ground, in drifts with clear road between.
 */
function decay(road: Road, seed: number, index: number): void {
  const slow = valueNoise(stream(seed, 'wear', index)() * 2 ** 32)
  const drift = valueNoise(stream(seed, 'sand', index)() * 2 ** 32)
  const worst = road.kind === 'loop' ? 0.8 : 1
  for (let i = 0; i < road.count; i++) {
    const d = i * road.spacing
    const wear = slow(d / 420, 0.5) * 0.65 + slow(d / 55, 7.5) * 0.35
    const shaped = Math.min(1, Math.max(0, (wear - 0.3) / 0.5))
    road.wear[i] = Math.min(worst, shaped * shaped * (3 - 2 * shaped) + road.city[i] * 0.08)
    const open = (1 - Math.min(1, road.city[i] * 2)) * (road.carriage[i] === 3 ? 0 : 1)
    const heap = Math.min(1, Math.max(0, (drift(d / 260, 3.5) * 0.7 + drift(d / 40, 11.5) * 0.3 - 0.52) / 0.22))
    road.sand[i] = heap * heap * (3 - 2 * heap) * open
  }
  // A loop has no end: its last stretch is eased into its first, so there is no seam where they meet.
  if (road.closed) {
    const ease = Math.min(120, Math.floor(road.count / 4))
    for (let k = 0; k < ease; k++) {
      const i = road.count - ease + k
      const t = (k + 1) / ease
      const w = t * t * (3 - 2 * t)
      road.wear[i] += (road.wear[0] - road.wear[i]) * w
      road.sand[i] += (road.sand[0] - road.sand[i]) * w
    }
  }
}

function finish(laid: Laid, terrain: Terrain): Road {
  const { pts, closed } = laid
  const n = pts.length
  const road: Road = {
    kind: laid.kind,
    closed,
    spacing: closed ? length(pts, true) / n : RULES.spacing,
    count: n,
    width: laid.width,
    x: new Float32Array(n),
    z: new Float32Array(n),
    y: laid.y,
    curvature: new Float32Array(n),
    bank: new Float32Array(n),
    carriage: new Uint8Array(n),
    city: new Float32Array(n),
    wear: new Float32Array(n),
    sand: new Float32Array(n),
  }
  const span = 5
  for (let i = 0; i < n; i++) {
    road.x[i] = pts[i][0]
    road.z[i] = pts[i][1]
    const reach = closed ? span : Math.min(span, i, n - 1 - i)
    road.curvature[i] = reach === 0 ? 0 : curvature(pick(pts, i - reach, closed), pts[i], pick(pts, i + reach, closed))
    road.bank[i] = bankFor(road.curvature[i])
    road.city[i] = sampleGrid(terrain, terrain.city, pts[i][0], pts[i][1])
    const above = laid.y[i] - sampleGrid(terrain, terrain.height, pts[i][0], pts[i][1])
    road.carriage[i] = above > 7 || laid.bridged[i] ? 3 : above > 1.2 ? 1 : above < -1.2 ? 2 : 0
  }
  return road
}

function loopControl(rng: Random): P[] {
  const half = RULES.size / 2 - RULES.border - 350
  const cx = (rng() - 0.5) * 900
  const cz = (rng() - 0.5) * 900
  const n = 11
  const turn = rng() * Math.PI * 2
  const pts: P[] = []
  for (let i = 0; i < n; i++) {
    const a = turn + ((i + (rng() - 0.5) * 0.45) / n) * Math.PI * 2
    const r = 3500 * (0.8 + rng() * 0.42)
    pts.push([Math.min(half, Math.max(-half, cx + Math.cos(a) * r)), Math.min(half, Math.max(-half, cz + Math.sin(a) * r))])
  }
  return pts
}

function crossControl(rng: Random, alongX: boolean): P[] {
  const half = RULES.size / 2 - 120
  const pts: P[] = []
  const from = (rng() - 0.5) * 5200
  const to = (rng() - 0.5) * 5200
  const n = 6
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const along = -half + t * 2 * half
    const bend = i === 0 || i === n ? 0 : (rng() - 0.5) * 1500
    const side = from + (to - from) * t + bend
    pts.push(alongX ? [along, side] : [side, along])
  }
  return pts
}

export interface Alignments {
  loop: P[]
  secondaries: P[][]
}

/** The angle two lines cross at, 0 running together .. π/2 square, from the points either side of where they meet. */
function crossingAngle(a: P[], ia: number, b: P[], ib: number): number {
  const ta = [a[Math.min(a.length - 1, ia + 4)][0] - a[Math.max(0, ia - 4)][0], a[Math.min(a.length - 1, ia + 4)][1] - a[Math.max(0, ia - 4)][1]]
  const tb = [b[Math.min(b.length - 1, ib + 4)][0] - b[Math.max(0, ib - 4)][0], b[Math.min(b.length - 1, ib + 4)][1] - b[Math.max(0, ib - 4)][1]]
  const along = Math.abs(ta[0] * tb[0] + ta[1] * tb[1]) / ((Math.hypot(ta[0], ta[1]) || 1) * (Math.hypot(tb[0], tb[1]) || 1))
  return Math.acos(Math.min(1, along))
}

/** In every district of the city some highway runs in the air for at least this far, metres. */
export const DISTRICT_VIADUCT = 240

/** The slightest angle a crossing may be made at: any flatter and one road runs along the other for hundreds of metres. */
export const SQUARE_ENOUGH = (38 * Math.PI) / 180

/**
 * Chooses, of several ways a highway could run, the one that meets the roads already drawn best:
 * every meeting as near square as may be — a crossing at a flat angle is a bridge half a kilometre
 * long with nowhere to put its slip roads — as many meetings as it can have, none within a slip
 * road's length of another, and never running alongside another road without crossing it.
 */
function steer(candidates: P[][], drawn: Array<{ pts: P[]; closed: boolean }>): P[] {
  let best = candidates[0]
  let most = -Infinity
  for (const pts of candidates) {
    let score = 0
    const met: Array<[number, number]> = []
    for (const other of drawn) {
      for (const c of crossings(pts, other.pts, false, other.closed)) {
        const angle = crossingAngle(pts, c.ia, other.pts, c.ib)
        score += angle < SQUARE_ENOUGH ? -6 : 1 + Math.sin(angle)
        if (met.some(([x, z]) => Math.hypot(x - c.x, z - c.z) < 700)) score -= 4
        met.push([c.x, c.z])
      }
      // Alongside without meeting: sampled sparsely, a point of this road within 160 m of the other and far from any crossing.
      for (let i = 0; i < pts.length; i += 40) {
        if (met.some(([x, z]) => Math.hypot(x - pts[i][0], z - pts[i][1]) < 500)) continue
        for (let j = 0; j < other.pts.length; j += 20) {
          if (Math.abs(other.pts[j][0] - pts[i][0]) < 160 && Math.abs(other.pts[j][1] - pts[i][1]) < 160) {
            score -= 0.6
            break
          }
        }
      }
    }
    if (score > most) {
      most = score
      best = pts
    }
  }
  return best
}

/** How many ways each cross highway is tried before the best is kept. */
const WAYS = 9

/**
 * Where the highways run in plan. Needs no terrain, so the city can be placed along the loop first.
 * The loop is drawn first; then three highways across the map, two one way and one the other, each
 * steered to meet the loop and the ones before it squarely and often.
 */
export function alignRoads(seed: number): Alignments {
  const loop = align(loopControl(stream(seed, 'loop')), true, RULES.loopRadius.min)
  const drawn: Array<{ pts: P[]; closed: boolean }> = [{ pts: loop, closed: true }]
  const secondaries: P[][] = []
  for (const [index, alongX] of [[0, true], [1, false], [2, true]] as Array<[number, boolean]>) {
    const candidates: P[][] = []
    for (let k = 0; k < WAYS; k++) candidates.push(align(crossControl(stream(seed, 'secondary', index, k), alongX), false, RULES.loopRadius.secondaryMin))
    const chosen = steer(candidates, drawn)
    secondaries.push(chosen)
    drawn.push({ pts: chosen, closed: false })
  }
  return { loop, secondaries }
}

/** City lobes strung along a stretch of the loop, so the track spends about half its length among towers. */
export function cityAlong(seed: number, loop: P[]): Blob[] {
  const rng = stream(seed, 'city-mass')
  const n = loop.length
  const start = Math.floor(rng() * n)
  const share = 0.42 + rng() * 0.12
  const stride = Math.round(850 / RULES.spacing)
  const blobs: Blob[] = []
  for (let k = 0; k < n * share; k += stride) {
    const i = (start + k) % n
    const next = loop[(i + 5) % n]
    const tx = next[0] - loop[i][0]
    const tz = next[1] - loop[i][1]
    const len = Math.hypot(tx, tz) || 1
    const side = (rng() - 0.5) * 900
    blobs.push({ x: loop[i][0] + (-tz / len) * side, z: loop[i][1] + (tx / len) * side, radius: 750 + rng() * 550 })
  }
  return blobs
}

/**
 * The highways: three that cross the map from edge to edge, and the loop — the track — laid last so
 * that it flies over them all. Returned with the loop first.
 */
export function buildRoads(seed: number, lines: Alignments, terrain: Terrain): { roads: Road[]; crossings: Crossing[] } {
  const found: Crossing[] = []
  const laid: Laid[] = []
  // Each goes over those laid before it.
  lines.secondaries.forEach((line, k) => laid.push(lay('secondary', false, 24, line, terrain, 7, laid.slice(), k + 1, found)))
  const top = lay('loop', true, 32, lines.loop, terrain, 22, laid.slice(), 0, found)
  // `under` was an index into the roads laid so far, which is one less than its place in the result.
  for (const c of found) c.under += 1
  const roads = [finish(top, terrain), ...laid.map((one) => finish(one, terrain))]
  roads.forEach((road, index) => decay(road, seed, index))
  return { roads, crossings: found }
}
