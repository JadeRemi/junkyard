import { random, stream } from '../../core/rng'
import { sampleGrid } from '../gen/terrain'
import type { Track, WorldData } from '../gen/types'
import { LEAF, LeafSoup } from './foliage'
import { BoxSoup } from './boxes'
import { districtAt, DISTRICTS, drawBuilding } from '../gen/districts'
import { ARCHETYPES, building, LONG, MODULE, plain, SKINS, type Fate, type Skin } from './building'
import type { LooseProp } from './loose'
import { buildMega, MEGA, planMega, type Mega } from './mega'

const CHUNK = 384
/** Numbers a building takes in the footprint list. */
export const LOT = 6
const CELL = 4
/** Most buildings built in full; past that a street's buildings are plain masses. */
const DETAILED = 700
/** Most street fronts given the plain building — floors, window wall, roof — before the rest fall back to a mass. */
const PLAINER = 5200
/** A street that comes off a highway has nothing built on it this far, metres: that is its ramp. */
const RAMP_CLEAR = 78
/** The pavement either side of a street: how wide, and how far its top stands above the ground. */
const PAVEMENT = { width: 3.4, rise: 0.11 }
/** Streets, counted from the first laid, that get lamp posts. */
const POSTED = 160

export interface CityChunk {
  x: number
  z: number
  parts: Record<Skin, BoxSoup>
  /** The same buildings as one plain box each, for when the chunk is too far off for anything else to show. */
  far: BoxSoup
  /** The plainest buildings of the chunk, as the banded blocks they are from far off. */
  back: Record<Skin, BoxSoup>
  /** Those same buildings, `BACK` numbers each, for building any of them in full when the eye is near: see `backBuilding`. */
  backLots: number[]
  /** Every leaf of what grows on its buildings, a square of the city at a time, each with its middle. */
  leaves: Map<string, { x: number; z: number; soup: LeafSoup }>
}

/** Numbers kept for each of a chunk's plainest buildings: x, the height of its floor, z, its turn, depth, front, height, and which wall it has. */
export const BACK = 8

/**
 * One of a chunk's plainest buildings built in full, where it stands: the same block the banded mass stands for,
 * with its floors, fins, canopy, balconies and the rest. The same building every time it is asked for. Built only
 * for the part of the city the eye is in — there are too many of them to hold all at once.
 */
export function backBuilding(lots: ArrayLike<number>, k: number, into: Record<Skin, BoxSoup>): void {
  const [cx, base, cz, yaw, depth, front, tall, wall] = [lots[k], lots[k + 1], lots[k + 2], lots[k + 3], lots[k + 4], lots[k + 5], lots[k + 6], lots[k + 7]]
  const made = plain({ x0: -depth / 2, x1: depth / 2, z0: -front / 2, z1: front / 2, height: tall, roadSide: 1 }, wall === 0 ? 'cast' : 'panel', random(Math.floor(cx * 31 + cz * 17) >>> 0), 0)
  for (const skin of SKINS) into[skin].takeTurned(made[skin], yaw, cx, base, cz)
}

/** A box something can run into: centre, half extents, turned about the vertical. */
export interface CitySolid {
  x: number
  y: number
  z: number
  hx: number
  hy: number
  hz: number
  yaw: number
}

const emptyParts = (): Record<Skin, BoxSoup> => ({ facade: new BoxSoup(), board: new BoxSoup(), panel: new BoxSoup(), ribbed: new BoxSoup(), cast: new BoxSoup(), growth: new BoxSoup(), hollow: new BoxSoup() })

/**
 * The city as buildings standing along its streets, each facing the street it is on, with deeper
 * blocks filled by plainer masses turned every which way. Nothing stands on a road, a street, or
 * another building. Gathered into chunks so what is out of sight costs nothing to draw.
 */
/** Where two streets cross: the place, the height of the road there, and each street's way and width. */
export interface StreetCrossing {
  x: number
  y: number
  z: number
  ax: number
  az: number
  aWidth: number
  bx: number
  bz: number
  bWidth: number
}

/** A footbridge over a highway: which, where, the height of its walkway and of the road under it, and how far its piers stand from the road's middle. */
export interface Footbridge {
  road: number
  station: number
  x: number
  z: number
  top: number
  under: number
  reach: number
}

/** Most megastructures a city has. */
export const MEGAS = 3

/** A footbridge's walkway is this far above the road it crosses, this thick and this wide, metres; and how much of the city must be round the place for there to be one. */
export const FOOTBRIDGE = { clear: 6.4, thick: 0.5, wide: 3.2, city: 0.18 }

