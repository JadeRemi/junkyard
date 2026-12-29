import { beforeAll, expect, it } from 'vitest'
import { LAND } from './landform'
import type { WorldData } from './types'
import { generateWorld } from './world'

let world: WorldData

beforeAll(() => {
  world = generateWorld(2026)
})

it('raises real relief in the waste and leaves the highways and the city on their own ground', () => {
  const t = world.terrain
  const n = t.resolution
  let highest = -Infinity
  let faces = 0
  let scree = 0
  for (let k = 0; k < n * n; k++) {
    highest = Math.max(highest, t.height[k])
    if (t.rock[k] > 0.8) faces++
    else if (t.rock[k] > 0.2) scree++
  }
  expect(highest).toBeGreaterThan(90)
  // Rock faces are a small part of the map, and there is scree to go with them.
  expect(faces).toBeGreaterThan(n * n * 0.002)
  expect(faces).toBeLessThan(n * n * 0.12)
  expect(scree).toBeGreaterThan(faces * 0.2)
  const cell = t.size / (n - 1)
  for (const road of world.roads) {
    if (road.kind === 'ramp') continue
    for (let i = 0; i < road.count; i += 12) {
      const k = Math.round((road.z[i] / t.size + 0.5) * (n - 1)) * n + Math.round((road.x[i] / t.size + 0.5) * (n - 1))
      expect(t.rock[k]).toBeLessThan(0.3)
    }
  }
  for (let k = 0; k < n * n; k += 37) if (t.city[k] > 0.4) expect(t.rock[k]).toBe(0)
  expect(cell).toBeGreaterThan(0)
})

it('lets nothing stand steeper than the ground it is made of can', () => {
  const t = world.terrain
  const n = t.resolution
  const cell = t.size / (n - 1)
  let steepest = 0
  for (let j = 1; j < n - 1; j += 2) {
    for (let i = 1; i < n - 1; i += 2) {
      const k = j * n + i
      if (t.rock[k] === 0) continue
      // The land as it was worn, before the ground under the solid rock of the faces was taken down.
      const was = (at: number): number => t.height[at] + (t.crag ? t.crag[at] : 0)
      steepest = Math.max(steepest, Math.abs(was(k) - was(k + 1)) / cell, Math.abs(was(k) - was(k + n)) / cell)
    }
  }
  // Hard rock stands steep, and nothing stands steeper; a little is allowed for wear that had not finished.
  expect(steepest).toBeGreaterThan(1.2)
  expect(steepest).toBeLessThan(LAND.hard * 1.25)
})

it('gives hills a steep side and a gentle side', () => {
  // Along each row, a long climb that ends in a sudden fall — or the other way round — is a cuesta or a table's edge.
  const t = world.terrain
  const n = t.resolution
  const cell = t.size / (n - 1)
  let lopsided = 0
  for (let j = 20; j < n - 20; j += 16) {
    for (let i = 40; i < n - 40; i += 8) {
      const k = j * n + i
      if (t.rock[k] < 0.8) continue
      const left = Math.abs(t.height[k] - t.height[k - 24]) / (24 * cell)
      const right = Math.abs(t.height[k] - t.height[k + 24]) / (24 * cell)
      if (Math.max(left, right) > Math.min(left, right) * 3 + 0.05) lopsided++
    }
  }
  expect(lopsided).toBeGreaterThan(20)
})

it('makes the same land from the same seed', () => {
  const again = generateWorld(2026)
  expect(Array.from(again.terrain.height.slice(500_000, 500_200))).toEqual(Array.from(world.terrain.height.slice(500_000, 500_200)))
  expect(Array.from(again.terrain.rock.slice(500_000, 500_200))).toEqual(Array.from(world.terrain.rock.slice(500_000, 500_200)))
})
