import { expect, it } from 'vitest'
import { random } from '../core/rng'
import { GUN, Rounds, Trigger, type Cast } from './ballistics'

const DT = 1 / 120
const NOTHING: Cast = () => null

/** Level ground at y = 0, met from above. */
const GROUND: Cast = (_x, y, _z, _dx, dy, _dz, max) => {
  if (dy >= 0) return null
  const distance = -y / dy
  return distance >= 0 && distance <= max ? { distance, nx: 0, ny: 1, nz: 0, what: 'ground' } : null
}

it('fires at its rate while the trigger is held, and at once on the first pull', () => {
  const trigger = new Trigger()
  expect(trigger.pull(DT, true)).toBe(1)
  let shots = 1
  for (let k = 1; k < 120; k++) shots += trigger.pull(DT, true)
  expect(shots).toBeGreaterThanOrEqual(GUN.rate)
  expect(shots).toBeLessThanOrEqual(GUN.rate + 1)
  expect(trigger.pull(DT, false)).toBe(0)
})

it('cannot be made to fire faster by tapping', () => {
  const trigger = new Trigger()
  let shots = 0
  for (let k = 0; k < 240; k++) shots += trigger.pull(DT, k % 2 === 0)
  expect(shots).toBeLessThanOrEqual(GUN.rate * 2 + 1)
})

it('opens its cone under sustained fire and while swinging, and closes it again at rest', () => {
  const trigger = new Trigger()
  const cold = trigger.spread(0)
  expect(cold).toBeCloseTo(GUN.spread, 6)
  expect(trigger.spread(1.5)).toBeGreaterThan(cold * 3)
  for (let k = 0; k < 120 * 3; k++) trigger.pull(DT, true)
  expect(trigger.spread(0)).toBeCloseTo(GUN.spreadHot, 6)
  for (let k = 0; k < 120 * 2; k++) trigger.pull(DT, false)
  expect(trigger.spread(0)).toBeCloseTo(cold, 6)
})

it('throws a round that slows and drops as it flies', () => {
  const rounds = new Rounds()
  const r = rounds.fire(0, 2, 0, 0, 0, -1, 0, [0, 0, 0], random(1))
  expect(Math.hypot(r.vx, r.vy, r.vz)).toBeCloseTo(GUN.muzzle, 6)
  for (let k = 0; k < 60; k++) rounds.step(DT, NOTHING)
  // Half a second: most of 320 m downrange, about 1.2 m of drop, and slower than it left.
  expect(-r.z).toBeGreaterThan(250)
  expect(-r.z).toBeLessThan(320)
  expect(2 - r.y).toBeGreaterThan(0.9)
  expect(2 - r.y).toBeLessThan(1.5)
  expect(Math.hypot(r.vx, r.vy, r.vz)).toBeLessThan(GUN.muzzle * 0.85)
  expect(r.live).toBe(true)
})

it('carries the speed of the car that fired it', () => {
  const rounds = new Rounds()
  const r = rounds.fire(0, 2, 0, 0, 0, -1, 0, [30, 0, -50], random(1))
  expect(r.vx).toBeCloseTo(30, 6)
  expect(r.vz).toBeCloseTo(-GUN.muzzle - 50, 6)
})

it('scatters rounds in a cone of the width asked for, the same for the same seed', () => {
  const offsets = (seed: number): number[] => {
    const rounds = new Rounds()
    const rnd = random(seed)
    const list: number[] = []
    for (let k = 0; k < 90; k++) {
      const r = rounds.fire(0, 0, 0, 0, 0, -1, 0.01, [0, 0, 0], rnd)
      list.push(Math.hypot(r.vx, r.vy) / GUN.muzzle)
    }
    return list
  }
  const a = offsets(5)
  expect(offsets(5)).toEqual(a)
  const mean = a.reduce((s, v) => s + v, 0) / a.length
  // The mean miss of a two-axis Gaussian is 1.25 standard deviations.
  expect(mean).toBeGreaterThan(0.009)
  expect(mean).toBeLessThan(0.016)
  expect(Math.max(...a)).toBeLessThan(0.05)
})

it('stops at what it meets, exactly on the surface, however fast it is going', () => {
  const rounds = new Rounds()
  const down = Math.SQRT1_2
  rounds.fire(0, 3, 0, 0, -down, -down, 0, [0, 0, 0], random(1))
  let strikes = rounds.step(DT, GROUND)
  for (let k = 0; k < 10 && strikes.length === 0; k++) strikes = rounds.step(DT, GROUND)
  expect(strikes).toHaveLength(1)
  expect(strikes[0].y).toBeCloseTo(0, 6)
  expect(strikes[0].glanced).toBe(false)
  expect(strikes[0].what).toBe('ground')
  expect(-strikes[0].z).toBeGreaterThan(2.9)
  expect(-strikes[0].z).toBeLessThan(3.1)
  expect(rounds.flying).toBe(0)
})

it('skips off a surface it meets at a shallow angle, slower and climbing', () => {
  const rounds = new Rounds()
  const angle = 0.05
  const r = rounds.fire(0, 0.5, 0, 0, -Math.sin(angle), -Math.cos(angle), 0, [0, 0, 0], random(1))
  let strikes = rounds.step(DT, GROUND)
  for (let k = 0; k < 10 && strikes.length === 0; k++) strikes = rounds.step(DT, GROUND)
  expect(strikes).toHaveLength(1)
  expect(strikes[0].glanced).toBe(true)
  expect(r.live).toBe(true)
  expect(r.vy).toBeGreaterThan(0)
  expect(Math.hypot(r.vx, r.vy, r.vz)).toBeLessThan(GUN.muzzle * 0.7)
  expect(r.y).toBeGreaterThan(0)
})

it('gives up rounds that fly too long and never holds more than its pool', () => {
  const rounds = new Rounds()
  const rnd = random(3)
  for (let k = 0; k < GUN.capacity * 2; k++) rounds.fire(0, 1000, 0, 0, 1, 0, 0, [0, 0, 0], rnd)
  expect(rounds.flying).toBe(GUN.capacity)
  for (let k = 0; k < Math.ceil((GUN.life + 0.1) / DT); k++) rounds.step(DT, NOTHING)
  expect(rounds.flying).toBe(0)
})
