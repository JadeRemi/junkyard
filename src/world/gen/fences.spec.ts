import { MeshStandardNodeMaterial } from 'three/webgpu'
import { beforeAll, expect, it } from 'vitest'
import { Fences } from '../../lab/fences'
import { FENCE } from './fences'
import { clearGrid, groundAt, isClear } from './scatter'
import { sampleGrid } from './terrain'
import type { WorldData } from './types'
import { generateWorld } from './world'

let world: WorldData

beforeAll(() => {
  world = generateWorld(2026)
})

it('runs long fences over the high ground, each section post to post on the ground, clear of everything built', () => {
  const f = world.fences
  const count = f.length / FENCE.stride
  expect(count).toBeGreaterThan(900)
  const taken = clearGrid(world)
  const t = world.terrain
  let runs = 1
  let longest = 0
  let run = 1
  let leaning = 0
  let gone = 0
  for (let i = 0; i < count; i++) {
    const o = i * FENCE.stride
    // Three metres, post to post; both posts on the ground that is drawn; not too steep to carry a fence.
    expect(Math.hypot(f[o + 3] - f[o], f[o + 5] - f[o + 2])).toBeCloseTo(FENCE.section, 2)
    expect(f[o + 1]).toBeCloseTo(groundAt(t, f[o], f[o + 2]), 3)
    expect(f[o + 4]).toBeCloseTo(groundAt(t, f[o + 3], f[o + 5]), 3)
    expect(Math.abs(f[o + 4] - f[o + 1]) / FENCE.section).toBeLessThanOrEqual(FENCE.steepest + 1e-6)
    for (const [x, z] of [[f[o], f[o + 2]], [f[o + 3], f[o + 5]]]) {
      expect(isClear(taken, world.size, x, z)).toBe(false)
      expect(sampleGrid(t, t.city, x, z)).toBeLessThan(0.02)
    }
    if (f[o + 7] === 2) gone++
    else if (f[o + 7] !== 0) leaning++
    if (i > 0 && Math.hypot(f[o] - f[o - FENCE.stride + 3], f[o + 2] - f[o - FENCE.stride + 5]) < 1e-3) run++
    else if (i > 0) {
      runs++
      longest = Math.max(longest, run)
      expect(run).toBeGreaterThanOrEqual(FENCE.sections[0])
      run = 1
    }
  }
  expect(runs).toBeGreaterThan(25)
  expect(Math.max(longest, run)).toBeGreaterThan(40)
  // Of every state of repair: most standing, some leaning, some gone.
  expect(leaning).toBeGreaterThan(count * 0.05)
  expect(gone).toBeGreaterThan(count * 0.02)
  expect(gone + leaning).toBeLessThan(count * 0.7)
  expect(Array.from(generateWorld(2026).fences)).toEqual(Array.from(f))
})

it('goes down under a car, the way the car was going, and takes its neighbours part of the way', () => {
  // Five sections in a line along x, standing.
  const data: number[] = []
  for (let k = 0; k < 5; k++) data.push(k * 3, 0, 0, k * 3 + 3, 0, 0, 0.2, 0)
  const fences = new Fences(new Float32Array(data), new MeshStandardNodeMaterial())
  expect(fences.sections).toBe(5)
  // Too slow, or passing beside it: nothing.
  expect(fences.strike(7.5, 0, 0, 0.5).length).toBe(0)
  expect(fences.strike(7.5, 6, 0, 20).length).toBe(0)
  const hit = fences.strike(7.5, 0.4, 0, 20)
  expect(hit.length).toBe(1)
  expect(hit[0].x).toBeCloseTo(7.5, 1)
  for (let step = 0; step < 60; step++) fences.update(1 / 60)
  expect(fences.down).toBe(1)
  // Down already, it is not struck again.
  expect(fences.strike(7.5, 0.4, 0, 20).length).toBe(0)
})
