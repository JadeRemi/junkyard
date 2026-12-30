import { expect, it } from 'vitest'
import { blast, cool, fireball, HEAT, lift, overpressure, radiance } from './heat'

it('cools a fireball from white heat to flame in a fraction of a second, and flame to smoke over about one', () => {
  let t = HEAT.core
  let seconds = 0
  while (t > HEAT.flame && seconds < 5) {
    t = cool(t, 1 / 60)
    seconds += 1 / 60
  }
  expect(seconds).toBeGreaterThan(0.1)
  expect(seconds).toBeLessThan(0.7)
  while (t > HEAT.glows && seconds < 10) {
    t = cool(t, 1 / 60)
    seconds += 1 / 60
  }
  expect(seconds).toBeGreaterThan(0.7)
  expect(seconds).toBeLessThan(2.5)
  // It never falls below the air, and the size of the step does not change where it ends up.
  expect(cool(320, 100)).toBe(HEAT.ambient)
  let fine = HEAT.flame
  for (let k = 0; k < 30; k++) fine = cool(fine, 1 / 60)
  expect(cool(HEAT.flame, 0.5)).toBeCloseTo(fine, -1)
  // Wet air takes the heat faster.
  expect(cool(HEAT.flame, 0.3, 1)).toBeLessThan(cool(HEAT.flame, 0.3, 0))
})

it('lifts hot gas by how much hotter it is, and lights it as the fourth power of its temperature', () => {
  expect(lift(HEAT.ambient)).toBe(0)
  expect(lift(HEAT.core)).toBeGreaterThan(lift(HEAT.flame) * 1.8)
  expect(lift(HEAT.flame)).toBeGreaterThan(5)
  expect(lift(HEAT.flame)).toBeLessThan(15)
  expect(radiance(HEAT.glows - 1)).toBe(0)
  expect(radiance(HEAT.flame)).toBeCloseTo(1, 5)
  expect(radiance(HEAT.core) / radiance(HEAT.flame)).toBeCloseTo((HEAT.core / HEAT.flame) ** 4, 5)
})

it('gives a blast the overpressure the fit gives, falling off with distance and scaling with the cube root of the charge', () => {
  // A kilogram of TNT at five metres: a few tens of kilopascals. At one metre: about a megapascal.
  expect(overpressure(1, 5) / 1000).toBeGreaterThan(20)
  expect(overpressure(1, 5) / 1000).toBeLessThan(40)
  expect(overpressure(1, 1) / 1000).toBeGreaterThan(600)
  expect(overpressure(1, 1) / 1000).toBeLessThan(1400)
  for (let r = 1; r < 60; r += 3) expect(overpressure(1, r + 3)).toBeLessThan(overpressure(1, r))
  // Eight times the charge does at twice the distance what one does at one.
  expect(overpressure(8, 10)).toBeCloseTo(overpressure(1, 5), 3)
  const near = blast(1, 3, 6)
  const far = blast(1, 30, 6)
  expect(near.impulse).toBeGreaterThan(far.impulse * 20)
  expect(far.arrives).toBeCloseTo(30 / HEAT.sound, 6)
  // A car's flank three metres from a kilogram is shoved, not thrown: under a metre a second for a tonne and a half.
  expect(near.impulse / 1500).toBeGreaterThan(0.2)
  expect(near.impulse / 1500).toBeLessThan(1.5)
  expect(fireball(8)).toBeCloseTo(fireball(1) * 2, 6)
})
