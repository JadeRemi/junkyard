import { random } from '../../core/rng'
import { BoxSoup } from './boxes'
import { creeper, curtain, LEAF, LeafSoup, mound, wallsOf, type Allowance } from './foliage'

/** What a part of a building is faced with. `facade` is the window wall; the rest are bare concrete. */
export type Skin = 'facade' | 'board' | 'panel' | 'ribbed' | 'cast' | 'growth' | 'hollow'
export const SKINS: Skin[] = ['facade', 'board', 'panel', 'ribbed', 'cast', 'growth', 'hollow']

/** One bay wide, one floor high: everything snaps to this so windows, fins and floors agree. */
export const MODULE = 3.2

export type Archetype = 'slab' | 'point' | 'stepped' | 'pods' | 'twin' | 'monolith' | 'wall' | 'commie' | 'gallery' | 'overhang' | 'stack'
export const ARCHETYPES: Archetype[] = ['slab', 'point', 'stepped', 'pods', 'twin', 'monolith', 'wall', 'commie', 'gallery', 'overhang', 'stack']
/** The kinds that are long along the street and want a long lot: frontage and depth they suit, metres, and the most floors they have. */
export const LONG: Partial<Record<Archetype, { front: [number, number]; depth: [number, number]; floors: [number, number] }>> = {
  wall: { front: [130, 260], depth: [19, 26], floors: [34, 62] },
  commie: { front: [70, 150], depth: [13, 16], floors: [9, 16] },
  gallery: { front: [60, 120], depth: [11, 14], floors: [6, 14] },
}

/** What has happened to a building since it was left. */
export type Fate = 'left' | 'sprawl' | 'overgrown' | 'ruined'
export const FATES: Fate[] = ['left', 'sprawl', 'overgrown', 'ruined']

export interface Lot {
  x0: number
  x1: number
  z0: number
  z1: number
  height: number
  /** +1 when the road lies toward −x of the lot, −1 when toward +x. */
  roadSide: 1 | -1
}

/** A part of a building the car could run into: its footprint and how high it stands at car height. */
export interface Footing {
  x0: number
  x1: number
  z0: number
  z1: number
  y0: number
  y1: number
}

export type Building = Record<Skin, BoxSoup> & {
  footings: Footing[]
  /** Every leaf and stem of what grows on it. */
  leaves: LeafSoup
  /** Its main blocks as they stand, for what is done to the whole building afterwards. */
  shafts: Block[]
  leafRoom: Allowance
}

interface Block {
  x0: number
  x1: number
  y0: number
  y1: number
  z0: number
  z1: number
}

interface Dress {
  /** Faces that carry windows, in the order +x, −x, +z, −z; the others are closed with concrete. */
  windows: [boolean, boolean, boolean, boolean]
  structure: Skin
  /** How far the window wall sits behind the structure. */
  recess: number
  /** Solid corner, metres; 0 for none. */
  pier: number
  /** Vertical fins on every bay line: width, and how far they stand proud of the structure. 0 width for none. */
  finWidth: number
  finProud: number
  /** A band at every n-th floor line: height and how far proud. 0 for none. */
  bandEvery: number
  bandHeight: number
  bandProud: number
}

type Random = () => number

/** Nothing above this height can be reached by a car, so nothing above it needs to be solid. */
const REACH = 14

const snap = (v: number): number => Math.round(v / MODULE) * MODULE
const between = (rng: Random, a: number, b: number): number => a + rng() * (b - a)
const pick = <T>(rng: Random, items: T[]): T => items[Math.floor(rng() * items.length)]

/** The skins a building's structure is made of: whatever of these comes down to the ground can be driven into. */
const STANDING: Skin[] = ['board', 'panel', 'ribbed', 'cast']

/**
 * Makes solid everything of a building's structure that stands on the ground and is not already inside something
 * solid: the buttresses, piers, fins and columns beside the main blocks. Drawn and not solid, a car went through them.
 */
function stand(out: Building): void {
  const inside = (x0: number, z0: number, x1: number, z1: number): boolean => out.footings.some((f) => f.y0 < 0.5 && x0 >= f.x0 - 0.05 && x1 <= f.x1 + 0.05 && z0 >= f.z0 - 0.05 && z1 <= f.z1 + 0.05)
  for (const skin of STANDING) {
    const g = out[skin].grounded
    if (!g) continue
    for (let k = 0; k < g.length; k += 6) {
      if (inside(g[k], g[k + 2], g[k + 3], g[k + 5])) continue
      out.footings.push({ x0: g[k], x1: g[k + 3], z0: g[k + 2], z1: g[k + 5], y0: Math.max(0, g[k + 1]), y1: Math.min(g[k + 4], REACH) })
    }
    out[skin].grounded = null
  }
}

function empty(): Building {
  const out: Building = { facade: new BoxSoup(), board: new BoxSoup(), panel: new BoxSoup(), ribbed: new BoxSoup(), cast: new BoxSoup(), growth: new BoxSoup(), hollow: new BoxSoup(), footings: [], leaves: new LeafSoup(), shafts: [], leafRoom: { left: LEAF.perBuilding } }
  for (const skin of STANDING) out[skin].grounded = []
  return out
}

/** A block of floors: window wall set back behind corner piers, fins and floor bands of real depth. */
function dress(out: Building, b: Block, d: Dress): void {
  const r = d.recess
  const s = out[d.structure]
  // Anything that reaches down to where a car is can be hit.
  if (b.y0 < REACH) out.footings.push({ x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1, y0: b.y0, y1: Math.min(b.y1, REACH) })
  out.facade.add(b.x0 + r, b.y0, b.z0 + r, b.x1 - r, b.y1, b.z1 - r)

  const [px, nx, pz, nz] = d.windows
  if (!px) s.add(b.x1 - r, b.y0, b.z0, b.x1, b.y1, b.z1)
  if (!nx) s.add(b.x0, b.y0, b.z0, b.x0 + r, b.y1, b.z1)
  if (!pz) s.add(b.x0, b.y0, b.z1 - r, b.x1, b.y1, b.z1)
  if (!nz) s.add(b.x0, b.y0, b.z0, b.x1, b.y1, b.z0 + r)

  const p = d.pier
  if (p > 0) {
    s.add(b.x0, b.y0, b.z0, b.x0 + p, b.y1, b.z0 + p)
    s.add(b.x1 - p, b.y0, b.z0, b.x1, b.y1, b.z0 + p)
    s.add(b.x0, b.y0, b.z1 - p, b.x0 + p, b.y1, b.z1)
    s.add(b.x1 - p, b.y0, b.z1 - p, b.x1, b.y1, b.z1)
  }

  if (d.finWidth > 0) {
    const half = d.finWidth / 2
    const f = d.finProud
    for (let z = Math.ceil((b.z0 + p + 0.1) / MODULE) * MODULE; z < b.z1 - p - 0.1; z += MODULE) {
      if (px) s.add(b.x1 - r, b.y0, z - half, b.x1 + f, b.y1, z + half)
      if (nx) s.add(b.x0 - f, b.y0, z - half, b.x0 + r, b.y1, z + half)
    }
    for (let x = Math.ceil((b.x0 + p + 0.1) / MODULE) * MODULE; x < b.x1 - p - 0.1; x += MODULE) {
      if (pz) s.add(x - half, b.y0, b.z1 - r, x + half, b.y1, b.z1 + f)
      if (nz) s.add(x - half, b.y0, b.z0 - f, x + half, b.y1, b.z0 + r)
    }
  }

  if (d.bandEvery > 0) {
    const q = d.bandProud
    const step = MODULE * d.bandEvery
    for (let y = Math.ceil((b.y0 + 0.1) / step) * step; y < b.y1 - 0.1; y += step) {
      const y0 = y - 0.25
      const y1 = y - 0.25 + d.bandHeight
      if (px) s.add(b.x1 - r, y0, b.z0 + p, b.x1 + q, y1, b.z1 - p)
      if (nx) s.add(b.x0 - q, y0, b.z0 + p, b.x0 + r, y1, b.z1 - p)
      if (pz) s.add(b.x0 + p, y0, b.z1 - r, b.x1 - p, y1, b.z1 + q)
      if (nz) s.add(b.x0 + p, y0, b.z0 - q, b.x1 - p, y1, b.z0 + r)
    }
  }

  s.add(b.x0, b.y1, b.z0, b.x1, b.y1 + 0.7, b.z1)
}

