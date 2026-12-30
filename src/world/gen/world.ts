import { DISTRICT_KINDS, type District } from './districts'
import { stream } from '../../core/rng'
import { alignRoads, buildRoads, cityAlong } from './roads'
import { buildTerrain, cityAt, levelSites, sampleGrid, stampRoads } from './terrain'
import { placeObstacles } from './obstacles'
import { buildRamps } from './interchange'
import { raiseLand } from './landform'
import { buildStreets, findExits } from './streets'
import { buildTracks } from './tracks'
import { cragGate, lowerForCrags } from '../volume/crag'
import { clearGrid, groundAt } from './scatter'
import { placeContainers } from './containers'
import { placeFences } from './fences'
import { placeRamps } from './ramps'
import { crossWater } from './spans'
import { carveWater, findWater, ford, WATER, waterNear } from './water'
import { RULES, SITE_TYPES, type Road, type Pothole, type Site, type Terrain, type WorldData } from './types'

const CELL = 500

/** Places worth driving to, one candidate per half-kilometre square of open waste, clear of the roads. */
function placeSites(seed: number, roads: Road[], inCity: (x: number, z: number) => number, terrain: Terrain): Site[] {
  // A site needs ground a camp or a yard could stand on: not a rock face, not scree, and near enough level across its width.
  const stands = (x: number, z: number, radius: number): boolean => {
    let low = Infinity
    let high = -Infinity
    for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) {
      const px = x + dx * radius
      const pz = z + dz * radius
      if (sampleGrid(terrain, terrain.rock, px, pz) > 0.12) return false
      const h = sampleGrid(terrain, terrain.height, px, pz)
      low = Math.min(low, h)
      high = Math.max(high, h)
    }
    // Not in water, nor on its bank.
    return high - low < radius * 0.22 && waterNear(terrain, x, z, radius + 50) <= WATER.dry
  }
  const rng = stream(seed, 'sites')
  const rare = stream(seed, 'depots')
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
      const picked = SITE_TYPES[Math.floor(rng() * SITE_TYPES.length)]
      // Container yards are the rarer kind: most of what would be one is a casting yard.
      const type = picked === 'depot' && rare() < 0.55 ? 'yard' : picked
      // A container yard needs room for its rows.
      const radius = type === 'depot' ? 62 + rng() * 34 : 35 + rng() * 55
      if (!keep || inCity(px, pz) > 0.05 || !stands(px, pz, radius)) continue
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
  // Each lobe of the city is a district; the kinds are dealt round in turn from a chance start, so a city of four or more has every kind.
  const dealt = Math.floor(stream(seed, 'districts')() * DISTRICT_KINDS.length)
  const districts: District[] = blobs.map((blob, k) => ({ ...blob, kind: DISTRICT_KINDS[(dealt + k) % DISTRICT_KINDS.length] }))
  terrain.rock = raiseLand(
    seed,
    terrain,
    [lines.loop, ...lines.secondaries].map((line) => line.map(([x, z]) => ({ x, z }))),
  )
  // Water before roads: a river has cut its bed, and the highways are laid across the land as it then is.
  const water = findWater(seed, terrain, [lines.loop, ...lines.secondaries], blobs)
  carveWater(terrain, water)
  const { roads, crossings } = buildRoads(seed, lines, terrain)
  // Slip roads between the highways where they cross: roads in their own right from here on.
  const slips = buildRamps(roads, crossings, terrain)
  roads.push(...slips.ramps)
  stampRoads(terrain, roads)
  // Where a road's earthworks ran down into a bed, the water has it back.
  carveWater(terrain, water)
  const sites = placeSites(seed, roads, (x, z) => cityAt(blobs, x, z), terrain)
  levelSites(terrain, sites)
  // Old roads meet water: some on a bridge or a causeway, the rest through a ford, the bed raised for it.
  const crossed = crossWater(seed, terrain, buildTracks(seed, terrain, roads, sites, water.rivers))
  const tracks = crossed.tracks
  const spans = crossed.spans
  ford(
    terrain,
    tracks,
    spans.filter((s) => s.kind !== 'ruin').flatMap((s) => [{ x: s.ax, z: s.az }, { x: s.bx, z: s.bz }]),
  )
  const streets = buildStreets(seed, terrain, roads)
  const exits = [
    ...slips.exits,
    ...findExits(
      roads.filter((road) => road.kind !== 'ramp'),
      [
        { kind: 'track', lanes: tracks },
        { kind: 'street', lanes: streets },
      ],
    ),
  ]
  // Where the road is at its worst the parapet has gone as well: knocked out for a few metres, its pieces lying about.
  roads.forEach((road, r) => {
    if (road.kind === 'ramp') return
    const rng = stream(seed, 'breaks', r)
    let since = 80 + rng() * 160
    for (let i = 12; i < road.count - 12; i++) {
      since -= road.spacing
      // On the ground or on fill only: off a bridge there is nothing to drive onto, and in a cutting only its wall.
      if (since > 0 || road.wear[i] < 0.3 || road.carriage[i] >= 2) continue
      // Not where something already opens the parapet.
      if (exits.some((e) => e.road === r && Math.abs(e.station - i) < 30)) continue
      exits.push({ road: r, station: i, side: rng() < 0.5 ? 1 : -1, kind: 'break', lane: -1, end: 0, span: 2 + Math.floor(rng() * 4) })
      since = 130 + rng() * 260
    }
  })
  // The divider down the middle of the loop has gone in places too: a way across to the other carriageway.
  roads.forEach((road, r) => {
    if (road.kind !== 'loop') return
    const rng = stream(seed, 'median', r)
    let since = 120 + rng() * 200
    for (let i = 12; i < road.count - 16; i++) {
      since -= road.spacing
      if (since > 0) continue
      const length = 2 + Math.floor(rng() * 4)
      ;(road.gaps ??= []).push([i, i + length])
      i += length
      since = 160 + rng() * 320
    }
  })
  // Holes worn through where the surface is worst: on the ground or on fill, never on a bridge deck, and not in a bend.
  const potholes: Pothole[] = []
  roads.forEach((road, r) => {
    if (road.kind === 'ramp') return
    const rng = stream(seed, 'potholes', r)
    for (let i = 8; i < road.count - 8 && potholes.length < 1400; i++) {
      if (road.wear[i] < 0.5 || road.carriage[i] === 3 || Math.abs(road.curvature[i]) > 0.002) continue
      if (rng() > (road.wear[i] - 0.45) * 0.22) continue
      const tx = road.x[i + 1] - road.x[i - 1]
      const tz = road.z[i + 1] - road.z[i - 1]
      const len = Math.hypot(tx, tz) || 1
      const across = (rng() - 0.5) * (road.width - 3)
      const along = (rng() - 0.5) * road.spacing
      // The surface tilts into a bend, the inside edge low: the hole lies on it, not at the height of the middle.
      const n = road.count
      const c = road.closed ? (i + 6) % n : Math.min(n - 1, i + 6)
      const p = road.closed ? (i - 6 + n) % n : Math.max(0, i - 6)
      const bendRight = (road.x[c] + road.x[p] - 2 * road.x[i]) * (-tz / len) + (road.z[c] + road.z[p] - 2 * road.z[i]) * (tx / len)
      const tilt = -Math.sign(bendRight) * Math.abs(road.bank[i])
      potholes.push({ x: road.x[i] + (-tz / len) * across + (tx / len) * along, y: road.y[i] + tilt * across, z: road.z[i] + (tx / len) * across + (tz / len) * along, radius: 0.35 + rng() * rng() * 0.9, depth: 0.05 + rng() * 0.09 })
    }
  })
  // On the lesser highways a span has come down here and there: still hanging on its pier at one end, its other end on
  // the ground. Never on the loop, which must go all the way round, and never near where highways meet.
  roads.forEach((road, r) => {
    if (road.kind !== 'secondary') return
    const rng = stream(seed, 'fallen', r)
    const busy = (i: number): boolean => crossings.some((c) => (c.over === r && Math.abs(c.overStation - i) < 110) || (c.under === r && Math.abs(c.underStation - i) < 110)) || exits.some((e) => e.road === r && Math.abs(e.station - i) < 40)
    let since = 0
    for (let i = 20; i < road.count - 40; i += 10) {
      since += 10
      let high = true
      for (let k = -10; k <= 20; k++) if (road.carriage[i + k] !== 3) high = false
      for (let k = -14; k <= 24; k++) if (waterNear(terrain, road.x[i + k], road.z[i + k], 30) > WATER.dry) high = false
      if (!high || since < 260 || busy(i) || busy(i + 10) || rng() > 0.5) continue
      ;(road.fallen ??= []).push([i, i + 10])
      since = 0
    }
  })
  const obstacles = placeObstacles(seed, roads)
  // Last, when everything built has its ground: the faces become solid rock, and the ground under them is taken down to lie beneath it.
  const clear = clearGrid({ size: RULES.size, roads, tracks, streets, sites, terrain })
  const containers = placeContainers({ seed, size: RULES.size, terrain, sites, roads, tracks }, clear, clearGrid({ size: RULES.size, roads, tracks, streets, sites: [] }), exits)
  const ramps = placeRamps({ seed, size: RULES.size, terrain, sites, tracks, containers, roads, water }, clearGrid({ size: RULES.size, roads, tracks, streets, sites, terrain, containers, spans }), clearGrid({ size: RULES.size, roads, tracks: [], streets, sites: [] }))
  terrain.gate = cragGate(terrain, clear)
  terrain.crag = lowerForCrags(terrain, terrain.gate)
  // A bridge's ends are at the height of the ground as it finally is.
  for (const span of spans) {
    span.ay = groundAt(terrain, span.ax, span.az)
    span.by = groundAt(terrain, span.bx, span.bz)
  }
  // Last of all, on the land as it will be: the fences of the high ground, clear of everything else.
  const fences = placeFences({ seed, size: RULES.size, terrain }, clearGrid({ size: RULES.size, roads, tracks, streets, sites, terrain, containers, ramps, spans }))
  return { seed, size: RULES.size, terrain, roads, crossings, sites, tracks, districts, streets, exits, potholes, obstacles, water, containers, ramps, fences, spans }
}
