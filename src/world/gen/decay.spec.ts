import { beforeAll, expect, it } from 'vitest'
import { buildRoad } from '../build/road'
import type { WorldData } from './types'
import { generateWorld } from './world'

let world: WorldData

beforeAll(() => {
  world = generateWorld(2026)
})

it('ages every road within range, never breaking the loop right through', () => {
  for (const road of world.roads) {
    for (let i = 0; i < road.count; i++) {
      expect(road.wear[i]).toBeGreaterThanOrEqual(0)
      expect(road.wear[i]).toBeLessThanOrEqual(road.kind === 'loop' ? 0.8 + 1e-6 : 1 + 1e-6)
      expect(road.sand[i]).toBeGreaterThanOrEqual(0)
      expect(road.sand[i]).toBeLessThanOrEqual(1)
    }
  }
})

it('varies along the road: sound stretches, bad stretches, and a gradual change between', () => {
  const loop = world.roads[0]
  let sound = 0
  let bad = 0
  let jump = 0
  for (let i = 0; i < loop.count; i++) {
    if (loop.wear[i] < 0.1) sound++
    if (loop.wear[i] > 0.5) bad++
    jump = Math.max(jump, Math.abs(loop.wear[(i + 1) % loop.count] - loop.wear[i]))
  }
  expect(sound / loop.count).toBeGreaterThan(0.15)
  expect(bad / loop.count).toBeGreaterThan(0.05)
  // Including across the join where the loop closes.
  expect(jump).toBeLessThan(0.1)
})

it('drifts sand only over open ground: none in the city, none on a viaduct, some in the waste', () => {
  let drifted = 0
  for (const road of world.roads) {
    for (let i = 0; i < road.count; i++) {
      if (road.carriage[i] === 3) expect(road.sand[i]).toBe(0)
      if (road.city[i] > 0.5) expect(road.sand[i]).toBe(0)
      if (road.sand[i] > 0.5) drifted++
    }
  }
  expect(drifted).toBeGreaterThan(100)
})

it('carries wear and sand onto the road surface, vertex for vertex', () => {
  const loop = world.roads[0]
  const built = buildRoad(loop, world.terrain)
  const colors = built.surface.colors
  expect(colors).toBeDefined()
  expect(colors!.length).toBe(built.surface.positions.length)
  for (let i = 0; i < loop.count - 1; i += 53) {
    // Four vertices a quad: the first two carry this station, the last two the next.
    expect(colors![i * 12]).toBeCloseTo(loop.wear[i], 6)
    expect(colors![i * 12 + 1]).toBeCloseTo(loop.sand[i], 6)
    expect(colors![i * 12 + 6]).toBeCloseTo(loop.wear[i + 1], 6)
  }
})

it('ages the same roads the same way for the same seed', () => {
  const again = generateWorld(2026)
  expect(Array.from(again.roads[0].wear.slice(0, 200))).toEqual(Array.from(world.roads[0].wear.slice(0, 200)))
  expect(Array.from(again.roads[1].sand.slice(0, 200))).toEqual(Array.from(world.roads[1].sand.slice(0, 200)))
})
