import { expect, it } from 'vitest'
import { magic, peakSlip, relax, ROAD_TYRE, slipAngle, slipRatio, tyreForce, type Curve } from './tyre'

const DRY: Curve = { B: 10, C: 1.9, D: 1, E: 0.97 }
const WET: Curve = { B: 12, C: 2.3, D: 0.82, E: 1 }
const ROAD = { grip: 1, rollingResistance: 0.012 }
const LOAD = ROAD_TYRE.ratedLoad

it('gives no force at no slip and the opposite force for the opposite slip', () => {
  expect(magic(DRY, 0)).toBe(0)
  for (const x of [0.02, 0.1, 0.5, 1]) expect(magic(DRY, -x)).toBeCloseTo(-magic(DRY, x), 12)
})

it('peaks at the published friction for dry and wet tarmac, then falls away', () => {
  const dry = peakSlip(DRY)
  expect(dry).toBeGreaterThan(0.05)
  expect(dry).toBeLessThan(0.25)
  expect(magic(DRY, dry)).toBeCloseTo(1, 3)
  expect(magic(WET, peakSlip(WET))).toBeCloseTo(0.82, 3)
  expect(magic(DRY, 1)).toBeLessThan(magic(DRY, dry))
  expect(magic(DRY, dry * 0.5)).toBeLessThan(magic(DRY, dry))
})

it('matches the pure curves when only one slip is present', () => {
  const k = 0.06
  const a = 0.05
  expect(tyreForce(ROAD_TYRE, ROAD, LOAD, k, 0).fx).toBeCloseTo(magic(ROAD_TYRE.longitudinal, k) * LOAD, 6)
  expect(tyreForce(ROAD_TYRE, ROAD, LOAD, k, 0).fy).toBeCloseTo(0, 9)
  expect(tyreForce(ROAD_TYRE, ROAD, LOAD, 0, a).fy).toBeCloseTo(-magic(ROAD_TYRE.lateral, Math.tan(a)) * LOAD, 6)
  expect(tyreForce(ROAD_TYRE, ROAD, LOAD, 0, a).fx).toBeCloseTo(0, 9)
})

it('never exceeds the grip available, whatever the mix of slips', () => {
  const limit = Math.max(ROAD_TYRE.longitudinal.D, ROAD_TYRE.lateral.D) * LOAD * 1.0001
  for (let k = -1; k <= 1; k += 0.05) {
    for (let a = -0.6; a <= 0.6; a += 0.05) {
      const f = tyreForce(ROAD_TYRE, ROAD, LOAD, k, a)
      expect(Math.hypot(f.fx, f.fy)).toBeLessThanOrEqual(limit)
    }
  }
})

it('loses cornering force when braked in a corner, and braking force when cornered', () => {
  const corner = Math.abs(tyreForce(ROAD_TYRE, ROAD, LOAD, 0, 0.08).fy)
  const both = tyreForce(ROAD_TYRE, ROAD, LOAD, -0.1, 0.08)
  expect(Math.abs(both.fy)).toBeLessThan(corner * 0.9)
  expect(Math.abs(both.fx)).toBeLessThan(Math.abs(tyreForce(ROAD_TYRE, ROAD, LOAD, -0.1, 0).fx))
  expect(both.fx).toBeLessThan(0)
  expect(both.fy).toBeLessThan(0)
})

it('grips less per newton under more load, less on a poor surface, and not at all off the ground', () => {
  const one = tyreForce(ROAD_TYRE, ROAD, LOAD, 0.1, 0).fx
  const two = tyreForce(ROAD_TYRE, ROAD, LOAD * 2, 0.1, 0).fx
  expect(two).toBeGreaterThan(one)
  expect(two).toBeLessThan(one * 2)
  expect(tyreForce(ROAD_TYRE, { grip: 0.6, rollingResistance: 0.03 }, LOAD, 0.1, 0).fx).toBeCloseTo(one * 0.6, 6)
  expect(tyreForce(ROAD_TYRE, ROAD, 0, 0.1, 0.1)).toEqual({ fx: 0, fy: 0 })
})

it('keeps slip finite at rest and reads zero when rolling freely', () => {
  expect(slipRatio(0, 0)).toBe(0)
  expect(Number.isFinite(slipRatio(5, 0))).toBe(true)
  expect(slipRatio(20, 20)).toBe(0)
  expect(slipRatio(0, 20)).toBe(-1)
  expect(slipAngle(30, 0)).toBe(0)
  expect(Number.isFinite(slipAngle(0, 2))).toBe(true)
  expect(slipAngle(30, 3)).toBeCloseTo(Math.atan(0.1), 9)
})

it('builds slip up over distance without overshoot, even with a huge step or at a standstill', () => {
  let slip = 0
  for (let i = 0; i < 12; i++) {
    const next = relax(slip, 0.1, 30, 0.45, 1 / 480)
    expect(next).toBeGreaterThan(slip)
    expect(next).toBeLessThanOrEqual(0.1)
    slip = next
  }
  const rolled = 30 * (12 / 480)
  expect(slip).toBeCloseTo(0.1 * (1 - Math.exp(-rolled / 0.45)), 9)
  expect(relax(0, 0.1, 30, 0.45, 10)).toBeCloseTo(0.1, 9)
  expect(relax(0, 0.1, 0, 0.45, 0.1)).toBeGreaterThan(0)
})
