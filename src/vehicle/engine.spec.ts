import { expect, it } from 'vitest'
import { bestGear, CAR_BODY, CAR_DRIVELINE, driveForce, enginePower, engineTorque, roadLoad, rpmAt, topSpeed } from './engine'

const engine = CAR_DRIVELINE.engine

it('makes about 427 kW near 6000 rpm and nothing past the redline', () => {
  let peak = 0
  let at = 0
  for (let rpm = 1000; rpm <= engine.redline; rpm += 50) {
    const p = enginePower(engine, rpm)
    if (p > peak) {
      peak = p
      at = rpm
    }
  }
  expect(peak / 1000).toBeGreaterThan(415)
  expect(peak / 1000).toBeLessThan(440)
  expect(at).toBeGreaterThanOrEqual(5500)
  expect(at).toBeLessThanOrEqual(6500)
  expect(engineTorque(engine, engine.redline + 1, 1)).toBe(0)
})

it('pushes at full throttle, holds back with it shut, and blends between', () => {
  for (let rpm = 1000; rpm < engine.redline; rpm += 250) {
    expect(engineTorque(engine, rpm, 1)).toBeGreaterThan(0)
    expect(engineTorque(engine, rpm, 0)).toBeLessThan(0)
    const half = engineTorque(engine, rpm, 0.5)
    expect(half).toBeLessThan(engineTorque(engine, rpm, 1))
    expect(half).toBeGreaterThan(engineTorque(engine, rpm, 0))
  }
  expect(engineTorque(engine, 3000, 7)).toBe(engineTorque(engine, 3000, 1))
})

it('tops out between 325 and 340 km/h in top gear, on gearing rather than power', () => {
  const top = topSpeed(CAR_DRIVELINE, CAR_BODY)
  expect(top.speed * 3.6).toBeGreaterThan(325)
  expect(top.speed * 3.6).toBeLessThan(340)
  expect(top.gear).toBe(CAR_DRIVELINE.gears.length)
  expect(top.limitedBy).toBe('gearing')
  expect(rpmAt(CAR_DRIVELINE, top.gear, top.speed)).toBeLessThanOrEqual(engine.redline + 1)
})

it('has push to spare at 200 km/h and picks lower gears at lower speeds', () => {
  const v = 200 / 3.6
  const gear = bestGear(CAR_DRIVELINE, v)
  expect(driveForce(CAR_DRIVELINE, gear, v, 1)).toBeGreaterThan(roadLoad(CAR_BODY, v) * 1.3)
  expect(bestGear(CAR_DRIVELINE, 10)).toBe(1)
  expect(bestGear(CAR_DRIVELINE, 40)).toBeGreaterThan(1)
  expect(bestGear(CAR_DRIVELINE, 40)).toBeLessThan(gear + 1)
})

it('could pull about one g off the line in first, so traction, not the engine, limits the launch', () => {
  const push = driveForce(CAR_DRIVELINE, 1, 8, 1)
  expect(push / (CAR_BODY.mass * 9.81)).toBeGreaterThan(0.9)
})
