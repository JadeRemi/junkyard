import { beforeAll, expect, it } from 'vitest'
import { buildCity } from '../build/city'
import { buildLane, buildRoad, openingsFor } from '../build/road'
import { STREET } from './streets'
import { sampleGrid } from './terrain'
import type { WorldData } from './types'
import { generateWorld } from './world'

let world: WorldData

beforeAll(() => {
  world = generateWorld(2026)
})

const length = (lane: { count: number; spacing: number }): number => (lane.count - 1) * lane.spacing

it('lays a network of streets, the same for the same seed', () => {
  expect(world.streets.length).toBeGreaterThan(40)
  const total = world.streets.reduce((sum, s) => sum + length(s), 0)
  expect(total).toBeGreaterThan(12_000)
  const again = generateWorld(2026)
  expect(again.streets.length).toBe(world.streets.length)
  expect(Array.from(again.streets[7].x)).toEqual(Array.from(world.streets[7].x))
  expect(again.exits).toEqual(world.exits)
})

it('lets streets off the highways only where those run on the ground through the city', () => {
  const offs = world.exits.filter((e) => e.kind === 'street')
  expect(offs.length).toBeGreaterThan(6)
  for (const exit of offs) {
    const road = world.roads[exit.road]
    expect(road.carriage[exit.station]).not.toBe(3)
    // A service road comes onto its highway up to 160 m out from where the city begins, so the city may be thin there;
    // what matters is that the highway is on the ground at that point, which the line above holds it to.
    const street = world.streets[exit.lane]
    const at = exit.end === 0 ? 0 : street.count - 1
    // The street's end lies on the highway's centre line — near the exit's station, which is where the street
    // crosses the carriageway's edge and may be some way along for one that leaves at a slant.
    let onto = Infinity
    for (let j = Math.max(0, exit.station - 60); j <= Math.min(road.count - 1, exit.station + 60); j++) onto = Math.min(onto, Math.hypot(street.x[at] - road.x[j], street.z[at] - road.z[j]))
    expect(onto).toBeLessThan(5)
    expect(exit.span ?? 2).toBeGreaterThanOrEqual(2)
  }
  // Old roads to the sites get their way on as well.
  expect(world.exits.some((e) => e.kind === 'track')).toBe(true)
})

it('keeps streets in the city, bending gently, and not in a grid', () => {
  let wandering = 0
  const headings: number[] = []
  for (const street of world.streets) {
    let sharpest = 0
    for (let i = 1; i < street.count - 1; i++) {
      const a = Math.atan2(street.x[i] - street.x[i - 1], street.z[i] - street.z[i - 1])
      const b = Math.atan2(street.x[i + 1] - street.x[i], street.z[i + 1] - street.z[i])
      const turn = Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)))
      // The last stretch may swing to meet another street.
      if (i < street.count - 10) sharpest = Math.max(sharpest, turn)
      if (i > 30 && i < street.count - 30) expect(sampleGrid(world.terrain, world.terrain.city, street.x[i], street.z[i])).toBeGreaterThan(STREET.continues - 0.15)
    }
    expect(sharpest).toBeLessThan(STREET.tightest * STREET.spacing * 1.05)
    const straight = Math.hypot(street.x[street.count - 1] - street.x[0], street.z[street.count - 1] - street.z[0])
    if (length(street) > 150 && straight < length(street) * 0.985) wandering++
    const mid = Math.floor(street.count / 2)
    headings.push(Math.atan2(street.x[mid + 1] - street.x[mid], street.z[mid + 1] - street.z[mid]))
  }
  expect(wandering).toBeGreaterThan(world.streets.filter((s) => length(s) > 150).length * 0.5)
  // In a grid every street runs one of two ways. Here the directions, folded to a quarter turn, spread over the whole of it.
  const buckets = new Set(headings.map((h) => Math.floor((((h % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2)) / (Math.PI / 2 / 9))))
  expect(buckets.size).toBeGreaterThanOrEqual(8)
})

it('never runs a street along or across a highway it does not start at', () => {
  for (const street of world.streets) {
    // A street may begin on a highway, and a service road ends on one as well: the first and last stretches are theirs to share.
    for (let i = 24; i < street.count - 24; i += 2) {
      for (const road of world.roads) {
        for (let k = 0; k < road.count; k += 3) {
          // Under a highway carried on piers a street may pass.
          if (road.carriage[k] === 3) continue
          const d = Math.hypot(road.x[k] - street.x[i], road.z[k] - street.z[i])
          if (d < road.width / 2 + 6) throw new Error(`street within ${d.toFixed(1)} m of a highway centre`)
        }
      }
    }
  }
})

