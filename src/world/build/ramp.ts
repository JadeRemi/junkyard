import { random, type Random } from '../../core/rng'
import { lipAngle, rampHeight, type Ramp } from '../gen/ramps'
import { groundAt } from '../gen/scatter'
import type { Terrain, WorldData } from '../gen/types'
import { BoxSoup } from './boxes'
import type { LooseProp } from './loose'
import { PROP_SKINS, type PropChunk, type PropSkin, type Solid } from './sites'

const CHUNK = 1600

/** What the tyres run on: one smooth sheet from a little before the foot to the lip, whatever is drawn on it. */
export interface RampSurface {
  positions: Float32Array
  indices: Uint32Array
}

/**
 * The running surface of a ramp as one sheet, in the world. Planks have ends and plates have edges; a tyre would
 * catch on every one. So what is driven on is this, and the planks and plates are drawn just under it.
 */
export function rampSurface(ramp: Ramp): RampSurface {
  const cos = Math.cos(ramp.heading)
  const sin = Math.sin(ramp.heading)
  const stations: Array<[number, number]> = [[-0.9, -0.12]]
  const steps = Math.max(2, Math.ceil(ramp.length / (ramp.steepens > 1.01 ? 0.6 : 2)))
  for (let k = 0; k <= steps; k++) stations.push([(ramp.length * k) / steps, rampHeight(ramp, (ramp.length * k) / steps)])
  const positions = new Float32Array(stations.length * 6)
  stations.forEach(([s, h], k) => {
    for (const [side, o] of [[-1, 0], [1, 3]]) {
      positions[k * 6 + o] = ramp.x + cos * s - sin * side * (ramp.width / 2)
      positions[k * 6 + o + 1] = ramp.y + h
      positions[k * 6 + o + 2] = ramp.z + sin * s + cos * side * (ramp.width / 2)
    }
  })
  const indices = new Uint32Array((stations.length - 1) * 6)
  for (let k = 0; k < stations.length - 1; k++) indices.set([k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 1, k * 2 + 3, k * 2 + 2], k * 6)
  return { positions, indices }
}

const between = (rng: Random, a: number, b: number): number => a + rng() * (b - a)

/** One ramp's own frame: along it, across it, and up from the ground at its foot. */
class Frame {
  private readonly cos: number
  private readonly sin: number
  /** The turn a box is given so that its long side lies along the ramp. */
  readonly yaw: number

  constructor(
    readonly ramp: Ramp,
    private readonly terrain: Terrain,
    readonly parts: Record<PropSkin, BoxSoup>,
    private readonly solids: Solid[],
    readonly loose: LooseProp[],
  ) {
    this.cos = Math.cos(ramp.heading)
    this.sin = Math.sin(ramp.heading)
    this.yaw = Math.PI / 2 - ramp.heading
  }

  at(s: number, a: number): [number, number] {
    return [this.ramp.x + this.cos * s - this.sin * a, this.ramp.z + this.sin * s + this.cos * a]
  }

  /** The running surface above the foot at `s`; and the real ground under a point, above the foot too. */
  top(s: number): number {
    return rampHeight(this.ramp, s)
  }

  floor(s: number, a: number): number {
    // On a road's deck what it stands on is the deck: flat, at the height of its foot.
    if (this.ramp.on !== undefined) return 0.3
    const [x, z] = this.at(s, a)
    return groundAt(this.terrain, x, z) - this.ramp.y
  }

  /**
   * A length of deck that is a thing of its own: it lies where it was laid, as if nailed, until it is struck hard
   * or whatever it is part of gives way — then it is a plank like any other, with a plank's weight.
   */
  plank(skin: PropSkin, s0: number, s1: number, a: number, wide: number, thick: number, under: number, mass: number): void {
    const h0 = this.top(s0)
    const h1 = this.top(s1)
    const pitch = Math.atan2(h1 - h0, s1 - s0)
    const [x, z] = this.at((s0 + s1) / 2, a)
    this.loose.push({ skin, x, y: this.ramp.y + (h0 + h1) / 2 - (thick / 2 + under) / Math.cos(pitch), z, sx: wide, sy: thick, sz: Math.hypot(s1 - s0, h1 - h0), yaw: this.yaw, tilt: -pitch, mass, fate: 'breaks', needs: 7 })
  }

