import { stream, type Random } from '../../core/rng'
import { sampleGrid } from '../gen/terrain'
import type { Site, WorldData } from '../gen/types'
import { BoxSoup } from './boxes'
import type { LooseProp } from './loose'

export type PropSkin = 'board' | 'panel' | 'ribbed' | 'cast' | 'facade' | 'sheet' | 'plate' | 'hull'
export const PROP_SKINS: PropSkin[] = ['board', 'panel', 'ribbed', 'cast', 'facade', 'sheet', 'plate', 'hull']

/** Something the car can hit: a box turned about the vertical. */
export interface Solid {
  x: number
  y: number
  z: number
  sx: number
  sy: number
  sz: number
  yaw: number
}

export interface PropChunk {
  x: number
  z: number
  parts: Record<PropSkin, BoxSoup>
}

const CHUNK = 1600
const METAL: PropSkin[] = ['sheet', 'plate', 'hull']
const between = (rng: Random, a: number, b: number): number => a + rng() * (b - a)
const pick = <T>(rng: Random, items: T[]): T => items[Math.floor(rng() * items.length)]

interface PropOptions {
  /** Share of its height the prop is buried. */
  sink?: number
  /** Metres its underside stands above the ground. */
  lift?: number
  tilt?: number
  solid?: boolean
  /** Kilograms. Given, the prop is not part of the scenery: it can be knocked over and shoved. */
  mass?: number
  /** The height it stands on, when that is a road's surface and not the ground. */
  on?: number
  /** Given, it is round, with its axis along this side of its box: `y` stands upright, `x` and `z` lie. */
  round?: 'x' | 'y' | 'z'
  /** What a hard blow does to it, and how hard: see `LooseProp`. */
  fate?: 'breaks' | 'shatters' | 'crumbles'
  needs?: number
}

/** Gathers props into chunked meshes and a list of what is solid. */
class Yard {
  readonly chunks = new Map<string, PropChunk>()
  readonly solids: Solid[] = []
  readonly loose: LooseProp[] = []

  constructor(private readonly world: WorldData) {}

  ground(x: number, z: number): number {
    return sampleGrid(this.world.terrain, this.world.terrain.height, x, z)
  }

  prop(skin: PropSkin, x: number, z: number, sx: number, sy: number, sz: number, yaw: number, options: PropOptions = {}): void {
    const cx = Math.floor(x / CHUNK)
    const cz = Math.floor(z / CHUNK)
    const key = `${cx},${cz}`
    let chunk = this.chunks.get(key)
    if (!chunk) {
      const parts = Object.fromEntries(PROP_SKINS.map((s) => [s, new BoxSoup()])) as Record<PropSkin, BoxSoup>
      this.chunks.set(key, (chunk = { x: cx * CHUNK, z: cz * CHUNK, parts }))
    }
    if (options.mass !== undefined) {
      // A loose thing stands on the ground, not in it: buried, it could never be moved.
      const tilt = options.tilt ?? 0
      const stand = (Math.abs(Math.cos(tilt)) * sy + Math.abs(Math.sin(tilt)) * sz) / 2
      this.loose.push({ skin, x, y: (options.on ?? this.ground(x, z)) + (options.lift ?? 0) + stand + 0.02, z, sx, sy, sz, yaw, tilt, mass: options.mass, ...(options.round ? { round: options.round } : {}), ...(options.fate ? { fate: options.fate } : {}), ...(options.needs !== undefined ? { needs: options.needs } : {}) })
      return
    }
    // Set a little into the ground — a hand's breadth, not a share of itself: a tall post sunk by a share would stop short of what it carries.
    const y = (options.on ?? this.ground(x, z)) + (options.lift ?? 0) + sy / 2 - (options.sink !== undefined ? options.sink * sy : Math.min(0.04 * sy, 0.12))
    if (options.round) chunk.parts[skin].addRound(x, y, z, sx, sy, sz, yaw, options.tilt ?? 0, options.round)
    else chunk.parts[skin].addTurned(x, y, z, sx, sy, sz, yaw, options.tilt ?? 0)
    if (options.solid !== false && sy > 0.35 && Math.max(sx, sz) > 0.5) this.solids.push({ x, y, z, sx, sy, sz, yaw })
  }
}

/** A site's own frame: its centre, turned by a random angle, so no two sites line up with the map. */
class Frame {
  private readonly cos: number
  private readonly sin: number

