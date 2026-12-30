import { Scene } from 'three/webgpu'
import { expect, it } from 'vitest'
import { Blaze, BLAZE } from './blaze'
import { fireball } from './heat'

it('a blast cloud swells and then stops: it never grows to the size of the country', () => {
  const blaze = new Blaze(new Scene(), 400)
  const kilograms = 6
  blaze.burst(0, 10, 0, kilograms)
  const reach = fireball(kilograms)
  let most = 0
  for (let t = 0; t < 9; t += 1 / 60) {
    blaze.update(1 / 60, 2, 1)
    most = Math.max(most, blaze.widest)
  }
  expect(most).toBeGreaterThan(reach)
  expect(most).toBeLessThanOrEqual(reach * 1.2 * BLAZE.largest + 1e-6)
  expect(most).toBeLessThan(20)
  expect(blaze.count).toBe(0)
})

it('smoke from something burning stays the size of what burns', () => {
  const blaze = new Blaze(new Scene(), 400)
  let most = 0
  for (let t = 0; t < 12; t += 1 / 60) {
    if (Math.random() < 0.3) blaze.smoke(0, 2, 0, 1.4)
    blaze.update(1 / 60, 0, 0)
    most = Math.max(most, blaze.widest)
  }
  expect(most).toBeLessThan(1.4 * 0.9 * BLAZE.largest)
  expect(most).toBeGreaterThan(1)
})
