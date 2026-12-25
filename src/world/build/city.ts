import { stream } from '../../core/rng'
import { sampleGrid } from '../gen/terrain'
import type { Track, WorldData } from '../gen/types'
import { BoxSoup } from './boxes'
import { ARCHETYPES, building, SKINS, type Skin } from './building'

const CHUNK = 384
const CELL = 4
/** Most buildings built in full; past that a street's buildings are plain masses. */
const DETAILED = 700
/** A street that comes off a highway has nothing built on it this far, metres: that is its ramp. */
const RAMP_CLEAR = 78

export interface CityChunk {
  x: number
  z: number
  parts: Record<Skin, BoxSoup>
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

const emptyParts = (): Record<Skin, BoxSoup> => ({ facade: new BoxSoup(), board: new BoxSoup(), panel: new BoxSoup(), ribbed: new BoxSoup(), cast: new BoxSoup() })

/**
 * The city as buildings standing along its streets, each facing the street it is on, with deeper
 * blocks filled by plainer masses turned every which way. Nothing stands on a road, a street, or
 * another building. Gathered into chunks so what is out of sight costs nothing to draw.
 */
export function buildCity(world: WorldData): { chunks: CityChunk[]; solids: CitySolid[] } {
  const solids: CitySolid[] = []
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
  const chunkAt = (x: number, z: number): CityChunk => {
    const cx = Math.floor(x / CHUNK)
    const cz = Math.floor(z / CHUNK)
    const key = `${cx},${cz}`
    if (!chunks.has(key)) chunks.set(key, { x: cx * CHUNK, z: cz * CHUNK, parts: emptyParts() })
    return chunks.get(key)!
  }
  const ground = (cx: number, cz: number, ux: number, uz: number, depth: number, front: number): number => {
    let lowest = Infinity
    for (const [d, f] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) lowest = Math.min(lowest, sampleGrid(world.terrain, world.terrain.height, cx + ux * d * depth - uz * f * front, cz + uz * d * depth + ux * f * front))
    return lowest - 1.5
  }
  const mass = (cx: number, cz: number, ux: number, uz: number, depth: number, front: number, height: number, skin: Skin): void => {
    const base = ground(cx, cz, ux, uz, depth, front)
    const tall = Math.round(height / 3.2) * 3.2
    const yaw = Math.atan2(-uz, ux)
    chunkAt(cx, cz).parts[skin].addTurned(cx, base + tall / 2, cz, depth, tall, front, yaw)
    solids.push({ x: cx, y: base + 8, z: cz, hx: depth / 2, hy: 8, hz: front / 2, yaw })
  }

  // Which ends of which streets climb to a highway.
  const ramped = new Set<string>()
  for (const exit of world.exits) if (exit.kind === 'street') ramped.add(`${exit.lane}:${exit.end}`)

  let detailed = 0
  const along = (street: Track, s: number): { x: number; z: number; tx: number; tz: number } => {
    const i = Math.min(street.count - 2, Math.max(0, Math.floor(s / street.spacing)))
    const t = s / street.spacing - i
    const tx = street.x[i + 1] - street.x[i]
    const tz = street.z[i + 1] - street.z[i]
    const len = Math.hypot(tx, tz) || 1
    return { x: street.x[i] + tx * t, z: street.z[i] + tz * t, tx: tx / len, tz: tz / len }
  }
  world.streets.forEach((street, index) => {
    const length = (street.count - 1) * street.spacing
    const from = ramped.has(`${index}:0`) ? RAMP_CLEAR : 10
    const to = length - (ramped.has(`${index}:1`) ? RAMP_CLEAR : 10)
    for (const side of [-1, 1]) {
      const rng = stream(world.seed, 'frontage', index, side)
      let s = from + rng() * 14
      while (s < to) {
        const front = 30 + rng() * 44
        const depth = 30 + rng() * 38
        const back = 7 + rng() * 5
        if (s + front > to) break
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
        const height = 26 + rng() * 90 + density * rng() * 210
        if (detailed < DETAILED) {
          detailed++
          // Built about its own centre with the street toward −x, then turned to face it.
          const made = building({ x0: -depth / 2, x1: depth / 2, z0: -front / 2, z1: front / 2, height, roadSide: 1 }, ARCHETYPES[Math.floor(rng() * ARCHETYPES.length)], rng, 0.45)
          const base = ground(cx, cz, ux, uz, depth, front)
          const yaw = Math.atan2(-uz, ux)
          const chunk = chunkAt(cx, cz)
          const c = Math.cos(yaw)
          const sn = Math.sin(yaw)
          for (const skin of SKINS) chunk.parts[skin].takeTurned(made[skin], yaw, cx, base, cz)
          for (const f of made.footings) {
            const lx = (f.x0 + f.x1) / 2
            const lz = (f.z0 + f.z1) / 2
            solids.push({ x: cx + lx * c + lz * sn, y: base + (f.y0 + f.y1) / 2, z: cz - lx * sn + lz * c, hx: (f.x1 - f.x0) / 2, hy: (f.y1 - f.y0) / 2, hz: (f.z1 - f.z0) / 2, yaw })
          }
        } else {
          mass(cx, cz, ux, uz, depth - rng() * 8, front - rng() * 8, height, rng() < 0.7 ? 'facade' : 'panel')
        }
        s += front + 5 + rng() * 12
      }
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
      mass(cx, cz, ux, uz, depth, front, 60 + rng() * 150 + density * rng() * 200, rng() < 0.7 ? 'facade' : 'panel')
    }
  }
  return { chunks: [...chunks.values()], solids }
}
