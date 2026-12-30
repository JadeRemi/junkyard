import { beforeAll, expect, it } from 'vitest'
import { buildRamps, rampSurface } from '../build/ramp'
import { flight, lipAngle, rampHeight, RAMPS, type Ramp } from './ramps'
import { clearGrid, groundAt, isClear } from './scatter'
import type { WorldData } from './types'
import { WATER, waterAt } from './water'
import { generateWorld } from './world'

let world: WorldData
let figures = ''

beforeAll(() => {
  world = generateWorld(2026)
})

const flat: Ramp = { id: 0, kind: 'plates', x: 0, y: 0, z: 0, heading: 0, length: 9, rise: 2.2, width: 3.6, steepens: 1, speed: 26, lands: 0, role: 'kicker', mate: -1, flag: false, flimsy: false, seed: 1 }

it('throws a car as far as falling says it should', () => {
  const f = flight(flat, 26, () => 0)
  const angle = lipAngle(flat)
  const v = Math.sqrt(26 * 26 - 2 * RAMPS.gravity * flat.rise)
  const vy = v * Math.sin(angle)
  const time = (vy + Math.sqrt(vy * vy + 2 * RAMPS.gravity * flat.rise)) / RAMPS.gravity
  expect(f.reach).toBeGreaterThan(v * Math.cos(angle) * time - 0.6)
  expect(f.reach).toBeLessThan(v * Math.cos(angle) * time + 0.6)
  // Faster goes further; a ramp that steepens leaves at the angle asked of it, from lower down.
  expect(flight(flat, 32, () => 0).reach).toBeGreaterThan(f.reach + 8)
  const curved = { ...flat, steepens: 1.6 }
  expect(lipAngle(curved)).toBeGreaterThan(lipAngle(flat))
  expect(rampHeight(curved, 4.5)).toBeLessThan(rampHeight(flat, 4.5))
})

it('puts ramps of every kind about the world, each with a way in and somewhere to come down', () => {
  const ramps = world.ramps
  expect(ramps.length).toBeGreaterThan(24)
  for (const kind of ['boards', 'plates', 'frame', 'slab', 'flatbed'] as const) expect(ramps.filter((r) => r.kind === kind).length).toBeGreaterThan(0)
  expect(ramps.filter((r) => r.role === 'launch').length).toBeGreaterThan(1)
  expect(ramps.filter((r) => r.role === 'launch').length).toBe(ramps.filter((r) => r.role === 'catch').length)
  const paved = clearGrid({ size: world.size, roads: world.roads, tracks: [], streets: world.streets, sites: [] })
  const t = world.terrain
  ramps.forEach((r, i) => {
    expect(r.id).toBe(i)
    const cos = Math.cos(r.heading)
    const sin = Math.sin(r.heading)
    // Not on a road, not in water, and the way in is neither.
    for (let along = -RAMPS.approach; along <= r.length; along += 6) {
      const x = r.x + cos * along
      const z = r.z + sin * along
      // (One that stands on a road's deck is on a road: that is where it belongs.)
      if (r.on !== undefined) continue
      expect(isClear(paved, world.size, x, z)).toBe(false)
      expect(waterAt(t, x, z) > WATER.dry && waterAt(t, x, z) > groundAt(t, x, z)).toBe(false)
    }
    expect(lipAngle(r) * (180 / Math.PI)).toBeGreaterThan(8)
    expect(lipAngle(r) * (180 / Math.PI)).toBeLessThan(19.5)
    if (r.role === 'catch') {
      const mate = ramps[r.mate]
      expect(mate.mate).toBe(r.id)
      // It faces the one that throws, and its lip is under where the car passes, with room.
      expect(Math.cos(r.heading - mate.heading)).toBeLessThan(-0.99)
      const lipX = r.x + cos * r.length
      const lipZ = r.z + sin * r.length
      const gap = Math.hypot(lipX - (mate.x + Math.cos(mate.heading) * mate.length), lipZ - (mate.z + Math.sin(mate.heading) * mate.length))
      expect(gap).toBeGreaterThan(8)
      expect(gap).toBeLessThan(mate.lands + 1)
    } else {
      expect(r.lands).toBeGreaterThan(4)
      if (r.on === undefined) for (const other of ramps) if (other !== r && other.id !== r.mate && other.on === undefined) expect(Math.hypot(other.x - r.x, other.z - r.z)).toBeGreaterThanOrEqual(RAMPS.apart)
    }
  })
  // On the decks of highways where a span is down, and across the rivers.
  const spans = ramps.filter((r) => r.on !== undefined)
  expect(spans.length).toBeGreaterThan(0)
  for (const r of spans) {
    expect(r.kind).toBe('plates')
    expect(r.speed).toBeGreaterThan(20)
    expect(r.speed).toBeLessThanOrEqual(RAMPS.fastest)
    expect(r.lands).toBeGreaterThan(40)
  }
  const overWater = ramps.filter((r) => r.role === 'launch' && r.kind === 'frame' && r.speed > 34)
  expect(overWater.length).toBeGreaterThan(0)
  for (const r of overWater) {
    // What it throws the car over is water, bank to bank; both ends stand dry.
    const cos = Math.cos(r.heading)
    const sin = Math.sin(r.heading)
    let wetRun = 0
    for (let along = 2; along < r.lands; along += 2) {
      const x = r.x + cos * (r.length + along)
      const z = r.z + sin * (r.length + along)
      if (waterAt(t, x, z) > WATER.dry && waterAt(t, x, z) > groundAt(t, x, z)) wetRun += 2
    }
    expect(wetRun).toBeGreaterThan(40)
    const mate = ramps[r.mate]
    expect(waterAt(t, mate.x, mate.z) > groundAt(t, mate.x, mate.z)).toBe(false)
    expect(waterAt(t, r.x, r.z) > groundAt(t, r.x, r.z)).toBe(false)
  }
  expect(ramps.filter((r) => r.flimsy).length).toBeGreaterThan(0)
  expect(ramps.filter((r) => r.flimsy).every((r) => r.kind === 'boards')).toBe(true)
  // The same world has the same ramps.
  expect(generateWorld(2026).ramps).toEqual(ramps)
  figures = `${ramps.length} ramps: ${['kicker', 'launch', 'catch', 'climb'].map((role) => `${ramps.filter((r) => r.role === role).length} ${role}`).join(', ')}; ${ramps.filter((r) => r.on !== undefined).length} on decks, ${ramps.filter((r) => r.role === 'launch' && r.speed > 34).length} over water, ${ramps.filter((r) => r.flimsy).length} flimsy`
})

