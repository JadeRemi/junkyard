import type { Road, WorldData } from './types'

export const TRAVEL = {
  /** No two points nearer than this, metres. */
  apart: 1500,
  /** A point is found by coming this near it. */
  found: 35,
  /** The speed, m/s, a drive to a point is taken to have been made at, for moving the clock on. */
  pace: 28,
}

/** A place the car can be put straight to. */
export interface TravelPoint {
  id: number
  /** Where the car is stood, the height of the road or track there, and the way it faces: 0 is toward −z, turning toward +x. */
  x: number
  y: number
  z: number
  heading: number
  /** What it stands by: where two highways cross, or a site — and then which. */
  by: 'crossing' | 'site'
  site: number
  /** Where its marker stands, off the roadway. */
  mastX: number
  mastZ: number
}

/**
 * Chooses the travel points of a level: one by every crossing of highways, then one at each site from
 * the largest down, leaving out any within `TRAVEL.apart` of one already chosen. By a crossing the car
 * is stood on the lower road a little way off, on a stretch that is on the ground, facing along it; at
 * a site, on the old road that leads to it, just short of the site, facing back the way out. The
 * same level, the same points.
 */
export function placeTravel(world: Pick<WorldData, 'roads' | 'crossings' | 'sites' | 'tracks'>): TravelPoint[] {
  const points: TravelPoint[] = []
  const far = (x: number, z: number): boolean => points.every((p) => Math.hypot(p.x - x, p.z - z) >= TRAVEL.apart)
  const along = (xs: Float32Array, zs: Float32Array, i: number, count: number, way: 1 | -1): { tx: number; tz: number } => {
    const a = Math.max(0, Math.min(count - 1, i - 1))
    const b = Math.max(0, Math.min(count - 1, i + 1))
    const tx = (xs[b] - xs[a]) * way
    const tz = (zs[b] - zs[a]) * way
    const len = Math.hypot(tx, tz) || 1
    return { tx: tx / len, tz: tz / len }
  }
  const onGround = (road: Road, i: number): boolean => {
    for (let k = -6; k <= 6; k++) {
      const j = road.closed ? (i + k + road.count) % road.count : i + k
      if (j < 0 || j >= road.count || road.carriage[j] > 1) return false
    }
    return true
  }
  for (const c of world.crossings) {
    const road = world.roads[c.under]
    // The nearest stretch on the ground, looking further each way in turn, and not under the bridge itself.
    let station = -1
    for (let off = 30; off < 160 && station < 0; off += 6) {
      for (const way of [1, -1]) {
        const i = road.closed ? (c.underStation + way * off + road.count) % road.count : c.underStation + way * off
        if (i > 8 && i < road.count - 8 && onGround(road, i) && station < 0) station = i
      }
    }
    if (station < 0 || !far(road.x[station], road.z[station])) continue
    const { tx, tz } = along(road.x, road.z, station, road.count, 1)
    // In the lane on the right of the way it faces; its marker beyond the edge of the road on that side.
    const lane = road.width / 4
    const edge = road.width / 2 + 3.2
    points.push({ id: points.length, x: road.x[station] - tz * lane, y: road.y[station], z: road.z[station] + tx * lane, heading: Math.atan2(tx, -tz), by: 'crossing', site: -1, mastX: road.x[station] - tz * edge, mastZ: road.z[station] + tx * edge })
  }
  const sites = [...world.sites].sort((a, b) => b.radius - a.radius || a.id - b.id)
  for (const site of sites) {
    const track = world.tracks.find((t) => t.site === site.id)
    if (!track || track.count < 12) continue
    // Whichever end of the old road is at the site: a little back along it from there.
    const atEnd = Math.hypot(track.x[track.count - 1] - site.x, track.z[track.count - 1] - site.z) < Math.hypot(track.x[0] - site.x, track.z[0] - site.z)
    const i = atEnd ? track.count - 6 : 5
    if (!far(track.x[i], track.z[i])) continue
    const { tx, tz } = along(track.x, track.z, i, track.count, atEnd ? -1 : 1)
    const edge = track.width / 2 + 2.2
    points.push({ id: points.length, x: track.x[i], y: track.y[i], z: track.z[i], heading: Math.atan2(tx, -tz), by: 'site', site: site.id, mastX: track.x[i] - tz * edge, mastZ: track.z[i] + tx * edge })
  }
  return points
}
