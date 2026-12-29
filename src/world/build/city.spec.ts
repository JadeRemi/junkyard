import { beforeAll, expect, it } from 'vitest'
import { random } from '../../core/rng'
import { districtAt, DISTRICT_KINDS, DISTRICTS, drawBuilding, type DistrictKind } from '../gen/districts'
import { sampleGrid } from '../gen/terrain'
import type { WorldData } from '../gen/types'
import { generateWorld } from '../gen/world'
import { buildCity, FOOTBRIDGE, LOT, MEGAS } from './city'
import { MEGA } from './mega'

let world: WorldData
let city: ReturnType<typeof buildCity>

beforeAll(() => {
  world = generateWorld(2026)
  city = buildCity(world)
})

it('divides the city into districts of every kind, and gives each place to the nearest', () => {
  expect(world.districts.length).toBeGreaterThanOrEqual(4)
  for (const kind of DISTRICT_KINDS) expect(world.districts.some((d) => d.kind === kind)).toBe(true)
  for (const d of world.districts) expect(districtAt(world.districts, d.x, d.z)).toBe(d)
  expect(generateWorld(2026).districts).toEqual(world.districts)
  expect(districtAt([], 0, 0)).toBeNull()
})

it('builds in each kind of district only what belongs there, as often as its character says', () => {
  for (const kind of DISTRICT_KINDS) {
    const rng = random(7)
    const built = new Map<string, number>()
    const fates = new Map<string, number>()
    for (let k = 0; k < 4000; k++) {
      const drawn = drawBuilding(kind, rng)
      built.set(drawn.build, (built.get(drawn.build) ?? 0) + 1)
      fates.set(drawn.fate, (fates.get(drawn.fate) ?? 0) + 1)
    }
    const table = DISTRICTS[kind]
    const total = Object.values(table.builds).reduce((a, b) => a + b, 0)
    expect([...built.keys()].sort()).toEqual(Object.keys(table.builds).sort())
    for (const [name, weight] of Object.entries(table.builds)) expect(built.get(name)! / 4000).toBeCloseTo(weight / total, 1)
    for (const [fate, share] of Object.entries(table.fates)) expect((fates.get(fate) ?? 0) / 4000).toBeCloseTo(share, 1)
    expect(Object.values(table.fates).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6)
  }
})

it('makes the districts look their kind: towers stand tallest, the old part lowest of where people lived', () => {
  const heights: Record<DistrictKind, number[]> = { towers: [], blocks: [], old: [], works: [] }
  for (let k = 0; k + LOT - 1 < city.lots.length; k += LOT) {
    const x = city.lots[k]
    const z = city.lots[k + 1]
    const district = districtAt(world.districts, x, z)!
    // Its top above the ground it stands on.
    heights[district.kind].push(city.lots[k + 5] - sampleGrid(world.terrain, world.terrain.height, x, z))
  }
  const mean = (list: number[]): number => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length)
  for (const kind of DISTRICT_KINDS) expect(heights[kind].length).toBeGreaterThan(20)
  // Every district also has the plainer masses behind its street fronts, the same everywhere, which draw the means together.
  expect(mean(heights.towers)).toBeGreaterThan(mean(heights.old) * 1.15)
  expect(mean(heights.towers)).toBeGreaterThan(mean(heights.works) * 1.15)
})

it('makes a place of every crossing of two streets, with posts at its corners', () => {
  expect(city.crossings.length).toBeGreaterThan(5)
  for (const c of city.crossings) {
    // Two streets really cross here, at something like a right angle.
    expect(Math.abs(c.ax * c.bx + c.az * c.bz)).toBeLessThanOrEqual(0.6)
    for (const o of city.crossings) if (o !== c) expect(Math.hypot(o.x - c.x, o.z - c.z)).toBeGreaterThanOrEqual(30)
    const posts = city.loose.filter((p) => p.fate === 'breaks' && p.sy > 5 && p.sy < 6 && Math.hypot(p.x - c.x, p.z - c.z) < Math.max(c.aWidth, c.bWidth) / 2 + 7)
    expect(posts.length).toBeGreaterThanOrEqual(1)
    expect(posts.length).toBeLessThanOrEqual(4)
  }
})

