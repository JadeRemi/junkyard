import { stream } from '../../core/rng'
import { sampleGrid } from './terrain'
import { WATER, waterNear } from './water'
import type { Road, Site, Terrain, Track } from './types'

const CELLS = 128
const SPACING = 6

/**
 * Old roads out to the sites. Each site is joined to the nearest highway that is on the ground by the
 * cheapest way over the terrain — short, level, outside the city — and a way already made is cheap to
 * follow, so the roads gather into a network with branches instead of every site getting its own.
 */
export function buildTracks(seed: number, terrain: Terrain, roads: Road[], sites: Site[]): Track[] {
  const size = terrain.size
  const cell = size / CELLS
  const centre = (i: number): number => (i + 0.5) * cell - size / 2
  const index = (x: number, z: number): number => Math.min(CELLS - 1, Math.max(0, Math.floor((z + size / 2) / cell))) * CELLS + Math.min(CELLS - 1, Math.max(0, Math.floor((x + size / 2) / cell)))

  // What it costs to cross each cell, and where a road can be joined.
  const cost = new Float32Array(CELLS * CELLS)
  const height = new Float32Array(CELLS * CELLS)
  for (let j = 0; j < CELLS; j++) {
    for (let i = 0; i < CELLS; i++) {
      const x = centre(i)
      const z = centre(j)
      height[j * CELLS + i] = sampleGrid(terrain, terrain.height, x, z)
      const city = sampleGrid(terrain, terrain.city, x, z)
      const edge = Math.max(Math.abs(x), Math.abs(z)) > size / 2 - 350
      // Water can be forded, but nobody laid a road through it who could go round.
      const wet = waterNear(terrain, x, z, cell * 0.6) > WATER.dry
      cost[j * CELLS + i] = city > 0.4 || edge ? Infinity : (1 + city * 6) * (wet ? 14 : 1)
    }
  }
  const joins = new Map<number, { x: number; z: number }>()
  for (const road of roads) {
    if (road.kind === 'ramp') continue
    for (let i = 0; i < road.count; i += 3) {
      if (road.carriage[i] === 3 || road.city[i] > 0.3) continue
      const k = index(road.x[i], road.z[i])
      if (!joins.has(k)) joins.set(k, { x: road.x[i], z: road.z[i] })
    }
  }

  const made = new Uint8Array(CELLS * CELLS)
  const tracks: Track[] = []
  const rng = stream(seed, 'tracks')
  const jitter = new Float32Array(CELLS * CELLS * 2)
  for (let k = 0; k < jitter.length; k++) jitter[k] = (rng() - 0.5) * cell * 0.55

  for (const site of sites) {
    const start = index(site.x, site.z)
    if (!Number.isFinite(cost[start])) continue
    // Dijkstra outward from the site until a highway or an earlier track is reached.
    const best = new Float32Array(CELLS * CELLS).fill(Infinity)
    const came = new Int32Array(CELLS * CELLS).fill(-1)
    const done = new Uint8Array(CELLS * CELLS)
    const heap: Array<[number, number]> = [[0, start]]
    best[start] = 0
    let end = -1
    while (heap.length > 0) {
      let least = 0
      for (let h = 1; h < heap.length; h++) if (heap[h][0] < heap[least][0]) least = h
      const [, at] = heap.splice(least, 1)[0]
      if (done[at]) continue
      done[at] = 1
      if (at !== start && (joins.has(at) || made[at])) {
        end = at
        break
      }
      const ai = at % CELLS
      const aj = Math.floor(at / CELLS)
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          if (di === 0 && dj === 0) continue
          const ni = ai + di
          const nj = aj + dj
          if (ni < 0 || nj < 0 || ni >= CELLS || nj >= CELLS) continue
          const next = nj * CELLS + ni
          if (done[next] || !Number.isFinite(cost[next])) continue
          const run = Math.hypot(di, dj) * cell
          const slope = Math.abs(height[next] - height[at]) / run
          const step = run * cost[next] * (1 + slope * 14) * (made[next] ? 0.3 : 1)
          if (best[at] + step < best[next]) {
            best[next] = best[at] + step
            came[next] = at
            heap.push([best[next], next])
          }
        }
      }
    }
    if (end < 0) continue

    // From the join back to the site, as points; a little off each cell's centre so no stretch is dead straight.
    const cells: number[] = [end]
    while (cells[0] !== start) cells.unshift(came[cells[0]])
    let points: Array<[number, number]> = cells.map((k) => [centre(k % CELLS) + jitter[k * 2], centre(Math.floor(k / CELLS)) + jitter[k * 2 + 1]])
    const join = joins.get(end)
    if (join) points[points.length - 1] = [join.x, join.z]
    points[0] = [site.x, site.z]
    for (const k of cells) made[k] = 1

    // Round the corners (Chaikin, twice), then walk it at an even step.
    for (let pass = 0; pass < 2; pass++) {
      const rounded: Array<[number, number]> = [points[0]]
      for (let i = 0; i < points.length - 1; i++) {
        const [ax, az] = points[i]
        const [bx, bz] = points[i + 1]
        rounded.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75])
      }
      rounded.push(points[points.length - 1])
      points = rounded
    }
    const xs: number[] = []
    const zs: number[] = []
    let carry = 0
    for (let i = 0; i < points.length - 1; i++) {
      const [ax, az] = points[i]
      const [bx, bz] = points[i + 1]
      const length = Math.hypot(bx - ax, bz - az)
      for (let d = carry; d < length; d += SPACING) {
        const x = ax + ((bx - ax) * d) / length
        const z = az + ((bz - az) * d) / length
        // The road stops at the edge of the site, not in the middle of it.
        if (Math.hypot(x - site.x, z - site.z) < site.radius * 0.55) continue
        xs.push(x)
        zs.push(z)
      }
      carry = (carry - length) % SPACING
      if (carry < 0) carry += SPACING
    }
    if (xs.length < 4) continue
    const ys = xs.map((x, i) => sampleGrid(terrain, terrain.height, x, zs[i]))
    tracks.push({ site: site.id, width: 6.5, spacing: SPACING, count: xs.length, x: new Float32Array(xs), y: new Float32Array(ys), z: new Float32Array(zs) })
  }
  return tracks
}
