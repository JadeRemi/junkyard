import { beforeAll, expect, it } from 'vitest'
import { Travel } from '../../game/travel'
import { placeTravel, TRAVEL, type TravelPoint } from './travel'
import type { WorldData } from './types'
import { generateWorld } from './world'

let world: WorldData
let points: TravelPoint[]

beforeAll(() => {
  world = generateWorld(2026)
  points = placeTravel(world)
})

it('places a handful of points, well apart, the same for the same level', () => {
  expect(points.length).toBeGreaterThan(5)
  expect(points.length).toBeLessThan(40)
  expect(placeTravel(generateWorld(2026))).toEqual(points)
  points.forEach((p, k) => {
    expect(p.id).toBe(k)
    for (const q of points) if (q !== p) expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeGreaterThanOrEqual(TRAVEL.apart)
  })
  expect(points.some((p) => p.by === 'crossing')).toBe(true)
  expect(points.some((p) => p.by === 'site')).toBe(true)
})

it('stands the car on a road on the ground or on the old road to a site, with its marker off the roadway', () => {
  for (const p of points) {
    if (p.by === 'crossing') {
      // On some highway, on a stretch that is not in the air or in a cutting, at the road's own height, facing along it.
      let on = false
      for (const road of world.roads) {
        if (road.kind === 'ramp') continue
        for (let i = 1; i < road.count - 1 && !on; i++) {
          if (Math.hypot(road.x[i] - p.x, road.z[i] - p.z) > road.width / 2) continue
          const tx = road.x[i + 1] - road.x[i - 1]
          const tz = road.z[i + 1] - road.z[i - 1]
          const facing = Math.abs(Math.sin(p.heading) * tx - Math.cos(p.heading) * tz) / Math.hypot(tx, tz)
          on = road.carriage[i] <= 1 && Math.abs(road.y[i] - p.y) < 0.5 && facing > 0.98
          if (on) expect(Math.hypot(road.x[i] - p.mastX, road.z[i] - p.mastZ)).toBeGreaterThan(road.width / 2 + 2)
        }
      }
      expect(on).toBe(true)
    } else {
      const site = world.sites[p.site]
      const track = world.tracks.find((t) => t.site === site.id)!
      let nearest = Infinity
      for (let i = 0; i < track.count; i++) nearest = Math.min(nearest, Math.hypot(track.x[i] - p.x, track.z[i] - p.z))
      expect(nearest).toBeLessThan(0.01)
      expect(Math.hypot(site.x - p.x, site.z - p.z)).toBeLessThan(site.radius + 60)
      expect(Math.hypot(p.mastX - p.x, p.mastZ - p.z)).toBeGreaterThan(track.width / 2 + 1.5)
      // It faces away from the site: the way out.
      const ahead = { x: p.x + Math.sin(p.heading) * 20, z: p.z - Math.cos(p.heading) * 20 }
      expect(Math.hypot(ahead.x - site.x, ahead.z - site.z)).toBeGreaterThan(Math.hypot(p.x - site.x, p.z - site.z))
    }
  }
})

it('knows every point from the start, or only what has been driven up to, as it is set', () => {
  const travel = new Travel(points)
  expect(travel.usable).toHaveLength(points.length)
  travel.revealed = false
  expect(travel.usable).toHaveLength(0)
  expect(travel.update(points[2].x + TRAVEL.found * 2, points[2].z)).toBeNull()
  expect(travel.update(points[2].x + 5, points[2].z - 5)).toBe(points[2])
  // Found once, and kept.
  expect(travel.update(points[2].x, points[2].z)).toBeNull()
  expect(travel.usable).toEqual([points[2]])
  const again = new Travel(points)
  again.revealed = false
  again.restore(JSON.parse(JSON.stringify(travel.save())))
  expect(again.known(2)).toBe(true)
  expect(again.known(0)).toBe(false)
  again.restore('nonsense')
  again.restore([-1, 99999, 1.5])
  expect(again.usable).toEqual([points[2]])
})

it('will not take a car out of the middle of a crash, and reckons the drive it saves', () => {
  const travel = new Travel(points)
  expect(travel.refusal({ speed: 0, upright: 1, wheelsDown: 4 })).toBeNull()
  expect(travel.refusal({ speed: 3, upright: 0.9, wheelsDown: 3 })).toBeNull()
  expect(travel.refusal({ speed: 30, upright: 1, wheelsDown: 4 })).not.toBeNull()
  expect(travel.refusal({ speed: 0, upright: -1, wheelsDown: 0 })).not.toBeNull()
  expect(travel.refusal({ speed: 0, upright: 1, wheelsDown: 0 })).not.toBeNull()
  expect(Travel.seconds(points[0].x, points[0].z, points[0])).toBe(0)
  expect(Travel.seconds(points[0].x + TRAVEL.pace * 60, points[0].z, points[0])).toBeCloseTo(60, 6)
})
