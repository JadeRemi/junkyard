import { beforeAll, expect, it } from 'vitest'
import { random } from '../core/rng'
import type { WorldData } from '../world/gen/types'
import { generateWorld } from '../world/gen/world'
import { droneAt, fly, HAULER, SCOUT } from './flight'
import { Fleet } from './fleet'
import { CLEARANCE, NavGraph } from './nav'

let world: WorldData
let nav: NavGraph

beforeAll(() => {
  world = generateWorld(2026)
  nav = new NavGraph(world)
})

it('lays lanes over every road, open sky over the waste and a perch over every site', () => {
  const kinds = { lane: 0, open: 0, perch: 0 }
  for (const n of nav.nodes) kinds[n.kind]++
  expect(kinds.lane).toBeGreaterThan(400)
  expect(kinds.open).toBeGreaterThan(150)
  expect(kinds.perch).toBe(world.sites.length)
  for (const n of nav.nodes) {
    expect(n.y - nav.ground(n.x, n.z)).toBeGreaterThanOrEqual(CLEARANCE)
    if (n.kind === 'open') expect(nav.city(n.x, n.z)).toBeLessThanOrEqual(0.3)
  }
})

it('is one connected sky: almost every node can be reached from the first lane', () => {
  const seen = new Uint8Array(nav.nodes.length)
  const queue = [0]
  seen[0] = 1
  let reached = 1
  while (queue.length > 0) {
    for (const next of nav.nodes[queue.pop()!].links) {
      if (seen[next]) continue
      seen[next] = 1
      reached++
      queue.push(next)
    }
  }
  expect(reached / nav.nodes.length).toBeGreaterThan(0.97)
})

it('finds routes that follow links, and returns them start to goal', () => {
  const rng = random(4)
  let found = 0
  for (let k = 0; k < 40; k++) {
    const a = Math.floor(rng() * nav.nodes.length)
    const b = Math.floor(rng() * nav.nodes.length)
    const route = nav.route(a, b)
    if (route.length === 0) continue
    found++
    expect(route[0]).toBe(a)
    expect(route[route.length - 1]).toBe(b)
    for (let i = 1; i < route.length; i++) expect(nav.nodes[route[i - 1]].links).toContain(route[i])
  }
  expect(found).toBeGreaterThan(34)
  expect(nav.route(5, 5)).toEqual([5])
})

it('never plans a flight through a tower or the ground when it cuts corners', () => {
  const rng = random(9)
  let cuts = 0
  for (let k = 0; k < 30; k++) {
    const route = nav.route(Math.floor(rng() * nav.nodes.length), Math.floor(rng() * nav.nodes.length))
    if (route.length < 3) continue
    const flight = nav.flight(route)
    expect(flight.length).toBeGreaterThanOrEqual(2)
    expect(flight.length).toBeLessThanOrEqual(route.length)
    if (flight.length < route.length) cuts++
    const on = new Set(route.map((i) => `${nav.nodes[i].x},${nav.nodes[i].z}`))
    for (let i = 1; i < flight.length; i++) {
      const a = flight[i - 1]
      const b = flight[i]
      // A leg is either one link of the graph, or a shortcut that was checked to be free.
      const linked = route.some((n, r) => r > 0 && nav.nodes[route[r - 1]].x === a.x && nav.nodes[route[r - 1]].z === a.z && nav.nodes[n].x === b.x && nav.nodes[n].z === b.z)
      if (!linked) expect(nav.free(a, b)).toBe(true)
      expect(on.has(`${b.x},${b.z}`)).toBe(true)
    }
  }
  expect(cuts).toBeGreaterThan(3)
})

it('flies to a point and holds it, within what the craft can do', () => {
  for (const spec of [SCOUT, HAULER]) {
    const s = droneAt(0, 50, 0)
    const goal = { x: 120, y: 62, z: -80 }
    let fastest = 0
    let hardest = 0
    let last = { vx: 0, vy: 0, vz: 0 }
    const dt = 1 / 60
    for (let i = 0; i < 60 * 60; i++) {
      const dx = goal.x - s.x
      const dy = goal.y - s.y
      const dz = goal.z - s.z
      fly(s, spec, dx * 0.8, dy * 0.8, dz * 0.8, dt)
      fastest = Math.max(fastest, Math.hypot(s.vx, s.vz))
      hardest = Math.max(hardest, Math.hypot(s.vx - last.vx, s.vz - last.vz) / dt)
      last = { vx: s.vx, vy: s.vy, vz: s.vz }
      expect(Number.isFinite(s.x + s.y + s.z + s.yaw + s.pitch + s.roll)).toBe(true)
    }
    expect(Math.hypot(goal.x - s.x, goal.y - s.y, goal.z - s.z)).toBeLessThan(0.5)
    expect(Math.hypot(s.vx, s.vy, s.vz)).toBeLessThan(0.3)
    expect(fastest).toBeLessThan(spec.maxSpeed * 1.08)
    expect(fastest).toBeGreaterThan(spec.maxSpeed * 0.5)
    expect(hardest).toBeLessThan(spec.maxAccel * 1.1)
    expect(Math.abs(s.pitch) + Math.abs(s.roll)).toBeLessThan(0.05)
  }
})