  constructor(
    private readonly yard: Yard,
    private readonly site: Site,
    readonly turn: number,
  ) {
    this.cos = Math.cos(turn)
    this.sin = Math.sin(turn)
  }

  /** The height of the ground at a point of the site. */
  ground(lx: number, lz: number): number {
    return this.yard.ground(this.site.x + lx * this.cos + lz * this.sin, this.site.z - lx * this.sin + lz * this.cos)
  }

  put(skin: PropSkin, lx: number, lz: number, sx: number, sy: number, sz: number, yaw = 0, options: PropOptions = {}): void {
    const x = this.site.x + lx * this.cos + lz * this.sin
    const z = this.site.z - lx * this.sin + lz * this.cos
    this.yard.prop(skin, x, z, sx, sy, sz, this.turn + yaw, options)
  }
}

function rubble(f: Frame, rng: Random, lx: number, lz: number, radius: number, count: number, skins: PropSkin[]): void {
  for (let i = 0; i < count; i++) {
    const a = rng() * Math.PI * 2
    const d = Math.sqrt(rng()) * radius
    const s = between(rng, 0.25, 1.1)
    f.put(pick(rng, skins), lx + Math.cos(a) * d, lz + Math.sin(a) * d, s * between(rng, 0.8, 2.2), s * between(rng, 0.3, 0.9), s * between(rng, 0.7, 1.6), rng() * Math.PI, s > 0.75 ? { mass: 260 + s * s * 900 } : { sink: between(rng, 0.1, 0.45), tilt: (rng() - 0.5) * 0.7, solid: false })
  }
}

/* What is left of a building: outer walls standing to different heights, columns, floors pancaked inside. */
function ruin(f: Frame, rng: Random, radius: number): void {
  const w = Math.min(radius * 1.3, between(rng, 14, 26))
  const d = Math.min(radius * 1.1, between(rng, 10, 18))
  const bay = 3.2
  const skin = pick(rng, ['facade', 'board', 'panel'] as PropSkin[])
  const wall = (x0: number, z0: number, x1: number, z1: number): void => {
    const length = Math.hypot(x1 - x0, z1 - z0)
    const yaw = Math.atan2(-(z1 - z0), x1 - x0)
    const bays = Math.max(1, Math.round(length / bay))
    let height = between(rng, 2, 9)
    for (let i = 0; i < bays; i++) {
      height = Math.max(0, Math.min(10.5, height + between(rng, -3.2, 2.6)))
      if (height < 0.9 || rng() < 0.12) continue
      const t = (i + 0.5) / bays
      f.put(skin, x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, length / bays, height, 0.36, yaw, { sink: 0.02 })
    }
  }
  wall(-w / 2, -d / 2, w / 2, -d / 2)
  wall(w / 2, -d / 2, w / 2, d / 2)
  wall(w / 2, d / 2, -w / 2, d / 2)
  wall(-w / 2, d / 2, -w / 2, -d / 2)
  for (let x = -w / 2 + bay * 2; x < w / 2 - bay; x += bay * 2) {
    for (let z = -d / 2 + bay * 1.5; z < d / 2 - bay; z += bay * 2) {
      if (rng() < 0.3) continue
      f.put('cast', x, z, 0.5, between(rng, 1.2, 7), 0.5, 0, { sink: 0.02 })
    }
  }
  const slabs = 2 + Math.floor(rng() * 3)
  const sx = between(rng, -w / 5, w / 5)
  const sz = between(rng, -d / 5, d / 5)
  for (let i = 0; i < slabs; i++) {
    f.put('cast', sx + between(rng, -1.2, 1.2), sz + between(rng, -1, 1), between(rng, 5, 8), 0.3, between(rng, 4, 6), between(rng, -0.25, 0.25), { lift: 0.25 + i * 0.42, tilt: (rng() - 0.5) * 0.16, sink: 0 })
  }
  rubble(f, rng, 0, 0, Math.max(w, d) * 0.62, 26, ['cast', 'board', 'panel'])
}

function container(f: Frame, rng: Random, lx: number, lz: number, yaw: number, lift = 0): void {
  f.put(pick(rng, METAL), lx, lz, 6.06, 2.59, 2.44, yaw, { lift, sink: lift > 0 ? 0 : 0.02 })
}

