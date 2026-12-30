import { random, type Random } from '../../core/rng'
import { groundAt } from '../gen/scatter'
import { SPAN, spanHeight, type Span } from '../gen/spans'
import type { Terrain, WorldData } from '../gen/types'
import { BoxSoup } from './boxes'
import type { RampSurface } from './ramp'
import { PROP_SKINS, type PropChunk, type PropSkin, type Solid } from './sites'

const CHUNK = 1600
const SLAB = 0.55
const PARAPET = { tall: 0.85, thick: 0.28 }

const between = (rng: Random, a: number, b: number): number => a + rng() * (b - a)

/** A crossing's own frame: along it from one bank to the other, across it, and up. */
class Line {
  readonly long: number
  private readonly ux: number
  private readonly uz: number
  /** The turn a box is given so that its length lies along the crossing. */
  readonly yaw: number

  constructor(
    readonly span: Span,
    private readonly terrain: Terrain,
    readonly parts: Record<PropSkin, BoxSoup>,
    readonly solids: Solid[],
  ) {
    this.long = Math.hypot(span.bx - span.ax, span.bz - span.az)
    this.ux = (span.bx - span.ax) / this.long
    this.uz = (span.bz - span.az) / this.long
    this.yaw = Math.atan2(this.ux, this.uz)
  }

  at(s: number, a: number): [number, number] {
    return [this.span.ax + this.ux * s - this.uz * a, this.span.az + this.uz * s + this.ux * a]
  }

  /** The road's height at `s` metres along; before the first bank and after the second it is the ground's own. */
  top(s: number): number {
    if (s <= 0 || s >= this.long) return this.ground(s, 0) + 0.03
    return spanHeight(this.span, s / this.long)
  }

  ground(s: number, a: number): number {
    const [x, z] = this.at(s, a)
    return groundAt(this.terrain, x, z)
  }

  /** A length of something lying along the crossing from `s0` to `s1`, its top `drop` below the road there, `a` to one side. */
  length(skin: PropSkin, s0: number, s1: number, a: number, wide: number, thick: number, drop: number, solid = false): void {
    const h0 = this.top(s0) - drop
    const h1 = this.top(s1) - drop
    const pitch = Math.atan2(h1 - h0, s1 - s0)
    const [x, z] = this.at((s0 + s1) / 2, a)
    const y = (h0 + h1) / 2 - thick / 2 / Math.cos(pitch)
    const long = Math.hypot(s1 - s0, h1 - h0)
    this.parts[skin].addTurned(x, y, z, wide, thick, long, this.yaw, -pitch)
    if (solid) this.solids.push({ x, y, z, sx: wide, sy: thick, sz: long, yaw: this.yaw })
  }

  /** A block standing from `from` up to `to`, `sx` across and `sz` along, at a place; solid. */
  block(skin: PropSkin, s: number, a: number, sx: number, sz: number, from: number, to: number, solid = true): void {
    if (to - from < 0.05) return
    const [x, z] = this.at(s, a)
    this.parts[skin].addTurned(x, (from + to) / 2, z, sx, to - from, sz, this.yaw)
    if (solid) this.solids.push({ x, y: (from + to) / 2, z, sx, sy: to - from, sz, yaw: this.yaw })
  }
}

/** The one sheet a car's tyres run on over a crossing, from `s0` to `s1`: a little into the ground at any end that is on a bank. */
function sheet(line: Line, s0: number, s1: number): RampSurface {
  const stations: Array<[number, number]> = []
  const steps = Math.max(2, Math.ceil((s1 - s0) / 3))
  for (let k = 0; k <= steps; k++) {
    const s = s0 + ((s1 - s0) * k) / steps
    stations.push([s, line.top(s) - (s <= 0 || s >= line.long ? 0.1 : 0)])
  }
  const half = line.span.width / 2
  const positions = new Float32Array(stations.length * 6)
  stations.forEach(([s, y], k) => {
    for (const [side, o] of [[-1, 0], [1, 3]]) {
      const [x, z] = line.at(s, side * half)
      positions[k * 6 + o] = x
      positions[k * 6 + o + 1] = y
      positions[k * 6 + o + 2] = z
    }
  })
  const indices = new Uint32Array((stations.length - 1) * 6)
  for (let k = 0; k < stations.length - 1; k++) indices.set([k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 1, k * 2 + 3, k * 2 + 2], k * 6)
  return { positions, indices }
}

/** Deck and parapets from `s0` to `s1`, in lengths of a few metres, with a joint between each two. */
function deck(line: Line, s0: number, s1: number, parapets: boolean): void {
  const w = line.span.width
  const pieces = Math.max(1, Math.round((s1 - s0) / 5))
  for (let k = 0; k < pieces; k++) {
    const a = s0 + ((s1 - s0) * k) / pieces
    const b = s0 + ((s1 - s0) * (k + 1)) / pieces
    line.length('cast', a, b - 0.03, 0, w + 0.5, SLAB, 0.02)
    if (!parapets) continue
    for (const side of [-1, 1]) line.length('board', a + 0.04, b - 0.07, side * (w / 2 + 0.11), PARAPET.thick, PARAPET.tall, -PARAPET.tall, true)
  }
}