/** Floors that were never clad: columns on a grid and bare slabs. */
function frame(out: Building, b: Block, rng: Random): void {
  const s = out.cast
  const grid = MODULE * 2
  for (let y = b.y0; y < b.y1 - 0.1; y += MODULE) {
    const bite = rng() < 0.3 ? between(rng, 0.2, 0.6) : 0
    const cut = rng() < 0.5
    const x1 = cut ? b.x1 - (b.x1 - b.x0) * bite : b.x1
    const z1 = cut ? b.z1 : b.z1 - (b.z1 - b.z0) * bite
    s.add(b.x0, y + MODULE - 0.4, b.z0, x1, y + MODULE, z1)
    for (let x = b.x0 + 0.4; x <= x1 - 0.4 + 1e-3; x += grid) {
      for (let z = b.z0 + 0.4; z <= z1 - 0.4 + 1e-3; z += grid) {
        if (rng() < 0.06) continue
        s.add(x - 0.4, y, z - 0.4, x + 0.4, y + MODULE - 0.4, z + 0.4)
      }
    }
  }
}

/** What sits on a roof: a plant room, tanks, a mast. */
function roof(out: Building, b: Block, rng: Random): void {
  const s = out.cast
  const w = b.x1 - b.x0
  const d = b.z1 - b.z0
  const y = b.y1 + 0.7
  if (rng() < 0.8) {
    const pw = Math.max(MODULE, snap(w * between(rng, 0.25, 0.5)))
    const pd = Math.max(MODULE, snap(d * between(rng, 0.25, 0.5)))
    const px = b.x0 + between(rng, 0.1, 0.5) * (w - pw)
    const pz = b.z0 + between(rng, 0.1, 0.9) * (d - pd)
    const ph = between(rng, 3, 9)
    out[pick(rng, ['cast', 'ribbed', 'board'] as Skin[])].add(px, y, pz, px + pw, y + ph, pz + pd)
    if (rng() < 0.5) {
      // A mast on the plant room: a pole in three lengths, each slimmer than the one under it, with two yards across
      // it near the top. (It was one square post of concrete up to forty metres high, and from far off looked like
      // the wall's own picture pulled up into the sky.)
      const tall = 6 + ((between(rng, 12, 40) - 12) / 28) * 10
      const mx = px + pw * 0.4
      const mz = pz + pd * 0.4
      const foot = y + ph
      for (const [from, to, half] of [[0, 0.45, 0.14], [0.45, 0.8, 0.09], [0.8, 1, 0.05]]) s.add(mx - half, foot + tall * from, mz - half, mx + half, foot + tall * to, mz + half)
      s.add(mx - 1.1, foot + tall * 0.72, mz - 0.04, mx + 1.1, foot + tall * 0.72 + 0.08, mz + 0.04)
      s.add(mx - 0.04, foot + tall * 0.86, mz - 0.7, mx + 0.04, foot + tall * 0.86 + 0.08, mz + 0.7)
    }
  }
  const tanks = Math.floor(rng() * 3)
  for (let i = 0; i < tanks; i++) {
    const tx = b.x0 + between(rng, 0.1, 0.8) * w
    const tz = b.z0 + between(rng, 0.1, 0.8) * d
    const size = between(rng, 2, 3.5)
    s.add(tx, y + 1.2, tz, tx + size, y + 1.2 + size, tz + size)
    s.add(tx + 0.2, y, tz + 0.2, tx + 0.5, y + 1.2, tz + 0.5)
    s.add(tx + size - 0.5, y, tz + size - 0.5, tx + size - 0.2, y + 1.2, tz + size - 0.2)
  }
}

/** A top that has come down: what is left stands at different heights, with bare frame between. */
function brokenCrown(out: Building, b: Block, d: Dress, rng: Random): void {
  const parts = 2 + Math.floor(rng() * 2)
  const along = b.z1 - b.z0 > b.x1 - b.x0
  const length = along ? b.z1 - b.z0 : b.x1 - b.x0
  let cursor = 0
  for (let i = 0; i < parts; i++) {
    const share = i === parts - 1 ? length - cursor : snap((length / parts) * between(rng, 0.7, 1.3))
    const top = b.y0 + snap((b.y1 - b.y0) * between(rng, 0.1, 1))
    const part: Block = along ? { ...b, z0: b.z0 + cursor, z1: b.z0 + cursor + share, y1: top } : { ...b, x0: b.x0 + cursor, x1: b.x0 + cursor + share, y1: top }
    if (part.y1 - part.y0 > MODULE) dress(out, part, { ...d, pier: 0 })
    if (rng() < 0.6) frame(out, { ...part, y0: part.y1, y1: Math.min(b.y1, part.y1 + MODULE * (1 + Math.floor(rng() * 3))) }, rng)
    cursor += share
  }
}

/**
 * A hole blown or fallen through a wall: several bays wide and several floors high, dark inside,
 * the floor slabs that crossed it broken off short or sagging out of it, the bars that were in the
 * concrete hanging from its top edge, and what came out of it heaped at the foot of the wall.
 */
function breach(out: Building, b: Block, wall: Skin, rng: Random): void {
  const floors = Math.round((b.y1 - b.y0) / MODULE)
  if (floors < 7) return
  const high = 2 + Math.floor(rng() * 4)
  const wide = MODULE * (2 + Math.floor(rng() * 3))
  // On the grid of the floors, so the storeys seen inside it are the building's own.
  const y0 = Math.ceil(b.y0 / MODULE) * MODULE + MODULE * (1 + Math.floor(rng() * (floors - high - 2)))
  const y1 = y0 + high * MODULE
  // Which face, and where along it.
  const onX = rng() < 0.5
  const sign = rng() < 0.5 ? 1 : -1
  const run = onX ? b.z1 - b.z0 : b.x1 - b.x0
  if (run < wide + MODULE * 2) return
  const from = (onX ? b.z0 : b.x0) + MODULE + snap(rng() * (run - wide - MODULE * 2))
  const face = onX ? (sign > 0 ? b.x1 : b.x0) : sign > 0 ? b.z1 : b.z0
  /** A box given by where it starts along the wall, how far it comes out of the face (negative: goes in), and its heights. */
  const put = (skin: Skin, a0: number, a1: number, in0: number, out1: number, h0: number, h1: number): void => {
    const lo = Math.min(face + sign * in0, face + sign * out1)
    const hi = Math.max(face + sign * in0, face + sign * out1)
    if (onX) out[skin].add(lo, h0, a0, hi, h1, a1)
    else out[skin].add(a0, h0, lo, a1, h1, hi)
  }
  // The dark of the inside, standing a hair proud of the wall so it covers what was there; ragged at its sides.
  put('hollow', from, from + wide, -1.4, 0.09, y0, y1)
  for (let f = 0; f < high; f++) {
    const more = MODULE * (rng() < 0.5 ? 0.5 : 0)
    if (rng() < 0.6) put('hollow', from - more - MODULE * 0.5, from, -1.4, 0.09, y0 + f * MODULE, y0 + (f + 1) * MODULE - (rng() < 0.5 ? 0.9 : 0))
    if (rng() < 0.6) put('hollow', from + wide, from + wide + more + MODULE * 0.5, -1.4, 0.09, y0 + f * MODULE + (rng() < 0.5 ? 0.9 : 0), y0 + (f + 1) * MODULE)
    // The slab at this floor: broken off short of the face, or left sticking out of it.
    const stub = rng()
    if (stub < 0.75) put('cast', from + rng() * wide * 0.3, from + wide - rng() * wide * 0.3, -1.4, stub < 0.35 ? 0.25 + rng() * 1.1 : 0.12, y0 + f * MODULE - 0.24, y0 + f * MODULE)
  }
  // The wall did not break along a ruler: pieces of it still stand into the hole from every side.
  const tooth = (a: number, h: number, alongWall: boolean): void => {
    const w = alongWall ? between(rng, 0.5, 1.9) : between(rng, 0.25, 0.9)
    const t = alongWall ? between(rng, 0.2, 0.7) : between(rng, 0.5, 1.6)
    put(wall, a - w / 2, a + w / 2, -0.3, 0.1, h - t / 2, h + t / 2)
  }
  for (let k = 0; k < 5 + wide / MODULE * 2; k++) {
    tooth(from + rng() * wide, y0 + between(rng, 0, 0.25), true)
    tooth(from + rng() * wide, y1 - between(rng, 0, 0.25), true)
  }
  for (let k = 0; k < high * 2; k++) {
    tooth(from + between(rng, -0.1, 0.3), y0 + rng() * (y1 - y0), false)
    tooth(from + wide - between(rng, -0.1, 0.3), y0 + rng() * (y1 - y0), false)
  }
  // Bars hanging from the top edge.
  for (let k = 0; k < 4 + Math.floor(rng() * 5); k++) {
    const a = from + rng() * wide
    put('ribbed', a, a + 0.05, 0.1, 0.16, y1 - between(rng, 0.6, 2.8), y1)
  }
  // What fell, at the foot — only where the wall comes down to the ground.
  if (b.y0 < 0.5) {
    for (let k = 0; k < 7 + Math.floor(rng() * 7); k++) {
      const a = from - MODULE + rng() * (wide + MODULE * 2)
      const size = between(rng, 0.4, 1.7)
      const far = between(rng, 0.2, 4.5)
      put('cast', a, a + size, far, far + size * between(rng, 0.6, 1.2), 0, size * between(rng, 0.3, 0.7))
    }
  }
}