it('carries footbridges over the highways in the city, clear of what drives under, on piers off the road', () => {
  expect(city.bridges.length).toBeGreaterThan(0)
  for (const b of city.bridges) {
    const road = world.roads[b.road]
    expect(road.kind).not.toBe('ramp')
    expect(road.carriage[b.station]).not.toBe(3)
    expect(road.city[b.station]).toBeGreaterThan(FOOTBRIDGE.city)
    expect(b.top - FOOTBRIDGE.thick - b.under).toBeGreaterThanOrEqual(6)
    expect(b.reach).toBeGreaterThan(road.width / 2 + 3)
    // Not at an exit, and not where another highway already passes over.
    for (const e of world.exits) if (e.road === b.road && e.kind !== 'break') expect(Math.abs(e.station - b.station)).toBeGreaterThanOrEqual(45)
    for (const o of city.bridges) if (o !== b && o.road === b.road) expect(Math.abs(o.station - b.station) * road.spacing).toBeGreaterThan(500)
    // Its deck is something a car can strike: there is a solid at its height, right over the road.
    expect(city.solids.some((s) => Math.hypot(s.x - b.x, s.z - b.z) < 0.01 && Math.abs(s.y - (b.top - FOOTBRIDGE.thick / 2)) < 0.01)).toBe(true)
    // And nothing solid stands on the carriageway under it: whatever is within the road's half-width of its middle is up at the deck.
    for (const s of city.solids) {
      const tx = road.x[b.station + 1] - road.x[b.station - 1]
      const tz = road.z[b.station + 1] - road.z[b.station - 1]
      const len = Math.hypot(tx, tz) || 1
      const across = Math.abs(((s.x - b.x) * -tz + (s.z - b.z) * tx) / len)
      const along = Math.abs(((s.x - b.x) * tx + (s.z - b.z) * tz) / len)
      if (along > 4 || across > road.width / 2) continue
      expect(s.y - s.hy).toBeGreaterThan(b.under + 6)
    }
  }
})

it('raises megastructures: continuous figures on legs, clear of every highway, with the city built round them', () => {
  expect(city.megas.length).toBeGreaterThan(0)
  expect(city.megas.length).toBeLessThanOrEqual(MEGAS)
  expect(buildCity(generateWorld(2026)).megas).toEqual(city.megas)
  for (const mega of city.megas) {
    expect(mega.bays.length).toBeGreaterThanOrEqual(12)
    let longest = 0
    for (const bay of mega.bays) {
      expect(Math.hypot(bay.ax, bay.az)).toBeCloseTo(1, 6)
      // A bay of a ring is the chord of its arc, a hand shorter.
      expect(Math.abs(bay.length - MEGA.bay)).toBeLessThan(0.6)
      expect(bay.storeys).toBeGreaterThanOrEqual(6)
      // Carried clear over the ground: its underside is a tall house above the highest ground under it.
      for (const [a, b] of [[-0.5, -0.5], [0.5, 0.5], [0, 0]]) {
        const x = bay.x + bay.ax * a * bay.length - bay.az * b * bay.depth
        const z = bay.z + bay.az * a * bay.length + bay.ax * b * bay.depth
        expect(mega.base - sampleGrid(world.terrain, world.terrain.height, x, z)).toBeGreaterThanOrEqual(MEGA.legs - 0.01)
        // Nowhere near a highway.
        for (const road of world.roads) for (let i = 0; i < road.count; i += 6) expect(Math.hypot(road.x[i] - x, road.z[i] - z)).toBeGreaterThan(MEGA.clearOfRoads * 0.6)
      }
      // One bay runs into the next: somewhere another bay starts where this one ends.
      const ex = bay.x + (bay.ax * bay.length) / 2
      const ez = bay.z + (bay.az * bay.length) / 2
      if (mega.bays.some((o) => o !== bay && Math.hypot(o.x - (o.ax * o.length) / 2 - ex, o.z - (o.az * o.length) / 2 - ez) < 0.5)) longest++
    }
    // Most bays are followed by another: it is one thing, not a scatter of blocks.
    expect(longest).toBeGreaterThan(mega.bays.length * 0.6)
    // The car deck is one level from end to end and its lengths meet; the ramps are no steeper than a car climbs.
    for (const [k, d] of mega.deck.entries()) {
      expect(d.y0).toBe(d.y1)
      expect(d.y0).toBeCloseTo(mega.base - MEGA.carDeck, 6)
      if (k > 0) expect(Math.hypot(d.x0 - mega.deck[k - 1].x1, d.z0 - mega.deck[k - 1].z1)).toBeLessThan(1e-6)
    }
    for (const ramp of mega.ramps) {
      const run = Math.hypot(ramp.x1 - ramp.x0, ramp.z1 - ramp.z0)
      expect((ramp.y0 - ramp.y1) / run).toBeLessThan(MEGA.ramp * 1.25)
      expect(ramp.y0).toBeCloseTo(mega.base - MEGA.carDeck, 6)
      expect(Math.abs(ramp.y1 - sampleGrid(world.terrain, world.terrain.height, ramp.x1, ramp.z1))).toBeLessThan(1.5)
    }
  }
  // Nothing else is built where one stands: no other building's middle lies inside a bay.
  const own = new Set<string>()
  for (const mega of city.megas) for (const bay of mega.bays) own.add(`${bay.x.toFixed(2)},${bay.z.toFixed(2)}`)
  for (let k = 0; k + LOT - 1 < city.lots.length; k += LOT) {
    const x = city.lots[k]
    const z = city.lots[k + 1]
    if (own.has(`${x.toFixed(2)},${z.toFixed(2)}`)) continue
    for (const mega of city.megas) {
      for (const bay of mega.bays) {
        const along = (x - bay.x) * bay.ax + (z - bay.z) * bay.az
        const across = -(x - bay.x) * bay.az + (z - bay.z) * bay.ax
        expect(Math.abs(along) < bay.length / 2 && Math.abs(across) < bay.depth / 2).toBe(false)
      }
    }
  }
})

