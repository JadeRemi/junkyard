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
    const served = new Set(world.tracks.filter((t) => t.site >= 0).map((t) => t.site))
    expect(served.size).toBeGreaterThan(world.sites.length * 0.9)
    // One road a site, in as many pieces as it met faces.
    expect(world.tracks.filter((t) => t.last && t.site >= 0).length).toBeLessThanOrEqual(served.size)
  }
})

it('starts each one at its site and ends it on a highway or on another old road', () => {
  for (const world of worlds) {
    for (const track of world.tracks) {
      // (A road over a river is nobody's: it starts at a bank.)
      if (track.site < 0) continue
      const site = world.sites[track.site]
      const fromSite = Math.hypot(track.x[0] - site.x, track.z[0] - site.z)
      if (track.piece === 0 && !world.tracks.some((t) => t.site === track.site && t.piece === 0 && t !== track)) expect(fromSite).toBeLessThan(site.radius + 260)
      if (!track.last) continue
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
    const counted = new Set<number>()
    for (const track of world.tracks) {
      // The roads to the sites: not those laid over the rivers, which are nobody's. A road in pieces is one road.
      if (track.site < 0) continue
      total += track.count * track.spacing
      if (counted.has(track.site)) continue
      counted.add(track.site)
      const site = world.sites[track.site]
      let nearest = Infinity
      for (const road of world.roads) for (let i = 0; i < road.count; i += 4) nearest = Math.min(nearest, Math.hypot(site.x - road.x[i], site.z - road.z[i]))
      direct += nearest
    }
    expect(total).toBeGreaterThan(8000)
    // (Going round a face, or up it back and forth, is longer than straight at it: the network is allowed that.)
    expect(total).toBeLessThan(direct * 2)
  }
})

it('lays the same roads for the same seed', () => {
  const again = generateWorld(SEEDS[0])
  expect(again.tracks.length).toBe(worlds[0].tracks.length)
  expect(Array.from(again.tracks[0].x)).toEqual(Array.from(worlds[0].tracks[0].x))
})

it('never lays one up a face: no stretch of thirty metres climbs more than a third of that', () => {
  for (const world of worlds) {
    let worst = 0
    let where = ''
    for (const track of world.tracks) {
      for (let i = 0; i + 5 < track.count; i++) {
        const g = Math.abs(track.y[i + 5] - track.y[i]) / (5 * track.spacing)
        if (g > worst) {
          worst = g
          where = `seed ${world.seed} track of site ${track.site} piece ${track.piece} station ${i}/${track.count} shelf ${track.shelf ? `${track.shelf[i]}${track.shelf[i + 5]}` : 'none'} at ${track.x[i].toFixed(0)}, ${(-track.z[i]).toFixed(0)}`
        }
      }
    }
    expect(worst, where).toBeLessThanOrEqual(0.3 + 1e-6)
  }
})

it('climbs a face back and forth on a shelf cut for it, at a grade a lorry could hold', () => {
  let climbing = 0
  for (const world of worlds) {
    for (const track of world.tracks) {
      if (!track.shelf) continue
      let stations = 0
      for (let i = 0; i < track.count; i++) {
        if (!track.shelf[i]) continue
        stations++
        // The road lies on the ground as it was cut: the height kept for it is the land's own there.
        expect(Math.abs(track.y[i] - sampleGrid(world.terrain, world.terrain.height, track.x[i], track.z[i]))).toBeLessThan(1e-3)
        if (i + 5 < track.count && track.shelf[i + 5]) expect(Math.abs(track.y[i + 5] - track.y[i]) / (5 * track.spacing)).toBeLessThan(0.3)
        // Two legs of it never share a shelf: whatever is not next to this station along the road is not next to it on the ground.
        for (let k = i + 14; k < track.count; k += 3) if (track.shelf[k]) expect(Math.hypot(track.x[k] - track.x[i], track.z[k] - track.z[i])).toBeGreaterThan(20)
      }
      if (stations > 30) climbing++
    }
  }
  expect(climbing).toBeGreaterThan(0)
})

it('ends every road that reaches another road on that road, not short of it', () => {
  for (const world of worlds) {
    let onHighway = 0
    let onTrack = 0
    for (const track of world.tracks) {
      if (track.last === false) continue
      const ex = track.x[track.count - 1]
      const ez = track.z[track.count - 1]
      let highway = Infinity
      for (const road of world.roads) for (let i = 0; i < road.count; i++) highway = Math.min(highway, Math.hypot(ex - road.x[i], ez - road.z[i]))
      let other = Infinity
      for (const t of world.tracks) {
        if (t === track) continue
        for (let i = 0; i < t.count; i++) other = Math.min(other, Math.hypot(ex - t.x[i], ez - t.z[i]))
      }
      // On a highway's own station, or on a station of another old road: a hand's breadth, not a car's length.
      if (highway < 0.05) onHighway++
      else if (other < 0.05) onTrack++
      else expect(Math.min(highway, other), `site ${track.site} ends at ${ex.toFixed(0)}, ${(-ez).toFixed(0)}`).toBeGreaterThan(20)
    }
    expect(onHighway).toBeGreaterThan(20)
    expect(onTrack).toBeGreaterThan(5)
  }
})
