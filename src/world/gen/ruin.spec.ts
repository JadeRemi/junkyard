import { beforeAll, expect, it } from 'vitest'
import { random } from '../../core/rng'
import { addGround, CAR, Car, createWorld } from '../../vehicle/car'
import { building, FATES } from '../build/building'
import { cutBox } from '../build/loose'
import { buildRoad } from '../build/road'
import { buildSites } from '../build/sites'
import { sampleGrid } from './terrain'
import type { WorldData } from './types'
import { generateWorld } from './world'

let world: WorldData

beforeAll(async () => {
  await createWorld(1 / 120)
  world = generateWorld(2026)
})

it('wears holes through the worst road, on the ground only, the same for the same seed', () => {
  expect(world.potholes.length).toBeGreaterThan(40)
  expect(generateWorld(2026).potholes).toEqual(world.potholes)
  for (const hole of world.potholes) {
    expect(hole.radius).toBeGreaterThan(0.3)
    expect(hole.radius).toBeLessThan(1.3)
    expect(hole.depth).toBeGreaterThan(0.04)
    expect(hole.depth).toBeLessThan(0.15)
    // On some highway's surface, where that highway is badly worn and not on a bridge.
    let on = false
    for (const road of world.roads) {
      if (road.kind === 'ramp') continue
      for (let i = 1; i < road.count - 1 && !on; i++) {
        if (Math.hypot(road.x[i] - hole.x, road.z[i] - hole.z) > road.width / 2) continue
        on = road.wear[i] >= 0.45 && road.carriage[i] !== 3 && Math.abs(road.y[i] - hole.y) <= (Math.abs(road.bank[i]) * road.width) / 2 + 0.3
      }
    }
    expect(on).toBe(true)
  }
})

it('drops a wheel into a hole by the depth of the hole', async () => {
  const physics = await createWorld(1 / 120)
  addGround(physics)
  const car = new Car(physics, CAR, { x: 0, y: Car.restHeight(CAR) + 0.02, z: 0 })
  const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false }
  const settle = (): number => {
    for (let k = 0; k < 360; k++) {
      car.update(idle, 1 / 120)
      physics.step()
    }
    return car.body.translation().y
  }
  const level = settle()
  // A hole under the whole car: it sits that much lower. Under one side only: it leans that way.
  car.dipAt = () => 0.09
  const sunk = settle()
  expect(level - sunk).toBeGreaterThan(0.07)
  expect(level - sunk).toBeLessThan(0.11)
  car.dipAt = (x) => (x > 0 ? 0.09 : 0)
  settle()
  const r = car.body.rotation()
  const rightY = 2 * (r.x * r.y + r.w * r.z)
  expect(rightY).toBeLessThan(-0.02)
})

it('brings down a span only on a lesser highway, on a viaduct, away from where highways meet', () => {
  const loop = world.roads[0]
  expect(loop.fallen ?? []).toEqual([])
  let spans = 0
  world.roads.forEach((road, r) => {
    for (const [a, b] of road.fallen ?? []) {
      spans++
      expect(road.kind).toBe('secondary')
      expect(b - a).toBe(10)
      for (let i = a - 5; i <= b + 5; i++) expect(road.carriage[i]).toBe(3)
      for (const c of world.crossings) {
        if (c.over === r) expect(Math.abs(c.overStation - a)).toBeGreaterThan(100)
        if (c.under === r) expect(Math.abs(c.underStation - a)).toBeGreaterThan(100)
      }
    }
  })
  expect(spans).toBeGreaterThan(0)
})