  /** Something left lying beside the ramp by whoever built it: loose, to be knocked about. */
  spare(skin: PropSkin, s: number, a: number, sx: number, sy: number, sz: number, turn: number, mass: number, round?: 'x' | 'y' | 'z'): void {
    const [x, z] = this.at(s, a)
    this.loose.push({ skin, x, y: this.ramp.y + this.floor(s, a) + (round === 'x' || round === 'z' ? Math.max(sy, sx) / 2 : sy / 2) + 0.03, z, sx, sy, sz, yaw: this.yaw + turn, tilt: 0, mass, ...(round ? { round } : {}) })
  }

  /** A length of deck from `s0` to `s1`, `wide` across about `a`, lying `under` below the running surface. */
  deck(skin: PropSkin, s0: number, s1: number, a: number, wide: number, thick: number, under = 0.012, skew = 0): void {
    const h0 = this.top(s0)
    const h1 = this.top(s1)
    const pitch = Math.atan2(h1 - h0, s1 - s0)
    const [x, z] = this.at((s0 + s1) / 2, a)
    this.parts[skin].addTurned(x, this.ramp.y + (h0 + h1) / 2 - (thick / 2 + under) / Math.cos(pitch), z, wide, thick, Math.hypot(s1 - s0, h1 - h0), this.yaw + skew, -pitch)
  }

  /** A box standing on the ground at a place, up to `to` above the foot; `sx` across, `sz` along. */
  block(skin: PropSkin, s: number, a: number, sx: number, sz: number, to: number, options: { solid?: boolean; turn?: number; from?: number } = {}): void {
    const from = options.from ?? Math.min(this.floor(s, a), this.floor(s, a + sx / 2), this.floor(s, a - sx / 2)) - 0.35
    if (to - from < 0.05) return
    const [x, z] = this.at(s, a)
    const yaw = this.yaw + (options.turn ?? 0)
    this.parts[skin].addTurned(x, this.ramp.y + (from + to) / 2, z, sx, to - from, sz, yaw)
    if (options.solid) this.solids.push({ x, y: this.ramp.y + (from + to) / 2, z, sx, sy: to - from, sz, yaw })
  }

  /** A tube from one point of the frame to another. */
  tube(skin: PropSkin, from: [number, number, number], to: [number, number, number], across: number): void {
    const [s0, a0, h0] = from
    const [s1, a1, h1] = to
    const [x0, z0] = this.at(s0, a0)
    const [x1, z1] = this.at(s1, a1)
    const level = Math.hypot(x1 - x0, z1 - z0)
    const long = Math.hypot(level, h1 - h0)
    if (long < 0.05) return
    // Upright where it goes straight up; otherwise laid along the line between its ends and leaned to it.
    if (level < 0.02) {
      this.parts[skin].addRound(x0, this.ramp.y + (h0 + h1) / 2, z0, across, long, across, 0, 0, 'y', 8)
      return
    }
    const yaw = Math.atan2(x1 - x0, z1 - z0)
    this.parts[skin].addRound((x0 + x1) / 2, this.ramp.y + (h0 + h1) / 2, (z0 + z1) / 2, across, across, long, yaw, -Math.atan2(h1 - h0, level), 'z', 8)
  }

  /** Something under the deck across its whole width that a car cannot pass through, from the ground to just under the deck. */
  wall(s: number, thick: number): void {
    const to = this.top(s) - 0.1
    const from = this.floor(s, 0) - 0.3
    if (to - from < 0.3) return
    const [x, z] = this.at(s, 0)
    this.solids.push({ x, y: this.ramp.y + (from + to) / 2, z, sx: this.ramp.width, sy: to - from, sz: thick, yaw: this.yaw })
  }
}