/** Finishes a shaft: most get a roof, some an unfinished frame, some a broken crown. */
function shaft(out: Building, b: Block, d: Dress, rng: Random, ruin: number): void {
  const fate = rng()
  const floors = Math.round((b.y1 - b.y0) / MODULE)
  let kept = b
  if (fate < ruin * 0.5 && floors > 14) {
    const lost = MODULE * Math.round(floors * between(rng, 0.12, 0.3))
    kept = { ...b, y1: b.y1 - lost }
    dress(out, kept, d)
    brokenCrown(out, { ...b, y0: b.y1 - lost }, d, rng)
  } else if (fate < ruin * 0.5 + 0.14 && floors > 14) {
    const bare = MODULE * Math.round(floors * between(rng, 0.1, 0.22))
    kept = { ...b, y1: b.y1 - bare }
    dress(out, kept, d)
    frame(out, { ...b, y0: b.y1 - bare + 0.7 }, rng)
  } else {
    dress(out, b, d)
    roof(out, b, rng)
  }
  out.shafts.push(kept)
  // Now and then a wall has been opened, in whatever of it still stands.
  if (rng() < ruin * 0.5) breach(out, kept, d.structure, rng)
}

function podium(out: Building, lot: Lot, rng: Random): number {
  const height = MODULE * (2 + Math.floor(rng() * 3))
  const skin = pick(rng, ['board', 'cast', 'panel'] as Skin[])
  const front = lot.roadSide === 1 ? lot.x0 : lot.x1
  const inset = lot.roadSide * MODULE
  // Ground floor open on the road side: a row of square columns carrying the block above.
  const x0 = Math.min(front + inset, lot.roadSide === 1 ? lot.x1 : lot.x0)
  const x1 = Math.max(front + inset, lot.roadSide === 1 ? lot.x1 : lot.x0)
  out[skin].add(x0, 0, lot.z0, x1, MODULE * 1.5, lot.z1)
  out.footings.push({ x0, x1, z0: lot.z0, z1: lot.z1, y0: 0, y1: MODULE * 1.5 })
  for (let z = lot.z0 + 0.6; z <= lot.z1 - 0.6 + 1e-3; z += MODULE * 2) {
    out.cast.add(Math.min(front, front + inset * 0.3), 0, z - 0.6, Math.max(front, front + inset * 0.3), MODULE * 1.5, z + 0.6)
  }
  out[skin].add(lot.x0, MODULE * 1.5, lot.z0, lot.x1, height, lot.z1)
  out.cast.add(lot.x0 - 0.3, height, lot.z0 - 0.3, lot.x1 + 0.3, height + 0.9, lot.z1 + 0.3)
  return height + 0.9
}

const ALL: Dress['windows'] = [true, true, true, true]

function slab(out: Building, lot: Lot, rng: Random, ruin: number): void {
  const base = rng() < 0.6 ? podium(out, lot, rng) : 0
  const depth = MODULE * (4 + Math.floor(rng() * 3))
  const front = lot.roadSide === 1 ? lot.x0 + MODULE : lot.x1 - MODULE - depth
  const b: Block = { x0: front, x1: front + depth, y0: base, y1: lot.height, z0: lot.z0 + MODULE * 2, z1: lot.z1 }
  const d: Dress = { windows: [true, true, false, false], structure: 'board', recess: 0.7, pier: 0, finWidth: 0.3, finProud: 0, bandEvery: 1, bandHeight: 1, bandProud: 0.3 }
  shaft(out, b, d, rng, ruin)
  // Stairs and lifts in a blind tower at the end, taller than the block it serves.
  out.ribbed.add(b.x0 + MODULE, 0, lot.z0, b.x1 - MODULE, lot.height + MODULE * 3, lot.z0 + MODULE * 2.5)
  out.footings.push({ x0: b.x0 + MODULE, x1: b.x1 - MODULE, z0: lot.z0, z1: lot.z0 + MODULE * 2.5, y0: 0, y1: REACH })
  out.cast.add(b.x0 + MODULE - 0.3, lot.height + MODULE * 3, lot.z0 - 0.3, b.x1 - MODULE + 0.3, lot.height + MODULE * 3 + 0.8, lot.z0 + MODULE * 2.5 + 0.3)
}

function point(out: Building, lot: Lot, rng: Random, ruin: number): void {
  const base = rng() < 0.5 ? podium(out, lot, rng) : 0
  const side = Math.max(MODULE * 6, snap(Math.min(lot.x1 - lot.x0, lot.z1 - lot.z0) * between(rng, 0.7, 0.95)))
  const x0 = snap(lot.roadSide === 1 ? lot.x0 + MODULE : lot.x1 - MODULE - side)
  const z0 = snap(lot.z0 + (lot.z1 - lot.z0 - side) / 2)
  const headFloors = rng() < 0.55 ? 3 + Math.floor(rng() * 4) : 0
  const top = lot.height - headFloors * MODULE
  const d: Dress = { windows: ALL, structure: pick(rng, ['panel', 'board'] as Skin[]), recess: 0.8, pier: MODULE * 1.5, finWidth: 0.5, finProud: 0.35, bandEvery: 4, bandHeight: 1.6, bandProud: 0.45 }
  const b: Block = { x0, x1: x0 + side, y0: base, y1: top, z0, z1: z0 + side }
  if (headFloors === 0) {
    shaft(out, b, d, rng, ruin)
    return
  }
  dress(out, b, d)
  // A head wider than the shaft that carries it.
  const over = MODULE
  const head: Block = { x0: b.x0 - over, x1: b.x1 + over, y0: top + 0.7, y1: lot.height, z0: b.z0 - over, z1: b.z1 + over }
  out.cast.add(head.x0, top, head.z0, head.x1, top + 0.7, head.z1)
  dress(out, head, { ...d, structure: 'ribbed', pier: MODULE * 2, finWidth: 0, bandEvery: 0 })
  roof(out, head, rng)
}