it('builds a fallen span as a deck from its pier down to the ground, with the road beyond ending in a drop', () => {
  const road = world.roads.find((r) => (r.fallen ?? []).length > 0)!
  const [a, b] = road.fallen![0]
  const built = buildRoad(road, world.terrain)
  const p = built.surface.positions
  // Twelve numbers a surface quad, one quad a station: the near edge of quad i is station i, taken at the middle of the road.
  const nearY = (i: number): number => (p[i * 12 + 1] + p[i * 12 + 4]) / 2
  const farY = (i: number): number => (p[i * 12 + 7] + p[i * 12 + 10]) / 2
  expect(nearY(a)).toBeCloseTo(road.y[a], 2)
  const ground = sampleGrid(world.terrain, world.terrain.height, road.x[b], road.z[b])
  // Its low end lies on the ground, a deck's thickness up.
  expect(farY(b - 1) - ground).toBeGreaterThan(1.5)
  expect(farY(b - 1) - ground).toBeLessThan(4)
  // It goes down all the way, never up, and no steeper than a car can go down.
  for (let i = a; i < b; i++) {
    expect(farY(i)).toBeLessThanOrEqual(nearY(i) + 1e-3)
    expect((nearY(i) - farY(i)) / road.spacing).toBeLessThan(0.75)
  }
  // The deck beyond is where it always was: a drop of its whole height from the edge.
  expect(nearY(b)).toBeCloseTo(road.y[b], 2)
  expect(nearY(b) - farY(b - 1)).toBeGreaterThan(4)
  // And it can be driven on: it is in what the car can touch.
  expect(built.collision.indices.length).toBeGreaterThan(0)
  // Blocks were dragged across the standing deck before the edge.
  const sites = buildSites({ ...world, obstacles: [], exits: [] })
  const k = b + 5
  const blocks = sites.loose.filter((q) => q.fate === 'crumbles' && Math.hypot(q.x - road.x[k], q.z - road.z[k]) < road.width / 2 + 1 && Math.abs(q.y - road.y[k]) < 1.2)
  expect(blocks.length).toBeGreaterThan(1)
})

it('breaks a box into pieces that fill it exactly, none alike, the same for the same numbers', () => {
  const pieces = cutBox(3.2, 0.18, 2.6, 8, random(4))
  expect(pieces.length).toBeGreaterThanOrEqual(8)
  expect(pieces.length).toBeLessThanOrEqual(12)
  let volume = 0
  const sizes = new Set<string>()
  for (const q of pieces) {
    volume += q.sx * q.sy * q.sz
    expect(Math.abs(q.x) + q.sx / 2).toBeLessThanOrEqual(1.6 + 1e-9)
    expect(Math.abs(q.y) + q.sy / 2).toBeLessThanOrEqual(0.09 + 1e-9)
    expect(Math.abs(q.z) + q.sz / 2).toBeLessThanOrEqual(1.3 + 1e-9)
    expect(Math.min(q.sx, q.sy, q.sz)).toBeGreaterThan(0)
    sizes.add(`${q.sx.toFixed(3)}x${q.sz.toFixed(3)}`)
  }
  expect(volume).toBeCloseTo(3.2 * 0.18 * 2.6, 9)
  // A thin slab is cut across its face, never through its thickness.
  expect(pieces.every((q) => Math.abs(q.sy - 0.18) < 1e-9)).toBe(true)
  expect(sizes.size).toBeGreaterThan(3)
  expect(cutBox(3.2, 0.18, 2.6, 8, random(4))).toEqual(pieces)
  expect(cutBox(1, 1, 1, 1, random(1))).toHaveLength(1)
})

it('opens holes in the walls of some buildings, and tags what breaks, shatters and crumbles', () => {
  let opened = 0
  for (let k = 0; k < 60; k++) {
    const made = building({ x0: -16, x1: 16, z0: -22, z1: 22, height: 96, roadSide: 1 }, k % 2 === 0 ? 'slab' : 'monolith', random(100 + k), 1, FATES[0])
    if (!made.hollow.empty) opened++
  }
  expect(opened).toBeGreaterThan(8)
  expect(opened).toBeLessThan(55)
  const sites = buildSites({ ...world, obstacles: [], exits: [] })
  const by = (fate: string): number => sites.loose.filter((q) => q.fate === fate).length
  expect(by('breaks')).toBeGreaterThan(10)
  expect(by('shatters')).toBeGreaterThan(3)
  expect(by('crumbles')).toBeGreaterThan(20)
  for (const q of sites.loose) if (q.fate === 'breaks') expect(q.needs).toBeGreaterThan(0)
})
