import { stream } from '../../core/rng'
import { sampleGrid } from './terrain'
import type { Exit, Road, Terrain, Track } from './types'

export const STREET = {
  width: 9,
  spacing: 6,
  /** Metres between the places a highway lets a street off, least and most. */
  exitEvery: [240, 420] as [number, number],
  /** How much city there must be for a street to begin, and to go on. */
  begins: 0.38,
  continues: 0.3,
  /** Tightest bend, as curvature 1/m. */
  tightest: 0.014,
  /** No two streets run closer than this except where they meet, metres. */
  apart: 46,
  /** Metres between side streets along a street, least and most. */
  branchEvery: [80, 170] as [number, number],
  longest: 1300,
  deepest: 4,
  most: 520,
  /** A street keeps this far from any highway it does not start at, metres from the highway's edge. */
  clearOfRoad: 26,
}

const HASH = 32

/**
 * The city's streets. They leave the highways where those run on the ground, wander — no street is
 * straight for long and none is square to another by rule — throw off side streets as they go, and
 * end where they meet another street, reach the edge of the city, or come up against a highway.
 * Grown breadth-first from the exits, so the first streets are the long ones and later ones fill in
 * between them.
 */
export function buildStreets(seed: number, terrain: Terrain, roads: Road[]): Track[] {
  const half = terrain.size / 2
  const cells = Math.ceil(terrain.size / HASH)
  const cellOf = (x: number, z: number): number => Math.min(cells - 1, Math.max(0, Math.floor((z + half) / HASH))) * cells + Math.min(cells - 1, Math.max(0, Math.floor((x + half) / HASH)))

  // Where highways are, with the width they keep clear.
  const kept = new Uint8Array(cells * cells)
  for (const road of roads) {
    const reach = Math.ceil((road.width / 2 + STREET.clearOfRoad) / HASH)
    for (let i = 0; i < road.count; i += 2) {
      const gx = Math.floor((road.x[i] + half) / HASH)
      const gz = Math.floor((road.z[i] + half) / HASH)
      for (let dz = -reach; dz <= reach; dz++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const cx = gx + dx
          const cz = gz + dz
          if (cx < 0 || cz < 0 || cx >= cells || cz >= cells) continue
          if (Math.hypot((cx + 0.5) * HASH - half - road.x[i], (cz + 0.5) * HASH - half - road.z[i]) < road.width / 2 + STREET.clearOfRoad + HASH * 0.5) kept[cz * cells + cx] = 1
        }
      }
    }
  }

  // Every street point laid so far, by cell, to find what a new stretch is coming up against.
  const laid = new Map<number, Array<{ x: number; z: number; street: number }>>()
  const lay = (x: number, z: number, street: number): void => {
    const k = cellOf(x, z)
    const list = laid.get(k)
    if (list) list.push({ x, z, street })
    else laid.set(k, [{ x, z, street }])
  }
  const nearest = (x: number, z: number, within: number, not: number): { x: number; z: number; distance: number } | null => {
    let best: { x: number; z: number; distance: number } | null = null
    const reach = Math.ceil(within / HASH)
    const gx = Math.floor((x + half) / HASH)
    const gz = Math.floor((z + half) / HASH)
    for (let dz = -reach; dz <= reach; dz++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const cx = gx + dx
        const cz = gz + dz
        if (cx < 0 || cz < 0 || cx >= cells || cz >= cells) continue
        for (const p of laid.get(cz * cells + cx) ?? []) {
          if (p.street === not) continue
          const distance = Math.hypot(p.x - x, p.z - z)
          if (distance < within && (!best || distance < best.distance)) best = { x: p.x, z: p.z, distance }
        }
      }
    }
    return best
  }

  interface Start {
    x: number
    z: number
    heading: number
    depth: number
    /** The street this one leaves, or −1 when it leaves a highway. */
    parent: number
  }
  const queue: Start[] = []

  // Exits: either side of each highway by turns, wherever it runs on the ground through enough city.
  for (let r = 0; r < roads.length; r++) {
    const road = roads[r]
    const rng = stream(seed, 'exits', r)
    let next = STREET.exitEvery[0] * rng()
    let side = rng() < 0.5 ? 1 : -1
    for (let i = 2; i < road.count - 2; i++) {
      next -= road.spacing
      if (next > 0) continue
      const level = Math.abs(road.y[i] - sampleGrid(terrain, terrain.height, road.x[i], road.z[i])) < 4.5
      if (road.carriage[i] === 3 || !level || road.city[i] < STREET.begins || Math.abs(road.curvature[i]) > 0.004) continue
      const tx = road.x[i + 1] - road.x[i - 1]
      const tz = road.z[i + 1] - road.z[i - 1]
      const heading = Math.atan2(tx, tz) + (side * Math.PI) / 2
      queue.push({ x: road.x[i], z: road.z[i], heading, depth: 0, parent: -1 })
      side = -side
      next = STREET.exitEvery[0] + rng() * (STREET.exitEvery[1] - STREET.exitEvery[0])
    }
  }

  const streets: Track[] = []
  while (queue.length > 0 && streets.length < STREET.most) {
    const start = queue.shift()!
    const id = streets.length
    const rng = stream(seed, 'street', id)
    const fromRoad = start.parent < 0
    // A street off a highway runs straight out past the parapet and down the ramp before it starts to wander.
    const lead = fromRoad ? 60 : 18
    const xs = [start.x]
    const zs = [start.z]
    let heading = start.heading
    let bend = 0
    let run = 0
    let sharp = 0
    let untilBranch = STREET.branchEvery[0] + rng() * (STREET.branchEvery[1] - STREET.branchEvery[0])
    const branches: Start[] = []
    const reach = STREET.longest * (0.35 + rng() * 0.65) * (1 - start.depth * 0.14)
    let joined = false
    while (run < reach) {
      if (run > lead) {
        // The bend drifts; now and then the street swings hard one way for a while.
        if (sharp > 0) sharp -= STREET.spacing
        else if (rng() < 0.035) {
          sharp = 40 + rng() * 60
          bend = (rng() < 0.5 ? -1 : 1) * STREET.tightest * (0.7 + rng() * 0.3)
        } else bend = Math.max(-STREET.tightest * 0.6, Math.min(STREET.tightest * 0.6, bend * 0.94 + (rng() - 0.5) * 0.0042))
        heading += bend * STREET.spacing
      }
      const x = xs[xs.length - 1] + Math.sin(heading) * STREET.spacing
      const z = zs[zs.length - 1] + Math.cos(heading) * STREET.spacing
      run += STREET.spacing
      if (Math.max(Math.abs(x), Math.abs(z)) > half - 220) break
      if (run > lead) {
        // Its own highway is right behind it at first; only once well clear does a highway stop it.
        if (kept[cellOf(x, z)] && !(fromRoad && Math.hypot(x - start.x, z - start.z) < 130)) break
        if (sampleGrid(terrain, terrain.city, x, z) < STREET.continues) break
        const other = nearest(x, z, STREET.apart, id)
        // Its own parent is right beside it for the first stretch; that is not a meeting.
        if (other && !(run < STREET.apart * 1.6 && Math.hypot(other.x - start.x, other.z - start.z) < STREET.apart * 1.6)) {
          // Run on to the street it has met, at the same even step.
          const fx = xs[xs.length - 1]
          const fz = zs[zs.length - 1]
          const gap = Math.hypot(other.x - fx, other.z - fz)
          const steps = Math.max(1, Math.round(gap / STREET.spacing))
          for (let k = 1; k <= steps; k++) {
            xs.push(fx + ((other.x - fx) * k) / steps)
            zs.push(fz + ((other.z - fz) * k) / steps)
          }
          joined = true
          break
        }
      }
      xs.push(x)
      zs.push(z)
      untilBranch -= STREET.spacing
      if (untilBranch <= 0 && run > lead + 24 && start.depth < STREET.deepest) {
        untilBranch = STREET.branchEvery[0] + rng() * (STREET.branchEvery[1] - STREET.branchEvery[0])
        const way = rng() < 0.5 ? -1 : 1
        const lean = (rng() - 0.5) * 0.7
        if (rng() < 0.85) branches.push({ x, z, heading: heading + way * (Math.PI / 2 + lean), depth: start.depth + 1, parent: id })
        if (rng() < 0.3) branches.push({ x, z, heading: heading - way * (Math.PI / 2 + (rng() - 0.5) * 0.7), depth: start.depth + 1, parent: id })
      }
    }
    // A stub is not a street. One that ends in the open is kept only if it went somewhere.
    if (xs.length * STREET.spacing < (joined ? 36 : fromRoad ? 110 : 70)) continue
    for (let i = 0; i < xs.length; i++) lay(xs[i], zs[i], id)
    const ys = xs.map((x, i) => sampleGrid(terrain, terrain.height, x, zs[i]))
    streets.push({ site: -1, width: STREET.width, spacing: STREET.spacing, count: xs.length, x: new Float32Array(xs), y: new Float32Array(ys), z: new Float32Array(zs) })
    // Only side streets that begin on what was actually laid.
    const length = xs.length * STREET.spacing
    for (const b of branches) if (Math.hypot(b.x - xs[0], b.z - zs[0]) < length) queue.push(b)
  }
  return streets
}