function stepped(out: Building, lot: Lot, rng: Random, ruin: number): void {
  const steps = 4 + Math.floor(rng() * 3)
  const run = MODULE * 2
  const rise = snap(lot.height / steps)
  const d: Dress = { windows: ALL, structure: 'board', recess: 0.6, pier: 0, finWidth: 0.35, finProud: 0, bandEvery: 1, bandHeight: 1.1, bandProud: 0.5 }
  for (let i = 0; i < steps; i++) {
    const back = i * run
    const b: Block = {
      x0: lot.roadSide === 1 ? lot.x0 + back : lot.x0,
      x1: lot.roadSide === 1 ? lot.x1 : lot.x1 - back,
      y0: i * rise,
      y1: (i + 1) * rise,
      z0: lot.z0,
      z1: lot.z1,
    }
    if (b.x1 - b.x0 < MODULE * 3) break
    if (i === steps - 1) shaft(out, b, d, rng, ruin)
    else dress(out, b, d)
    // The terrace's planter wall along its open edge.
    const edge = lot.roadSide === 1 ? b.x0 : b.x1 - 0.6
    out.cast.add(edge, b.y1 + 0.7, b.z0, edge + 0.6, b.y1 + 1.9, b.z1)
  }
}

function pods(out: Building, lot: Lot, rng: Random): void {
  const core = MODULE * 4
  const cx = snap((lot.x0 + lot.x1) / 2 - core / 2)
  const cz = snap((lot.z0 + lot.z1) / 2 - core / 2)
  out.ribbed.add(cx, 0, cz, cx + core, lot.height + MODULE * 2, cz + core)
  out.footings.push({ x0: cx, x1: cx + core, z0: cz, z1: cz + core, y0: 0, y1: REACH })
  out.cast.add(cx - 0.4, lot.height + MODULE * 2, cz - 0.4, cx + core + 0.4, lot.height + MODULE * 2 + 0.9, cz + core + 0.4)
  const d: Dress = { windows: ALL, structure: 'panel', recess: 0.5, pier: 0, finWidth: 0, finProud: 0, bandEvery: 1, bandHeight: 1.2, bandProud: 0.25 }
  const reachX = Math.max(MODULE * 2, snap((lot.x1 - lot.x0 - core) / 2))
  const reachZ = Math.max(MODULE * 2, snap((lot.z1 - lot.z0 - core) / 2))
  let y = MODULE * (3 + Math.floor(rng() * 3))
  while (y < lot.height - MODULE * 4) {
    const floors = 3 + Math.floor(rng() * 4)
    const h = floors * MODULE
    const top = Math.min(lot.height, y + h)
    const side = Math.floor(rng() * 4)
    const lean = rng() < 0.5
    const b: Block = {
      x0: side === 1 || lean ? cx - reachX * between(rng, 0.5, 1) : cx,
      x1: side === 0 || lean ? cx + core + reachX * between(rng, 0.5, 1) : cx + core,
      y0: y,
      y1: top,
      z0: side === 3 || !lean ? cz - reachZ * between(rng, 0.5, 1) : cz,
      z1: side === 2 || !lean ? cz + core + reachZ * between(rng, 0.5, 1) : cz + core,
    }
    b.x0 = snap(b.x0)
    b.x1 = snap(b.x1)
    b.z0 = snap(b.z0)
    b.z1 = snap(b.z1)
    out.cast.add(b.x0, y - 0.8, b.z0, b.x1, y, b.z1)
    dress(out, b, d)
    y = top + MODULE * (1 + Math.floor(rng() * 4))
  }
}

function twin(out: Building, lot: Lot, rng: Random, ruin: number): void {
  const depth = MODULE * 4
  const gap = Math.max(MODULE * 3, snap(lot.x1 - lot.x0 - depth * 2 - MODULE))
  const d: Dress = { windows: [true, true, false, false], structure: 'panel', recess: 0.7, pier: 0, finWidth: 0.4, finProud: 0.2, bandEvery: 2, bandHeight: 1.3, bandProud: 0.3 }
  const a: Block = { x0: snap(lot.x0), x1: snap(lot.x0) + depth, y0: 0, y1: lot.height, z0: lot.z0, z1: lot.z1 }
  const b: Block = { x0: a.x1 + gap, x1: a.x1 + gap + depth, y0: 0, y1: snap(lot.height * between(rng, 0.7, 1)), z0: lot.z0, z1: lot.z1 }
  shaft(out, a, d, rng, ruin)
  shaft(out, b, d, rng, ruin)
  // Enclosed bridges tie the two slabs together every few floors.
  const lower = Math.min(a.y1, b.y1)
  for (let y = MODULE * (6 + Math.floor(rng() * 4)); y < lower - MODULE * 4; y += MODULE * (7 + Math.floor(rng() * 6))) {
    const z = snap(between(rng, lot.z0 + MODULE, lot.z1 - MODULE * 3))
    out.cast.add(a.x1 - 0.2, y - 0.6, z, b.x0 + 0.2, y, z + MODULE * 2)
    out.facade.add(a.x1 - 0.2, y, z + 0.3, b.x0 + 0.2, y + MODULE, z + MODULE * 2 - 0.3)
    out.cast.add(a.x1 - 0.2, y + MODULE, z, b.x0 + 0.2, y + MODULE + 0.6, z + MODULE * 2)
  }
}

function monolith(out: Building, lot: Lot, rng: Random, ruin: number): void {
  const b: Block = { x0: lot.x0, x1: lot.x1, y0: 0, y1: lot.height, z0: lot.z0, z1: lot.z1 }
  const d: Dress = { windows: ALL, structure: pick(rng, ['cast', 'panel'] as Skin[]), recess: 1.1, pier: MODULE * 2, finWidth: 2.3, finProud: 0, bandEvery: 9 + Math.floor(rng() * 6), bandHeight: 4.2, bandProud: 0.5 }
  shaft(out, b, d, rng, ruin)
}


/** Informal building on a formal one: shacks on the roof, rooms hung out of the wall, lean-tos at its foot. */
function sprawl(out: Building, b: Block, rng: Random): void {
  const w = b.x1 - b.x0
  const d = b.z1 - b.z0
  const top = b.y1 + 0.7
  const shacks = 4 + Math.floor((w * d) / 90 + rng() * 6)
  for (let i = 0; i < Math.min(shacks, 60); i++) {
    const sx = between(rng, 2.2, 5)
    const sz = between(rng, 2.2, 6)
    const x = b.x0 + rng() * Math.max(0.1, w - sx)
    const z = b.z0 + rng() * Math.max(0.1, d - sz)
    const storeys = 1 + Math.floor(rng() * rng() * 3)
    for (let k = 0; k < storeys; k++) out[pick(rng, ['ribbed', 'board', 'panel'] as Skin[])].add(x + k * 0.3, top + k * 2.5, z + k * 0.2, x + sx - k * 0.2, top + k * 2.5 + 2.4, z + sz - k * 0.3)
    out.ribbed.add(x - 0.25, top + storeys * 2.5 - 0.1, z - 0.25, x + sx + 0.25, top + storeys * 2.5 + 0.06, z + sz + 0.25)
  }
  // Rooms cantilevered out of the faces, more of them lower down.
  const hung = Math.min(90, Math.floor(((w + d) * (b.y1 - b.y0)) / 260))
  for (let i = 0; i < hung; i++) {
    const y = b.y0 + MODULE * Math.floor(1 + rng() * rng() * ((b.y1 - b.y0) / MODULE - 2))
    const out1 = between(rng, 0.9, 1.9)
    const wide = between(rng, 2, 4.2)
    const skin = pick(rng, ['ribbed', 'board'] as Skin[])
    const face = Math.floor(rng() * 4)
    if (face === 0) out[skin].add(b.x1, y, b.z0 + rng() * (d - wide), b.x1 + out1, y + 2.5, b.z0 + rng() * (d - wide) + wide)
    else if (face === 1) out[skin].add(b.x0 - out1, y, b.z0 + rng() * (d - wide), b.x0, y + 2.5, b.z0 + rng() * (d - wide) + wide)
    else if (face === 2) out[skin].add(b.x0 + rng() * (w - wide), y, b.z1, b.x0 + rng() * (w - wide) + wide, y + 2.5, b.z1 + out1)
    else out[skin].add(b.x0 + rng() * (w - wide), y, b.z0 - out1, b.x0 + rng() * (w - wide) + wide, y + 2.5, b.z0)
  }
  // Lean-tos against the street side.
  for (let z = b.z0 + 1; z < b.z1 - 4; z += between(rng, 4, 9)) {
    if (rng() < 0.45) continue
    const deep = between(rng, 2, 3.6)
    const tall = between(rng, 2.3, 3)
    const long = between(rng, 2.6, 4.4)
    out.ribbed.add(b.x0 - deep, b.y0, z, b.x0, b.y0 + tall, z + long)
    if (b.y0 < REACH) out.footings.push({ x0: b.x0 - deep, x1: b.x0, z0: z, z1: z + long, y0: b.y0, y1: b.y0 + tall })
  }
}

