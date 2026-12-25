import { expect, it } from 'vitest'
import { AMBIENCE } from './ambience'
import { clockText, daylight, sunAt } from './daylight'

it('puts the sun due south and 45° up at noon, and on the horizon at six', () => {
  const noon = sunAt(12)
  expect(noon.elevation).toBeCloseTo(45, 4)
  expect(noon.azimuth).toBeCloseTo(180, 4)
  expect(sunAt(6).elevation).toBeCloseTo(0, 4)
  expect(sunAt(18).elevation).toBeCloseTo(0, 4)
  expect(sunAt(6).azimuth).toBeCloseTo(90, 3)
  expect(sunAt(18).azimuth).toBeCloseTo(270, 3)
  expect(sunAt(0).elevation).toBeCloseTo(-45, 4)
})

it('moves the sun smoothly, east to west, never jumping', () => {
  let last = sunAt(6.2)
  for (let h = 6.3; h < 17.8; h += 0.1) {
    const now = sunAt(h)
    expect(now.azimuth).toBeGreaterThan(last.azimuth)
    expect(Math.abs(now.elevation - last.elevation)).toBeLessThan(1.6)
    last = now
  }
})

it('is day at noon, night at midnight, and in between at dusk', () => {
  expect(daylight(AMBIENCE.badlands, 12).night).toBeCloseTo(0, 6)
  expect(daylight(AMBIENCE.badlands, 0).night).toBeCloseTo(1, 6)
  const dusk = daylight(AMBIENCE.badlands, 18.1).night
  expect(dusk).toBeGreaterThan(0.1)
  expect(dusk).toBeLessThan(0.9)
})

it('never lets the light or the eye jump as the hours pass, and keeps night much darker than day', () => {
  let last = daylight(AMBIENCE.city, 0)
  const lit = (d: ReturnType<typeof daylight>): number => (d.ambience.sunStrength + d.ambience.skyLight * 3) * d.ambience.exposure
  for (let h = 0.05; h < 24; h += 0.05) {
    const now = daylight(AMBIENCE.city, h)
    expect(Math.abs(now.ambience.exposure - last.ambience.exposure)).toBeLessThan(0.12)
    expect(Math.abs(now.ambience.sunStrength - last.ambience.sunStrength)).toBeLessThan(1.1)
    expect(now.ambience.sunElevation).toBeGreaterThan(2)
    last = now
  }
  expect(lit(daylight(AMBIENCE.city, 0))).toBeLessThan(lit(daylight(AMBIENCE.city, 12)) * 0.25)
})

it('leaves the place it was given untouched', () => {
  const before = AMBIENCE.badlands.sunColour.clone()
  daylight(AMBIENCE.badlands, 18.5)
  expect(AMBIENCE.badlands.sunColour.equals(before)).toBe(true)
  expect(AMBIENCE.badlands.sunElevation).toBe(46)
})

it('writes the clock', () => {
  expect(clockText(16.5)).toBe('16:30')
  expect(clockText(0)).toBe('00:00')
  expect(clockText(23.99)).toBe('23:59')
})