export type City = { chunks: CityChunk[]; solids: CitySolid[]; loose: LooseProp[]; lots: number[]; crossings: StreetCrossing[]; bridges: Footbridge[]; megas: Mega[]; green: number[] }

/** The whole city at once. */
export function buildCity(world: WorldData): City {
  const steps = cityInSteps(world)
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}

/** The city built a street at a time, saying after each how far along it is, so whoever asks can do something else between. */
export function* cityInSteps(world: WorldData): Generator<number, City> {
  const solids: CitySolid[] = []
  /** One footprint a building: centre x and z, half depth, half frontage, turn, height of its top — `LOT` numbers each. */
  const lots: number[] = []
  const loose: LooseProp[] = []
  const half = world.size / 2
  const cells = Math.ceil(world.size / CELL)
  const taken = new Uint8Array(cells * cells)
  const disc = (x: number, z: number, radius: number): void => {
    const r = Math.ceil(radius / CELL)
    const gx = Math.floor((x + half) / CELL)
    const gz = Math.floor((z + half) / CELL)
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const cx = gx + dx
        const cz = gz + dz
        if (cx < 0 || cz < 0 || cx >= cells || cz >= cells) continue
        if (Math.hypot((cx + 0.5) * CELL - half - x, (cz + 0.5) * CELL - half - z) < radius + CELL * 0.7) taken[cz * cells + cx] = 1
      }
    }
  }
  for (const road of world.roads) for (let i = 0; i < road.count; i += 2) disc(road.x[i], road.z[i], road.width / 2 + 14)
  for (const lane of [...world.streets, ...world.tracks]) for (let i = 0; i < lane.count; i++) disc(lane.x[i], lane.z[i], lane.width / 2 - 1)

  /** A turned rectangle: is any of it taken; and take it. `ux, uz` is the unit vector of its depth axis. */
  const rect = (cx: number, cz: number, ux: number, uz: number, depth: number, front: number, mark: boolean): boolean => {
    const nd = Math.max(2, Math.ceil(depth / 3.2))
    const nf = Math.max(2, Math.ceil(front / 3.2))
    for (let a = 0; a <= nd; a++) {
      for (let b = 0; b <= nf; b++) {
        const d = (a / nd - 0.5) * depth
        const f = (b / nf - 0.5) * front
        const x = cx + ux * d - uz * f
        const z = cz + uz * d + ux * f
        const gx = Math.floor((x + half) / CELL)
        const gz = Math.floor((z + half) / CELL)
        if (gx < 0 || gz < 0 || gx >= cells || gz >= cells) return true
        if (mark) taken[gz * cells + gx] = 1
        else if (taken[gz * cells + gx]) return true
      }
    }
    return false
  }

  const chunks = new Map<string, CityChunk>()
  /** Buildings gone green, six numbers each: x, the height of its foot, z, its turn, half its depth and half its front. */
  const green: number[] = []
  const chunkAt = (x: number, z: number): CityChunk => {
    const cx = Math.floor(x / CHUNK)
    const cz = Math.floor(z / CHUNK)
    const key = `${cx},${cz}`
    if (!chunks.has(key)) chunks.set(key, { x: (cx + 0.5) * CHUNK, z: (cz + 0.5) * CHUNK, parts: emptyParts(), far: new BoxSoup(), leaves: new Map(), back: emptyParts(), backLots: [] })
    return chunks.get(key)!
  }
  /** The lowest and the highest the ground is under a rectangle: at its corners, the middles of its sides and its own middle. */
  const lie = (cx: number, cz: number, ux: number, uz: number, depth: number, front: number): { low: number; high: number } => {
    let low = Infinity
    let high = -Infinity
    for (const d of [-0.5, 0, 0.5]) {
      for (const f of [-0.5, 0, 0.5]) {
        const y = sampleGrid(world.terrain, world.terrain.height, cx + ux * d * depth - uz * f * front, cz + uz * d * depth + ux * f * front)
        low = Math.min(low, y)
        high = Math.max(high, y)
      }
    }
    return { low, high }
  }
  /**
   * A paved apron from the pavement's back edge to the far side of a lot: level, its top at the highest the ground
   * is under it, its sides going down past the lowest. Says how high its top is — what stands on the lot stands on
   * that, a whole storey showing at its foot, nothing of it in the ground.
   */
  const apron = (cx: number, cz: number, ux: number, uz: number, depth: number, front: number, back: number): number => {
    const reach = back - PAVEMENT.width + 0.4
    const ax = cx - (ux * reach) / 2
    const az = cz - (uz * reach) / 2
    const { low, high } = lie(ax, az, ux, uz, depth + reach, front + 3)
    const top = high + PAVEMENT.rise
    chunkAt(cx, cz).parts.cast.addTurned(ax, (top + low - 1.2) / 2, az, depth + reach, top - low + 1.2, front + 3, Math.atan2(-uz, ux))
    return top
  }
  /** A building with no apron under it stands on a plinth of its own: a course of concrete from under the ground to its floor. */
  const plinth = (cx: number, cz: number, ux: number, uz: number, depth: number, front: number): number => {
    const { low, high } = lie(cx, cz, ux, uz, depth, front)
    const top = high + 0.35
    chunkAt(cx, cz).parts.cast.addTurned(cx, (top + low - 1.2) / 2, cz, depth + 0.7, top - low + 1.2, front + 0.7, Math.atan2(-uz, ux))
    return top
  }
  /** To a whole number of bays or storeys: a wall that is not ends its windows part-way through one. */
  const whole = (metres: number): number => Math.max(MODULE, Math.round(metres / MODULE) * MODULE)
  /**
   * The plainest building there is, for where there are too many to build each in full: still a whole number of bays
   * each way and of storeys up, so its windows end where a window ends; a ring of concrete standing out at every
   * third floor, solid corners, and a parapet round the roof — a block with floors, not a box with a picture on it.
   */
  const mass = (cx: number, cz: number, ux: number, uz: number, deep: number, wide: number, height: number, skin: Skin, floor?: number): void => {
    const depth = whole(deep)
    const front = whole(wide)
    const base = floor ?? plinth(cx, cz, ux, uz, depth, front)
    const tall = whole(height)
    const yaw = Math.atan2(-uz, ux)
    const chunk = chunkAt(cx, cz)
    chunk.back[skin].addTurned(cx, base + tall / 2, cz, depth, tall, front, yaw)
    chunk.backLots.push(cx, base, cz, yaw, depth, front, tall, skin === 'facade' ? 0 : 1)
    for (let y = MODULE * 3; y < tall - 0.1; y += MODULE * 3) chunk.back.cast.addTurned(cx, base + y, cz, depth + 0.5, 0.7, front + 0.5, yaw)
    const c = Math.cos(yaw)
    const sn = Math.sin(yaw)
    for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const px = (lx * (depth - MODULE * 0.5 + 0.3)) / 2
      const pz = (lz * (front - MODULE * 0.5 + 0.3)) / 2
      chunk.back.cast.addTurned(cx + px * c + pz * sn, base + tall / 2, cz - px * sn + pz * c, MODULE * 0.5, tall, MODULE * 0.5, yaw)
    }
    chunk.back.cast.addTurned(cx, base + tall + 0.45, cz, depth + 0.4, 0.9, front + 0.4, yaw)
    chunk.far.addTurned(cx, base + tall / 2, cz, depth, tall, front, yaw)
    lots.push(cx, cz, depth / 2, front / 2, yaw, base + tall)
    solids.push({ x: cx, y: base + 8, z: cz, hx: depth / 2, hy: 8, hz: front / 2, yaw })
  }

  // Megastructures first: the largest things in the city, one to a district that suits one, standing on legs over
  // whatever is there. Their ground is taken before any lot is laid, so the rest of the district is built round them.
  const NEAR = 16
  const nearCells = Math.ceil(world.size / NEAR)
  const byRoad = new Uint8Array(nearCells * nearCells)
  for (const road of world.roads) {
    for (let i = 0; i < road.count; i += 2) {
      const reach = Math.ceil((MEGA.clearOfRoads + road.width / 2) / NEAR)
      const gx = Math.floor((road.x[i] + half) / NEAR)
      const gz = Math.floor((road.z[i] + half) / NEAR)
      for (let dz = -reach; dz <= reach; dz++) for (let dx = -reach; dx <= reach; dx++) if (gx + dx >= 0 && gz + dz >= 0 && gx + dx < nearCells && gz + dz < nearCells) byRoad[(gz + dz) * nearCells + gx + dx] = 1
    }
  }
  const megas: Mega[] = []
  world.districts.forEach((district, k) => {
    if (district.kind === 'works' || megas.length >= MEGAS) return
    const mega = planMega(world.seed, district, k, {
      ground: (x, z) => sampleGrid(world.terrain, world.terrain.height, x, z),
      byRoad: (x, z) => {
        const gx = Math.floor((x + half) / NEAR)
        const gz = Math.floor((z + half) / NEAR)
        return gx < 0 || gz < 0 || gx >= nearCells || gz >= nearCells || byRoad[gz * nearCells + gx] === 1
      },
      built: (x, z) => sampleGrid(world.terrain, world.terrain.city, x, z) > 0.3,
    })
    if (!mega) return
    // Its legs are placed while only roads and streets hold the ground; then all of its own ground is taken.
    buildMega(mega, world.seed, k, {
      box: (skin, x, y, z, long, tall, deep, yaw) => chunkAt(x, z).parts[skin].addTurned(x, y, z, long, tall, deep, yaw),
      far: (x, y, z, long, tall, deep, yaw) => chunkAt(x, z).far.addTurned(x, y, z, long, tall, deep, yaw),
      solid: (x, y, z, long, tall, deep, yaw) => solids.push({ x, y, z, hx: long / 2, hy: tall / 2, hz: deep / 2, yaw }),
      lot: (x, z, halfLong, halfDeep, yaw, top) => lots.push(x, z, halfLong, halfDeep, yaw, top),
      free: (x, z) => {
        const gx = Math.floor((x + half) / CELL)
        const gz = Math.floor((z + half) / CELL)
        return gx >= 1 && gz >= 1 && gx < cells - 1 && gz < cells - 1 && !taken[gz * cells + gx] && !taken[gz * cells + gx + 1] && !taken[gz * cells + gx - 1] && !taken[(gz + 1) * cells + gx] && !taken[(gz - 1) * cells + gx]
      },
      ground: (x, z) => sampleGrid(world.terrain, world.terrain.height, x, z),
    })
    for (const bay of mega.bays) rect(bay.x, bay.z, bay.ax, bay.az, bay.length + 8, bay.depth + 14, true)
    for (const ramp of mega.ramps) {
      const dx = ramp.x1 - ramp.x0
      const dz = ramp.z1 - ramp.z0
      const length = Math.hypot(dx, dz) || 1
      rect((ramp.x0 + ramp.x1) / 2, (ramp.z0 + ramp.z1) / 2, dx / length, dz / length, length + 16, ramp.wide + 8, true)
    }
    megas.push(mega)
  })

  // Which ends of which streets climb to a highway.
  const ramped = new Set<string>()
  for (const exit of world.exits) if (exit.kind === 'street') ramped.add(`${exit.lane}:${exit.end}`)

  let detailed = 0
  let plainer = 0
  const along = (street: Track, s: number): { x: number; z: number; tx: number; tz: number } => {
    const i = Math.min(street.count - 2, Math.max(0, Math.floor(s / street.spacing)))
    const t = s / street.spacing - i
    const tx = street.x[i + 1] - street.x[i]
    const tz = street.z[i + 1] - street.z[i]
    const len = Math.hypot(tx, tz) || 1
    return { x: street.x[i] + tx * t, z: street.z[i] + tz * t, tx: tx / len, tz: tz / len }
  }
  for (const [index, street] of world.streets.entries()) {
    const length = (street.count - 1) * street.spacing
    const from = ramped.has(`${index}:0`) ? RAMP_CLEAR : 10
    const to = length - (ramped.has(`${index}:1`) ? RAMP_CLEAR : 10)
    for (const side of [-1, 1]) {
      const rng = stream(world.seed, 'frontage', index, side)
      let s = from + rng() * 14
      while (s < to) {
        // What stands here is chosen first: the long kinds — the wall, the panel block, the gallery house — take a long lot.
        // What a district is decides what is built in it: drawn from that district's own kinds, for the place the lot would start at.
        const here = along(street, s)
        const district = districtAt(world.districts, here.x, here.z)
        const drawn = district ? drawBuilding(district.kind, rng) : { build: ARCHETYPES[Math.floor(rng() * ARCHETYPES.length)], fate: 'left' as Fate }
        const kind = drawn.build
        const long = LONG[kind]
        const front = long ? long.front[0] + rng() * (long.front[1] - long.front[0]) : 30 + rng() * 44
        const depth = long ? long.depth[0] + rng() * (long.depth[1] - long.depth[0]) + 6.4 : 30 + rng() * 38
        const back = 7 + rng() * 5
        if (s + front > to) {
          // No room for a long one: try the next spot with whatever is drawn there.
          if (long) {
            s += 12
            continue
          }
          break
        }
        const p = along(street, s + front / 2)
        // Away from the street on this side.
        const ux = -p.tz * side
        const uz = p.tx * side
        const cx = p.x + ux * (street.width / 2 + back + depth / 2)
        const cz = p.z + uz * (street.width / 2 + back + depth / 2)
        const density = sampleGrid(world.terrain, world.terrain.city, cx, cz)
        if (density < 0.3 || rect(cx, cz, ux, uz, depth + 2, front + 2, false)) {
          s += 12
          continue
        }
        rect(cx, cz, ux, uz, depth + 4, front + 4, true)
        const floor = apron(cx, cz, ux, uz, depth, front, back)
        // As tall as its district builds, taller toward the district's middle; the long kinds have their own heights.
        const range = district ? DISTRICTS[district.kind].height : ([26, 220] as [number, number])
        const height = long ? 3.2 * Math.round(long.floors[0] + rng() * (long.floors[1] - long.floors[0])) : range[0] + (range[1] - range[0]) * rng() * (0.35 + 0.65 * density)
        const fate: Fate = drawn.fate
        if (detailed < DETAILED) {
          detailed++
          // Built about its own centre with the street toward −x, then turned to face it.
          const made = building({ x0: -depth / 2, x1: depth / 2, z0: -front / 2, z1: front / 2, height, roadSide: 1 }, kind, rng, 0.45, fate)
          const base = floor
          const yaw = Math.atan2(-uz, ux)
          const chunk = chunkAt(cx, cz)
          const c = Math.cos(yaw)
          const sn = Math.sin(yaw)
          for (const skin of SKINS) chunk.parts[skin].takeTurned(made[skin], yaw, cx, base, cz)
          if (!made.leaves.empty) {
            const lx = Math.floor(cx / LEAF.cell)
            const lz = Math.floor(cz / LEAF.cell)
            if (!chunk.leaves.has(`${lx},${lz}`)) chunk.leaves.set(`${lx},${lz}`, { x: (lx + 0.5) * LEAF.cell, z: (lz + 0.5) * LEAF.cell, soup: new LeafSoup() })
            const held = chunk.leaves.get(`${lx},${lz}`)!.soup
            if (held.triangles < LEAF.perCell * 2) held.takeTurned(made.leaves, yaw, cx, base, cz)
          }
          if (fate === 'overgrown') green.push(cx, base, cz, yaw, depth / 2, front / 2)
          const tall = Math.round(height / 3.2) * 3.2
          chunk.far.addTurned(cx, base + tall / 2, cz, whole(depth), tall, whole(front), yaw)
          lots.push(cx, cz, depth / 2, front / 2, yaw, base + tall)
          for (const f of made.footings) {
            const lx = (f.x0 + f.x1) / 2
            const lz = (f.z0 + f.z1) / 2
            solids.push({ x: cx + lx * c + lz * sn, y: base + (f.y0 + f.y1) / 2, z: cz - lx * sn + lz * c, hx: (f.x1 - f.x0) / 2, hy: (f.y1 - f.y0) / 2, hz: (f.z1 - f.z0) / 2, yaw })
          }
        } else {
          // Not built in full, but still floors, a window wall and a roof — never a bare box on a street.
          const d2 = depth - rng() * 8
          const f2 = front - rng() * 8
          if (plainer < PLAINER) {
            plainer++
            const made = plain({ x0: -d2 / 2, x1: d2 / 2, z0: -f2 / 2, z1: f2 / 2, height, roadSide: 1 }, rng() < 0.6 ? 'panel' : 'cast', rng, 0.3)
            const base = floor
            const yaw = Math.atan2(-uz, ux)
            const chunk = chunkAt(cx, cz)
            for (const skin of SKINS) chunk.parts[skin].takeTurned(made[skin], yaw, cx, base, cz)
            const tall = Math.round(height / 3.2) * 3.2
            chunk.far.addTurned(cx, base + tall / 2, cz, whole(d2), tall, whole(f2), yaw)
            lots.push(cx, cz, d2 / 2, f2 / 2, yaw, base + tall)
            solids.push({ x: cx, y: base + 8, z: cz, hx: d2 / 2, hy: 8, hz: f2 / 2, yaw })
            // And whatever of it stands outside that block: the columns of a canopy, a pier, a fin.
            const c = Math.cos(yaw)
            const sn = Math.sin(yaw)
            for (const f of made.footings) {
              if (f.x0 >= -d2 / 2 - 0.05 && f.x1 <= d2 / 2 + 0.05 && f.z0 >= -f2 / 2 - 0.05 && f.z1 <= f2 / 2 + 0.05) continue
              const lx = (f.x0 + f.x1) / 2
              const lz = (f.z0 + f.z1) / 2
              solids.push({ x: cx + lx * c + lz * sn, y: base + (f.y0 + f.y1) / 2, z: cz - lx * sn + lz * c, hx: (f.x1 - f.x0) / 2, hy: (f.y1 - f.y0) / 2, hz: (f.z1 - f.z0) / 2, yaw })
            }
          } else mass(cx, cz, ux, uz, d2, f2, height, rng() < 0.7 ? 'facade' : 'panel', floor)
        }
        s += front + 5 + rng() * 12
      }
    }
    yield (index + 1) / world.streets.length
  }

  // Pavements either side of every street, a low kerb above the tarmac, broken where another street crosses.
  const HASH = 24
  const hashCells = Math.ceil(world.size / HASH)
  const laid = new Map<number, Array<{ x: number; z: number; street: number }>>()
  world.streets.forEach((street, index) => {
    for (let i = 0; i < street.count; i++) {
      const k = Math.floor((street.z[i] + half) / HASH) * hashCells + Math.floor((street.x[i] + half) / HASH)
      const list = laid.get(k)
      if (list) list.push({ x: street.x[i], z: street.z[i], street: index })
      else laid.set(k, [{ x: street.x[i], z: street.z[i], street: index }])
    }
  })
  const crossed = (x: number, z: number, own: number, within: number): boolean => {
    const gx = Math.floor((x + half) / HASH)
    const gz = Math.floor((z + half) / HASH)
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const p of laid.get((gz + dz) * hashCells + gx + dx) ?? []) if (p.street !== own && Math.hypot(p.x - x, p.z - z) < within) return true
      }
    }
    return false
  }
  world.streets.forEach((street, index) => {
    const length = (street.count - 1) * street.spacing
    const from = ramped.has(`${index}:0`) ? RAMP_CLEAR : 0
    const to = length - (ramped.has(`${index}:1`) ? RAMP_CLEAR : 0)
    const rng = stream(world.seed, 'pavement', index)
    const inner = street.width / 2
    const mid = inner + PAVEMENT.width / 2
    for (let i = 0; i < street.count - 1; i++) {
      const s = (i + 0.5) * street.spacing
      if (s < from || s > to) continue
      const p = along(street, s)
      for (const side of [-1, 1]) {
        const x = p.x - p.tz * side * mid
        const z = p.z + p.tx * side * mid
        if (crossed(x, z, index, street.width / 2 + PAVEMENT.width / 2 + 1)) continue
        const y = sampleGrid(world.terrain, world.terrain.height, x, z)
        // A slab a station long, a little over-long so neighbours close up round a bend.
        chunkAt(x, z).parts.cast.addTurned(x, y + PAVEMENT.rise - 0.6, z, street.spacing + 0.5, 1.2, PAVEMENT.width, Math.atan2(p.tx, p.tz) - Math.PI / 2)
        // Lamp posts on the main streets, every sixth slab, standing at the back of the pavement until something knocks them down.
        if (index < POSTED && (i + (side > 0 ? 3 : 0)) % 6 === 0) {
          const bx = p.x - p.tz * side * (inner + PAVEMENT.width - 0.5)
          const bz = p.z + p.tx * side * (inner + PAVEMENT.width - 0.5)
          const by = sampleGrid(world.terrain, world.terrain.height, bx, bz) + PAVEMENT.rise
          const tall = 6.5 + rng() * 1.5
          loose.push({ skin: 'cast', x: bx, y: by + tall / 2, z: bz, sx: 0.26, sy: tall, sz: 0.26, yaw: Math.atan2(p.tx, p.tz), tilt: 0, mass: 320, fate: 'breaks', needs: 7 })
        }
      }
    }
  })

  // Where two streets cross is a place: a stop line and a striped crossing on each way in, a signal post at each
  // corner — dead, and standing only until something hits it — and a cover in the middle of it.
  const crossings: StreetCrossing[] = []
  world.streets.forEach((street, index) => {
    for (let i = 2; i < street.count - 2; i++) {
      const gx = Math.floor((street.x[i] + half) / HASH)
      const gz = Math.floor((street.z[i] + half) / HASH)
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          for (const p of laid.get((gz + dz) * hashCells + gx + dx) ?? []) {
            // Each meeting once: found from the street laid first, at the nearest pair of points.
            if (p.street <= index || Math.hypot(p.x - street.x[i], p.z - street.z[i]) > street.spacing * 0.75) continue
            if (crossings.some((c) => Math.hypot(c.x - street.x[i], c.z - street.z[i]) < 30)) continue
            const other = world.streets[p.street]
            let j = 0
            for (let k = 1; k < other.count; k++) if (Math.hypot(other.x[k] - p.x, other.z[k] - p.z) < Math.hypot(other.x[j] - p.x, other.z[j] - p.z)) j = k
            // Only where the other street really carries on both ways: a street that ends here makes a corner, not a crossing.
            if (j < 4 || j > other.count - 5 || i < 4 || i > street.count - 5) continue
            const a = along(street, i * street.spacing)
            const b = along(other, j * other.spacing)
            if (Math.abs(a.tx * b.tx + a.tz * b.tz) > 0.6) continue
            crossings.push({ x: street.x[i], y: street.y[i], z: street.z[i], ax: a.tx, az: a.tz, aWidth: street.width, bx: b.tx, bz: b.tz, bWidth: other.width })
          }
        }
      }
    }
  })
  for (const [k, c] of crossings.entries()) {
    const rng = stream(world.seed, 'crossing', k)
    for (const [sa, sb] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      if (rng() < 0.2) continue
      const out = c.bWidth / 2 + PAVEMENT.width * 0.55
      const side = c.aWidth / 2 + PAVEMENT.width * 0.55
      const x = c.x + c.ax * sa * out - c.az * sb * side
      const z = c.z + c.az * sa * out + c.ax * sb * side
      const y = sampleGrid(world.terrain, world.terrain.height, x, z) + PAVEMENT.rise
      const tall = 5.2 + rng() * 0.6
      loose.push({ skin: 'cast', x, y: y + tall / 2, z, sx: 0.2, sy: tall, sz: 0.2, yaw: Math.atan2(c.ax, c.az), tilt: 0, mass: 240, fate: 'breaks', needs: 6 })
      // The signal head: three lamps in a box, hung out toward the road on its own bracket.
      loose.push({ skin: 'plate', x: x - c.ax * sa * 0.45, y: y + tall - 0.55, z: z - c.az * sa * 0.45, sx: 0.34, sy: 1.0, sz: 0.3, yaw: Math.atan2(c.ax, c.az), tilt: 0, mass: 35, fate: 'breaks', needs: 3 })
    }
  }

  // Footbridges over the highways, in the city, wherever a highway runs on the ground and cannot be walked across:
  // a deck right over it, clear of anything that drives under, on a pier either side beyond the parapets, with a
  // long ramp down from each end along the road.
  const bridges: Footbridge[] = []
  world.roads.forEach((road, r) => {
    if (road.kind === 'ramp') return
    const rng = stream(world.seed, 'footbridge', r)
    let since = 300 + rng() * 300
    for (let i = 30; i < road.count - 30; i++) {
      since -= road.spacing
      if (since > 0) continue
      // Where the city thins and the highway has come down to the ground: further in it is carried over everything already.
      let clear = road.city[i] > FOOTBRIDGE.city
      for (let k = -8; k <= 8 && clear; k++) if (road.carriage[i + k] === 3) clear = false
      // Not where a road comes on or goes off; a gap knocked in the parapet is no reason not to.
      if (clear && world.exits.some((e) => e.road === r && e.kind !== 'break' && Math.abs(e.station - i) < 45)) clear = false
      if (clear && world.crossings.some((x) => (x.over === r && Math.abs(x.overStation - i) < 90) || (x.under === r && Math.abs(x.underStation - i) < 90))) clear = false
      if (clear && (road.fallen ?? []).some(([a, b]) => i > a - 30 && i < b + 30)) clear = false
      if (!clear) continue
      since = 520 + rng() * 420
      const tx = road.x[i + 1] - road.x[i - 1]
      const tz = road.z[i + 1] - road.z[i - 1]
      const len = Math.hypot(tx, tz) || 1
      const ux = tx / len
      const uz = tz / len
      // Across the road: to its right.
      const rx = -uz
      const rz = ux
      const reach = road.width / 2 + 4.2
      const top = road.y[i] + FOOTBRIDGE.clear + FOOTBRIDGE.thick
      const across = Math.atan2(-rz, rx)
      const chunk = chunkAt(road.x[i], road.z[i])
      chunk.parts.cast.addTurned(road.x[i], top - FOOTBRIDGE.thick / 2, road.z[i], reach * 2 + 1.2, FOOTBRIDGE.thick, FOOTBRIDGE.wide, across)
      chunk.far.addTurned(road.x[i], top - FOOTBRIDGE.thick / 2, road.z[i], reach * 2 + 1.2, FOOTBRIDGE.thick, FOOTBRIDGE.wide, across)
      solids.push({ x: road.x[i], y: top - FOOTBRIDGE.thick / 2, z: road.z[i], hx: reach + 0.6, hy: FOOTBRIDGE.thick / 2, hz: FOOTBRIDGE.wide / 2, yaw: across })
      // A solid upstand either side of the walkway, and a rail on it.
      for (const edge of [-1, 1]) {
        const ex = road.x[i] + ux * edge * (FOOTBRIDGE.wide / 2 - 0.09)
        const ez = road.z[i] + uz * edge * (FOOTBRIDGE.wide / 2 - 0.09)
        chunk.parts.cast.addTurned(ex, top + 0.45, ez, reach * 2 + 1.2, 0.9, 0.18, across)
        chunk.parts.ribbed.addTurned(ex, top + 1.02, ez, reach * 2 + 1.2, 0.06, 0.08, across)
      }
      for (const side of [-1, 1]) {
        const px = road.x[i] + rx * side * reach
        const pz = road.z[i] + rz * side * reach
        const ground = sampleGrid(world.terrain, world.terrain.height, px, pz)
        const tall = top - FOOTBRIDGE.thick - ground + 1.5
        // In a cutting the bank may stand as high as the deck: then the deck lands on it and there is no pier.
        if (tall > 2) {
          chunk.parts.board.addTurned(px, ground - 1.5 + tall / 2, pz, 0.9, tall, 2.2, across)
          chunk.parts.cast.addTurned(px, top - FOOTBRIDGE.thick - 0.2, pz, 1.5, 0.4, FOOTBRIDGE.wide, across)
          solids.push({ x: px, y: ground + tall / 2 - 1.5, z: pz, hx: 0.45, hy: tall / 2, hz: 1.1, yaw: across })
        }
        // The way down: a landing beyond the pier and a flight of stairs along the road from it to the ground, each
        // step a block standing on the ground, so the flight is as solid as it looks.
        const way = side * (r % 2 === 0 ? 1 : -1)
        const lx = px + rx * side * 1.7
        const lz = pz + rz * side * 1.7
        chunk.parts.cast.addTurned(lx, top - FOOTBRIDGE.thick / 2, lz, 2.6, FOOTBRIDGE.thick, FOOTBRIDGE.wide, across)
        solids.push({ x: lx, y: top - FOOTBRIDGE.thick / 2, z: lz, hx: 1.3, hy: FOOTBRIDGE.thick / 2, hz: FOOTBRIDGE.wide / 2, yaw: across })
        const rise = top - ground
        if (rise < 0.8) continue
        const steps = Math.max(4, Math.round(rise / 0.3))
        const going = 0.46
        for (let k = 0; k < steps; k++) {
          const height = rise * (1 - (k + 1) / (steps + 1))
          const off = FOOTBRIDGE.wide / 2 + (k + 0.5) * going
          const sx = lx + ux * way * off
          const sz = lz + uz * way * off
          const foot = Math.min(ground, sampleGrid(world.terrain, world.terrain.height, sx, sz)) - 1
          chunk.parts.cast.addTurned(sx, (foot + ground + height) / 2, sz, 2.2, ground + height - foot, going + 0.02, across)
          // One solid to every third step: near enough for anything that climbs or strikes it.
          if (k % 3 === 1) solids.push({ x: sx, y: (foot + ground + height) / 2, z: sz, hx: 1.1, hy: (ground + height - foot) / 2, hz: going * 1.5, yaw: across })
        }
      }
      bridges.push({ road: r, station: i, x: road.x[i], z: road.z[i], top, under: road.y[i], reach })
    }
  })

  // Behind the street fronts: the rest of the city, as masses at any angle, wherever there is room.
  const STEP = 68
  for (let z = -half; z < half; z += STEP) {
    for (let x = -half; x < half; x += STEP) {
      const rng = stream(world.seed, 'block', Math.round(x / STEP), Math.round(z / STEP))
      const cx = x + STEP / 2 + (rng() - 0.5) * 44
      const cz = z + STEP / 2 + (rng() - 0.5) * 44
      const density = sampleGrid(world.terrain, world.terrain.city, cx, cz)
      if (density < 0.5 || rng() < 0.22) continue
      const a = rng() * Math.PI
      const ux = Math.cos(a)
      const uz = Math.sin(a)
      const depth = 26 + rng() * 30
      const front = 26 + rng() * 34
      if (rect(cx, cz, ux, uz, depth + 10, front + 10, false)) continue
      rect(cx, cz, ux, uz, depth + 2, front + 2, true)
      // As tall as its district builds: the back of a district of towers is towers, the back of the old part is low.
      const district = districtAt(world.districts, cx, cz)
      const range = district ? DISTRICTS[district.kind].height : ([60, 300] as [number, number])
      const height = range[0] * 1.15 + (range[1] - range[0]) * rng() * (0.45 + 0.55 * density)
      const skin: Skin = rng() < 0.7 ? 'facade' : 'panel'
      // Too many of these to build each in full — the whole city is made at once and that would not fit in memory:
      // each is the banded block, whole bays and storeys, on a plinth.
      mass(cx, cz, ux, uz, depth, front, height, skin)
    }
  }
  return { chunks: [...chunks.values()], solids, loose, lots, crossings, bridges, megas, green }
}