/* People lived here: steel boxes drawn into a ring, shacks of sheet, drums, a fence, a dead fire. */
function camp(f: Frame, rng: Random, radius: number): void {
  const ring = Math.min(radius * 0.6, 13)
  const boxes = 2 + Math.floor(rng() * 3)
  const start = rng() * Math.PI * 2
  for (let i = 0; i < boxes; i++) {
    const a = start + (i / boxes) * Math.PI * 2 + between(rng, -0.3, 0.3)
    const yaw = -a + Math.PI / 2 + between(rng, -0.2, 0.2)
    container(f, rng, Math.cos(a) * ring, Math.sin(a) * ring, yaw)
    if (rng() < 0.3) container(f, rng, Math.cos(a) * ring + between(rng, -0.6, 0.6), Math.sin(a) * ring, yaw + between(rng, -0.12, 0.12), 2.59)
  }
  const shacks = 2 + Math.floor(rng() * 2)
  for (let i = 0; i < shacks; i++) {
    const a = start + ((i + 0.5) / shacks) * Math.PI * 2
    const cx = Math.cos(a) * ring * 0.45
    const cz = Math.sin(a) * ring * 0.45
    const yaw = rng() * Math.PI
    const w = between(rng, 2.6, 3.8)
    const d = between(rng, 2.4, 3.2)
    const h = between(rng, 2, 2.5)
    const c = Math.cos(yaw)
    const s = Math.sin(yaw)
    const at = (lx: number, lz: number): [number, number] => [cx + lx * c + lz * s, cz - lx * s + lz * c]
    const [bx, bz] = at(0, -d / 2)
    f.put('sheet', bx, bz, w, h, 0.06, yaw)
    const [lx0, lz0] = at(-w / 2, 0)
    f.put('sheet', lx0, lz0, 0.06, h, d, yaw)
    const [rx0, rz0] = at(w / 2, 0)
    f.put(pick(rng, METAL), rx0, rz0, 0.06, h * between(rng, 0.6, 1), d, yaw)
    f.put('sheet', cx, cz, w + 0.5, 0.06, d + 0.6, yaw, { lift: h + 0.1, tilt: between(rng, 0.06, 0.2), sink: 0, solid: false })
    for (const [px, pz] of [at(-w / 2, d / 2), at(w / 2, d / 2)]) f.put('plate', px, pz, 0.1, h + 0.15, 0.1, yaw, { mass: 9, fate: 'breaks', needs: 2 })
  }
  const drums = 5 + Math.floor(rng() * 6)
  for (let i = 0; i < drums; i++) {
    const a = rng() * Math.PI * 2
    const r = between(rng, 2, ring * 0.9)
    const fallen = rng() < 0.3
    f.put(pick(rng, ['hull', 'plate'] as PropSkin[]), Math.cos(a) * r, Math.sin(a) * r, 0.58, fallen ? 0.58 : 0.88, fallen ? 0.88 : 0.58, rng() * Math.PI, { mass: 26, round: fallen ? 'z' : 'y' })
  }
  const posts = Math.round((ring + 5) * 2.2)
  const gap = Math.floor(rng() * posts)
  for (let i = 0; i < posts; i++) {
    if ((i - gap + posts) % posts < 3) continue
    const a = (i / posts) * Math.PI * 2
    const r = ring + 5 + Math.sin(a * 3) * 0.8
    f.put('plate', Math.cos(a) * r, Math.sin(a) * r, 0.09, 1.7, 0.09, 0, { mass: 14 })
    if (rng() < 0.45) f.put('sheet', Math.cos(a + Math.PI / posts) * r, Math.sin(a + Math.PI / posts) * r, (2 * Math.PI * r) / posts, between(rng, 1, 1.6), 0.04, -a + Math.PI / 2, { mass: 32 })
  }
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2
    f.put('cast', Math.cos(a) * 0.8, Math.sin(a) * 0.8, 0.38, 0.26, 0.3, a, { sink: 0.3, solid: false })
  }
}

function carBody(f: Frame, rng: Random, lx: number, lz: number, yaw: number, lift: number, crushed: number, tilt = 0): void {
  const skin = pick(rng, METAL)
  const h = 0.78 * crushed
  f.put(skin, lx, lz, 4.3, h, 1.78, yaw, { lift, tilt, sink: lift > 0 ? 0 : 0.08 })
  if (crushed > 0.6) f.put(skin, lx - Math.cos(yaw) * 0.3, lz + Math.sin(yaw) * 0.3, 2.1, 0.5 * crushed, 1.6, yaw, { lift: lift + h * 0.95, tilt, sink: 0, solid: false })
}

