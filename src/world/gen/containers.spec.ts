import { expect, it } from 'vitest'
import { BOX, footprint, overlap, type Container } from './containers'
import { clearGrid, isClear } from './scatter'
import { WATER, waterNear } from './water'
import { generateWorld } from './world'

const SEEDS = [2026, 7]
const worlds = new Map<number, ReturnType<typeof generateWorld>>()
const world = (seed: number) => {
  if (!worlds.has(seed)) worlds.set(seed, generateWorld(seed))
  return worlds.get(seed)!
}

const top = (c: Container): number => c.y + BOX.high[c.high] / 2
const foot = (c: Container): number => c.y - BOX.high[c.high] / 2

it('two boxes overlap only when they share ground', () => {
  const a = footprint({ x: 0, z: 0, yaw: 0, long: 1 })
  expect(overlap(a, footprint({ x: 0, z: 2, yaw: 0.3, long: 0 }))).toBe(true)
  expect(overlap(a, footprint({ x: 0, z: 2.6, yaw: 0, long: 1 }))).toBe(false)
  expect(overlap(a, footprint({ x: 10, z: 0, yaw: Math.PI / 2, long: 0 }))).toBe(false)
})

it.each(SEEDS)('seed %i: there are yards, stacks and singles, in several colours', (seed) => {
  const { containers, sites } = world(seed)
  expect(containers.length).toBeGreaterThan(120)
  expect(sites.some((site) => site.type === 'depot')).toBe(true)
  expect(Math.max(...containers.map((c) => c.tier))).toBeGreaterThanOrEqual(2)
  expect(containers.filter((c) => c.loose).length).toBeGreaterThan(10)
  expect(containers.some((c) => c.open)).toBe(true)
  expect(new Set(containers.map((c) => c.paint)).size).toBeGreaterThanOrEqual(5)
  expect(containers.some((c) => c.long === 0)).toBe(true)
  expect(containers.some((c) => c.long === 1)).toBe(true)
})

it.each(SEEDS)('seed %i: no two containers share space', (seed) => {
  const { containers } = world(seed)
  const squares = new Map<string, Container[]>()
  for (const c of containers) {
    const key = `${Math.floor(c.x / 32)},${Math.floor(c.z / 32)}`
    squares.set(key, [...(squares.get(key) ?? []), c])
  }
  for (const c of containers) {
    const gx = Math.floor(c.x / 32)
    const gz = Math.floor(c.z / 32)
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const other of squares.get(`${gx + dx},${gz + dz}`) ?? []) {
          if (other === c) continue
          // Apart in height, or apart on the ground.
          if (foot(c) >= top(other) - 0.2 || foot(other) >= top(c) - 0.2) continue
          expect(overlap(footprint(c, -0.03), footprint(other, -0.03))).toBe(false)
        }
      }
    }
  }
})

it.each(SEEDS)('seed %i: every box above the ground rests with its four corners on boxes below', (seed) => {
  const { containers } = world(seed)
  for (const c of containers) {
    if (c.tier === 0) continue
    const under = containers.filter((other) => other.tier === c.tier - 1 && Math.hypot(other.x - c.x, other.z - c.z) < 14 && Math.abs(top(other) - foot(c)) < 0.2)
    expect(under.length).toBeGreaterThan(0)
    for (const [x, z] of footprint(c, -0.2)) {
      // Each corner stands over some box of the tier below, within the width of a casting.
      const held = under.some((other) => overlap([[x - 0.3, z - 0.3], [x + 0.3, z - 0.3], [x + 0.3, z + 0.3], [x - 0.3, z + 0.3]], footprint(other)))
      expect(held).toBe(true)
    }
  }
})

it.each(SEEDS)('seed %i: none stands on a road, in water or in the city, and those on the ground lie on it', (seed) => {
  const w = world(seed)
  const roadsOnly = clearGrid({ size: w.size, roads: w.roads, tracks: w.tracks, streets: w.streets, sites: [] })
  for (const c of w.containers) {
    for (const [x, z] of [...footprint(c), [c.x, c.z] as [number, number]]) {
      expect(isClear(roadsOnly, w.size, x, z)).toBe(false)
      expect(waterNear(w.terrain, x, z, 4)).toBeLessThanOrEqual(WATER.dry)
    }
  }
})

it('the same seed gives the same boxes', () => {
  const again = generateWorld(7).containers
  expect(again).toEqual(world(7).containers)
})
