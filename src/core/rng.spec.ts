import { expect, it } from 'vitest'
import { random, stream } from './rng'

const take = (next: () => number, n: number): number[] => Array.from({ length: n }, next)

it('repeats for the same seed and differs for another', () => {
  expect(take(random(7), 5)).toEqual(take(random(7), 5))
  expect(take(random(7), 5)).not.toEqual(take(random(8), 5))
})

it('stays in range and spreads evenly', () => {
  const values = take(random(123), 20000)
  expect(Math.min(...values)).toBeGreaterThanOrEqual(0)
  expect(Math.max(...values)).toBeLessThan(1)
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  expect(mean).toBeGreaterThan(0.49)
  expect(mean).toBeLessThan(0.51)
  const tenths = new Array<number>(10).fill(0)
  for (const v of values) tenths[Math.floor(v * 10)]++
  for (const count of tenths) expect(Math.abs(count - 2000)).toBeLessThan(200)
})

it('gives each tag and index its own stream, the same whatever was drawn before', () => {
  const tile = take(stream(42, 'city', 3, 9), 4)
  const other = random(42)
  take(other, 100)
  expect(take(stream(42, 'city', 3, 9), 4)).toEqual(tile)
  expect(take(stream(42, 'city', 9, 3), 4)).not.toEqual(tile)
  expect(take(stream(42, 'roads', 3, 9), 4)).not.toEqual(tile)
  expect(take(stream(43, 'city', 3, 9), 4)).not.toEqual(tile)
})

it('does not line neighbouring seeds up', () => {
  const firsts = Array.from({ length: 200 }, (_, seed) => random(seed)())
  let rising = 0
  for (let i = 1; i < firsts.length; i++) if (firsts[i] > firsts[i - 1]) rising++
  expect(rising).toBeGreaterThan(70)
  expect(rising).toBeLessThan(130)
})