/* Where scrap was dumped and sorted: heaps of plate, and car bodies stacked three high. */
function scrap(f: Frame, rng: Random, radius: number): void {
  const heaps = 3 + Math.floor(rng() * 3)
  for (let i = 0; i < heaps; i++) {
    const a = rng() * Math.PI * 2
    const r = between(rng, 0, radius * 0.6)
    const hx = Math.cos(a) * r
    const hz = Math.sin(a) * r
    const spread = between(rng, 3.5, 7)
    const tall = between(rng, 1.8, 4.5)
    const pieces = 30 + Math.floor(rng() * 20)
    for (let k = 0; k < pieces; k++) {
      const pa = rng() * Math.PI * 2
      const pd = Math.sqrt(rng()) * spread
      const up = (1 - pd / spread) * tall * between(rng, 0.3, 1)
      const flat = rng() < 0.6
      f.put(pick(rng, METAL), hx + Math.cos(pa) * pd, hz + Math.sin(pa) * pd, between(rng, 0.6, 2.8), flat ? between(rng, 0.04, 0.2) : between(rng, 0.3, 1), between(rng, 0.5, 1.8), rng() * Math.PI, { lift: up, tilt: (rng() - 0.5) * 1.3, sink: 0, solid: false })
    }
    f.put('plate', hx, hz, spread * 1.1, tall * 0.55, spread * 1.1, rng() * Math.PI, { sink: 0.1 })
  }
  const stacks = 2 + Math.floor(rng() * 3)
  for (let i = 0; i < stacks; i++) {
    const a = rng() * Math.PI * 2
    const r = between(rng, radius * 0.45, radius * 0.85)
    const yaw = rng() * Math.PI
    const high = 2 + Math.floor(rng() * 2)
    let lift = 0
    for (let k = 0; k < high; k++) {
      const crushed = between(rng, 0.45, 0.8)
      carBody(f, rng, Math.cos(a) * r + between(rng, -0.25, 0.25), Math.sin(a) * r + between(rng, -0.2, 0.2), yaw + between(rng, -0.1, 0.1), lift, crushed)
      lift += 0.78 * crushed + 0.02
    }
  }
  rubble(f, rng, 0, 0, radius * 0.8, 18, METAL)
}

/* A casting yard that never shipped: girders, pipe sections, barrier blocks and wall panels in rows. */
function yard(f: Frame, rng: Random, radius: number): void {
  const girders = 5 + Math.floor(rng() * 4)
  const length = Math.min(radius * 1.2, between(rng, 12, 18))
  for (let i = 0; i < girders; i++) {
    f.put('cast', between(rng, -0.4, 0.4), -radius * 0.45 + i * 1.7, length, 1.1, 0.7, between(rng, -0.02, 0.02))
    if (i % 2 === 0 && i + 1 < girders && rng() < 0.6) f.put('board', between(rng, -1, 1), -radius * 0.45 + i * 1.7 + 0.85, length * 0.9, 1.1, 0.7, between(rng, -0.05, 0.05), { lift: 1.25, sink: 0 })
  }
  const rings = 5 + Math.floor(rng() * 5)
  for (let i = 0; i < rings; i++) {
    const lying = rng() < 0.8
    f.put('cast', -radius * 0.5 + i * 2.6, radius * 0.35, 2.2, lying ? 2.2 : 1.2, lying ? 1.25 : 2.2, between(rng, -0.1, 0.1), { round: lying ? 'z' : 'y' })
  }
  const blocks = 8 + Math.floor(rng() * 8)
  for (let i = 0; i < blocks; i++) {
    f.put('cast', radius * 0.2 + (i % 2) * 0.9, -radius * 0.2 + Math.floor(i / 2) * 2.6, 0.62, 0.82, 2.4, between(rng, -0.06, 0.06), { mass: 1700, fate: 'crumbles' })
  }
  for (let s = 0; s < 3; s++) {
    const count = 3 + Math.floor(rng() * 6)
    for (let k = 0; k < count; k++) {
      f.put(pick(rng, ['panel', 'ribbed'] as PropSkin[]), radius * 0.55 + between(rng, -0.08, 0.08), -radius * 0.3 + s * 4.2 + between(rng, -0.08, 0.08), 3.2, 0.18, 2.6, between(rng, -0.03, 0.03), k === count - 1 ? { lift: 0.14 + k * 0.24, mass: 380, fate: 'shatters', needs: 2.5 } : { lift: 0.14 + k * 0.24, sink: 0, solid: false })
    }
    f.put('board', radius * 0.55, -radius * 0.3 + s * 4.2, 3, count * 0.24, 2.4, 0, { sink: 0 })
  }
  rubble(f, rng, 0, 0, radius * 0.7, 10, ['cast', 'board'])
}