/** A stream of its own for the leaves of one block, so that making them changes nothing else that is drawn by chance. */
const leafStream = (b: Block, salt: number): Random => random((Math.floor(b.x0 * 7919 + b.z0 * 104729 + b.y1 * 31 + b.y0 * 17) + salt) >>> 0)

/** Creepers up a block's walls, each on a line of its grid; `share` is how many of those lines have one. */
function climb(out: Building, b: Block, rng: Random, share: number, tallest: number): void {
  for (const w of wallsOf(b.x0, b.z0, b.x1, b.z1)) {
    for (let s = MODULE; s < w.wide - 0.1; s += MODULE) {
      if (rng() >= share) continue
      creeper(out.leaves, rng, w, s, b.y0, Math.min(b.y1 - b.y0, between(rng, 5, tallest)), MODULE, out.leafRoom)
    }
  }
}

/**
 * Twenty years of nobody: growth matting the roof, hanging down the faces from every ledge, banked up at the foot.
 * The mass of it is plain boxes; over them, as far up as leaves can be told apart, every leaf is there.
 */
function overgrow(out: Building, b: Block, rng: Random): void {
  const g = out.growth
  const leaf = leafStream(b, 1)
  const walls = wallsOf(b.x0, b.z0, b.x1, b.z1)
  const w = b.x1 - b.x0
  const d = b.z1 - b.z0
  const top = b.y1 + 0.7
  const banks: number[][] = []
  // Banked against the walls at the ground. Made after the rest, leaved before it: what is at eye height comes first.
  const bank = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void => {
    g.add(x0, y0, z0, x1, y1, z1)
    if (x1 - x0 > 1e-4 && z1 - z0 > 1e-4) banks.push([x0, y0, z0, x1, y1, z1])
  }
  const mats: number[][] = []
  for (let i = 0; i < 3 + Math.floor((w * d) / 120); i++) {
    const sx = between(rng, 3, Math.max(4, w * 0.6))
    const sz = between(rng, 3, Math.max(4, d * 0.6))
    const x = b.x0 + rng() * Math.max(0.1, w - sx)
    const z = b.z0 + rng() * Math.max(0.1, d - sz)
    const y1 = top + between(rng, 0.3, 1.4)
    g.add(x, top - 0.05, z, x + sx, y1, z + sz)
    mats.push([x, top - 0.05, z, x + sx, y1, z + sz])
  }
  // Curtains: from the roof edge and from part-way down, each a few bays wide and of its own length.
  const hung: Array<{ face: number; from: number; to: number; top: number; bottom: number; proud: number }> = []
  const curtains = Math.min(70, Math.floor((w + d) / 3.5))
  for (let i = 0; i < curtains; i++) {
    const from = rng() < 0.6 ? top : b.y0 + (b.y1 - b.y0) * between(rng, 0.25, 0.9)
    const drop = Math.min(from - b.y0, between(rng, 4, 14) + rng() * rng() * 60)
    const wide = between(rng, 1.4, 6)
    // Proud of the bands and fins of the wall it hangs on: nothing of the wall shows through it.
    const proud = between(rng, 0.5, 0.85)
    const face = Math.floor(rng() * 4)
    const span = face < 2 ? d : w
    const a = rng() * (span - wide)
    const e = rng() * (span - wide) + wide
    if (e - a <= 1e-4 || drop <= 1e-4) continue
    // Not one slab: strands side by side, each hanging to its own length and standing out its own distance, so the
    // curtain ends in a ragged edge and has a surface with depth in it.
    let s0 = a
    while (s0 < e - 1e-4) {
      const s1 = Math.min(e, s0 + between(leaf, 0.5, 1.5))
      const fall = drop * between(leaf, 0.55, 1)
      const out2 = proud * between(leaf, 0.7, 1)
      if (face === 0) g.add(b.x1, from - fall, b.z0 + s0, b.x1 + out2, from + 0.2, b.z0 + s1)
      else if (face === 1) g.add(b.x0 - out2, from - fall, b.z0 + s0, b.x0, from + 0.2, b.z0 + s1)
      else if (face === 2) g.add(b.x0 + s0, from - fall, b.z1, b.x0 + s1, from + 0.2, b.z1 + out2)
      else g.add(b.x0 + s0, from - fall, b.z0 - out2, b.x0 + s1, from + 0.2, b.z0)
      hung.push({ face, from: s0, to: s1, top: from + 0.2, bottom: from - fall, proud: out2 })
      s0 = s1
    }
  }
  for (let i = 0; i < Math.floor((w + d) / 9); i++) {
    const wide = between(rng, 3, 8)
    const deep = between(rng, 1.2, 3.5)
    const tall = between(rng, 0.8, 3.2)
    if (rng() < 0.5) {
      const a = rng() * (d - wide)
      const e = rng() * (d - wide) + wide
      bank(b.x0 - deep, b.y0, b.z0 + a, b.x0 + 0.2, b.y0 + tall, b.z0 + e)
    } else {
      const a = rng() * (w - wide)
      const e = rng() * (w - wide) + wide
      bank(b.x0 + a, b.y0, b.z1 - 0.2, b.x0 + e, b.y0 + tall, b.z1 + deep)
    }
  }
  for (const [x0, y0, z0, x1, y1, z1] of banks) mound(out.leaves, leaf, x0, y0, z0, x1, y1, z1, out.leafRoom)
  // The lowest curtains first: those are the ones looked at from the street. Creepers have a share kept for them.
  hung.sort((p, q) => p.bottom - q.bottom)
  const kept = Math.min(out.leafRoom.left, LEAF.perBuilding * 0.3)
  out.leafRoom.left -= kept
  for (const h of hung) curtain(out.leaves, leaf, walls[h.face], h.from, h.to, h.top, h.bottom, h.proud, out.leafRoom)
  out.leafRoom.left += kept
  climb(out, b, leaf, 0.45, 34)
  for (const [x0, y0, z0, x1, y1, z1] of mats) mound(out.leaves, leaf, x0, y0, z0, x1, y1, z1, out.leafRoom)
}

/** Applies what became of a building to one of its main blocks. */
function befall(out: Building, b: Block, fate: Fate, rng: Random): void {
  if (fate === 'sprawl') sprawl(out, b, rng)
  else if (fate === 'overgrown') overgrow(out, b, rng)
}

