import { expect, it } from 'vitest'
import type { Controls } from '../../core/input'
import { addGround, CAR, Car, createWorld, RAPIER } from '../../vehicle/car'
import { blowStrength, detectBlow } from '../../vehicle/damage'
import { generateWorld } from '../gen/world'
import { looseBody, propRotation, type LooseProp } from './loose'
import { buildSites } from './sites'

const STEP = 1 / 120
const IDLE: Controls = { throttle: 0, brake: 0, steer: 0, handbrake: false }
const drum = (z: number): LooseProp => ({ skin: 'hull', x: 0, y: 0.46, z, sx: 0.58, sy: 0.88, sz: 0.58, yaw: 0.3, tilt: 0, mass: 26 })
const block = (z: number): LooseProp => ({ skin: 'cast', x: 0, y: 0.43, z, sx: 2.4, sy: 0.82, sz: 0.62, yaw: 0, tilt: 0, mass: 1700 })

async function drive(prop: LooseProp, speed: number) {
  const world = await createWorld(STEP)
  addGround(world)
  const body = looseBody(world, RAPIER, prop)
  const car = new Car(world, CAR, { x: 0, y: Car.restHeight(CAR) + 0.02, z: 0 })
  for (let i = 0; i < 120; i++) {
    car.update(IDLE, STEP)
    world.step()
  }
  const asleepBefore = body.isSleeping()
  const restedAt = { ...body.translation() }
  car.warp(speed)
  let hardest = 0
  let slowest = speed
  for (let i = 0; i < 3 * 120; i++) {
    car.update(IDLE, STEP)
    const v0 = car.body.linvel()
    const before = { x: v0.x, y: v0.y, z: v0.z }
    world.step()
    const blow = detectBlow(before, car.body.linvel())
    if (blow) hardest = Math.max(hardest, blowStrength(blow.speed))
    slowest = Math.min(slowest, car.telemetry.speed)
  }
  return { body, car, asleepBefore, restedAt, hardest, slowest }
}

it('turns a prop the way it was built: leaned, then turned', () => {
  const q = propRotation(Math.PI / 2, 0)
  expect(q.y).toBeCloseTo(Math.SQRT1_2, 6)
  expect(q.w).toBeCloseTo(Math.SQRT1_2, 6)
  expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1, 9)
  const leaned = propRotation(0.7, 0.4)
  expect(Math.hypot(leaned.x, leaned.y, leaned.z, leaned.w)).toBeCloseTo(1, 9)
  expect(Math.abs(leaned.x)).toBeGreaterThan(0.1)
})

it('leaves a prop asleep and exactly where it stands until something touches it', async () => {
  const world = await createWorld(STEP)
  addGround(world)
  const body = looseBody(world, RAPIER, drum(-20))
  const from = { ...body.translation() }
  for (let i = 0; i < 10 * 120; i++) world.step()
  expect(body.isSleeping()).toBe(true)
  expect(body.translation()).toEqual(from)
})

it('sends a drum flying and barely slows the car', async () => {
  const hit = await drive(drum(-30), 25)
  expect(hit.asleepBefore).toBe(true)
  const moved = Math.hypot(hit.body.translation().x - hit.restedAt.x, hit.body.translation().z - hit.restedAt.z)
  expect(moved).toBeGreaterThan(6)
  // Against the same three seconds of coasting with nothing in the way.
  const clear = await drive(drum(400), 25)
  expect(clear.hardest).toBe(0)
  expect(clear.slowest - hit.slowest).toBeLessThan(1)
  // A drum is a nudge to a car: it may mark it, it does not dent it badly.
  expect(hit.hardest).toBeLessThan(0.25)
})

it('is stopped hard by a concrete block, which it only shoves a little', async () => {
  const hit = await drive(block(-30), 25)
  const moved = Math.hypot(hit.body.translation().x - hit.restedAt.x, hit.body.translation().z - hit.restedAt.z)
  expect(moved).toBeGreaterThan(0.3)
  expect(moved).toBeLessThan(25)
  const clear = await drive(block(400), 25)
  expect(clear.slowest - hit.slowest).toBeGreaterThan(5)
  expect(hit.hardest).toBeGreaterThan(0.5)
})

it('fills the wastes with things to knock over, each with a believable mass, none on a road', () => {
  const world = generateWorld(2026)
  const sites = buildSites({ ...world, obstacles: [], exits: world.exits.filter((e) => e.kind !== 'break'), roads: world.roads.map((r) => ({ ...r, fallen: undefined, gaps: undefined })) })
  expect(sites.loose.length).toBeGreaterThan(600)
  expect(sites.loose.length).toBeLessThan(9000)
  expect(sites.solids.length).toBeGreaterThan(300)
  for (const p of sites.loose) {
    expect(p.mass).toBeGreaterThan(5)
    expect(p.mass).toBeLessThan(6000)
    expect(Number.isFinite(p.x + p.y + p.z + p.yaw + p.tilt)).toBe(true)
    const density = p.mass / (p.sx * p.sy * p.sz)
    expect(density).toBeGreaterThan(20)
    expect(density).toBeLessThan(9000)
  }
  for (const p of sites.loose) {
    for (const road of world.roads) {
      for (let i = 0; i < road.count; i += 4) {
        if (Math.hypot(p.x - road.x[i], p.z - road.z[i]) < road.width / 2 - 1) expect(p.y).toBeLessThan(road.y[i] - 0.2)
      }
    }
  }
})
