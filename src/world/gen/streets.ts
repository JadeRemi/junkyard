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
  /** Height a highway's deck must stand above the ground for a street to pass under it, metres. */
  headroom: 7.5,
  /** A service road runs this far outside a highway's edge, metres. */
  serviceGap: 30,
  /** Chance that a street meeting another carries on across it. */
  crosses: 0.45,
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
      // Where a highway is carried high on piers, streets run through beneath it.
      if (road.carriage[i] === 3 && road.y[i] - sampleGrid(terrain, terrain.height, road.x[i], road.z[i]) > STREET.headroom) continue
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
  const nearest = (x: number, z: number, within: number, not: number, also?: ReadonlySet<number>): { x: number; z: number; distance: number; street: number } | null => {
    let best: { x: number; z: number; distance: number; street: number } | null = null
    const reach = Math.ceil(within / HASH)
    const gx = Math.floor((x + half) / HASH)
    const gz = Math.floor((z + half) / HASH)
    for (let dz = -reach; dz <= reach; dz++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const cx = gx + dx
        const cz = gz + dz
        if (cx < 0 || cz < 0 || cx >= cells || cz >= cells) continue
        for (const p of laid.get(cz * cells + cx) ?? []) {
          if (p.street === not || also?.has(p.street)) continue
          const distance = Math.hypot(p.x - x, p.z - z)
          if (distance < within && (!best || distance < best.distance)) best = { x: p.x, z: p.z, distance, street: p.street }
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
    if (road.kind === 'ramp') continue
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

  // Service roads: either side of each highway, wherever it runs on the ground through the city, a
  // street keeps it company at a short distance. The city's fronts stand along these, so from the
  // highway the buildings are seen to follow it; and side streets set off from them into the blocks.
  roads.forEach((road, r) => {
    if (road.kind === 'ramp') return
    for (const side of [-1, 1]) {
      const rng = stream(seed, 'service', r, side)
      let run: Array<[number, number]> = []
      let first = -1
      let last = -1
      const finish = (): void => {
        const points = run
        const from = first
        const to = last
        run = []
        first = -1
        if (points.length < 2) return
        // Each end is brought in to the highway itself: it leaves the carriageway at a slant some way
        // before the service road proper begins, and comes back onto it the same way at the far end.
        const lead = Math.round(160 / road.spacing)
        const onto = (i: number): boolean => i > 2 && i < road.count - 3 && road.carriage[i] !== 3 && Math.abs(road.y[i] - sampleGrid(terrain, terrain.height, road.x[i], road.z[i])) < 4.5
        // The slant is a curve, not a corner: it follows the highway while it moves out sideways, gently at both ends of the move.
        const out = road.width / 2 + STREET.serviceGap
        const slantAt = (j: number, share: number): [number, number] => {
          const tx = road.x[j + 1] - road.x[j - 1]
          const tz = road.z[j + 1] - road.z[j - 1]
          const len = Math.hypot(tx, tz) || 1
          const off = out * side * share * share * (3 - 2 * share)
          return [road.x[j] + (-tz / len) * off, road.z[j] + (tx / len) * off]
        }
        // Every station the slant passes must be on the ground: it cannot come off the side of a viaduct.
        const clear = (a: number, b: number): boolean => {
          for (let j = Math.min(a, b); j <= Math.max(a, b); j++) if (!onto(j)) return false
          return true
        }
        if (clear(from - lead, from)) for (let k = 1; k <= lead; k++) points.unshift(slantAt(from - k, 1 - k / lead))
        if (clear(to, to + lead)) for (let k = 1; k <= lead; k++) points.push(slantAt(to + k, 1 - k / lead))
        // Walk the offset line at the street's own even step.
        const xs: number[] = [points[0][0]]
        const zs: number[] = [points[0][1]]
        let carry = STREET.spacing
        for (let k = 0; k < points.length - 1; k++) {
          const [ax, az] = points[k]
          const [bx, bz] = points[k + 1]
          const length = Math.hypot(bx - ax, bz - az)
          let d = carry
          for (; d < length; d += STREET.spacing) {
            xs.push(ax + ((bx - ax) * d) / length)
            zs.push(az + ((bz - az) * d) / length)
          }
          carry = d - length
        }
        if (xs.length * STREET.spacing < 160) return
        const id = streets.length
        for (let i = 0; i < xs.length; i++) lay(xs[i], zs[i], id)
        const ys = xs.map((x, i) => sampleGrid(terrain, terrain.height, x, zs[i]))
        streets.push({ site: -1, width: STREET.width, spacing: STREET.spacing, count: xs.length, x: new Float32Array(xs), y: new Float32Array(ys), z: new Float32Array(zs) })
        // Side streets leave it away from the highway.
        let next = 40 + rng() * 80
        for (let i = 2; i < xs.length - 2; i++) {
          next -= STREET.spacing
          if (next > 0) continue
          next = STREET.branchEvery[0] + rng() * (STREET.branchEvery[1] - STREET.branchEvery[0])
          const tx = xs[i + 1] - xs[i - 1]
          const tz = zs[i + 1] - zs[i - 1]
          queue.push({ x: xs[i], z: zs[i], heading: Math.atan2(tx, tz) - (side * Math.PI) / 2 + (rng() - 0.5) * 0.5, depth: 1, parent: id })
        }
      }
      for (let i = 1; i < road.count - 1; i++) {
        const level = Math.abs(road.y[i] - sampleGrid(terrain, terrain.height, road.x[i], road.z[i])) < 4.5
        if (road.carriage[i] === 3 || !level || road.city[i] < STREET.begins) {
          finish()
          continue
        }
        const tx = road.x[i + 1] - road.x[i - 1]
        const tz = road.z[i + 1] - road.z[i - 1]
        const len = Math.hypot(tx, tz) || 1
        const out = road.width / 2 + STREET.serviceGap
        const x = road.x[i] + (-tz / len) * side * out
        const z = road.z[i] + (tx / len) * side * out
        // Not where another highway is in the way, nor where an earlier street already runs.
        if (Math.max(Math.abs(x), Math.abs(z)) > half - 220 || nearest(x, z, STREET.apart * 0.8, -1)) {
          finish()
          continue
        }
        if (first < 0) first = i
        last = i
        run.push([x, z])
      }
      finish()
    }
  })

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
    const crossed = new Set<number>()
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
        const other = nearest(x, z, STREET.apart, id, crossed)
        // Its own parent is right beside it for the first stretch; that is not a meeting.
        // Some meetings are crossroads: the street carries on over the other and beyond.
        if (other && crossed.size < 2 && rng() < STREET.crosses && !(run < STREET.apart * 1.6 && Math.hypot(other.x - start.x, other.z - start.z) < STREET.apart * 1.6)) {
          crossed.add(other.street)
        } else if (other && !(run < STREET.apart * 1.6 && Math.hypot(other.x - start.x, other.z - start.z) < STREET.apart * 1.6)) {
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
        let best: Exit | null = null
        let least = 5
        roads.forEach((road, r) => {
          for (let i = 1; i < road.count - 1; i++) {
            // A lane that ends under a highway carried on piers has not met it: the deck is far overhead.
            if (road.carriage[i] === 3) continue
            const d = Math.hypot(road.x[i] - lane.x[at], road.z[i] - lane.z[at])
            if (d >= least) continue
            least = d
            best = { road: r, station: i, side: 1, kind, lane: index, end }
          }
        })
        if (best) {
          // Walk out along the lane to where it crosses the edge of the carriageway: that is where the
          // parapet must be open, on that side, and for as long as the lane takes to get across it.
          const found: Exit = best
          const road = roads[found.road]
          const half = road.width / 2
          for (let k = 1; k < Math.min(40, lane.count); k++) {
            const p = end === 0 ? k : lane.count - 1 - k
            let nearest = found.station
            let gap = Infinity
            for (let j = Math.max(1, found.station - 60); j <= Math.min(road.count - 2, found.station + 60); j++) {
              const d = Math.hypot(road.x[j] - lane.x[p], road.z[j] - lane.z[p])
              if (d < gap) {
                gap = d
                nearest = j
              }
            }
            const tx = road.x[nearest + 1] - road.x[nearest - 1]
            const tz = road.z[nearest + 1] - road.z[nearest - 1]
            const len = Math.hypot(tx, tz) || 1
            const out = ((lane.x[p] - road.x[nearest]) * -tz + (lane.z[p] - road.z[nearest]) * tx) / len
            if (Math.abs(out) < half && k < Math.min(40, lane.count) - 1) continue
            // How steeply it leaves: sideways metres gained for each metre of lane.
            const slant = Math.min(1, Math.max(0.3, Math.abs(out) / (k * lane.spacing)))
            found.station = nearest
            found.side = out > 0 ? 1 : -1
            found.span = Math.min(9, Math.max(2, Math.ceil((lane.width / slant / 2 + 3) / road.spacing)))
            break
          }
        }
        if (best) exits.push(best)
      }
    })
  }
  return exits
}