/* A works: silos, the frame of a shed with half its roof, a tank, a pipe run on trestles. */
function works(f: Frame, rng: Random, radius: number): void {
  const silos = 2 + Math.floor(rng() * 2)
  for (let i = 0; i < silos; i++) {
    const h = between(rng, 14, 24)
    const x = -radius * 0.5 + i * 7
    f.put('ribbed', x, -radius * 0.4, 5.2, h, 5.2, 0, { sink: 0.02, round: 'y' })
    f.put('cast', x, -radius * 0.4, 5.8, 0.7, 5.8, 0, { lift: h * 0.98, sink: 0, solid: false, round: 'y' })
    f.put('plate', x + 2.9, -radius * 0.4, 0.5, h * 0.9, 0.5, 0, { solid: false })
  }
  const bays = 4 + Math.floor(rng() * 3)
  const span = 9
  const eave = between(rng, 5, 7)
  for (let i = 0; i <= bays; i++) {
    const x = -bays * 2.5 + i * 5
    const standing = rng() < 0.85
    // One frame, one level: the beam lies at a height taken once, and each post is as long as the ground under
    // it makes it, so on any ground the posts reach the beam and the beam sits on the posts.
    const base = f.ground(x, radius * 0.3)
    for (const side of [-1, 1]) {
      if (!standing && rng() >= 0.5) continue
      const lz = radius * 0.3 + (side * span) / 2
      const foot = f.ground(x, lz) - 0.5
      const tall = standing ? base + eave - foot : between(rng, 1.5, 3.5)
      f.put('plate', x, lz, 0.36, tall, 0.36, 0, { on: foot, sink: 0 })
    }
    if (standing) f.put('plate', x, radius * 0.3, 0.3, 0.42, span + 0.6, 0, { on: base, lift: eave, sink: 0, solid: false })
    // A sheet of the roof left on the purlins, lying on the two beams it spans.
    if (standing && i < bays && rng() < 0.55) f.put('sheet', x + 2.5, radius * 0.3 + between(rng, -1.5, 1.5), 5.4, 0.06, span * between(rng, 0.4, 0.9), 0, { on: base, lift: eave + 0.42, sink: 0, solid: false })
  }
  f.put('hull', radius * 0.45, -radius * 0.1, 3.2, 3.2, 8.5, between(rng, -0.2, 0.2), { lift: 1.3, sink: 0, round: 'z' })
  for (const dz of [-3, 3]) f.put('cast', radius * 0.45, -radius * 0.1 + dz, 3.4, 1.35, 0.6, 0)
  const run = Math.min(radius * 1.4, 26)
  f.put('hull', 0, radius * 0.75, run, 0.55, 0.55, 0, { lift: 2.2, sink: 0, round: 'x' })
  // The pipe lies at one height along its whole run; each stand is as tall as the ground under it needs.
  const pipeAt = f.ground(0, radius * 0.75)
  for (let x = -run / 2 + 1.5; x < run / 2; x += 4.5) {
    const foot = f.ground(x, radius * 0.75) - 0.4
    f.put('plate', x, radius * 0.75, 0.28, pipeAt + 2.22 - foot, 0.9, 0, { on: foot, sink: 0 })
  }
  rubble(f, rng, 0, 0, radius * 0.8, 16, ['plate', 'sheet', 'cast'])
}

/* A pile-up nobody cleared: hulks at all angles, some on their sides, blocks dragged across as a barricade. */
function wreck(f: Frame, rng: Random, radius: number): void {
  const hulks = 6 + Math.floor(rng() * 6)
  for (let i = 0; i < hulks; i++) {
    const a = rng() * Math.PI * 2
    const r = Math.sqrt(rng()) * radius * 0.7
    const over = rng() < 0.2
    carBody(f, rng, Math.cos(a) * r, Math.sin(a) * r, rng() * Math.PI * 2, over ? 0.5 : 0, between(rng, 0.6, 1), over ? Math.PI / 2 : (rng() - 0.5) * 0.12)
  }
  const blocks = 5 + Math.floor(rng() * 5)
  const yaw = rng() * Math.PI
  for (let i = 0; i < blocks; i++) {
    f.put('cast', Math.cos(yaw) * (i - blocks / 2) * 2.6, -Math.sin(yaw) * (i - blocks / 2) * 2.6, 2.4, 0.82, 0.62, yaw + between(rng, -0.25, 0.25), { mass: 1700, fate: 'crumbles' })
  }
  rubble(f, rng, 0, 0, radius * 0.8, 22, ['plate', 'sheet', 'cast'])
}

