import { BoxSoup } from './boxes'

/** What a part of a building is faced with. `facade` is the window wall; the rest are bare concrete. */
export type Skin = 'facade' | 'board' | 'panel' | 'ribbed' | 'cast'
export const SKINS: Skin[] = ['facade', 'board', 'panel', 'ribbed', 'cast']

/** One bay wide, one floor high: everything snaps to this so windows, fins and floors agree. */
export const MODULE = 3.2

export type Archetype = 'slab' | 'point' | 'stepped' | 'pods' | 'twin' | 'monolith'
export const ARCHETYPES: Archetype[] = ['slab', 'point', 'stepped', 'pods', 'twin', 'monolith']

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

export type Building = Record<Skin, BoxSoup> & { footings: Footing[] }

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

function empty(): Building {
  return { facade: new BoxSoup(), board: new BoxSoup(), panel: new BoxSoup(), ribbed: new BoxSoup(), cast: new BoxSoup(), footings: [] }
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
    if (rng() < 0.5) s.add(px + pw * 0.4, y + ph, pz + pd * 0.4, px + pw * 0.4 + 0.5, y + ph + between(rng, 12, 40), pz + pd * 0.4 + 0.5)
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

/** Finishes a shaft: most get a roof, some an unfinished frame, some a broken crown. */
function shaft(out: Building, b: Block, d: Dress, rng: Random, ruin: number): void {
  const fate = rng()
  const floors = Math.round((b.y1 - b.y0) / MODULE)
  if (fate < ruin * 0.5 && floors > 14) {
    const lost = MODULE * Math.round(floors * between(rng, 0.12, 0.3))
    dress(out, { ...b, y1: b.y1 - lost }, d)
    brokenCrown(out, { ...b, y0: b.y1 - lost }, d, rng)
  } else if (fate < ruin * 0.5 + 0.14 && floors > 14) {
    const bare = MODULE * Math.round(floors * between(rng, 0.1, 0.22))
    dress(out, { ...b, y1: b.y1 - bare }, d)
    frame(out, { ...b, y0: b.y1 - bare + 0.7 }, rng)
  } else {
    dress(out, b, d)
    roof(out, b, rng)
  }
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

/**
 * One building on its lot, as boxes sorted by what they are faced with.
 * `ruin` 0..1 is how likely the top is to be unfinished or fallen.
 */
export function building(lot: Lot, archetype: Archetype, rng: Random, ruin: number): Building {
  const out = empty()
  const snapped: Lot = { ...lot, x0: snap(lot.x0), x1: snap(lot.x1), z0: snap(lot.z0), z1: snap(lot.z1), height: snap(lot.height) }
  if (archetype === 'slab') slab(out, snapped, rng, ruin)
  else if (archetype === 'point') point(out, snapped, rng, ruin)
  else if (archetype === 'stepped') stepped(out, snapped, rng, ruin)
  else if (archetype === 'pods') pods(out, snapped, rng)
  else if (archetype === 'twin') twin(out, snapped, rng, ruin)
  else monolith(out, snapped, rng, ruin)
  return out
}