/** Two runs of scaffold boards, a tyre's width and more each, on trestles. */
function boards(f: Frame, rng: Random): void {
  const r = f.ramp
  const bays = Math.max(2, Math.round(r.length / 2.4))
  const board = 0.225
  for (let k = 0; k < bays; k++) {
    const s0 = (r.length * k) / bays
    const s1 = (r.length * (k + 1)) / bays
    // Boards lap at the trestles: each a little longer than its bay, and none quite square to the next.
    for (const side of [-1, 1]) {
      for (let b = 0; b < 5; b++) {
        const a = side * 0.86 + (b - 2) * (board + 0.008)
        const from = s0 - (k > 0 ? 0.12 + rng() * 0.1 : 0.3)
        const to = s1 + (k < bays - 1 ? 0.1 + rng() * 0.12 : 0)
        const skew = (rng() - 0.5) * 0.012
        // One nobody trusted is laid loose: its boards are things of their own, and come away when it gives.
        if (r.flimsy) f.plank('board', from, to, a, board, 0.038, 0.014 + (k % 2) * 0.04, 16)
        else f.deck('board', from, to, a, board, 0.038, 0.012 + (k % 2) * 0.04, skew)
      }
    }
    // A trestle under the far end of every bay: a bearer across, a leg at each end of it, a tie between the legs, and a brace back down the ramp.
    const h = f.top(s1) - 0.1
    const half = r.width / 2 + 0.05
    f.tube('sheet', [s1, -half - 0.15, h], [s1, half + 0.15, h], 0.06)
    for (const side of [-1, 1]) {
      f.tube('sheet', [s1, side * half, f.floor(s1, side * half) - 0.3], [s1, side * half, h], 0.05)
      f.tube('sheet', [s1, side * half, h * 0.92], [Math.max(s0, s1 - h * 0.8), side * half, f.floor(s0, side * half) + 0.05], 0.042)
    }
    if (h > 0.7) f.tube('sheet', [s1, -half, h * 0.35], [s1, half, h * 0.35], 0.042)
    if (!r.flimsy) f.wall(s1, 0.12)
  }
  // Boards that were over, dropped by the foot.
  for (let k = 0; k < 3; k++) f.spare('board', between(rng, -1.5, 1), (rng() < 0.5 ? -1 : 1) * (r.width / 2 + between(rng, 0.6, 1.6)), 0.225, 0.038, between(rng, 1.8, 2.6), between(rng, -0.5, 0.5), 15)
}

/** Road plates laid up a heap of broken concrete. */
function plates(f: Frame, rng: Random): void {
  const r = f.ramp
  // The heap: blocks from the ground up to just under the plates, three abreast, the higher the bigger; solid.
  for (let s = 0.9; s < r.length + 0.2; s += 1.25) {
    // Flat-topped, and the plates over it slope: its top is where the plates are lowest over it, at its downhill end.
    const top = f.top(Math.max(0, Math.min(r.length, s) - 0.85)) - 0.07
    if (top < 0.12) continue
    for (const a of [-r.width / 3, 0, r.width / 3]) {
      const sx = r.width / 3 + between(rng, -0.1, 0.25)
      const sz = between(rng, 1.1, 1.6)
      f.block(rng() < 0.7 ? 'cast' : 'ribbed', s + between(rng, -0.12, 0.12), a + between(rng, -0.08, 0.08), sx, sz, top - between(rng, 0, 0.06), { turn: between(rng, -0.2, 0.2) })
    }
    f.wall(s, 1.2)
  }
  // Spill at the sides and the back: what did not make it into the heap.
  for (let k = 0; k < 7; k++) {
    const s = between(rng, r.length * 0.3, r.length + 0.6)
    const side = rng() < 0.5 ? -1 : 1
    f.block('cast', s, side * (r.width / 2 + between(rng, 0.2, 0.9)), between(rng, 0.4, 1), between(rng, 0.4, 1.1), f.top(Math.min(r.length, s)) * between(rng, 0.15, 0.6), { turn: rng() * 3, solid: true })
  }
  // An oil drum and a plate that was not wanted, left by the foot.
  if (r.on === undefined) {
    f.spare('plate', between(rng, -2, 0), (rng() < 0.5 ? -1 : 1) * (r.width / 2 + 1.2), 0.58, 0.88, 0.58, 0, 22, 'y')
    f.spare('plate', between(rng, 0.5, 2.5), (rng() < 0.5 ? -1 : 1) * (r.width / 2 + 1.5), 1.2, 0.025, 2, between(rng, -0.6, 0.6), 190)
  }
  // The plates: two abreast, each a couple of metres long, lapping the one below.
  const rows = Math.max(3, Math.round(r.length / 2.1))
  for (let k = 0; k < rows; k++) {
    const s0 = (r.length * k) / rows
    const s1 = (r.length * (k + 1)) / rows
    for (const side of [-1, 1]) f.deck('plate', s0 - (k > 0 ? 0.14 : 0.5), s1, (side * r.width) / 4, r.width / 2 - 0.02, 0.025, 0.01 + ((k + (side > 0 ? 1 : 0)) % 2) * 0.026, (rng() - 0.5) * 0.02)
  }
}

