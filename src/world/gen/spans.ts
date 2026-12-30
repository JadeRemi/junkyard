import { stream } from '../../core/rng'
import { groundAt } from './scatter'
import type { Terrain, Track } from './types'
import { WATER, waterAt } from './water'

/**
 * How an old road gets over water, besides driving through it: `arch` — a bridge of short arches on piers standing
 * in the stream; `causeway` — a low solid crossing barely above the water, with a row of pipes through it to let the
 * river by; `ruin` — a bridge that is down, its piers and broken ends beside the ford the road now uses.
 */
export type SpanKind = 'arch' | 'causeway' | 'ruin'

/** Crossings of water, in numbers. */
export const SPAN = {
  /** The longest that is bridged, metres; the most one bank may stand above the other. */
  longest: 210,
  uneven: 3.5,
  /** Road width on a bridge and on a causeway; how far a bridge's deck stands above the water at its middle, and a causeway's. */
  width: 7.2,
  clear: 3.4,
  low: 0.55,
  /** Metres between piers, and between a causeway's pipes. */
  bay: 16,
  pipes: 4.2,
  /** How far to one side of a ford its fallen bridge stands. */
  aside: 26,
  /** Share of crossings that are arches, and that are causeways; the rest are fords, each with a ruin beside it where there is room. */
  arches: 0.34,
  causeways: 0.3,
}

export interface Span {
  kind: SpanKind
  /** Its two ends, on dry ground, at the height of the ground there. */
  ax: number
  ay: number
  az: number
  bx: number
  by: number
  bz: number
  /** The water's surface under it. */
  level: number
  width: number
  seed: number
}

/** The height of a span's road, `t` of the way from one end to the other: bank to bank, humped over the water as its kind needs. */
export function spanHeight(span: Span, t: number): number {
  const straight = span.ay + (span.by - span.ay) * t
  const need = span.level + (span.kind === 'causeway' ? SPAN.low : SPAN.clear)
  // Never lower than the line between its ends; lifted toward what the middle needs, by a curve that is flat at both ends.
  const hump = Math.sin(Math.PI * Math.min(1, Math.max(0, t))) ** 2
  return straight + Math.max(0, need - Math.min(span.ay, span.by)) * hump
}

/**
 * Finds every place an old road goes through water and decides how it crosses. Where it is to be a bridge or a
 * causeway the road is cut at both banks — the crossing itself is the structure's — and what is left of the road is
 * given back in pieces; a ford is left as it is, with a ruin set down beside it. The same for the same world.
 */
export function crossWater(seed: number, terrain: Terrain, tracks: Track[]): { tracks: Track[]; spans: Span[] } {
  if (!terrain.water) return { tracks, spans: [] }
  const out: Track[] = []
  const spans: Span[] = []
  const wet = (x: number, z: number): boolean => waterAt(terrain, x, z) > WATER.dry && waterAt(terrain, x, z) > groundAt(terrain, x, z) + 0.05
  tracks.forEach((track, index) => {
    const rng = stream(seed, 'spans', index)
    // Its stretches under water, each with the last dry station before it and the first after.
    const cuts: Array<[number, number]> = []
    for (let i = 0; i < track.count; i++) {
      if (!wet(track.x[i], track.z[i])) continue
      let to = i
      while (to + 1 < track.count && (wet(track.x[to + 1], track.z[to + 1]) || (to + 2 < track.count && wet(track.x[to + 2], track.z[to + 2])))) to++
      const a = i - 3
      const b = to + 3
      i = to
      const draw = rng()
      const side = rng() < 0.5 ? 1 : -1
      const seeded = Math.floor(rng() * 1e9)
      if (a < 2 || b > track.count - 3) continue
      const level = waterAt(terrain, track.x[Math.floor((a + b) / 2)], track.z[Math.floor((a + b) / 2)])
      const ends = { ax: track.x[a], ay: groundAt(terrain, track.x[a], track.z[a]), az: track.z[a], bx: track.x[b], by: groundAt(terrain, track.x[b], track.z[b]), bz: track.z[b] }
      const long = Math.hypot(ends.bx - ends.ax, ends.bz - ends.az)
      const fit = long <= SPAN.longest && long > 30 && Math.abs(ends.ay - ends.by) < SPAN.uneven && ends.ay > level + 0.3 && ends.by > level + 0.3
      if (fit && draw < SPAN.arches + SPAN.causeways) {
        spans.push({ kind: draw < SPAN.arches ? 'arch' : 'causeway', ...ends, level, width: SPAN.width, seed: seeded })
        cuts.push([a, b])
        continue
      }
      // A ford, and beside it — upstream or down — what is left of the bridge that was there before.
      if (!fit) continue
      const nx = (-(ends.bz - ends.az) / long) * side * SPAN.aside
      const nz = ((ends.bx - ends.ax) / long) * side * SPAN.aside
      const ruin = { ax: ends.ax + nx, az: ends.az + nz, bx: ends.bx + nx, bz: ends.bz + nz }
      if (wet(ruin.ax, ruin.az) || wet(ruin.bx, ruin.bz) || !wet((ruin.ax + ruin.bx) / 2, (ruin.az + ruin.bz) / 2)) continue
      const ray = groundAt(terrain, ruin.ax, ruin.az)
      const rby = groundAt(terrain, ruin.bx, ruin.bz)
      if (Math.abs(ray - rby) > SPAN.uneven || ray < level + 0.3 || rby < level + 0.3) continue
      spans.push({ kind: 'ruin', ax: ruin.ax, ay: ray, az: ruin.az, bx: ruin.bx, by: rby, bz: ruin.bz, level, width: SPAN.width, seed: seeded })
    }
    if (cuts.length === 0) {
      out.push(track)
      return
    }
    // The road in pieces: up to each crossing's near bank, and on from its far one.
    let from = 0
    let piece = track.piece ?? 0
    const part = (start: number, end: number, last: boolean): void => {
      if (end - start < 4) return
      const shelf = track.shelf?.slice(start, end)
      out.push({ ...track, count: end - start, x: track.x.slice(start, end), y: track.y.slice(start, end), z: track.z.slice(start, end), piece: piece++, last, shelf: shelf?.includes(1) ? shelf : undefined })
    }
    for (const [a, b] of cuts) {
      part(from, a + 1, false)
      from = b
    }
    part(from, track.count, track.last !== false)
  })
  return { tracks: out, spans }
}
