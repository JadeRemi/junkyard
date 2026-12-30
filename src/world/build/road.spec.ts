import { beforeAll, expect, it } from 'vitest'
import type { Controls } from '../../core/input'
import { CAR, Car, createWorld, RAPIER } from '../../vehicle/car'
import type { WorldData } from '../gen/types'
import { generateWorld } from '../gen/world'
import { groundAt } from '../gen/scatter'
import { buildGround, buildLane, buildRoad, type RoadMeshes } from './road'

const STEP = 1 / 120
let world: WorldData
let roads: RoadMeshes[]

beforeAll(() => {
  world = generateWorld(2026)
  roads = world.roads.map((road) => buildRoad(road, world.terrain))
})

it('builds sound meshes for every road', () => {
  world.roads.forEach((road, r) => {
    const built = roads[r]
    for (const mesh of [built.surface, built.structure]) {
      expect(mesh.indices.length).toBeGreaterThan(0)
      expect(mesh.indices.length % 3).toBe(0)
      let most = 0
      for (const i of mesh.indices) most = Math.max(most, i)
      expect(most).toBeLessThan(mesh.positions.length / 3)
      for (const v of mesh.positions) expect(Number.isFinite(v)).toBe(true)
    }
    const quads = road.closed ? road.count : road.count - 1
    expect(built.surface.indices.length).toBe(quads * 6)
    expect(built.collision.indices.length).toBeGreaterThan(built.surface.indices.length)
  })
})

it('puts the surface where the station table says, tilted by the bank', () => {
  const road = world.roads[0]
  const p = roads[0].surface.positions
  for (let i = 0; i < road.count - 1; i += 97) {
    const left = [p[i * 12], p[i * 12 + 1], p[i * 12 + 2]]
    const right = [p[i * 12 + 3], p[i * 12 + 4], p[i * 12 + 5]]
    expect((left[0] + right[0]) / 2).toBeCloseTo(road.x[i], 2)
    expect((left[1] + right[1]) / 2).toBeCloseTo(road.y[i], 2)
    expect((left[2] + right[2]) / 2).toBeCloseTo(road.z[i], 2)
    expect(Math.hypot(right[0] - left[0], right[2] - left[2])).toBeCloseTo(road.width, 1)
    expect(Math.abs(right[1] - left[1])).toBeCloseTo(Math.abs(road.bank[i]) * road.width, 2)
  }
})

it('keeps the ground below every stretch of road that is not in the air', () => {
  const ground = buildGround(world.terrain, 2)
  expect(ground.indices.length).toBeGreaterThan(100000)
  const n = world.terrain.resolution
  for (const road of world.roads) {
    for (let i = 0; i < road.count; i += 5) {
      if (road.carriage[i] === 3) continue
      const gx = Math.round((road.x[i] / world.size + 0.5) * (n - 1))
      const gz = Math.round((road.z[i] / world.size + 0.5) * (n - 1))
      expect(world.terrain.height[gz * n + gx]).toBeLessThan(road.y[i] - 0.3)
    }
  }
})

