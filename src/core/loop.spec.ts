import { expect, it } from 'vitest'
import { FixedLoop } from './loop'

it('takes the same number of steps whatever the frame times add up from', () => {
  const even = new FixedLoop({ rate: 120, maxSteps: 8 })
  const uneven = new FixedLoop({ rate: 120, maxSteps: 8 })
  let a = 0
  let b = 0
  for (let i = 0; i < 600; i++) a += even.advance(1 / 60).steps
  const frames = [1 / 144, 1 / 30, 1 / 75, 1 / 48, 1 / 60]
  let spent = 0
  for (let i = 0; spent < 10 - 1e-9; i++) {
    const frame = Math.min(frames[i % frames.length], 10 - spent)
    spent += frame
    b += uneven.advance(frame).steps
  }
  expect(a).toBe(1200)
  expect(Math.abs(b - 1200)).toBeLessThanOrEqual(1)
  expect(even.time).toBeCloseTo(10, 6)
})

it('reports where the frame falls between steps', () => {
  const loop = new FixedLoop({ rate: 100, maxSteps: 8 })
  const first = loop.advance(0.015)
  expect(first.steps).toBe(1)
  expect(first.alpha).toBeCloseTo(0.5, 6)
  const second = loop.advance(0.005)
  expect(second.steps).toBe(1)
  expect(second.alpha).toBeCloseTo(0, 6)
})

it('falls behind instead of spiralling after a long stall', () => {
  const loop = new FixedLoop({ rate: 120, maxSteps: 4 })
  expect(loop.advance(2).steps).toBe(4)
  expect(loop.advance(1 / 60).steps).toBeLessThanOrEqual(4)
  expect(loop.time).toBeLessThan(0.1)
})

it('stands still when paused and ignores bad frame times', () => {
  const loop = new FixedLoop({ rate: 120, maxSteps: 4 })
  loop.scale = 0
  expect(loop.advance(1).steps).toBe(0)
  loop.scale = 1
  expect(loop.advance(Number.NaN).steps).toBe(0)
  expect(loop.advance(-1).steps).toBe(0)
  expect(loop.time).toBe(0)
})
