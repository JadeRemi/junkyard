import { stream } from '../../core/rng'
import { alignRoads, buildRoads, cityAlong } from './roads'
import { buildTerrain, cityAt, stampRoads } from './terrain'
import { placeObstacles } from './obstacles'
import { buildStreets, findExits } from './streets'
import { buildTracks } from './tracks'
import { RULES, SITE_TYPES, type Road, type Site, type WorldData } from './types'

const CELL = 500

/** Places worth driving to, one candidate per half-kilometre square of open waste, clear of the roads. */
function placeSites(seed: number, roads: Road[], inCity: (x: number, z: number) => number): Site[] {
  const rng = stream(seed, 'sites')
  const half = RULES.size / 2
  const grid = 64
  const taken = new Uint8Array(grid * grid)
  const cell = RULES.size / grid
  for (const road of roads) {
    for (let i = 0; i < road.count; i += 4) {
      const gx = Math.floor((road.x[i] + half) / cell)
      const gz = Math.floor((road.z[i] + half) / cell)
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const cx = gx + dx
          const cz = gz + dz
          if (cx >= 0 && cz >= 0 && cx < grid && cz < grid) taken[cz * grid + cx] = 1
        }
      }
    }
  }
  const sites: Site[] = []
  for (let z = -half + RULES.border; z < half - RULES.border; z += CELL) {
    for (let x = -half + RULES.border; x < half - RULES.border; x += CELL) {
      const px = x + (0.2 + rng() * 0.6) * CELL
      const pz = z + (0.2 + rng() * 0.6) * CELL
      const keep = rng() < 0.55
      const type = SITE_TYPES[Math.floor(rng() * SITE_TYPES.length)]
      const radius = 35 + rng() * 55
      if (!keep || inCity(px, pz) > 0.05) continue
      const gx = Math.floor((px + half) / cell)
      const gz = Math.floor((pz + half) / cell)
      if (taken[gz * grid + gx]) continue
      sites.push({ id: sites.length, type, x: px, z: pz, radius })
    }
  }
  return sites
}

/** The whole level as data, from one number. Pure: the same seed always gives the same world. */
export function generateWorld(seed: number): WorldData {
  const lines = alignRoads(seed)
  const blobs = cityAlong(seed, lines.loop)
  const terrain = buildTerrain(seed, blobs)
  const { roads, crossings } = buildRoads(seed, lines, terrain)
  stampRoads(terrain, roads)
  const sites = placeSites(seed, roads, (x, z) => cityAt(blobs, x, z))
  const tracks = buildTracks(seed, terrain, roads, sites)
  const streets = buildStreets(seed, terrain, roads)
  const exits = findExits(roads, [
    { kind: 'track', lanes: tracks },
    { kind: 'street', lanes: streets },
  ])
  const obstacles = placeObstacles(seed, roads)
  return { seed, size: RULES.size, terrain, roads, crossings, sites, tracks, streets, exits, obstacles }
}