/**
 * The wall: one housing block as long as a street and forty storeys or more, a balcony slab at
 * every floor from end to end, air-conditioners and pipes all over its face, stair cores standing
 * out of its back, on a podium, and kinked once or twice along its length.
 */
function wall(out: Building, lot: Lot, rng: Random, ruin: number, fate: Fate): void {
  const parts = lot.z1 - lot.z0 > 150 ? 3 : 2
  const depth = Math.min(lot.x1 - lot.x0 - MODULE, MODULE * (5 + Math.floor(rng() * 2)))
  const each = snap((lot.z1 - lot.z0) / parts)
  const d: Dress = { windows: ALL, structure: 'panel', recess: 0.5, pier: 0, finWidth: 0.3, finProud: 0.15, bandEvery: 1, bandHeight: 1.05, bandProud: 1.1 }
  for (let k = 0; k < parts; k++) {
    const shift = snap((k % 2) * between(rng, 0, lot.x1 - lot.x0 - depth))
    const b: Block = { x0: lot.x0 + shift, x1: lot.x0 + shift + depth, y0: MODULE * 2, y1: snap(lot.height * between(rng, 0.82, 1)), z0: lot.z0 + k * each, z1: lot.z0 + (k + 1) * each }
    // Podium: two blank storeys of shops and plant, wider than what stands on it.
    out.cast.add(b.x0 - 1.6, 0, b.z0, b.x1 + 1.6, b.y0, b.z1)
    out.footings.push({ x0: b.x0 - 1.6, x1: b.x1 + 1.6, z0: b.z0, z1: b.z1, y0: 0, y1: b.y0 })
    shaft(out, b, d, rng, fate === 'ruined' ? Math.max(ruin, 0.8) : ruin * 0.4)
    // Stair and lift cores up the back, standing proud and a little above the roof.
    for (let z = b.z0 + MODULE * 3; z < b.z1 - MODULE * 3; z += MODULE * (7 + Math.floor(rng() * 4))) out.cast.add(b.x1, 0, z, b.x1 + 2.6, b.y1 + 3, z + MODULE * 1.5)
    // The face: an air-conditioner under one window in three, and drain pipes down the bay lines.
    const floors = Math.round((b.y1 - b.y0) / MODULE)
    let units = 0
    for (let f = 0; f < floors && units < 170; f++) {
      for (let z = b.z0 + MODULE * 0.5; z < b.z1 - 1 && units < 170; z += MODULE) {
        if (rng() > 0.3) continue
        out.ribbed.add(b.x0 - 1.75, b.y0 + f * MODULE + 0.9, z, b.x0 - 1.1, b.y0 + f * MODULE + 1.6, z + 0.9)
        units++
      }
    }
    for (let z = b.z0 + MODULE * 2; z < b.z1; z += MODULE * 4) out.ribbed.add(b.x0 - 1.28, b.y0, z, b.x0 - 1.1, b.y1, z + 0.18)
    befall(out, b, fate, rng)
  }
}

/**
 * The panel block: a long slab of nine to sixteen storeys put together from precast panels, the
 * joints between them drawn as bands and fins, loggias let into its street face in pairs of bays,
 * blind stair towers standing out between them, a canopy over every door.
 */
function commie(out: Building, lot: Lot, rng: Random, ruin: number, fate: Fate): void {
  const depth = Math.min(lot.x1 - lot.x0, MODULE * 4)
  const b: Block = { x0: lot.x0 + MODULE, x1: lot.x0 + MODULE + depth, y0: 0, y1: lot.height, z0: lot.z0, z1: lot.z1 }
  const d: Dress = { windows: [true, true, false, false], structure: 'panel', recess: 0.35, pier: 0, finWidth: 0.22, finProud: 0.06, bandEvery: 1, bandHeight: 0.5, bandProud: 0.08 }
  shaft(out, b, d, rng, fate === 'ruined' ? Math.max(ruin, 0.9) : ruin * 0.3)
  const section = MODULE * 6
  for (let z = b.z0; z < b.z1 - section + 0.1; z += section) {
    // A stair tower at the head of each section, blind but for a slot, with its own little roof house.
    out.panel.add(b.x0 - 1.3, 0, z, b.x0, b.y1 + 2.6, z + MODULE)
    out.facade.add(b.x0 - 1.36, MODULE, z + MODULE * 0.35, b.x0 - 1.3, b.y1 - MODULE, z + MODULE * 0.65)
    out.cast.add(b.x0 - 3.4, 2.7, z - 0.4, b.x0 - 1.3, 2.95, z + MODULE + 0.4)
    out.footings.push({ x0: b.x0 - 1.3, x1: b.x0, z0: z, z1: z + MODULE, y0: 0, y1: REACH })
    // Loggias: two bays either side of the middle of the section, a slab and a solid front at every floor, divided by walls.
    for (const start of [MODULE * 1.5, MODULE * 3.5]) {
      const z0 = z + start
      for (let y = MODULE; y < b.y1 - 0.5; y += MODULE) {
        out.panel.add(b.x0 - 1.25, y - 0.14, z0, b.x0, y, z0 + MODULE * 1.5)
        out.panel.add(b.x0 - 1.25, y, z0, b.x0 - 1.13, y + 1.05, z0 + MODULE * 1.5)
      }
      out.panel.add(b.x0 - 1.25, MODULE, z0 - 0.1, b.x0, b.y1, z0 + 0.06)
      out.panel.add(b.x0 - 1.25, MODULE, z0 + MODULE * 1.5 - 0.06, b.x0, b.y1, z0 + MODULE * 1.5 + 0.1)
    }
  }
  befall(out, b, fate, rng)
}

/**
 * The gallery house: every flat is reached from an open gallery that runs the length of the block
 * at each floor on the street side — a slab, a parapet, a line of posts — with the stairs in towers
 * of their own at the ends, joined to the galleries by short bridges.
 */
function gallery(out: Building, lot: Lot, rng: Random, ruin: number, fate: Fate): void {
  const depth = Math.min(lot.x1 - lot.x0 - MODULE * 2, MODULE * 3)
  const b: Block = { x0: lot.x0 + MODULE * 2, x1: lot.x0 + MODULE * 2 + depth, y0: 0, y1: lot.height, z0: lot.z0 + MODULE * 2, z1: lot.z1 - MODULE * 2 }
  const d: Dress = { windows: [true, true, false, false], structure: pick(rng, ['board', 'cast'] as Skin[]), recess: 0.4, pier: 0.6, finWidth: 0, finProud: 0, bandEvery: 0, bandHeight: 0, bandProud: 0 }
  shaft(out, b, d, rng, fate === 'ruined' ? Math.max(ruin, 0.9) : ruin * 0.3)
  const reach = 1.9
  for (let y = MODULE; y < b.y1 - 0.5; y += MODULE) {
    out.cast.add(b.x0 - reach, y - 0.22, b.z0, b.x0, y, b.z1)
    out.cast.add(b.x0 - reach, y, b.z0, b.x0 - reach + 0.14, y + 1.05, b.z1)
  }
  for (let z = b.z0 + 0.2; z <= b.z1 - 0.2; z += MODULE * 2) {
    out.cast.add(b.x0 - reach, 0, z - 0.17, b.x0 - reach + 0.34, b.y1, z + 0.17)
    out.footings.push({ x0: b.x0 - reach, x1: b.x0 - reach + 0.34, z0: z - 0.17, z1: z + 0.17, y0: 0, y1: REACH })
  }
  // A stair tower at each end, open-sided, a landing and a bridge to the gallery at every floor.
  for (const [z0, z1, bridge] of [[lot.z0, lot.z0 + MODULE * 1.2, lot.z0 + MODULE * 1.2], [lot.z1 - MODULE * 1.2, lot.z1, b.z1]] as Array<[number, number, number]>) {
    for (const x of [b.x0 - reach, b.x0 - reach + MODULE]) for (const z of [z0, z1 - 0.4]) out.cast.add(x, 0, z, x + 0.4, b.y1 + 3, z + 0.4)
    out.cast.add(b.x0 - reach, b.y1 + 2.6, z0, b.x0 - reach + MODULE + 0.4, b.y1 + 3, z1)
    out.footings.push({ x0: b.x0 - reach, x1: b.x0 - reach + MODULE + 0.4, z0, z1, y0: 0, y1: REACH })
    for (let y = MODULE; y < b.y1 - 0.5; y += MODULE) {
      out.cast.add(b.x0 - reach, y - 0.2, z0, b.x0 - reach + MODULE + 0.4, y, z1)
      out.cast.add(b.x0 - reach, y - 0.2, Math.min(bridge, z0), b.x0 - reach + 1.4, y, Math.max(bridge, z1) + (bridge > z0 ? 0 : MODULE * 0.8))
      // Half-landing between floors.
      out.cast.add(b.x0 - reach + MODULE * 0.5, y - MODULE / 2 - 0.2, z0 + 0.4, b.x0 - reach + MODULE + 0.4, y - MODULE / 2, z1 - 0.4)
    }
  }
  befall(out, b, fate, rng)
}