/** Loose chunks thrown down beside every road that is on the ground. */
function roadside(yardOf: Yard, world: WorldData): void {
  world.roads.forEach((road, r) => {
    const rng = stream(world.seed, 'roadside', r)
    for (let i = 3; i < road.count - 3; i += 6) {
      if (road.carriage[i] === 3 || rng() > 0.32) continue
      const tx = road.x[i + 1] - road.x[i - 1]
      const tz = road.z[i + 1] - road.z[i - 1]
      const len = Math.hypot(tx, tz) || 1
      const side = rng() < 0.5 ? -1 : 1
      const count = 1 + Math.floor(rng() * 3)
      for (let k = 0; k < count; k++) {
        const out = road.width / 2 + between(rng, 3, 26)
        const along = between(rng, -8, 8)
        const x = road.x[i] + (-tz / len) * side * out + (tx / len) * along
        const z = road.z[i] + (tx / len) * side * out + (tz / len) * along
        if (sampleGrid(world.terrain, world.terrain.city, x, z) > 0.5) continue
        const s = between(rng, 0.4, 1.8)
        const metal = rng() < 0.3
        yardOf.prop(metal ? pick(rng, METAL) : pick(rng, ['cast', 'board', 'panel', 'ribbed'] as PropSkin[]), x, z, s * between(rng, 0.8, 2.4), s * between(rng, 0.25, 0.8), s * between(rng, 0.6, 1.5), rng() * Math.PI, s > 0.9 ? { mass: (metal ? 90 : 420) * s * s } : { sink: between(rng, 0.1, 0.45), tilt: (rng() - 0.5) * 0.6, solid: false })
      }
    }
  })
}

/** What has been left on the roads: each obstacle laid out along its edge of the carriageway. */
/** What is left of a parapet where it has been knocked out: its pieces, on the road's edge and down on the ground beyond. */
function parapetRubble(yardOf: Yard, world: WorldData): void {
  // Where a span has come down, the standing deck beyond it ends in a drop: blocks were dragged across it, and some of
  // the deck's own edge lies broken there.
  world.roads.forEach((road, r) => {
    for (const [, b] of road.fallen ?? []) {
      const rng = stream(world.seed, 'edge', r, b)
      for (let row = 0; row < 2; row++) {
        const k = Math.min(road.count - 2, b + 5 + row * 3)
        const tx = road.x[k + 1] - road.x[k - 1]
        const tz = road.z[k + 1] - road.z[k - 1]
        const len = Math.hypot(tx, tz) || 1
        const along = Math.atan2(-tz / len, tx / len)
        for (let across = -road.width / 2 + 1.6; across < road.width / 2 - 1; across += between(rng, 2.7, 3.4)) {
          if (rng() < 0.18) continue
          yardOf.prop('cast', road.x[k] + (-tz / len) * across, road.z[k] + (tx / len) * across, 0.62, 0.82, 2.4, along + between(rng, -0.25, 0.25), { mass: 1700, fate: 'crumbles', on: road.y[k] + 0.02 })
        }
      }
    }
  })
  // Where the divider has gone, what is left of it lies on the road either side.
  world.roads.forEach((road, r) => {
    for (const [a, b] of road.gaps ?? []) {
      const rng = stream(world.seed, 'median', r, a)
      const pieces = 3 + Math.floor(rng() * 5)
      for (let p = 0; p < pieces; p++) {
        const k = Math.max(1, Math.min(road.count - 2, a + Math.floor(rng() * (b - a + 1))))
        const tx = road.x[k + 1] - road.x[k - 1]
        const tz = road.z[k + 1] - road.z[k - 1]
        const len = Math.hypot(tx, tz) || 1
        const across = between(rng, -1.8, 1.8)
        const size = between(rng, 0.4, 1.1)
        yardOf.prop('cast', road.x[k] + (-tz / len) * across, road.z[k] + (tx / len) * across, size, between(rng, 0.25, 0.5), 0.5, rng() * Math.PI, { mass: 380 * size, tilt: between(rng, -0.2, 0.2), on: road.y[k] + 0.02 })
      }
    }
  })
  for (const e of world.exits) {
    if (e.kind !== 'break') continue
    const road = world.roads[e.road]
    const rng = stream(world.seed, 'rubble', e.road, e.station)
    const i = e.station
    const tx = road.x[i + 1] - road.x[i - 1]
    const tz = road.z[i + 1] - road.z[i - 1]
    const len = Math.hypot(tx, tz) || 1
    const along = Math.atan2(-tz / len, tx / len)
    const reach = (e.span ?? 2) * road.spacing
    const pieces = 5 + Math.floor(rng() * 6)
    for (let p = 0; p < pieces; p++) {
      const s = between(rng, -reach, reach)
      const inside = rng() < 0.35
      const across = e.side * (road.width / 2 + (inside ? -between(rng, 0.4, 2.2) : between(rng, 0.8, 4.5)))
      const k = Math.max(1, Math.min(road.count - 2, i + Math.round(s / road.spacing)))
      const size = between(rng, 0.5, 1.5)
      yardOf.prop('cast', road.x[k] + (-tz / len) * across, road.z[k] + (tx / len) * across, size, between(rng, 0.3, 0.55), 0.45, along + between(rng, -0.9, 0.9), {
        mass: 420 * size,
        tilt: between(rng, -0.25, 0.25),
        ...(inside ? { on: road.y[k] + 0.02 } : {}),
      })
    }
  }
}