it('lets a driver hold 120 km/h along the loop for ninety seconds without leaving the road', async () => {
  const physics = await createWorld(STEP)
  const ground = buildGround(world.terrain, 2)
  const welded = RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES
  physics.createCollider(RAPIER.ColliderDesc.trimesh(ground.positions, ground.indices, welded))
  for (const built of roads) physics.createCollider(RAPIER.ColliderDesc.trimesh(built.collision.vertices, built.collision.indices, welded))

  const loop = world.roads[0]
  const lane = 5.6
  const tangent = (i: number): [number, number] => {
    const j = (i + 1) % loop.count
    const tx = loop.x[j] - loop.x[i]
    const tz = loop.z[j] - loop.z[i]
    const len = Math.hypot(tx, tz) || 1
    return [tx / len, tz / len]
  }
  const [tx, tz] = tangent(0)
  const yaw = Math.atan2(-tx, -tz)
  const car = new Car(physics, CAR, { x: loop.x[0] - tz * lane, y: loop.y[0] + Car.restHeight(CAR) + 0.3, z: loop.z[0] + tx * lane })
  car.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true)

  let station = 0
  let widest = 0
  let grounded = 0
  let samples = 0
  let travelled = 0
  const steps = Math.round(90 / STEP)
  for (let step = 0; step < steps; step++) {
    const at = car.body.translation()
    // The nearest station is never far from the last one.
    let best = Infinity
    let nearest = station
    for (let k = -4; k <= 30; k++) {
      const i = (station + k + loop.count) % loop.count
      const d = (loop.x[i] - at.x) ** 2 + (loop.z[i] - at.z) ** 2
      if (d < best) {
        best = d
        nearest = i
      }
    }
    travelled += ((nearest - station + loop.count) % loop.count) * loop.spacing
    station = nearest
    const [nx, nz] = tangent(station)
    const offset = (at.x - loop.x[station]) * -nz + (at.z - loop.z[station]) * nx
    widest = Math.max(widest, Math.abs(offset))

    const speed = car.telemetry.speed
    const ahead = (station + Math.round((14 + Math.max(0, speed) * 0.9) / loop.spacing)) % loop.count
    const [ax, az] = tangent(ahead)
    const aimX = loop.x[ahead] - az * lane - at.x
    const aimZ = loop.z[ahead] + ax * lane - at.z
    const r = car.body.rotation()
    const fx = -2 * (r.x * r.z + r.w * r.y)
    const fz = -(1 - 2 * (r.x * r.x + r.y * r.y))
    const reach = Math.hypot(aimX, aimZ) || 1
    const toRight = (aimX * -fz + aimZ * fx) / reach
    const lock = CAR.lock / (1 + (Math.abs(speed) / 24) ** 2)
    const asked: Controls = {
      throttle: Math.max(0, Math.min(1, (33.3 - speed) * 0.5 + 0.2)),
      brake: speed > 36 ? 0.3 : 0,
      steer: Math.max(-1, Math.min(1, (Math.asin(Math.max(-1, Math.min(1, toRight))) * 1.6) / lock)),
      handbrake: false,
    }
    car.update(asked, STEP)
    physics.step()
    if (step > 240) {
      samples++
      if (car.wheels.filter((w) => w.onGround).length >= 3) grounded++
    }
  }
  expect(travelled).toBeGreaterThan(2400)
  expect(widest).toBeLessThan(loop.width / 2 - 1)
  expect(grounded / samples).toBeGreaterThan(0.97)
  expect(car.telemetry.speed * 3.6).toBeGreaterThan(100)
  expect(car.body.translation().y).toBeGreaterThan(loop.y[station] - 1)
})

it('runs each end of an open road down into the ground with sand over it, and leaves the rest where the table says', () => {
  const r = world.roads.findIndex((road) => road.kind === 'secondary' && road.carriage[0] !== 3)
  expect(r).toBeGreaterThanOrEqual(0)
  const road = world.roads[r]
  const s = roads[r].surface
  const middleOf = (i: number): number => (s.positions[i * 12 + 1] + s.positions[i * 12 + 4]) / 2
  expect(road.y[0] - middleOf(0)).toBeGreaterThan(1.2)
  expect(s.colors![1]).toBe(1)
  // Each station nearer the end lies lower against the table than the one before it.
  for (let i = 0; i < 6; i++) expect(road.y[i] - middleOf(i)).toBeGreaterThan(road.y[i + 1] - middleOf(i + 1))
  const mid = Math.floor(road.count / 2)
  expect(middleOf(mid)).toBeCloseTo(road.y[mid], 2)
})

it('lays every old road and street on the ground as it is drawn: nowhere does one hang over it', () => {
  let checked = 0
  let pieces = 0
  let proud = 0
  let worst = 0
  let where = ''
  for (const lane of [...world.tracks, ...world.streets]) {
    // Taken as joined at both ends: a ramp up to a highway and an end run into the ground are other matters.
    const p = buildLane(lane, world.terrain, [], [false, false]).surface.positions
    for (let k = 0; k < p.length; k += 3) {
      expect(Math.abs(p[k + 1] - groundAt(world.terrain, p[k], p[k + 2]) - 0.14)).toBeLessThan(0.02)
      checked++
    }
    // And between its points. The drawn ground is creased where its triangles meet, so the middle of a piece that
    // lies across a crease is a little off it: nearly none by more than a hand's breadth, none by enough to get under.
    for (let k = 0; k + 11 < p.length; k += 12) {
      const x = (p[k] + p[k + 3] + p[k + 6] + p[k + 9]) / 4
      const y = (p[k + 1] + p[k + 4] + p[k + 7] + p[k + 10]) / 4
      const z = (p[k + 2] + p[k + 5] + p[k + 8] + p[k + 11]) / 4
      const off = Math.abs(y - groundAt(world.terrain, x, z) - 0.14)
      pieces++
      if (off > 0.12) proud++
      if (off > worst) {
        worst = off
        where = `at ${x.toFixed(0)}, ${(-z).toFixed(0)} (site ${(lane as { site?: number }).site}, shelf ${(lane as { shelf?: Uint8Array }).shelf ? 'yes' : 'no'})`
      }
    }
  }
  expect(proud / pieces).toBeLessThan(0.01)
  // (On a climb the shelf cut for the road meets the bank beside it: there a piece can lie across a sharper crease than anywhere on open ground.)
  expect(worst, where).toBeLessThan(0.9)
  expect(checked).toBeGreaterThan(10000)
})