/**
 * The overhanging tower: a slim shaft that carries two or three volumes far bigger than itself,
 * each pushed out to one side over nothing, on a deep transfer slab with brackets under it.
 */
function overhang(out: Building, lot: Lot, rng: Random, ruin: number, fate: Fate): void {
  const w = lot.x1 - lot.x0
  const dz = lot.z1 - lot.z0
  const core = snap(Math.max(MODULE * 3, Math.min(w, dz) * 0.36))
  const cx = snap(lot.x0 + (w - core) / 2)
  const cz = snap(lot.z0 + (dz - core) / 2)
  const shaftBlock: Block = { x0: cx, x1: cx + core, y0: 0, y1: lot.height, z0: cz, z1: cz + core }
  const d: Dress = { windows: ALL, structure: 'cast', recess: 0.8, pier: MODULE, finWidth: 0.5, finProud: 0.25, bandEvery: 4, bandHeight: 1.4, bandProud: 0.3 }
  shaft(out, shaftBlock, d, rng, fate === 'ruined' ? Math.max(ruin, 0.8) : ruin * 0.5)
  const volumes = 2 + Math.floor(rng() * 2)
  const floors = Math.round(lot.height / MODULE)
  for (let k = 0; k < volumes; k++) {
    const tall = MODULE * (4 + Math.floor(rng() * 5))
    const y0 = snap(MODULE * (6 + ((floors - 14) * (k + 0.3 + rng() * 0.4)) / volumes))
    if (y0 + tall > lot.height - MODULE * 2) continue
    // Out to one side, as far as the lot allows, and wider than the shaft the other way as well.
    const side = Math.floor(rng() * 4)
    const out1 = snap(Math.min(side < 2 ? (w - core) / 2 : (dz - core) / 2, between(rng, 6, 14)))
    const grow = MODULE * (1 + Math.floor(rng() * 2))
    const v: Block = {
      x0: side === 1 ? cx - out1 : cx - (side > 1 ? grow : 0),
      x1: side === 0 ? cx + core + out1 : cx + core + (side > 1 ? grow : 0),
      y0,
      y1: y0 + tall,
      z0: side === 3 ? cz - out1 : cz - (side < 2 ? grow : 0),
      z1: side === 2 ? cz + core + out1 : cz + core + (side < 2 ? grow : 0),
    }
    out.cast.add(v.x0, v.y0 - 1.8, v.z0, v.x1, v.y0, v.z1)
    dress(out, v, { windows: ALL, structure: pick(rng, ['ribbed', 'panel'] as Skin[]), recess: 0.5, pier: 0, finWidth: 0.35, finProud: 0.5, bandEvery: 2, bandHeight: 0.9, bandProud: 0.4 })
    // Brackets: stepped corbels under the far edge, back toward the shaft.
    for (let step = 0; step < 3; step++) {
      const drop = 1.8 + (step + 1) * 1.6
      const back = (step + 1) * (out1 / 4)
      if (side === 0) out.cast.add(cx + core, v.y0 - drop, cz + 0.6, v.x1 - back, v.y0 - drop + 1.6, cz + core - 0.6)
      else if (side === 1) out.cast.add(v.x0 + back, v.y0 - drop, cz + 0.6, cx, v.y0 - drop + 1.6, cz + core - 0.6)
      else if (side === 2) out.cast.add(cx + 0.6, v.y0 - drop, cz + core, cx + core - 0.6, v.y0 - drop + 1.6, v.z1 - back)
      else out.cast.add(cx + 0.6, v.y0 - drop, v.z0 + back, cx + core - 0.6, v.y0 - drop + 1.6, cz)
    }
    befall(out, v, fate, rng)
  }
  befall(out, shaftBlock, fate, rng)
}

/**
 * The stacked block: big volumes set one on another, each slid off the one below, with a storey or
 * two of bare columns between them open to the wind, and one volume split in two with a bridge
 * across the gap.
 */
function stack(out: Building, lot: Lot, rng: Random, ruin: number, fate: Fate): void {
  const w = lot.x1 - lot.x0
  const dz = lot.z1 - lot.z0
  let y = 0
  let k = 0
  while (y < lot.height - MODULE * 5) {
    const tall = MODULE * (5 + Math.floor(rng() * 7))
    const sx = snap(w * between(rng, 0.55, 0.85))
    const sz = snap(dz * between(rng, 0.6, 0.95))
    const x0 = snap(lot.x0 + rng() * (w - sx))
    const z0 = snap(lot.z0 + rng() * (dz - sz))
    const top = Math.min(lot.height, y + tall)
    const d: Dress = { windows: ALL, structure: pick(rng, ['ribbed', 'panel', 'cast'] as Skin[]), recess: 0.6, pier: k % 2 === 0 ? MODULE : 0, finWidth: k % 2 === 0 ? 0 : 0.5, finProud: 0.45, bandEvery: k % 2 === 0 ? 3 : 0, bandHeight: 1.6, bandProud: 0.5 }
    const whole: Block = { x0, x1: x0 + sx, y0: y, y1: top, z0, z1: z0 + sz }
    if (k > 0 && rng() < 0.4 && sz > MODULE * 8) {
      // Split: two halves with a gap between, bridged at the top.
      const gap = MODULE * 2
      const mid = snap(z0 + sz / 2)
      dress(out, { ...whole, z1: mid - gap / 2 }, d)
      dress(out, { ...whole, z0: mid + gap / 2 }, d)
      out.cast.add(x0 + 1, top - MODULE * 1.5, mid - gap / 2, x0 + sx - 1, top + 0.7, mid + gap / 2)
    } else if (top >= lot.height - 0.1) {
      shaft(out, whole, d, rng, fate === 'ruined' ? Math.max(ruin, 0.9) : ruin * 0.5)
    } else dress(out, whole, d)
    befall(out, whole, fate, rng)
    y = top + 0.7
    // The open storeys between: a slab over a forest of columns.
    const open = MODULE * (1 + Math.floor(rng() * 2))
    if (y + open < lot.height - MODULE * 5) {
      const inset = MODULE
      for (let cx = x0 + inset; cx <= x0 + sx - inset; cx += MODULE * 2) for (let cz = z0 + inset; cz <= z0 + sz - inset; cz += MODULE * 2) out.cast.add(cx - 0.5, y, cz - 0.5, cx + 0.5, y + open, cz + 0.5)
      out.cast.add(x0 + inset * 0.5, y + open, z0 + inset * 0.5, x0 + sx - inset * 0.5, y + open + 0.9, z0 + sz - inset * 0.5)
      y += open + 0.9
    }
    k++
  }
}

