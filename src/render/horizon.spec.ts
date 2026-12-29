import { expect, it } from 'vitest'
import { Horizon, type Occluder } from './horizon'

const wall = (x: number, z: number, hx: number, hz: number, top: number, yaw = 0): Occluder => ({ x, z, hx, hz, yaw, top })

it('hides nothing when nothing stands in the way', () => {
  const h = new Horizon()
  h.begin(0, 2, 0)
  expect(h.hides({ x: 0, z: 500, half: 100, top: 80 })).toBe(false)
})

it('hides what lies wholly behind a wide, tall block and lower than its roof line', () => {
  const h = new Horizon()
  h.begin(0, 2, 0)
  h.add(wall(0, 100, 150, 10, 120))
  expect(h.hides({ x: 0, z: 400, half: 60, top: 100 })).toBe(true)
  // Far enough behind, even something taller than the block is under its roof line as seen from the street.
  expect(h.hides({ x: 0, z: 900, half: 60, top: 300 })).toBe(true)
})

it('shows what stands taller than the roof line', () => {
  const h = new Horizon()
  h.begin(0, 2, 0)
  h.add(wall(0, 100, 150, 10, 60))
  // From 2 m up, a 60 m roof 110 m away is a slope of about 0.53; a 300 m tower 340 m away stands above it.
  expect(h.hides({ x: 0, z: 400, half: 60, top: 300 })).toBe(false)
})

it('shows what sticks out past either end of the block', () => {
  const h = new Horizon()
  h.begin(0, 2, 0)
  h.add(wall(0, 100, 40, 10, 200))
  expect(h.hides({ x: 0, z: 300, half: 30, top: 50 })).toBe(true)
  expect(h.hides({ x: 160, z: 300, half: 30, top: 50 })).toBe(false)
  expect(h.hides({ x: 0, z: 300, half: 200, top: 50 })).toBe(false)
})

it('shows what is in front of the block, and what it stands in the middle of', () => {
  const h = new Horizon()
  h.begin(0, 2, 0)
  h.add(wall(0, 300, 150, 10, 200))
  expect(h.hides({ x: 0, z: 120, half: 30, top: 20 })).toBe(false)
  expect(h.hides({ x: 0, z: 300, half: 60, top: 20 })).toBe(false)
})

it('hides nothing from above the roofs', () => {
  const h = new Horizon()
  h.begin(0, 250, 0)
  h.add(wall(0, 100, 150, 10, 120))
  expect(h.hides({ x: 0, z: 400, half: 60, top: 100 })).toBe(false)
})

it('works across the seam behind the eye and for blocks turned any way', () => {
  const h = new Horizon()
  h.begin(0, 2, 0)
  h.add(wall(0, -100, 150, 10, 120))
  expect(h.hides({ x: 0, z: -400, half: 60, top: 100 })).toBe(true)
  expect(h.hides({ x: 0, z: 400, half: 60, top: 100 })).toBe(false)
  h.begin(0, 2, 0)
  // Turned a quarter: its long side now runs toward and away from the eye, and it is only 20 m wide across the view.
  h.add(wall(0, 200, 150, 10, 120, Math.PI / 2))
  expect(h.hides({ x: 200, z: 600, half: 60, top: 100 })).toBe(false)
  expect(h.hides({ x: 0, z: 600, half: 4, top: 100 })).toBe(true)
})

it('leaves a gap between two blocks open, and closes it when a third fills it', () => {
  const h = new Horizon()
  h.begin(0, 2, 0)
  h.add(wall(-80, 100, 50, 10, 150))
  h.add(wall(80, 100, 50, 10, 150))
  // Straight ahead is the street between them.
  expect(h.hides({ x: 0, z: 500, half: 40, top: 60 })).toBe(false)
  h.add(wall(0, 180, 60, 10, 150))
  expect(h.hides({ x: 0, z: 500, half: 40, top: 60 })).toBe(true)
})
