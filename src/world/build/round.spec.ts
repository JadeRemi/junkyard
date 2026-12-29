import { beforeAll, expect, it } from 'vitest'
import { createWorld, RAPIER } from '../../vehicle/car'
import { sampleGrid } from '../gen/terrain'
import { generateWorld } from '../gen/world'
import { BoxSoup } from './boxes'
import { looseBody } from './loose'
import { buildSites } from './sites'

beforeAll(async () => {
  await createWorld(1 / 120)
})

it('makes a round thing that is round: every point of its side at its radius, its normals pointing straight out', () => {
  const soup = new BoxSoup()
  soup.addRound(10, 5, -3, 2, 6, 2, 0, 0, 'y')
  const a = soup.arrays()
  expect(a.indices.length % 3).toBe(0)
  let lowest = Infinity
  let highest = -Infinity
  for (let k = 0; k < a.positions.length; k += 3) {
    const r = Math.hypot(a.positions[k] - 10, a.positions[k + 2] + 3)
    expect(r).toBeLessThan(1.0001)
    lowest = Math.min(lowest, a.positions[k + 1])
    highest = Math.max(highest, a.positions[k + 1])
    expect(Math.hypot(a.normals[k], a.normals[k + 1], a.normals[k + 2])).toBeCloseTo(1, 5)
  }
  expect(lowest).toBeCloseTo(2, 5)
  expect(highest).toBeCloseTo(8, 5)
  // The side's own points lie on the radius, and the normal there is the direction from the axis.
  for (let k = 0; k < 34 * 3; k += 3) {
    const dx = a.positions[k] - 10
    const dz = a.positions[k + 2] + 3
    expect(Math.hypot(dx, dz)).toBeCloseTo(1, 5)
    expect(a.normals[k]).toBeCloseTo(dx, 5)
    expect(a.normals[k + 2]).toBeCloseTo(dz, 5)
    expect(a.normals[k + 1]).toBeCloseTo(0, 5)
  }
})

it('lays a round thing on its side when its axis is not the upright one, and turns it with its yaw', () => {
  const along = new BoxSoup()
  along.addRound(0, 0, 0, 8, 1, 1, 0, 0, 'x')
  const a = along.arrays()
  let reach = 0
  let tall = 0
  for (let k = 0; k < a.positions.length; k += 3) {
    reach = Math.max(reach, Math.abs(a.positions[k]))
    tall = Math.max(tall, Math.abs(a.positions[k + 1]), Math.abs(a.positions[k + 2]))
  }
  expect(reach).toBeCloseTo(4, 5)
  expect(tall).toBeCloseTo(0.5, 5)
  const turned = new BoxSoup()
  turned.addRound(0, 0, 0, 8, 1, 1, Math.PI / 2, 0, 'x')
  const t = turned.arrays()
  let alongZ = 0
  for (let k = 0; k < t.positions.length; k += 3) alongZ = Math.max(alongZ, Math.abs(t.positions[k + 2]))
  expect(alongZ).toBeCloseTo(4, 5)
})

it('lets a drum roll: on a slope a round prop runs away where a box of the same size and mass stays', () => {
  const run = (round: boolean): number => {
    // Gravity leaned over stands in for a slope of about one in six.
    const world = new RAPIER.World({ x: 1.6, y: -9.7, z: 0 })
    world.timestep = 1 / 120
    world.createCollider(RAPIER.ColliderDesc.cuboid(200, 0.5, 200).setTranslation(0, -0.5, 0).setFriction(0.8))
    const body = looseBody(world, RAPIER, { skin: 'hull', x: 0, y: 0.3, z: 0, sx: 0.58, sy: 0.58, sz: 0.88, yaw: 0, tilt: 0, mass: 26, ...(round ? { round: 'z' as const } : {}) })
    body.wakeUp()
    for (let i = 0; i < 480; i++) world.step()
    return body.translation().x
  }
  const box = run(false)
  const drum = run(true)
  expect(box).toBeLessThan(0.5)
  expect(drum).toBeGreaterThan(box + 3)
})

it('levels the ground a site stands on and keeps what is round in it round', () => {
  const world = generateWorld(2026)
  expect(world.sites.length).toBeGreaterThan(10)
  for (const site of world.sites) {
    let low = Infinity
    let high = -Infinity
    for (const [dx, dz] of [[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5], [0.35, 0.35], [-0.35, -0.35]]) {
      const h = sampleGrid(world.terrain, world.terrain.height, site.x + dx * site.radius, site.z + dz * site.radius)
      low = Math.min(low, h)
      high = Math.max(high, h)
    }
    // Across the middle of a site the ground is one level, give or take what the coarse grid leaves.
    expect(high - low).toBeLessThan(0.8)
  }
  const built = buildSites({ ...world, obstacles: [], exits: [] })
  const round = built.loose.filter((p) => p.round)
  expect(round.length).toBeGreaterThan(20)
  for (const p of round) {
    // Round across its axis: the two sizes that are not its length agree.
    const across = p.round === 'y' ? [p.sx, p.sz] : p.round === 'x' ? [p.sy, p.sz] : [p.sx, p.sy]
    expect(Math.abs(across[0] - across[1])).toBeLessThan(0.02)
  }
})