/** Where a bridge meets a bank: a block of concrete set well into the ground under the end of the deck, and a wing to either side holding the bank back. */
function abutment(line: Line, s: number, inland: number): void {
  const w = line.span.width
  const top = line.top(s) - SLAB - 0.02
  line.block('cast', s + inland * 1.6, 0, w + 1.6, 3.6, Math.min(line.ground(s, 0), line.span.level) - 2.6, top, false)
  for (const side of [-1, 1]) {
    const a = side * (w / 2 + 1.4)
    line.block('board', s + inland * 2.4, a, 0.6, 5.2, Math.min(line.ground(s + inland * 2.4, a), line.span.level) - 2.2, Math.max(top, line.ground(s + inland * 2.4, a)) + 0.35)
  }
}

/** A pier standing in the stream at `s`, from under the bed to under the deck, with a cutwater at each end and a cap. */
function pier(line: Line, s: number, to: number, rng: Random): void {
  const w = line.span.width
  const bed = Math.min(line.ground(s, 0), line.ground(s, w / 2), line.ground(s, -w / 2)) - 1.8
  line.block('cast', s, 0, w - 0.9, 1.5, bed, to - 0.35)
  line.block('board', s, 0, w - 0.3, 1.9, to - 0.35, to)
  for (const side of [-1, 1]) line.block('cast', s, side * (w / 2 - 0.1), 0.9, 1.1 + rng() * 0.1, bed, to - 1.2, false)
}

/**
 * The underside of a bay between two piers, as an arch: the deck is thickest over each pier and thins toward the
 * middle in steps, as a ring of stones does — close enough to one from the road beside it or the water under it.
 */
function arch(line: Line, s0: number, s1: number): void {
  const w = line.span.width
  const half = (s1 - s0) / 2
  const steps = 6
  for (let k = 0; k < steps; k++) {
    // How far out from the pier this step reaches, and how deep it hangs: a quarter of a circle, more or less.
    const out = (half * (k + 1)) / steps
    const inner = (half * k) / steps
    const deep = Math.min(half * 0.62, 2.6) * (1 - Math.sin((Math.PI / 2) * ((k + 0.5) / steps)))
    if (deep < 0.08) continue
    line.length('cast', s0 + inner, s0 + out, 0, w - 0.5, deep, SLAB + 0.02)
    line.length('cast', s1 - out, s1 - inner, 0, w - 0.5, deep, SLAB + 0.02)
  }
}

/** Bar ends standing out of a broken edge of concrete, bent every way. */
function bars(line: Line, s: number, way: number, rng: Random): void {
  const w = line.span.width
  const y = line.top(s) - 0.2
  for (let k = 0; k < 8; k++) {
    const a = -w / 2 + 0.4 + (k * (w - 0.8)) / 7
    const [x, z] = line.at(s + way * 0.3, a + between(rng, -0.1, 0.1))
    line.parts.plate.addRound(x, y - between(rng, 0, 0.25), z, 0.024, 0.024, between(rng, 0.5, 1), line.yaw + between(rng, -0.4, 0.4), between(rng, -0.5, 0.6) * way, 'z', 5)
  }
}

/**
 * Every crossing of water that is not a ford, and every ruin beside one: what is drawn, the sheets that are driven
 * on, and what is solid. A bridge is a deck on piers with arches between and an abutment in each bank; a causeway
 * is a low solid wall across the stream with pipes through it; a ruin is a bridge with its middle in the river.
 */
