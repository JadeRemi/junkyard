import { expect, it } from 'vitest'
import { TURRET, TurretAim, lowestAt } from './turret'

const DT = 1 / 120

function run(aim: TurretAim, seconds: number, yaw: number, pitch: number, each?: () => void): void {
  for (let k = 0; k < Math.round(seconds / DT); k++) {
    aim.step(DT, yaw, pitch)
    each?.()
  }
}

function raised(): TurretAim {
  const aim = new TurretAim()
  aim.toggle()
  run(aim, TURRET.deploy + 0.1, 0, 0.1)
  return aim
}

it('stays in the roof until asked, then takes its time to rise before it turns', () => {
  const aim = new TurretAim()
  run(aim, 1, 1, 0.5)
  expect(aim.raised).toBe(0)
  expect(aim.yaw).toBe(0)
  aim.toggle()
  run(aim, TURRET.deploy * 0.5, 1, 0.5)
  expect(aim.raised).toBeGreaterThan(0.4)
  expect(aim.raised).toBeLessThan(0.6)
  expect(aim.yaw).toBe(0)
  run(aim, TURRET.deploy, 1, 0.5)
  expect(aim.raised).toBe(1)
  expect(aim.yaw).toBeGreaterThan(0)
})

it('swings onto its target and settles there without hunting', () => {
  const aim = raised()
  run(aim, 2.5, 1.9, 0.6)
  expect(aim.yaw).toBeCloseTo(1.9, 2)
  expect(aim.pitch).toBeCloseTo(0.6, 2)
  expect(aim.settled()).toBe(true)
  expect(Math.abs(aim.yawRate)).toBeLessThan(0.02)
})

it('never turns faster than its motors allow, and overshoots only slightly', () => {
  const aim = raised()
  let fastest = 0
  let furthest = 0
  run(aim, 3, 2.4, 0.4, () => {
    fastest = Math.max(fastest, Math.abs(aim.yawRate))
    furthest = Math.max(furthest, aim.yaw)
  })
  expect(fastest).toBeLessThanOrEqual(TURRET.yawRate + 1e-9)
  expect(fastest).toBeGreaterThan(TURRET.yawRate * 0.9)
  expect(furthest).toBeLessThan(2.4 + 0.03)
})

it('goes the short way round', () => {
  const aim = raised()
  run(aim, 2.5, 3.0, 0.2)
  let turned = 0
  let last = aim.yaw
  run(aim, 2.5, -3.0, 0.2, () => {
    turned += Math.abs(Math.atan2(Math.sin(aim.yaw - last), Math.cos(aim.yaw - last)))
    last = aim.yaw
  })
  expect(turned).toBeLessThan(0.4)
  expect(Math.abs(Math.atan2(Math.sin(aim.yaw + 3), Math.cos(aim.yaw + 3)))).toBeLessThan(0.02)
})

it('keeps the barrel off the roof fore and aft, and lets it dip to the sides', () => {
  const aim = raised()
  run(aim, 2, 0, -1)
  expect(aim.pitch).toBeCloseTo(TURRET.overRoof, 3)
  run(aim, 2.5, Math.PI / 2, -1)
  expect(aim.pitch).toBeCloseTo(TURRET.lowest, 2)
  run(aim, 3, Math.PI, -1, () => expect(aim.pitch).toBeGreaterThanOrEqual(lowestAt(aim.yaw) - 1e-9))
  expect(aim.pitch).toBeCloseTo(TURRET.overRoof, 2)
  run(aim, 2.5, 1, 3)
  expect(aim.pitch).toBeCloseTo(TURRET.highest, 3)
})

it('faces forward and level before it sinks back into the roof', () => {
  const aim = raised()
  run(aim, 2.5, 2.2, 0.9)
  aim.toggle()
  let sankTurned = false
  run(aim, 4, 2.2, 0.9, () => {
    if (aim.raised < 1 && Math.abs(aim.yaw) > 0.06) sankTurned = true
  })
  expect(sankTurned).toBe(false)
  expect(aim.raised).toBe(0)
  expect(Math.abs(aim.yaw)).toBeLessThan(0.05)
})