/** Chequer plate on a frame of scaffold tube, steepening toward its lip. */
function frame(f: Frame): void {
  const r = f.ramp
  const half = r.width / 2
  const pieces = Math.max(6, Math.round(r.length / 1.1))
  for (let k = 0; k < pieces; k++) f.deck('sheet', (r.length * k) / pieces - (k === 0 ? 0.4 : 0.01), (r.length * (k + 1)) / pieces, 0, r.width - 0.04, 0.012)
  const bays = Math.max(3, Math.round(r.length / 1.9))
  let last: number | null = null
  for (let k = 1; k <= bays; k++) {
    const s = (r.length * k) / bays
    const h = f.top(s) - 0.05
    if (h < 0.25) {
      last = s
      continue
    }
    // A standard at each side and one in the middle, a transom across under the plate, a ledger back to the last bay,
    // and where it is tall enough a brace across the bay and another across the frame.
    f.tube('sheet', [s, -half - 0.2, h], [s, half + 0.2, h], 0.048)
    for (const a of [-half, 0, half]) f.tube('sheet', [s, a, f.floor(s, a) - 0.3], [s, a, h + (a === 0 ? 0 : 0.02)], 0.048)
    if (last !== null) {
      const before = f.top(last) - 0.05
      for (const a of [-half, half]) {
        f.tube('sheet', [last, a, Math.max(0.05, before)], [s, a, h], 0.048)
        if (h > 0.9) f.tube('sheet', [last, a, 0.12], [s, a, h * 0.9], 0.042)
      }
    }
    if (h > 1.1) f.tube('sheet', [s, -half, 0.15], [s, half, h * 0.85], 0.042)
    // Base plates under the standards.
    for (const a of [-half, 0, half]) f.block('plate', s, a, 0.16, 0.16, f.floor(s, a) + 0.02, { from: f.floor(s, a) - 0.02 })
    f.wall(s, 0.1)
    last = s
  }
}

/** A slab that came down at an angle and stayed: its high end on what it fell across, bars standing out of its broken edge. */
function slab(f: Frame, rng: Random): void {
  const r = f.ramp
  const thick = 0.3
  f.deck('cast', -0.5, r.length, 0, r.width, thick, 0.004)
  // What it lies on: two stacks of blocks, one near the middle and one under the lip.
  for (const share of [0.52, 0.93]) {
    const s = r.length * share
    const under = f.top(s) - thick / Math.cos(lipAngle(r)) - 0.02
    if (under < 0.2) continue
    let h = f.floor(s, 0) - 0.3
    while (h < under - 0.05) {
      const tall = Math.min(under - h, between(rng, 0.35, 0.6))
      f.block(rng() < 0.5 ? 'ribbed' : 'cast', s + between(rng, -0.08, 0.08), between(rng, -0.1, 0.1), r.width * between(rng, 0.62, 0.86), between(rng, 0.9, 1.3), h + tall, { from: h, turn: between(rng, -0.08, 0.08) })
      h += tall
    }
    f.wall(s, 0.9)
  }
  // Bars out of the lip, bent: the slab was part of something.
  const top = f.top(r.length)
  for (let k = 0; k < 7; k++) {
    const a = -r.width / 2 + 0.3 + (k * (r.width - 0.6)) / 6
    f.tube('plate', [r.length - 0.05, a, top - 0.17], [r.length + between(rng, 0.25, 0.6), a + between(rng, -0.12, 0.12), top - between(rng, 0.2, 0.55)], 0.022)
  }
}