/**
 * The plainest building that is still a building and not a box: a window wall set back behind its
 * structure, a slab edge standing out at every second floor, solid corners, and what belongs on a
 * roof. A few dozen boxes — cheap enough for every street front that is not built in full.
 */
export function plain(lot: Lot, structure: Skin, rng: Random, ruin: number): Building {
  const out = empty()
  const b: Block = { x0: snap(lot.x0), x1: snap(lot.x1), y0: 0, y1: snap(lot.height), z0: snap(lot.z0), z1: snap(lot.z1) }
  // What makes it a building and not a box is drawn by chance from a stream of its own, so the street is laid out the same.
  const fine = leafStream(b, 7)
  const fins = fine() < 0.65
  const d: Dress = { windows: ALL, structure, recess: 0.6, pier: MODULE * 0.5, finWidth: fins ? 0.34 : 0, finProud: fins ? between(fine, 0.15, 0.45) : 0, bandEvery: 2, bandHeight: 0.85, bandProud: 0.3 }
  // The floors a driver looks at have a slab edge at every one of them: each window bay is a recess in a grid of
  // concrete. Higher up, where that is a few pixels, every second floor.
  const low = MODULE * 10
  if (b.y1 - low > MODULE * 3) {
    dress(out, { ...b, y1: low }, { ...d, bandEvery: 1 })
    shaft(out, { ...b, y0: low }, d, rng, ruin)
  } else shaft(out, b, { ...d, bandEvery: 1 }, rng, ruin)
  furnish(out, b, fine)
  stand(out)
  return out
}

/**
 * What people hung on a block of flats and what it was given at the street: a canopy on columns along
 * its front, balconies — a strip to a floor, or one to a flat here and there — with their parapets,
 * air-conditioners under the windows, pipes down its ends. The street is toward −x.
 */
function furnish(out: Building, b: Block, rng: Random): void {
  const d = b.z1 - b.z0
  const w = b.x1 - b.x0
  const floors = Math.round((b.y1 - b.y0) / MODULE)
  if (rng() < 0.7 && d > MODULE * 3) {
    const y = MODULE * 1.12
    out.cast.add(b.x0 - 1.9, y, b.z0 + 0.4, b.x0, y + 0.3, b.z1 - 0.4)
    for (let z = b.z0 + MODULE; z < b.z1 - 0.6; z += MODULE * 2) {
      out.cast.add(b.x0 - 1.75, b.y0, z - 0.2, b.x0 - 1.35, y, z + 0.2)
      out.footings.push({ x0: b.x0 - 1.75, x1: b.x0 - 1.35, z0: z - 0.2, z1: z + 0.2, y0: b.y0, y1: y })
    }
  }
  const top = Math.min(floors - 1, 16)
  const style = rng()
  const rail = pick(rng, ['panel', 'ribbed', 'cast'] as Skin[])
  const deep = between(rng, 1.1, 1.6)
  if (style < 0.4) {
    for (let f = 2; f <= top; f++) {
      const y = f * MODULE
      for (const side of [-1, 1]) {
        const x = side < 0 ? b.x0 : b.x1
        out.cast.add(Math.min(x, x + side * deep), y - 0.16, b.z0 + 1.6, Math.max(x, x + side * deep), y, b.z1 - 1.6)
        out[rail].add(Math.min(x + side * (deep - 0.1), x + side * deep), y, b.z0 + 1.6, Math.max(x + side * (deep - 0.1), x + side * deep), y + 1.05, b.z1 - 1.6)
      }
    }
  } else if (style < 0.78) {
    const bays = Math.floor(d / MODULE)
    const count = Math.min(44, Math.round(bays * top * between(rng, 0.2, 0.45)))
    for (let n = 0; n < count; n++) {
      const z = b.z0 + MODULE * Math.floor(rng() * bays)
      const y = MODULE * (2 + Math.floor(rng() * Math.max(1, top - 1)))
      const side = rng() < 0.7 ? -1 : 1
      const x = side < 0 ? b.x0 : b.x1
      out.cast.add(Math.min(x, x + side * deep), y - 0.16, z + 0.3, Math.max(x, x + side * deep), y, z + MODULE - 0.3)
      out[rail].add(Math.min(x + side * (deep - 0.1), x + side * deep), y, z + 0.3, Math.max(x + side * (deep - 0.1), x + side * deep), y + 1.05, z + MODULE - 0.3)
    }
  }
  // An air-conditioner under a window here and there, on any face, no higher than anyone would carry one.
  const units = 6 + Math.floor(rng() * 14)
  for (let n = 0; n < units; n++) {
    const y = MODULE * (1 + Math.floor(rng() * Math.max(1, Math.min(floors - 1, 12)))) + 0.25
    const face = Math.floor(rng() * 4)
    const along = MODULE * (Math.floor(rng() * Math.floor((face < 2 ? d : w) / MODULE)) + 0.5) + between(rng, -0.5, 0.5)
    if (face === 0) out.ribbed.add(b.x1, y, b.z0 + along - 0.45, b.x1 + 0.45, y + 0.55, b.z0 + along + 0.45)
    else if (face === 1) out.ribbed.add(b.x0 - 0.45, y, b.z0 + along - 0.45, b.x0, y + 0.55, b.z0 + along + 0.45)
    else if (face === 2) out.ribbed.add(b.x0 + along - 0.45, y, b.z1, b.x0 + along + 0.45, y + 0.55, b.z1 + 0.45)
    else out.ribbed.add(b.x0 + along - 0.45, y, b.z0 - 0.45, b.x0 + along + 0.45, y + 0.55, b.z0)
  }
  // A drain down each end.
  const tall = Math.min(b.y1, 48)
  out.ribbed.add(b.x0 + MODULE * 0.5, b.y0, b.z0 - 0.2, b.x0 + MODULE * 0.5 + 0.16, tall, b.z0)
  out.ribbed.add(b.x1 - MODULE * 0.5 - 0.16, b.y0, b.z1, b.x1 - MODULE * 0.5, tall, b.z1 + 0.2)
}

/**
 * One building on its lot, as boxes sorted by what they are faced with.
 * `ruin` 0..1 is how likely the top is to be unfinished or fallen; `fate` is what else became of it.
 */
export function building(lot: Lot, archetype: Archetype, rng: Random, ruin: number, fate: Fate = 'left'): Building {
  const out = empty()
  const snapped: Lot = { ...lot, x0: snap(lot.x0), x1: snap(lot.x1), z0: snap(lot.z0), z1: snap(lot.z1), height: snap(lot.height) }
  if (archetype === 'slab') slab(out, snapped, rng, ruin)
  else if (archetype === 'point') point(out, snapped, rng, ruin)
  else if (archetype === 'stepped') stepped(out, snapped, rng, ruin)
  else if (archetype === 'pods') pods(out, snapped, rng)
  else if (archetype === 'twin') twin(out, snapped, rng, ruin)
  else if (archetype === 'wall') wall(out, snapped, rng, ruin, fate)
  else if (archetype === 'commie') commie(out, snapped, rng, ruin, fate)
  else if (archetype === 'gallery') gallery(out, snapped, rng, ruin, fate)
  else if (archetype === 'overhang') overhang(out, snapped, rng, ruin, fate)
  else if (archetype === 'stack') stack(out, snapped, rng, ruin, fate)
  else monolith(out, snapped, rng, ruin)
  // The kinds that have no fate of their own built into them still go green when that is their fate; and on any
  // building left standing a creeper has found its way up here and there, more of them where it is coming down.
  const befallen = archetype === 'wall' || archetype === 'commie' || archetype === 'gallery' || archetype === 'overhang' || archetype === 'stack'
  for (const b of out.shafts) {
    if (fate === 'overgrown') {
      if (!befallen) overgrow(out, b, leafStream(b, 2))
    } else climb(out, b, leafStream(b, 3), fate === 'ruined' ? 0.1 : 0.035, 22)
  }
  stand(out)
  return out
}
