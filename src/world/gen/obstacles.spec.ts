import { beforeAll, expect, it } from 'vitest'
import { buildSites } from '../build/sites'
import { clearBeside, OBSTACLE_RULES, placeObstacles } from './obstacles'
import type { WorldData } from './types'
import { generateWorld } from './world'

const SEEDS = [2026, 3, 42]
const worlds: WorldData[] = []

beforeAll(() => {
  for (const seed of SEEDS) worlds.push(generateWorld(seed))
})

it('leaves things on every road, but not many', () => {
  for (const world of worlds) {
    expect(world.obstacles.length).toBeGreaterThan(15)
    expect(world.obstacles.length).toBeLessThan(260)
    for (const road of world.roads.filter((r) => r.kind !== 'ramp')) expect(world.obstacles.some((o) => world.roads[o.road] === road)).toBe(true)
  }
})

it('always leaves a way past', () => {
  for (const world of worlds) {
    for (const o of world.obstacles) {
      const road = world.roads[o.road]
      expect(clearBeside(o, road)).toBeGreaterThanOrEqual(OBSTACLE_RULES.clear - 1e-6)
      expect(o.reach).toBeGreaterThan(2)
    }
  }
})

it('puts nothing on a tight bend and never two close together', () => {
  for (const world of worlds) {
    const last = new Map<number, number>()
    for (const o of world.obstacles) {
      const road = world.roads[o.road]
      expect(Math.abs(road.curvature[o.station])).toBeLessThanOrEqual(1 / OBSTACLE_RULES.minRadius)
      const before = last.get(o.road)
      if (before !== undefined) expect((o.station - before) * road.spacing).toBeGreaterThanOrEqual(OBSTACLE_RULES.apart - road.spacing)
      last.set(o.road, o.station)
    }
  }
})

it('leaves more on bad road than on good', () => {
  let onBad = 0
  let onGood = 0
  let bad = 0
  let good = 0
  for (const world of worlds) {
    for (const road of world.roads.filter((r) => r.kind !== 'ramp')) {
      for (let i = 0; i < road.count; i++) {
        if (road.wear[i] > 0.5) bad++
        else if (road.wear[i] < 0.1) good++
      }
    }
    for (const o of world.obstacles) {
      const wear = world.roads[o.road].wear[o.station]
      if (wear > 0.5) onBad++
      else if (wear < 0.1) onGood++
    }
  }
  expect(onBad / bad).toBeGreaterThan((onGood / good) * 1.5)
})

it('builds each one inside its share of the road, on the surface', () => {
  const world = worlds[0]
  // Parapet rubble is another thing altogether and lies outside the road as well: left out of both.
  const exits = world.exits.filter((e) => e.kind !== 'break')
  const roads = world.roads.map((r) => ({ ...r, fallen: undefined, gaps: undefined }))
  const with_ = buildSites({ ...world, exits, roads })
  const without = buildSites({ ...world, obstacles: [], exits, roads })
  const added = with_.loose.length + with_.solids.length - without.loose.length - without.solids.length
  expect(added).toBeGreaterThan(world.obstacles.length)
  const fresh = [...with_.loose.slice(without.loose.length), ...with_.solids.slice(without.solids.length)]
  for (const p of fresh) {
    let nearest = Infinity
    let at = { road: world.roads[0], i: 0 }
    for (const road of world.roads.filter((r) => r.kind !== 'ramp')) {
      for (let i = 0; i < road.count; i += 2) {
        const d = Math.hypot(p.x - road.x[i], p.z - road.z[i])
        if (d < nearest) {
          nearest = d
          at = { road, i }
        }
      }
    }
    // On the paved width, and standing on it rather than far above or below.
    expect(nearest).toBeLessThan(at.road.width / 2 + 2.5)
    expect(Math.abs(p.y - at.road.y[at.i])).toBeLessThan(2.2)
  }
})

it('leaves the same things in the same places for the same seed', () => {
  const again = placeObstacles(SEEDS[0], worlds[0].roads)
  expect(again).toEqual(worlds[0].obstacles)
})