/** A flatbed tipped up: its tail on the ground, its front held up on drums and blocks, its own axle still under it. */
function flatbed(f: Frame, rng: Random): void {
  const r = f.ramp
  f.deck('plate', -0.45, r.length, 0, r.width, 0.06, 0.004)
  // Side rails standing a hand above the bed, and the two rails of its chassis under it.
  for (const side of [-1, 1]) {
    f.deck('hull', -0.3, r.length, side * (r.width / 2 + 0.035), 0.07, 0.2, -0.11)
    f.deck('hull', 0.4, r.length - 0.15, side * 0.45, 0.09, 0.2, 0.07)
  }
  // Cross-members between the chassis rails.
  for (let s = 0.9; s < r.length; s += 1.1) f.tube('hull', [s, -0.45, f.top(s) - 0.2], [s, 0.45, f.top(s) - 0.2], 0.07)
  // The axle, a third of the way up, with a twin wheel at each end: they stand on the ground.
  const axle = r.length * 0.34
  const wheel = Math.min(0.96, Math.max(0.5, (f.top(axle) - 0.3) * 2))
  const hub = f.floor(axle, 0) + wheel / 2
  f.tube('hull', [axle, -r.width / 2 + 0.1, hub], [axle, r.width / 2 - 0.1, hub], 0.12)
  for (const side of [-1, 1]) {
    for (const out of [0.42, 0.72]) {
      const [x, z] = f.at(axle, side * (r.width / 2 - out))
      f.parts.hull.addRound(x, r.y + hub, z, 0.26, wheel, wheel, f.yaw, 0, 'x', 14)
    }
  }
  f.wall(axle, 0.7)
  // The front, on a drum either side and a block between.
  const front = r.length - 0.55
  const under = f.top(front) - 0.3
  for (const side of [-1, 1]) {
    const [x, z] = f.at(front, side * 0.8)
    const foot = f.floor(front, side * 0.8) - 0.05
    f.parts.plate.addRound(x, r.y + (foot + under) / 2, z, 0.58, under - foot, 0.58, rng() * 3, 0, 'y', 14)
  }
  f.block('cast', front - 0.1, 0, 0.7, 0.6, under * 0.98, { turn: between(rng, -0.2, 0.2) })
  f.wall(front, 0.7)
}

/**
 * Every ramp of the world as what is drawn of it, what is driven on, and what stops a car: each kind with what
 * holds it up, down to the ground it stands on.
 */
export function buildRamps(world: Pick<WorldData, 'terrain' | 'ramps'>): { chunks: PropChunk[]; surfaces: RampSurface[]; solids: Solid[]; loose: LooseProp[] } {
  const chunks = new Map<string, PropChunk>()
  const solids: Solid[] = []
  const surfaces: RampSurface[] = []
  const loose: LooseProp[] = []
  for (const ramp of world.ramps) {
    const cx = Math.floor(ramp.x / CHUNK)
    const cz = Math.floor(ramp.z / CHUNK)
    let chunk = chunks.get(`${cx},${cz}`)
    if (!chunk) {
      const parts = Object.fromEntries(PROP_SKINS.map((s) => [s, new BoxSoup()])) as Record<PropSkin, BoxSoup>
      chunks.set(`${cx},${cz}`, (chunk = { x: cx * CHUNK, z: cz * CHUNK, parts }))
    }
    const rng = random(ramp.seed)
    const f = new Frame(ramp, world.terrain, chunk.parts, solids, loose)
    if (ramp.kind === 'boards') boards(f, rng)
    else if (ramp.kind === 'plates') plates(f, rng)
    else if (ramp.kind === 'frame') frame(f)
    else if (ramp.kind === 'slab') slab(f, rng)
    else flatbed(f, rng)
    // A flag at the lip, on a pole lashed to the side: seen from a long way off.
    if (ramp.flag) {
      const a = ramp.width / 2 + 0.35
      const s = ramp.length - 0.3
      const top = f.top(s) + 3.4
      f.tube('sheet', [s, a, f.floor(s, a) - 0.4], [s, a, top], 0.045)
      const [x, z] = f.at(s - 0.42, a)
      chunk.parts.hull.addTurned(x, ramp.y + top - 0.3, z, 0.012, 0.5, 0.8, f.yaw)
    }
    surfaces.push(rampSurface(ramp))
  }
  return { chunks: [...chunks.values()], surfaces, solids, loose }
}