function onRoads(yardOf: Yard, world: WorldData): void {
  for (const o of world.obstacles) {
    const road = world.roads[o.road]
    const rng = stream(world.seed, 'obstacle', o.seed)
    const i = o.station
    const tx = road.x[i + 1] - road.x[i - 1]
    const tz = road.z[i + 1] - road.z[i - 1]
    const len = Math.hypot(tx, tz) || 1
    const fx = tx / len
    const fz = tz / len
    const along = Math.atan2(-fz, fx)
    const half = road.width / 2
    // Across the road from its centre line: out to the edge, then in by up to the obstacle's reach.
    const put = (skin: PropSkin, forward: number, inward: number, sx: number, sy: number, sz: number, yaw: number, options: PropOptions): void => {
      const across = o.side * (half - 0.9 - inward)
      const k = Math.max(1, Math.min(road.count - 2, i + Math.round(forward / road.spacing)))
      yardOf.prop(skin, road.x[k] + -fz * across, road.z[k] + fx * across, sx, sy, sz, along + yaw, { ...options, on: road.y[k] + 0.02, sink: 0 })
    }
    if (o.kind === 'wreck') {
      const hulks = 1 + Math.floor(rng() * 2)
      for (let h = 0; h < hulks; h++) {
        const skin = pick(rng, METAL)
        const yaw = between(rng, -0.5, 0.5) + (rng() < 0.2 ? Math.PI / 2 : 0)
        const crushed = between(rng, 0.7, 1)
        const forward = h * between(rng, 5, 7)
        const inward = between(rng, 1, Math.max(1.2, o.reach - 1.1))
        // A car's own shape in a dozen pieces, each placed in the car's frame: `lx` along it, `lz` across.
        const piece = (part: PropSkin, lx: number, lz: number, lift: number, sx: number, sy: number, sz: number, turn = 0, options: PropOptions = {}): void => {
          const ahead = lx * Math.cos(yaw) + lz * Math.sin(yaw)
          const across = -lx * Math.sin(yaw) + lz * Math.cos(yaw)
          put(part, forward + ahead, inward - across * o.side, sx, sy, sz, yaw + turn, { solid: false, ...options, lift })
        }
        const glassless: PropSkin = skin === 'hull' ? 'plate' : 'hull'
        // On its wheels, or on its belly where they are gone.
        const wheels = [rng() < 0.6, rng() < 0.6, rng() < 0.6, rng() < 0.6]
        const ride = wheels.some(Boolean) ? 0.24 : 0.04
        const sill = 0.46 * crushed
        piece(skin, 0, 0, ride, 4.3, sill, 1.78, 0, { solid: true })
        // Bonnet and boot lower than the shoulders; the bonnet sometimes standing open.
        if (rng() < 0.3) piece(skin, 1.95, 0, ride + sill + 0.28, 1.3, 0.05, 1.66, 0, { tilt: 0 })
        else piece(skin, 1.45, 0, ride + sill, 1.32, 0.13 * crushed, 1.7)
        piece(skin, -1.7, 0, ride + sill, 0.95, 0.16 * crushed, 1.7)
        // The glasshouse: an empty band where the windows were, pillars at its corners, the roof pressed down on them.
        const band = 0.42 * crushed
        piece(glassless, -0.2, 0, ride + sill, 1.9, band * 0.5, 1.5)
        for (const [px, pz] of [[0.72, 0.72], [0.72, -0.72], [-1.12, 0.72], [-1.12, -0.72], [-0.2, 0.74], [-0.2, -0.74]]) piece(skin, px, pz, ride + sill, 0.09, band, 0.07)
        piece(skin, -0.2, 0, ride + sill + band, 1.95, 0.05, 1.56)
        // Bumpers, one of them hanging; a door left open.
        piece(glassless, 2.2, 0, ride + 0.08, 0.14, 0.18, 1.82)
        piece(glassless, -2.2, rng() < 0.4 ? 0.25 : 0, ride + (rng() < 0.4 ? 0 : 0.1), 0.14, 0.18, 1.82, rng() < 0.4 ? 0.22 : 0)
        if (rng() < 0.5) {
          const side = rng() < 0.5 ? 1 : -1
          piece(skin, 0.75, side * 1.28, ride + 0.06, 0.06, sill + band * 0.4, 0.95, side * 0.35)
        }
        // What wheels are left, and a brake drum where one is not.
        const corners = [[1.38, 0.86], [1.38, -0.86], [-1.36, 0.86], [-1.36, -0.86]]
        corners.forEach(([wx, wz], k) => {
          if (wheels[k]) piece('hull', wx, wz, 0, 0.64, 0.64, 0.24, 0, { round: 'z' })
          else piece('plate', wx, wz * 0.92, ride + 0.02, 0.26, 0.26, 0.1)
        })
      }
      for (let k = 0; k < 6; k++) put(pick(rng, METAL), between(rng, -3, o.length), between(rng, 0.3, o.reach), between(rng, 0.3, 0.9), between(rng, 0.05, 0.25), between(rng, 0.3, 0.8), rng() * 3, { mass: 12 + rng() * 30 })
    } else if (o.kind === 'blocks') {
      const blocks = 2 + Math.floor(rng() * 3)
      for (let b = 0; b < blocks; b++) put('cast', between(rng, -0.6, 0.6) + b * 0.4, 0.6 + (b * (o.reach - 0.6)) / blocks, 2.4, 0.82, 0.62, between(rng, 1.2, 1.9), { mass: 1700, fate: 'crumbles' })
    } else if (o.kind === 'drums') {
      const drums = 4 + Math.floor(rng() * 6)
      for (let d = 0; d < drums; d++) put(pick(rng, ['hull', 'plate'] as PropSkin[]), between(rng, 0, o.length), between(rng, 0.3, o.reach), 0.58, 0.88, 0.58, rng() * 3, { mass: 26, round: 'y' })
    } else {
      const pieces = 14 + Math.floor(rng() * 12)
      for (let p = 0; p < pieces; p++) {
        const s = between(rng, 0.25, 1)
        put(pick(rng, ['cast', 'board', 'panel'] as PropSkin[]), between(rng, 0, o.length), between(rng, 0.2, o.reach), s * between(rng, 0.8, 1.8), s * between(rng, 0.2, 0.6), s * between(rng, 0.6, 1.3), rng() * 3, { mass: 180 * s * s + 8 })
      }
    }
  }
}

/** Everything standing in the wastes: each site built out by its type, and the litter along the roads. */
export function buildSites(world: WorldData): { chunks: PropChunk[]; solids: Solid[]; loose: LooseProp[] } {
  const made = new Yard(world)
  for (const site of world.sites) {
    const rng = stream(world.seed, 'site', site.id)
    const f = new Frame(made, site, rng() * Math.PI * 2)
    if (site.type === 'ruin') ruin(f, rng, site.radius)
    else if (site.type === 'camp') camp(f, rng, site.radius)
    else if (site.type === 'scrap') scrap(f, rng, site.radius)
    else if (site.type === 'yard') yard(f, rng, site.radius)
    else if (site.type === 'works') works(f, rng, site.radius)
    // A container yard's boxes are their own thing (`gen/containers.ts`): nothing else stands there.
    else if (site.type === 'depot') continue
    else wreck(f, rng, site.radius)
  }
  roadside(made, world)
  onRoads(made, world)
  parapetRubble(made, world)
  return { chunks: [...made.chunks.values()], solids: made.solids, loose: made.loose }
}
