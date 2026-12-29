import { expect, it } from 'vitest'
import { random } from '../../core/rng'
import { building } from './building'
import { creeper, curtain, LEAF, LeafSoup, mound, wallsOf } from './foliage'

const lot = { x0: -16, x1: 16, z0: -24, z1: 24, height: 64, roadSide: 1 as const }

it('covers a building gone green with leaves, as far up as they can be told apart and no further, within what it may have', () => {
  const made = building(lot, 'slab', random(5), 0.45, 'overgrown')
  const leaves = made.leaves.arrays()
  expect(made.growth.empty).toBe(false)
  expect(made.leaves.triangles).toBeGreaterThan(6000)
  // Two faces a leaf, and stems besides: never more than the building's share with a little over for its stems.
  expect(made.leaves.triangles).toBeLessThan(LEAF.perBuilding * 2 * 1.5)
  let wood = 0
  for (let i = 0; i < leaves.positions.length; i += 3) {
    expect(leaves.positions[i + 1]).toBeLessThan(LEAF.reach + 3.5)
    // On the building or banked against it: nothing out in the street.
    expect(Math.abs(leaves.positions[i])).toBeLessThan(16 + 5.5)
    expect(Math.abs(leaves.positions[i + 2])).toBeLessThan(24 + 5.5)
    if (leaves.colors![i + 1] === 0) wood++
  }
  expect(wood).toBeGreaterThan(200)
  expect(building(lot, 'slab', random(5), 0.45, 'overgrown').leaves.arrays().positions).toEqual(leaves.positions)
})

it('leaves the chances a building is built from as they were: its leaves draw on a stream of their own', () => {
  const plain = building(lot, 'slab', random(5), 0.45, 'left')
  const green = building(lot, 'slab', random(5), 0.45, 'overgrown')
  for (const skin of ['facade', 'cast', 'board', 'panel', 'ribbed'] as const) expect(green[skin].arrays().positions).toEqual(plain[skin].arrays().positions)
  // A building simply left has a creeper here and there at most.
  expect(plain.leaves.triangles).toBeLessThan(green.leaves.triangles / 3)
  expect(plain.growth.empty).toBe(true)
})

it('keeps a creeper on its wall and under its height, thick at the foot and thin at the top', () => {
  const soup = new LeafSoup()
  const wall = wallsOf(-10, -10, 10, 10)[0]
  const room = { left: 5000 }
  creeper(soup, random(3), wall, 6.4, 0, 20, 3.2, room)
  const made = soup.arrays()
  expect(room.left).toBeLessThan(5000)
  expect(soup.triangles).toBeGreaterThan(300)
  for (let i = 0; i < made.positions.length; i += 3) {
    // The wall is the plane x = 10: nothing behind it, nothing more than a leaf's length off it.
    expect(made.positions[i]).toBeGreaterThan(9.9)
    expect(made.positions[i]).toBeLessThan(10.75)
    expect(made.positions[i + 1]).toBeLessThan(21)
    expect(made.positions[i + 2]).toBeGreaterThan(-10.8)
    expect(made.positions[i + 2]).toBeLessThan(10.8)
  }
})

it('makes no more leaves than it is allowed, and none above where they stop', () => {
  const soup = new LeafSoup()
  const wall = wallsOf(0, 0, 30, 30)[2]
  const room = { left: 400 }
  curtain(soup, random(9), wall, 2, 12, 30, 6, 0.4, room)
  expect(room.left).toBe(0)
  const before = soup.triangles
  curtain(soup, random(9), wall, 2, 12, 30, 6, 0.4, room)
  mound(soup, random(9), 0, 0, 0, 4, 2, 4, room)
  expect(soup.triangles).toBe(before)
  const high = new LeafSoup()
  curtain(high, random(9), wall, 2, 12, 90, LEAF.reach + 4, 0.4, { left: 400 })
  mound(high, random(9), 0, LEAF.reach + 4, 0, 4, LEAF.reach + 6, 4, { left: 400 })
  expect(high.empty).toBe(true)
})

it('turns and moves leaves with the building they are on', () => {
  const soup = new LeafSoup()
  mound(soup, random(2), 0, 0, 0, 2, 1, 2, { left: 50 })
  const moved = new LeafSoup()
  moved.takeTurned(soup, Math.PI / 2, 100, 5, 200)
  const a = soup.arrays()
  const b = moved.arrays()
  expect(b.positions.length).toBe(a.positions.length)
  for (let i = 0; i < a.positions.length; i += 3) {
    expect(b.positions[i]).toBeCloseTo(100 + a.positions[i + 2], 4)
    expect(b.positions[i + 1]).toBeCloseTo(5 + a.positions[i + 1], 4)
    expect(b.positions[i + 2]).toBeCloseTo(200 - a.positions[i], 4)
  }
})
