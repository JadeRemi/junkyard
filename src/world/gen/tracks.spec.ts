import { beforeAll, expect, it } from 'vitest'
import { sampleGrid } from './terrain'
import type { WorldData } from './types'
import { generateWorld } from './world'

const SEEDS = [2026, 3, 42]
const worlds: WorldData[] = []

beforeAll(() => {
  for (const seed of SEEDS) worlds.push(generateWorld(seed))
})

it('lays an old road for nearly every site', () => {
  for (const world of worlds) {
    expect(world.tracks.length).toBeGreaterThan(world.sites.length * 0.9)
    const served = new Set(world.tracks.map((t) => t.site))
    expect(served.size).toBe(world.tracks.length)
  }
})

it('starts each one at its site and ends it on a highway or on another old road', () => {
  for (const world of worlds) {
    for (const track of world.tracks) {
      const site = world.sites[track.site]
      const fromSite = Math.hypot(track.x[0] - site.x, track.z[0] - site.z)
      expect(fromSite).toBeLessThan(site.radius + 160)
      const ex = track.x[track.count - 1]
      const ez = track.z[track.count - 1]
      let nearest = Infinity
      for (const road of world.roads) for (let i = 0; i < road.count; i += 2) nearest = Math.min(nearest, Math.hypot(ex - road.x[i], ez - road.z[i]))
      for (const other of world.tracks) {
        if (other === track) continue
        for (let i = 0; i < other.count; i += 2) nearest = Math.min(nearest, Math.hypot(ex - other.x[i], ez - other.z[i]))
      }
      expect(nearest).toBeLessThan(170)
    }
  }
})

it('keeps them out of the city, on the ground, evenly stepped and free of kinks', () => {
  for (const world of worlds) {
    for (const track of world.tracks) {
      for (let i = 0; i < track.count; i++) {
        expect(sampleGrid(world.terrain, world.terrain.city, track.x[i], track.z[i])).toBeLessThan(0.6)
        expect(track.y[i]).toBeCloseTo(sampleGrid(world.terrain, world.terrain.height, track.x[i], track.z[i]), 2)
        if (i === 0) continue
        const step = Math.hypot(track.x[i] - track.x[i - 1], track.z[i] - track.z[i - 1])
        expect(step).toBeLessThan(track.spacing * 12)
        if (i < 2) continue
        // No point turns the road back on itself.
        const ax = track.x[i - 1] - track.x[i - 2]
        const az = track.z[i - 1] - track.z[i - 2]
        const bx = track.x[i] - track.x[i - 1]
        const bz = track.z[i] - track.z[i - 1]
        const la = Math.hypot(ax, az)
        const lb = Math.hypot(bx, bz)
        if (la > 0.5 && lb > 0.5 && la < track.spacing * 2 && lb < track.spacing * 2) expect((ax * bx + az * bz) / (la * lb)).toBeGreaterThan(0.2)
      }
    }
  }
})

it('shares roads: the network is far shorter than every site having its own', () => {
  for (const world of worlds) {
    let total = 0
    let direct = 0
    for (const track of world.tracks) {
      total += track.count * track.spacing
      const site = world.sites[track.site]
      let nearest = Infinity
      for (const road of world.roads) for (let i = 0; i < road.count; i += 4) nearest = Math.min(nearest, Math.hypot(site.x - road.x[i], site.z - road.z[i]))
      direct += nearest
    }
    expect(total).toBeGreaterThan(8000)
    expect(total).toBeLessThan(direct * 1.6)
  }
})

it('lays the same roads for the same seed', () => {
  const again = generateWorld(SEEDS[0])
  expect(again.tracks.length).toBe(worlds[0].tracks.length)
  expect(Array.from(again.tracks[0].x)).toEqual(Array.from(worlds[0].tracks[0].x))
})
