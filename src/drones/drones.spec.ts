import { beforeAll, expect, it } from 'vitest'
import { random } from '../core/rng'
import type { WorldData } from '../world/gen/types'
import { generateWorld } from '../world/gen/world'
import { droneAt, fly, HAULER, SCOUT } from './flight'
import { Fleet, STANDS } from './fleet'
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
  // With three highways across the map and solid rock on the faces, a few more perches stand apart than did.
  expect(reached / nav.nodes.length).toBeGreaterThan(0.95)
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
  let landed = 0
  let closest = ''
  const dt = 1 / 30
  for (let step = 0; step < 600 * 30; step++) {
    fleet.update(dt, null)
    if (step % 15 !== 0) continue
    for (let i = 0; i < fleet.drones.length; i++) {
      const a = fleet.drones[i].state
      expect(Number.isFinite(a.x + a.y + a.z)).toBe(true)
      // Those coming down to land, sitting, or just leaving the ground are meant to be low.
      const mode = fleet.drones[i].mode
      if (mode !== 'landing' && mode !== 'landed' && mode !== 'takeoff') lowest = Math.min(lowest, a.y - fleet.nav.ground(a.x, a.z))
      else expect(a.y - fleet.nav.ground(a.x, a.z)).toBeGreaterThan(STANDS[fleet.drones[i].kind] - 0.05)
      if (mode === 'landed') landed++
      for (let j = i + 1; j < fleet.drones.length; j++) {
        const b = fleet.drones[j].state
        const gap = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
        if (gap < nearest) {
          nearest = gap
          closest = `${fleet.drones[i].kind} ${fleet.drones[i].mode} and ${fleet.drones[j].kind} ${fleet.drones[j].mode} at ${(step / 30).toFixed(0)} s, ${(a.y - fleet.nav.ground(a.x, a.z)).toFixed(1)} m and ${(b.y - fleet.nav.ground(b.x, b.z)).toFixed(1)} m up`
        }
      }
    }
  }
  expect(lowest).toBeGreaterThan(4)
  expect(nearest, closest).toBeGreaterThan(1.5)
  // Some of them came down and sat for a while, and none of them was lost doing it.
  expect(landed).toBeGreaterThan(10)
  expect(fleet.drones.every((d) => d.mode !== 'down' && d.mode !== 'tumble')).toBe(true)
  const moved = fleet.drones.filter((d, i) => Math.hypot(d.state.x - start[i].x, d.state.z - start[i].z) > 150).length
  expect(moved).toBeGreaterThan(24)
  const half = world.size / 2
  for (const d of fleet.drones) {
    expect(Math.abs(d.state.x)).toBeLessThan(half)
    expect(Math.abs(d.state.z)).toBeLessThan(half)
    // Only the raiders among them are anyone's enemy.
    expect(d.faction).toBe(d.raider ? 'enemy' : 'neutral')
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

it('lands, lets its rotors run down, sits, and takes off again when its time is up', () => {
  const fleet = new Fleet(world, 1, 0)
  const d = fleet.drones[0]
  const dt = 1 / 30
  // Put it over open ground and tell it to come down.
  d.mode = 'landing'
  const mode = (): string => d.mode
  const floor = (): number => fleet.nav.ground(d.state.x, d.state.z) + STANDS.scout
  let seconds = 0
  while (mode() === 'landing' && seconds < 60) {
    fleet.update(dt, null)
    seconds += dt
    expect(d.state.vy).toBeGreaterThan(-SCOUT.maxClimb - 0.5)
  }
  expect(mode()).toBe('landed')
  expect(d.state.y).toBeCloseTo(floor(), 1)
  d.timer = 6
  for (let k = 0; k < 5 * 30; k++) fleet.update(dt, null)
  expect(mode()).toBe('landed')
  expect(d.power).toBeLessThan(0.15)
  expect(Math.hypot(d.state.vx, d.state.vy, d.state.vz)).toBe(0)
  for (let k = 0; k < 3 * 30 && mode() === 'landed'; k++) fleet.update(dt, null)
  expect(mode()).toBe('takeoff')
  for (let k = 0; k < 25 * 30 && mode() === 'takeoff'; k++) fleet.update(dt, null)
  expect(mode()).not.toBe('takeoff')
  for (let k = 0; k < 4 * 30; k++) fleet.update(dt, null)
  expect(d.state.y - fleet.nav.ground(d.state.x, d.state.z)).toBeGreaterThan(CLEARANCE * 0.7)
  expect(d.power).toBeGreaterThan(0.9)
})

it('is knocked about by a light blow and gets itself back in hand, and is brought down by a heavy one', () => {
  const fleet = new Fleet(world, 2, 0)
  const [a, b] = fleet.drones
  const dt = 1 / 30
  for (let k = 0; k < 60; k++) fleet.update(dt, null)
  const before = { x: a.state.x, y: a.state.y, z: a.state.z }
  fleet.strike(a, { x: 6, y: 2, z: -4 }, 0.3)
  expect(a.mode).toBe('tumble')
  let turned = 0
  for (let k = 0; k < 20 * 30; k++) {
    fleet.update(dt, null)
    turned = Math.max(turned, Math.abs(a.state.roll), Math.abs(a.state.pitch))
  }
  // It was thrown and turned over, and it is flying again and the right way up.
  expect(turned).toBeGreaterThan(0.3)
  expect(Math.hypot(a.state.x - before.x, a.state.z - before.z)).toBeGreaterThan(2)
  expect(a.mode).not.toBe('tumble')
  expect(a.mode).not.toBe('down')
  expect(Math.abs(a.state.roll)).toBeLessThan(0.75)
  expect(a.power).toBeGreaterThan(0.9)

  fleet.strike(b, { x: 3, y: 1, z: 3 }, 1)
  for (let k = 0; k < 30 * 30 && b.mode !== 'down'; k++) fleet.update(dt, null)
  expect(b.mode).toBe('down')
  expect(b.power).toBe(0)
  const lying = { ...b.state }
  for (let k = 0; k < 90; k++) fleet.update(dt, null)
  // It stays where it fell, on the ground, and nothing moves it again.
  expect(b.state.x).toBe(lying.x)
  expect(b.state.y).toBe(lying.y)
  expect(b.state.y - fleet.nav.ground(b.state.x, b.state.z)).toBeLessThan(STANDS.scout + 0.05)
  fleet.strike(b, { x: 9, y: 9, z: 9 }, 1)
  expect(b.mode).toBe('down')
})

it('finds the drone a line would meet, the nearest first, and none behind the start or past the end', () => {
  const fleet = new Fleet(world, 2, 0)
  const [a, b] = fleet.drones
  Object.assign(a.state, { x: 0, y: 100, z: -50 })
  Object.assign(b.state, { x: 0, y: 100, z: -120 })
  const hit = fleet.cast(0, 100, 0, 0, 0, -1, 500)
  expect(hit?.drone).toBe(a)
  expect(hit!.distance).toBeCloseTo(50 - SCOUT.size / 2, 5)
  expect(fleet.cast(0, 100, 0, 0, 0, 1, 500)).toBeNull()
  expect(fleet.cast(0, 100, 0, 0, 0, -1, 30)).toBeNull()
  // Just wide of it: a miss.
  expect(fleet.cast(SCOUT.size / 2 + 0.05, 100, 0, 0, 0, -1, 500)).toBeNull()
  expect(fleet.cast(SCOUT.size / 2 - 0.05, 100, 0, 0, 0, -1, 500)?.drone).toBe(a)
})

it('turns the drones near a place against the car for a time, and lets them be bystanders again after it', () => {
  const fleet = new Fleet(world, 8, 0)
  const loop = world.roads[0]
  let i = 0
  while (loop.city[i] > 0.2) i += 20
  // Those that are not raiders, first: a raider is an enemy whether provoked or not.
  fleet.drones.sort((a, b) => Number(a.raider) - Number(b.raider))
  fleet.drones.forEach((d, k) => {
    // Four of them close by in the air, the rest far off.
    d.state.x = loop.x[i] + (k < 4 ? 40 + k * 15 : 2000)
    d.state.y = loop.y[i] + 40
    d.state.z = loop.z[i]
    d.mode = 'transit'
    d.faction = 'neutral'
  })
  const car = { x: loop.x[i], y: loop.y[i] + 1, z: loop.z[i], vx: 0, vy: 0, vz: 0 }
  expect(fleet.provoke(car.x, car.z, 300, 6)).toBe(4)
  for (const [k, d] of fleet.drones.entries()) {
    expect(d.faction).toBe(k < 4 ? 'enemy' : 'neutral')
    if (k < 4) expect(d.mode).toBe('attack')
  }
  // While their time lasts they stay with the car, however fast it goes off; the far ones never join.
  car.vx = 70
  for (let t = 0; t < 4; t += 1 / 30) {
    car.x += car.vx / 30
    fleet.update(1 / 30, car)
  }
  expect(fleet.drones.filter((d) => d.faction === 'enemy').length).toBe(4)
  for (let t = 0; t < 4; t += 1 / 30) fleet.update(1 / 30, car)
  expect(fleet.drones.filter((d) => d.faction === 'enemy').length).toBe(0)
  // One on the ground or already brought down is left alone.
  fleet.drones[0].mode = 'down'
  fleet.drones[0].state.x = car.x
  fleet.drones[0].state.z = car.z
  expect(fleet.provoke(car.x, car.z, 30, 5)).toBe(0)
})


it('flies swarms of drones of several sizes round their rounds, each holding to the one that leads', () => {
  const fleet = new Fleet(world, 0, 0, 6)
  expect(fleet.swarms.length).toBeGreaterThanOrEqual(5)
  const starts = fleet.swarms.map((s) => ({ x: s.members[0].state.x, z: s.members[0].state.z }))
  for (const swarm of fleet.swarms) {
    const sizes = swarm.members.map((d) => d.spec.size)
    expect(swarm.members.length).toBeGreaterThanOrEqual(5)
    expect(Math.max(...sizes) / Math.min(...sizes)).toBeGreaterThan(1.4)
    expect(swarm.round.length).toBeGreaterThanOrEqual(2)
  }
  const dt = 1 / 30
  let lowest = Infinity
  for (let step = 0; step < 150 * 30; step++) {
    fleet.update(dt, null)
    if (step % 30 === 0) for (const d of fleet.drones) lowest = Math.min(lowest, d.state.y - nav.ground(d.state.x, d.state.z))
  }
  fleet.swarms.forEach((swarm, k) => {
    const lead = swarm.members[0]
    // It has gone somewhere, and taken the others with it.
    expect(Math.hypot(lead.state.x - starts[k].x, lead.state.z - starts[k].z)).toBeGreaterThan(300)
    for (const d of swarm.members) expect(Math.hypot(d.state.x - lead.state.x, d.state.y - lead.state.y, d.state.z - lead.state.z)).toBeLessThan(90)
    expect(swarm.members.every((d) => d.alive)).toBe(true)
  })
  expect(lowest).toBeGreaterThan(1)
})

it('turns a whole swarm on the car when one of it is shot at, and has the next lead when the first is lost', () => {
  const fleet = new Fleet(world, 0, 0, 1)
  const swarm = fleet.swarms[0]
  expect(swarm.members.every((d) => d.faction === 'neutral')).toBe(true)
  fleet.hurt(swarm.members[2], 900, false, { x: 0, y: 0, z: 0 })
  expect(swarm.members.filter((d) => d.mode === 'attack').length).toBeGreaterThanOrEqual(swarm.members.length - 1)
  const lone = new Fleet(world, 0, 0, 1)
  const flock = lone.swarms[0]
  lone.scorch(flock.members[0], 1e6, { x: 0, y: 0, z: 0 })
  for (let step = 0; step < 20 * 30; step++) lone.update(1 / 30, null)
  expect(flock.members[1].mode).toBe('patrol')
  expect(flock.members.slice(2).every((d) => d.mode === 'escort')).toBe(true)
})