export function buildSpans(world: Pick<WorldData, 'terrain' | 'spans'>): { chunks: PropChunk[]; surfaces: RampSurface[]; solids: Solid[] } {
  const chunks = new Map<string, PropChunk>()
  const solids: Solid[] = []
  const surfaces: RampSurface[] = []
  for (const span of world.spans) {
    const cx = Math.floor(span.ax / CHUNK)
    const cz = Math.floor(span.az / CHUNK)
    let chunk = chunks.get(`${cx},${cz}`)
    if (!chunk) {
      const parts = Object.fromEntries(PROP_SKINS.map((s) => [s, new BoxSoup()])) as Record<PropSkin, BoxSoup>
      chunks.set(`${cx},${cz}`, (chunk = { x: cx * CHUNK, z: cz * CHUNK, parts }))
    }
    const rng = random(span.seed)
    const line = new Line(span, world.terrain, chunk.parts, solids)
    const w = span.width
    const inland = 6

    if (span.kind === 'causeway') {
      // A wall of concrete across the bed, the road on top of it a hand above the water, a kerb down either edge;
      // and through it, every few strides, a pipe a man could crawl through, its ends standing out of both faces.
      deck(line, -inland, line.long + inland, false)
      for (const side of [-1, 1]) {
        const pieces = Math.max(1, Math.round(line.long / 6))
        for (let k = 0; k < pieces; k++) line.length('board', (line.long * k) / pieces + 0.05, (line.long * (k + 1)) / pieces - 0.05, side * (w / 2 + 0.05), 0.4, 0.3, -0.3, true)
      }
      const bays = Math.max(2, Math.round(line.long / 9))
      for (let k = 0; k < bays; k++) {
        const s0 = (line.long * k) / bays
        const s1 = (line.long * (k + 1)) / bays
        const mid = (s0 + s1) / 2
        const bed = Math.min(line.ground(mid, 0), line.ground(s0, 0), line.ground(s1, 0)) - 1.5
        line.block('cast', mid, 0, w + 2.2, s1 - s0 + 0.02, bed, Math.min(line.top(s0), line.top(s1)) - SLAB - 0.02)
      }
      const bore = 1.5
      for (let s = SPAN.pipes; s < line.long - SPAN.pipes * 0.6; s += SPAN.pipes) {
        if (line.ground(s, 0) > span.level - 0.5) continue
        const [x, z] = line.at(s, 0)
        const y = span.level - bore * 0.32
        // The pipe, standing out of both faces; a dark disc set just inside each mouth for the hollow of it.
        chunk.parts.ribbed.addRound(x, y, z, bore, bore, w + 3.4, line.yaw + Math.PI / 2, 0, 'z', 18)
        for (const side of [-1, 1]) {
          const [mx, mz] = line.at(s, side * (w / 2 + 1.705))
          chunk.parts.hull.addRound(mx, y, mz, bore - 0.22, bore - 0.22, 0.02, line.yaw + Math.PI / 2, 0, 'z', 18)
        }
      }
      surfaces.push(sheet(line, -inland, line.long + inland))
      continue
    }

    // Piers a bay apart, the same either side of the middle.
    const bays = Math.max(2, Math.round(line.long / SPAN.bay))
    const bay = line.long / bays
    // Of a ruin, which bays are down: the middle of it, and how much depends on the ruin.
    const down = new Set<number>()
    if (span.kind === 'ruin') {
      const gone = Math.max(1, Math.min(bays - 2, Math.round(bays * between(rng, 0.3, 0.6))))
      const first = Math.max(1, Math.round((bays - gone) / 2 + between(rng, -0.6, 0.6)))
      for (let k = first; k < Math.min(bays - 1, first + gone); k++) down.add(k)
      if (down.size === 0) down.add(Math.floor(bays / 2))
    }
    for (let k = 1; k < bays; k++) {
      const s = bay * k
      const stands = !(down.has(k - 1) && down.has(k))
      // A pier with nothing left on it has lost its head as well, more or less of it.
      pier(line, s, line.top(s) - SLAB - 0.02 - (stands ? 0 : between(rng, 0.6, 2.4)), rng)
    }
    abutment(line, 0, -1)
    abutment(line, line.long, 1)
    // The deck, in runs of whatever still stands.
    let from = -inland
    for (let k = 0; k <= bays; k++) {
      if (k < bays && !down.has(k)) continue
      const to = k < bays ? bay * k : line.long + inland
      if (to - from > 0.5) {
        // A run that ends over a pier where the next bay is down reaches a little past the pier, and stops ragged.
        const end = k < bays ? to + 0.7 : to
        const start = from > -inland ? from - 0.7 : from
        deck(line, start, end, true)
        surfaces.push(sheet(line, start, end))
        if (k < bays) bars(line, end, 1, rng)
        if (from > -inland) bars(line, start, -1, rng)
      }
      from = bay * (k + 1)
    }
    for (let k = 0; k < bays; k++) {
      if (!down.has(k)) {
        arch(line, bay * k, bay * (k + 1))
        continue
      }
      // What came down lies in the river under where it was: the slab in two or three pieces, each tilted the way it
      // fell and turned a little, one end still up on what is left of a pier or both in the water.
      const pieces = 2 + Math.floor(rng() * 2)
      for (let p = 0; p < pieces; p++) {
        const s = bay * k + (bay * (p + 0.5)) / pieces
        const long = (bay / pieces) * between(rng, 0.8, 0.98)
        const bed = line.ground(s, 0)
        const [x, z] = line.at(s, between(rng, -1.2, 1.2))
        const tilt = between(rng, -0.42, 0.42)
        // Its middle stands as high as its lower end needs to rest on the bed.
        const y = Math.max(bed, span.level - between(rng, 0.9, 0.2)) + (Math.abs(Math.sin(tilt)) * long) / 2 - 0.2
        line.parts.cast.addTurned(x, y, z, w + 0.5, SLAB, long, line.yaw + between(rng, -0.22, 0.22), tilt)
        solids.push({ x, y: y - 0.3, z, sx: w, sy: 1.1, sz: long * 0.8, yaw: line.yaw })
      }
    }
  }
  return { chunks: [...chunks.values()], surfaces, solids }
}
