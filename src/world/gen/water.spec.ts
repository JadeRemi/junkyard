import { expect, it } from 'vitest'
import { RULES } from './types'
import { bedDepth, reachAt, streamSpeed, WATER, waterAt, waterNear } from './water'
import { generateWorld } from './world'

const SEEDS = [2026, 7, 20261]
const worlds = new Map<number, ReturnType<typeof generateWorld>>()
const world = (seed: number) => {
  if (!worlds.has(seed)) worlds.set(seed, generateWorld(seed))
  return worlds.get(seed)!
}

it('the default map has a river and a lake', () => {
  const water = world(2026).water
  expect(water.rivers.length).toBeGreaterThan(0)
  expect(water.lakes.length).toBe(water.rivers.length)
  for (const river of water.rivers) expect(river.count * river.spacing).toBeGreaterThanOrEqual(WATER.shortest)
})

it.each(SEEDS)('seed %i: a river never runs uphill and never turns tighter than it may', (seed) => {
  for (const river of world(seed).water.rivers) {
    for (let i = 1; i < river.count; i++) expect(river.level[i]).toBeLessThanOrEqual(river.level[i - 1])
    for (let i = 2; i < river.count; i++) {
      const a = Math.atan2(river.z[i - 1] - river.z[i - 2], river.x[i - 1] - river.x[i - 2])
      const b = Math.atan2(river.z[i] - river.z[i - 1], river.x[i] - river.x[i - 1])
      const turn = Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)))
      expect(turn).toBeLessThan((river.spacing / WATER.radius) * 1.05)
    }
    expect(river.level[river.count - 1]).toBeCloseTo(world(seed).water.lakes[river.lake].level, 4)
  }
})

it.each(SEEDS)('seed %i: water lies in its bed, below its banks, and outside the city', (seed) => {
  const { terrain, water } = world(seed)
  const n = terrain.resolution
  const cell = terrain.size / (n - 1)
  let wet = 0
  for (let j = 2; j < n - 2; j += 2) {
    for (let i = 2; i < n - 2; i += 2) {
      const k = j * n + i
      const level = terrain.water![k]
      if (level <= WATER.dry) continue
      if (terrain.height[k] < level) {
        wet++
        expect(terrain.city[k]).toBeLessThan(0.05)
        expect(level - terrain.height[k]).toBeLessThan(7)
        continue
      }
    }
  }
  if (water.rivers.length > 0) expect(wet).toBeGreaterThan(100)
  // The sheet of water ends underground everywhere: no edge of it hangs in the air.
  for (let j = 2; j < n - 2; j += 2) {
    for (let i = 2; i < n - 2; i += 2) {
      const k = j * n + i
      if (terrain.water![k] <= WATER.dry) continue
      let edge = false
      for (const [di, dj] of [[2, 0], [-2, 0], [0, 2], [0, -2], [2, 2], [-2, 2], [2, -2], [-2, -2]]) if (terrain.water![(j + dj) * n + i + di] <= WATER.dry) edge = true
      if (edge) expect(terrain.height[k]).toBeGreaterThanOrEqual(terrain.water![k] - 0.01)
    }
  }
  expect(cell).toBeGreaterThan(0)
})

it.each(SEEDS)('seed %i: every highway over water is a bridge that clears it', (seed) => {
  const { terrain, roads } = world(seed)
  let bridges = 0
  for (const road of roads) {
    if (road.kind === 'ramp') continue
    for (let i = 0; i < road.count; i++) {
      const level = waterNear(terrain, road.x[i], road.z[i], road.width / 2 + 34)
      if (level <= WATER.dry) continue
      bridges++
      expect(road.carriage[i]).toBe(3)
      expect(road.y[i]).toBeGreaterThan(level + 4)
    }
  }
  if (seed === 2026) expect(bridges).toBeGreaterThan(0)
})

it.each(SEEDS)('seed %i: no road of any kind lies under more water than a ford has, and no site is wet', (seed) => {
  const { terrain, roads, tracks, streets, sites } = world(seed)
  for (const road of roads) {
    for (let i = 0; i < road.count; i += 2) {
      if (road.carriage[i] === 3) continue
      expect(waterAt(terrain, road.x[i], road.z[i])).toBeLessThan(road.y[i])
    }
  }
  for (const track of [...tracks, ...streets]) {
    for (let i = 0; i < track.count; i++) {
      const level = waterAt(terrain, track.x[i], track.z[i])
      if (level <= WATER.dry) continue
      expect(level - track.y[i]).toBeLessThan(WATER.ford + 0.45)
    }
  }
  for (const site of sites) expect(waterNear(terrain, site.x, site.z, site.radius)).toBeLessThanOrEqual(WATER.dry)
})

it('the same seed gives the same water', () => {
  const a = world(7).water
  const b = generateWorld(7).water
  expect(b.rivers.length).toBe(a.rivers.length)
  a.rivers.forEach((river, r) => {
    expect(Array.from(b.rivers[r].x)).toEqual(Array.from(river.x))
    expect(Array.from(b.rivers[r].level)).toEqual(Array.from(river.level))
  })
})

it('a bed is deepest on its thalweg and comes up to nothing at each waterline', () => {
  expect(bedDepth(2, 0.3, 0.3)).toBeCloseTo(2)
  expect(bedDepth(2, 0.3, 1)).toBeCloseTo(0)
  expect(bedDepth(2, 0.3, -1)).toBeCloseTo(0)
  expect(bedDepth(2, 0.3, 0)).toBeLessThan(2)
  expect(streamSpeed(WATER.riffle)).toBeGreaterThan(streamSpeed(WATER.pool))
})

it('a point in a river knows which way the water runs', () => {
  const water = world(2026).water
  const river = water.rivers[0]
  const i = Math.floor(river.count / 2)
  const reach = reachAt(water, river.x[i], river.z[i], 50)!
  expect(reach).not.toBeNull()
  expect(Math.abs(reach.across)).toBeLessThan(1)
  expect(reach.fx * (river.x[i + 1] - river.x[i]) + reach.fz * (river.z[i + 1] - river.z[i])).toBeGreaterThan(0)
  expect(Math.max(Math.abs(river.x[i]), Math.abs(river.z[i]))).toBeLessThan(RULES.size / 2)
})