it('leans into its work: nose down to accelerate, banked in a turn, level again in the hover', () => {
  const s = droneAt(0, 50, 0)
  for (let i = 0; i < 30; i++) fly(s, SCOUT, 0, 0, -40, 1 / 60)
  expect(s.pitch).toBeGreaterThan(0.2)
  expect(Math.abs(s.roll)).toBeLessThan(0.1)
  for (let i = 0; i < 240; i++) fly(s, SCOUT, 0, 0, -40, 1 / 60)
  for (let i = 0; i < 40; i++) fly(s, SCOUT, 40, 0, 0, 1 / 60)
  expect(Math.abs(s.roll)).toBeGreaterThan(0.2)
})

it('keeps a whole fleet flying for ten minutes: clear of the ground and of each other, and going places', () => {
  const fleet = new Fleet(world)
  expect(fleet.drones.length).toBe(36)
  const start = fleet.drones.map((d) => ({ x: d.state.x, z: d.state.z }))
  let lowest = Infinity
  let nearest = Infinity
  const dt = 1 / 30
  for (let step = 0; step < 600 * 30; step++) {
    fleet.update(dt, null)
    if (step % 15 !== 0) continue
    for (let i = 0; i < fleet.drones.length; i++) {
      const a = fleet.drones[i].state
      expect(Number.isFinite(a.x + a.y + a.z)).toBe(true)
      lowest = Math.min(lowest, a.y - fleet.nav.ground(a.x, a.z))
      for (let j = i + 1; j < fleet.drones.length; j++) {
        const b = fleet.drones[j].state
        nearest = Math.min(nearest, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z))
      }
    }
  }
  expect(lowest).toBeGreaterThan(4)
  expect(nearest).toBeGreaterThan(1.5)
  const moved = fleet.drones.filter((d, i) => Math.hypot(d.state.x - start[i].x, d.state.z - start[i].z) > 150).length
  expect(moved).toBeGreaterThan(24)
  const half = world.size / 2
  for (const d of fleet.drones) {
    expect(Math.abs(d.state.x)).toBeLessThan(half)
    expect(Math.abs(d.state.z)).toBeLessThan(half)
    expect(d.faction).toBe('neutral')
  }
})

it('sends a scout alongside a passing car, keeps it off the car, and lets it lose interest', () => {
  const fleet = new Fleet(world, 6, 0)
  const loop = world.roads[0]
  // Somewhere on the loop outside the city, so the scouts are allowed to come down to it.
  let i = 0
  while (loop.city[i] > 0.2) i += 20
  for (const d of fleet.drones) {
    d.state.x = loop.x[i] + 60
    d.state.y = loop.y[i] + 40
    d.state.z = loop.z[i]
    d.bored = 0
  }
  const car = { x: loop.x[i], y: loop.y[i] + 0.5, z: loop.z[i], vx: 0, vy: 0, vz: 0 }
  let inspected = false
  let closest = Infinity
  const dt = 1 / 30
  for (let step = 0; step < 90 * 30; step++) {
    const next = (i + Math.floor(step / 3)) % loop.count
    car.vx = (loop.x[next] - car.x) / dt / 3
    car.vz = (loop.z[next] - car.z) / dt / 3
    car.x += car.vx * dt
    car.z += car.vz * dt
    car.y = loop.y[next] + 0.5
    fleet.update(dt, car)
    for (const d of fleet.drones) {
      if (d.mode === 'inspect') inspected = true
      if (step > 60) closest = Math.min(closest, Math.hypot(d.state.x - car.x, d.state.y - car.y, d.state.z - car.z))
    }
  }
  expect(inspected).toBe(true)
  expect(closest).toBeGreaterThan(3)
  expect(fleet.drones.some((d) => d.mode !== 'inspect')).toBe(true)
})