it('opens the parapet at an exit and nowhere else', () => {
  const exit = world.exits.find((e) => e.kind === 'street')!
  const road = world.roads[exit.road]
  const openings = openingsFor(world.roads, world.exits)
  const open = exit.side > 0 ? openings[exit.road].right : openings[exit.road].left
  expect(open.has(exit.station)).toBe(true)
  expect(open.has(exit.station + 40)).toBe(world.exits.some((e) => e.road === exit.road && e.side === exit.side && Math.abs(e.station - (exit.station + 40)) <= 2))
  const closed = buildRoad(road, world.terrain)
  const opened = buildRoad(road, world.terrain, openings[exit.road])
  // Each open stretch has one face fewer to draw on that side.
  expect(opened.structure.indices.length).toBeLessThan(closed.structure.indices.length)
  expect(opened.surface.indices.length).toBe(closed.surface.indices.length)
})

it('ramps a street from the ground up to the deck, never steeper than one in eight', () => {
  const exit = world.exits.find((e) => e.kind === 'street' && e.end === 0)!
  const street = world.streets[exit.lane]
  const road = world.roads[exit.road]
  // Its far end is taken as meeting another street: an end that meets nothing runs down into the ground, which is another matter.
  const built = buildLane(street, world.terrain, [{ end: 0, road, station: exit.station }], [false, false])
  const p = built.surface.positions
  // The first edge drawn is at the deck; the last lies on the ground.
  expect(Math.abs(p[1] - road.y[exit.station])).toBeLessThan(0.2)
  const lastX = p[p.length - 3]
  const lastZ = p[p.length - 1]
  expect(Math.abs(p[p.length - 2] - sampleGrid(world.terrain, world.terrain.height, lastX, lastZ))).toBeLessThan(0.3)
  // Four vertices a quad: left and right at one station, then at the next.
  let steepest = 0
  for (let q = 0; q < p.length; q += 12) {
    const run = Math.hypot(p[q + 6] - p[q], p[q + 8] - p[q + 2])
    steepest = Math.max(steepest, Math.abs(p[q + 7] - p[q + 1]) / run)
  }
  expect(steepest).toBeLessThan(1 / 8)
  expect(built.collision.indices.length).toBeGreaterThan(0)
  // A lane that meets nothing has no ramp and nothing extra to stand on.
  const plain = buildLane(street, world.terrain)
  expect(plain.collision.indices.length).toBe(0)
  expect(plain.sides.indices.length).toBe(0)
})

it('stands buildings along the streets, facing them at every angle, and none on a street', () => {
  const city = buildCity(world)
  expect(city.solids.length).toBeGreaterThan(300)
  const turns = new Set(city.solids.map((s) => Math.round((((s.yaw % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2)) / (Math.PI / 2 / 18))))
  expect(turns.size).toBeGreaterThanOrEqual(15)
  const size = world.size
  const cell = 24
  const n = Math.ceil(size / cell)
  const grid = new Map<number, Array<[number, number]>>()
  for (const street of world.streets) {
    for (let i = 0; i < street.count; i++) {
      const k = Math.floor((street.z[i] + size / 2) / cell) * n + Math.floor((street.x[i] + size / 2) / cell)
      if (!grid.has(k)) grid.set(k, [])
      grid.get(k)!.push([street.x[i], street.z[i]])
    }
  }
  for (const s of city.solids) {
    // What is carried over a street — the deck of a footbridge, the car deck of a megastructure — does not stand on it.
    if (s.y - s.hy > sampleGrid(world.terrain, world.terrain.height, s.x, s.z) + 4.5) continue
    const gx = Math.floor((s.x + size / 2) / cell)
    const gz = Math.floor((s.z + size / 2) / cell)
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const [x, z] of grid.get((gz + dz) * n + gx + dx) ?? []) {
          // Into the solid's own frame: the street's centre line must be outside its footprint.
          const rx = x - s.x
          const rz = z - s.z
          const lx = rx * Math.cos(s.yaw) - rz * Math.sin(s.yaw)
          const lz = rx * Math.sin(s.yaw) + rz * Math.cos(s.yaw)
          if (Math.abs(lx) < s.hx && Math.abs(lz) < s.hz) throw new Error('a building stands on a street')
        }
      }
    }
  }
})
