import { expect, it } from 'vitest'
import { readControls, shapeAxis, type PadState } from './input'

const pad = (axis: number, throttle = 0, brake = 0, a = false): PadState => ({
  axes: [axis],
  buttons: [{ pressed: a, value: a ? 1 : 0 }, ...Array.from({ length: 5 }, () => ({ pressed: false, value: 0 })), { pressed: brake > 0, value: brake }, { pressed: throttle > 0, value: throttle }],
})

it('treats a resting stick as centre and reaches full lock at the stop', () => {
  expect(shapeAxis(0.1, 0.12, 1.6)).toBe(0)
  expect(shapeAxis(-0.05, 0.12, 1.6)).toBe(0)
  expect(shapeAxis(1, 0.12, 1.6)).toBe(1)
  expect(shapeAxis(-1, 0.12, 1.6)).toBe(-1)
  expect(shapeAxis(1.4, 0.12, 1.6)).toBe(1)
  const half = shapeAxis(0.56, 0.12, 1.6)
  expect(half).toBeGreaterThan(0)
  expect(half).toBeLessThan(0.5)
  expect(shapeAxis(-0.56, 0.12, 1.6)).toBeCloseTo(-half, 9)
})

it('reads keys alone', () => {
  expect(readControls(new Set(['KeyW', 'KeyA', 'Space']), null)).toEqual({ throttle: 1, brake: 0, steer: -1, handbrake: true })
  expect(readControls(new Set(['ArrowLeft', 'ArrowRight']), null).steer).toBe(0)
  expect(readControls(new Set(), null)).toEqual({ throttle: 0, brake: 0, steer: 0, handbrake: false })
})

it('lets whichever device asks for more win', () => {
  const both = readControls(new Set(['KeyW']), pad(0.9, 0.3, 0.6))
  expect(both.throttle).toBe(1)
  expect(both.brake).toBeCloseTo(0.6, 9)
  expect(both.steer).toBeGreaterThan(0.7)
  expect(readControls(new Set(['KeyA']), pad(0.3)).steer).toBe(-1)
  expect(readControls(new Set(), pad(0, 0, 0, true)).handbrake).toBe(true)
})

it('copes with a pad that reports fewer axes and buttons than expected', () => {
  expect(readControls(new Set(), { axes: [], buttons: [] })).toEqual({ throttle: 0, brake: 0, steer: 0, handbrake: false })
})
