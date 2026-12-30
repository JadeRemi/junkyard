import { beforeAll, expect, it } from 'vitest'
import type { Controls } from '../core/input'
import { addGround, CAR, Car, createWorld, EARTH } from './car'
import { buoyancy, Intake, WADE, wetGrip, wheelDrag } from './wading'

const STEP = 1 / 120
const IDLE: Controls = { throttle: 0, brake: 0, steer: 0, handbrake: false }

async function rig(water: (x: number, z: number) => { level: number; vx: number; vz: number } | null) {
  const world = await createWorld(STEP)
  addGround(world)
  const car = new Car(world, CAR, { x: 0, y: Car.restHeight(CAR) + 0.02, z: 0 })
  car.surface = EARTH
  car.waterAt = water
  const run = (seconds: number, drive: () => Controls): void => {
    for (let i = 0; i < Math.round(seconds / STEP); i++) {
      car.update(drive(), STEP)
      world.step()
    }
  }
  run(1.5, () => IDLE)
  return { car, run }
}

/** A ford across the way ahead: forty metres of water of one depth, beginning twenty metres on. */
const fordOf = (depth: number) => (_x: number, z: number) => (z < -20 && z > -60 ? { level: depth, vx: 0, vz: 0 } : null)

beforeAll(async () => {
  await createWorld(STEP)
})

it('water costs grip by its depth and drags by the square of the speed', () => {
  expect(wetGrip(0)).toBe(1)
  expect(wetGrip(0.2)).toBeLessThan(1)
  expect(wetGrip(2)).toBeCloseTo(1 - WADE.gripLoss)
  expect(wheelDrag(0.3, 0.34, 20) / wheelDrag(0.3, 0.34, 10)).toBeCloseTo(4)
  expect(wheelDrag(0, 0.34, 20)).toBe(0)
  expect(buoyancy(1, 0.5)).toBeGreaterThan(buoyancy(1, 0.2))
})

it('an intake under water stops the engine, and it runs again a while after it is out', () => {
  const intake = new Intake()
  expect(intake.update(true, WADE.drown * 0.5)).toBe(true)
  expect(intake.update(true, WADE.drown)).toBe(false)
  expect(intake.update(false, WADE.restart * 0.5)).toBe(false)
  expect(intake.update(false, WADE.restart)).toBe(true)
})

it('a ford 0.4 m deep is crossed at walking pace', async () => {
  const { car, run } = await rig(fordOf(0.4))
  run(45, () => ({ ...IDLE, throttle: car.telemetry.speed < 2.6 ? 0.22 : 0 }))
  expect(car.body.translation().z).toBeLessThan(-62)
  expect(car.wading.stalled).toBe(false)
  expect(Math.abs(car.body.translation().x)).toBeLessThan(2)
})

it('the same ford taken at 100 km/h stops the car in it', async () => {
  const { car, run } = await rig(fordOf(0.4))
  car.warp(100 / 3.6)
  let fastest = 0
  let inWater = false
  for (let i = 0; i < 6 * 120; i++) {
    run(STEP, () => IDLE)
    const z = car.body.translation().z
    if (z < -20 && z > -60) inWater = true
    if (z <= -58) fastest = Math.max(fastest, Math.abs(car.telemetry.speed))
  }
  expect(inWater).toBe(true)
  expect(fastest * 3.6).toBeLessThan(15)
  // It is slowed, not thrown: still on its wheels, the right way up.
  const rot = car.body.rotation()
  expect(1 - 2 * (rot.x * rot.x + rot.z * rot.z)).toBeGreaterThan(0.9)
})

it('in deep water the car floats, is carried by the stream, fills, and its engine drowns', async () => {
  const { car, run } = await rig(() => ({ level: 1.7, vx: 1.2, vz: 0 }))
  run(2.5, () => IDLE)
  expect(car.wading.afloat).toBeGreaterThan(0.2)
  expect(car.wheels.every((w) => !w.onGround)).toBe(true)
  expect(car.body.linvel().x).toBeGreaterThan(0.3)
  run(14, () => IDLE)
  expect(car.wading.stalled).toBe(true)
  expect(car.wheels.some((w) => w.onGround)).toBe(true)
})

it('a raised intake keeps the engine alive where a plain one drowns', async () => {
  const still = () => ({ level: 1.3, vx: 0, vz: 0 })
  const plain = await rig(still)
  plain.run(14, () => IDLE)
  expect(plain.car.wading.stalled).toBe(true)
  const raised = await rig(still)
  raised.car.fitted.snorkel = true
  raised.run(14, () => IDLE)
  expect(raised.car.wading.stalled).toBe(false)
})