/**
 * Where a lane — an old road or a street — comes onto a highway: the end of the lane lies on the
 * highway's centre line there. The highway's parapet is left open on that side, and the lane climbs
 * a ramp to meet it.
 */
export function findExits(roads: Road[], lanes: Array<{ kind: 'track' | 'street'; lanes: Track[] }>): Exit[] {
  const exits: Exit[] = []
  for (const { kind, lanes: list } of lanes) {
    list.forEach((lane, index) => {
      for (const end of [0, 1] as const) {
        const at = end === 0 ? 0 : lane.count - 1
        const inward = end === 0 ? Math.min(lane.count - 1, 4) : Math.max(0, lane.count - 5)
        let best: Exit | null = null
        let least = 5
        roads.forEach((road, r) => {
          for (let i = 1; i < road.count - 1; i++) {
            const d = Math.hypot(road.x[i] - lane.x[at], road.z[i] - lane.z[at])
            if (d >= least) continue
            least = d
            const tx = road.x[i + 1] - road.x[i - 1]
            const tz = road.z[i + 1] - road.z[i - 1]
            // Which side the lane leaves on: the sign of the cross product of the highway's direction and the way out.
            const cross = tx * (lane.z[inward] - road.z[i]) - tz * (lane.x[inward] - road.x[i])
            best = { road: r, station: i, side: cross > 0 ? 1 : -1, kind, lane: index, end }
          }
        })
        if (best) exits.push(best)
      }
    })
  }
  return exits
}