it('builds each ramp as one smooth sheet to drive on, held up from the ground', () => {
  const built = buildRamps(world)
  expect(built.surfaces.length).toBe(world.ramps.length)
  world.ramps.forEach((r, k) => {
    const s = rampSurface(r)
    // Up all the way, by no step a tyre would feel, starting under the ground and ending at the lip's height.
    let last = -Infinity
    for (let i = 1; i < s.positions.length; i += 6) {
      expect(s.positions[i]).toBeGreaterThanOrEqual(last - 1e-4)
      if (last > -Infinity) expect(s.positions[i] - last).toBeLessThan(Math.max(0.5, r.rise * 0.36))
      last = s.positions[i]
    }
    expect(s.positions[1]).toBeLessThan(r.y)
    expect(last).toBeCloseTo(r.y + r.rise, 2)
    expect(built.surfaces[k].positions.length).toBe(s.positions.length)
    // Something solid stands under its upper half, reaching nearly to it.
    const cos = Math.cos(r.heading)
    const sin = Math.sin(r.heading)
    const held = built.solids.some((b) => {
      const along = (b.x - r.x) * cos + (b.z - r.z) * sin
      const across = Math.abs(-(b.x - r.x) * sin + (b.z - r.z) * cos)
      const top = b.y + b.sy / 2
      return along > r.length * 0.45 && along < r.length + 0.5 && across < 1 && top > r.y + rampHeight(r, along) - 0.5 && top <= r.y + rampHeight(r, along) + 0.02
    })
    // (One laid loose has no wall under it: when it gives, what is under it must not hold the car up.)
    if (!r.flimsy) expect(held, `ramp ${r.id} (${r.kind}) has nothing under it`).toBe(true)
  })
  const drawn = built.chunks.reduce((n, c) => n + Object.values(c.parts).reduce((m, p) => m + p.arrays().indices.length / 3, 0), 0)
  expect(drawn).toBeGreaterThan(world.ramps.length * 150)
})

it('reports its figures', () => {
  console.log(figures)
  expect(figures).not.toBe('')
})
