import { beforeAll, expect, it } from 'vitest'
import type { WorldData } from '../world/gen/types'
import { generateWorld } from '../world/gen/world'
import { Fleet, GUARD, type Quarry } from './fleet'
import { ORDNANCE, Ordnance } from './ordnance'
import { SLING, slingAt, swing, swung } from './sling'

let world: WorldData

beforeAll(() => {
  world = generateWorld(2026)
})

const flat = (): number => 0
const DT = 1 / 60

it('hangs a load that lags when the craft sets off, runs on when it stops, and comes to rest under it', () => {
  const hook = { x: 0, y: 30, z: 0 }
  const sling = slingAt(hook)
  let most = 0
  let pulledBack = 0
  // Away at 4 m/s² for three seconds, then steady, then stopped dead.
  let v = 0
  for (let t = 0; t < 3; t += DT) {
    v += 4 * DT
    hook.x += v * DT
    const pull = swing(sling, hook, DT, flat)
    most = Math.max(most, swung(sling))
    pulledBack = Math.min(pulledBack, pull.x)
  }
  // The load is behind the craft, and the chain pulls the craft back toward it.
  expect(sling.points[SLING.links].x).toBeLessThan(hook.x - 0.8)
  expect(most).toBeGreaterThan(0.2)
  expect(pulledBack).toBeLessThan(-0.8)
  let ahead = -Infinity
  for (let t = 0; t < 4; t += DT) {
    swing(sling, hook, DT, flat)
    ahead = Math.max(ahead, sling.points[SLING.links].x - hook.x)
  }
  // Stopped, the load runs on past it.
  expect(ahead).toBeGreaterThan(0.8)
  for (let t = 0; t < 60; t += DT) swing(sling, hook, DT, flat)
  expect(swung(sling)).toBeLessThan(0.06)
  // The chain is the length it is.
  let long = 0
  for (let i = 0; i < SLING.links; i++) long += Math.hypot(sling.points[i + 1].x - sling.points[i].x, sling.points[i + 1].y - sling.points[i].y, sling.points[i + 1].z - sling.points[i].z)
  expect(long).toBeGreaterThan(SLING.length * 0.97)
  expect(long).toBeLessThan(SLING.length * 1.04)
  // Let go, it all comes down and lies on the ground.
  sling.cut = true
  for (let t = 0; t < 8; t += DT) swing(sling, hook, DT, flat)
  expect(sling.points[SLING.links].y).toBeLessThan(SLING.crate[1] / 2 + 0.05)
  expect(sling.points[0].y).toBeLessThan(1.5)
})

it('sends a rocket after the car: it finds a slow one, is outrun by a fast one, and is thrown off by a hard turn', () => {
  const run = (car: (t: number) => Quarry): { hit: boolean; nearest: number; lost: boolean } => {
    const o = new Ordnance()
    const start = car(0)
    o.rocket({ x: start.x - 120, y: 25, z: start.z + 30 }, { x: 1, y: -0.1, z: 0 }, { x: 0, y: 0, z: 0 })
    let nearest = Infinity
    let lost = false
    for (let t = 0; t < 12; t += DT) {
      const c = car(t)
      const bursts = o.step(DT, c, flat)
      for (const s of o.shells) {
        nearest = Math.min(nearest, Math.hypot(s.x - c.x, s.y - c.y, s.z - c.z))
        if (!s.locked) lost = true
      }
      if (bursts.length > 0) return { hit: Math.hypot(bursts[0].x - c.x, bursts[0].y - c.y - 0.6, bursts[0].z - c.z) < ORDNANCE.rocket.fuse + 0.5, nearest, lost }
    }
    return { hit: false, nearest, lost }
  }
  const slow = run((t) => ({ x: 20 * t, y: 0.5, z: 0, vx: 20, vy: 0, vz: 0 }))
  expect(slow.hit).toBe(true)
  const fast = run((t) => ({ x: 90 * t, y: 0.5, z: 0, vx: 90, vy: 0, vz: 0 }))
  expect(fast.hit).toBe(false)
  expect(fast.nearest).toBeGreaterThan(20)
  // Coming at the rocket and then turning hard across its nose, close in: slowly, it still finds the car; fast
  // enough, the car is out of what it can see before it can turn, and it is lost for good.
  const across = (pace: number) => run((t) => (t < 1.3 ? { x: -35 * t, y: 0.5, z: 0, vx: -35, vy: 0, vz: 0 } : { x: -45.5, y: 0.5, z: -pace * (t - 1.3), vx: 0, vy: 0, vz: -pace }))
  expect(across(6).hit).toBe(true)
  const hard = [40, 55, 70, 85].map(across)
  expect(hard.some((r) => !r.hit && r.lost)).toBe(true)
})

it('throws grenades that fall, land, and go off a moment after', () => {
  const o = new Ordnance()
  o.grenade({ x: 0, y: 20, z: 0 }, { x: 6, y: 0, z: 0 })
  let burst: { x: number; y: number; z: number; kg: number } | null = null
  let time = 0
  for (; time < 6 && !burst; time += DT) burst = o.step(DT, null, flat)[0] ?? null
  expect(burst).not.toBeNull()
  // Two seconds to fall twenty metres, and its fuse after that.
  expect(time).toBeGreaterThan(2 + ORDNANCE.grenade.fuse - 0.1)
  expect(time).toBeLessThan(2 + ORDNANCE.grenade.fuse + 0.4)
  expect(burst!.x).toBeGreaterThan(11)
  expect(burst!.y).toBeLessThan(2.5)
  expect(o.shells.length).toBe(0)
})

it('flies carriers slowly with their loads under them, and keeps guards about the wrecks until a car comes', () => {
  const post = { x: world.sites[0].x + 300, y: 0, z: world.sites[0].z }
  const fleet = new Fleet(world, 0, 0, 0, { carriers: 4, rockets: 2, grenadiers: 2, dodgers: 2, posts: [post, post, post, post] })
  post.y = fleet.nav.ground(post.x, post.z)
  const carriers = fleet.drones.filter((d) => d.role === 'carrier')
  const guards = fleet.drones.filter((d) => d.post)
  expect(carriers.length).toBe(4)
  expect(guards.length).toBeGreaterThanOrEqual(GUARD.count[0])
  expect(fleet.drones.filter((d) => d.role === 'rocket' && !d.post).every((d) => d.raider)).toBe(true)
  let fastest = 0
  for (let step = 0; step < 90 * 30; step++) {
    fleet.update(1 / 30, null)
    for (const d of carriers) fastest = Math.max(fastest, Math.hypot(d.state.vx, d.state.vz))
  }
  for (const d of carriers) {
    expect(d.alive).toBe(true)
    const load = d.sling!.points[SLING.links]
    expect(load.y).toBeLessThan(d.state.y - SLING.length * 0.6)
    expect(load.y).toBeGreaterThan(fleet.nav.ground(load.x, load.z) + 0.5)
    expect(Math.hypot(load.x - d.state.x, load.z - d.state.z)).toBeLessThan(SLING.length)
  }
  expect(fastest).toBeLessThan(13)
  expect(fastest).toBeGreaterThan(4)
  // Nobody about: the guards go round their place, and mean no harm.
  for (const d of guards) {
    expect(Math.hypot(d.state.x - post.x, d.state.z - post.z)).toBeLessThan(60)
    expect(d.faction).toBe('neutral')
  }
  // A car far off: they are not moved at all. A car at the wreck: they go for it. The car gone: they come back.
  const far: Quarry = { x: post.x + GUARD.asleep + 200, y: post.y, z: post.z, vx: 0, vy: 0, vz: 0 }
  fleet.update(1 / 30, far)
  expect(guards.every((d) => d.asleep)).toBe(true)
  const near: Quarry = { x: post.x + 30, y: post.y + 0.5, z: post.z, vx: 0, vy: 0, vz: 0 }
  for (let step = 0; step < 4 * 30; step++) fleet.update(1 / 30, near)
  expect(guards.every((d) => d.mode === 'attack' && d.faction === 'enemy')).toBe(true)
  const gone: Quarry = { x: post.x + GUARD.leash + 150, y: post.y + 0.5, z: post.z, vx: 0, vy: 0, vz: 0 }
  for (let step = 0; step < 40 * 30; step++) fleet.update(1 / 30, gone)
  for (const d of guards) {
    expect(d.mode).toBe('loiter')
    expect(d.faction).toBe('neutral')
    expect(Math.hypot(d.state.x - post.x, d.state.z - post.z)).toBeLessThan(80)
  }
})

it('has a dodger step out of the line of a gun laid on it', () => {
  // Two fleets the same in everything but whether the gun is on the drone: after a second and a half they are not in the same place.
  const flown = (laid: boolean): { x: number; y: number; z: number; jinked: boolean } => {
    const fleet = new Fleet(world, 0, 0, 0, { dodgers: 1 })
    const d = fleet.drones[0]
    const car: Quarry = { x: d.state.x - 380, y: d.state.y - 20, z: d.state.z, vx: 0, vy: 0, vz: 0 }
    d.bored = 1e9
    let jinked = false
    for (let step = 0; step < 45; step++) {
      const dx = d.state.x - car.x
      const dy = d.state.y - car.y
      const dz = d.state.z - car.z
      const away = Math.hypot(dx, dy, dz)
      fleet.update(1 / 30, laid ? { ...car, aim: { x: dx / away, y: dy / away, z: dz / away } } : car)
      if (d.jink > 0) jinked = true
    }
    return { x: d.state.x, y: d.state.y, z: d.state.z, jinked }
  }
  const with_ = flown(true)
  const without = flown(false)
  expect(with_.jinked).toBe(true)
  expect(without.jinked).toBe(false)
  expect(Math.hypot(with_.x - without.x, with_.y - without.y, with_.z - without.z)).toBeGreaterThan(5)
})

it('comes through a long fight with a whole swarm and every kind without a number going bad', () => {
  const post = { x: world.sites[1].x + 200, y: 0, z: world.sites[1].z }
  const fleet = new Fleet(world, 6, 2, 3, { carriers: 2, rockets: 3, grenadiers: 3, dodgers: 3, posts: [post, post] })
  const lead = fleet.swarms[0].members[0]
  const car: Quarry = { x: lead.state.x + 40, y: fleet.nav.ground(lead.state.x + 40, lead.state.z) + 0.5, z: lead.state.z, vx: 0, vy: 0, vz: 0, aim: { x: 0, y: 1, z: 0 } }
  for (const d of fleet.drones) {
    d.state.x = car.x + (d.id % 9) * 14 - 60
    d.state.z = car.z + Math.floor(d.id / 9) * 14 - 40
    d.state.y = car.y + 20 + (d.id % 4) * 3
  }
  const ordnance = new Ordnance()
  let k = 0
  for (let step = 0; step < 150 * 30; step++) {
    car.x += Math.sin(step / 90) * 0.6
    car.vx = Math.sin(step / 90) * 18
    fleet.update(1 / 30, car)
    // Shot at all the while: each in turn is hit, some blown about, until every one is down.
    if (step % 12 === 0) {
      const d = fleet.drones[k++ % fleet.drones.length]
      fleet.hurt(d, 850, k % 3 === 0, { x: 2, y: 1, z: -1 })
      if (k % 5 === 0) fleet.scorch(fleet.drones[(k * 7) % fleet.drones.length], 30, { x: 0, y: 4, z: 3 })
      if (d.role === 'rocket') ordnance.rocket({ x: d.state.x, y: d.state.y, z: d.state.z }, { x: car.x - d.state.x, y: car.y - d.state.y, z: car.z - d.state.z }, d.velocity)
      if (d.role === 'grenade') ordnance.grenade({ x: d.state.x, y: d.state.y, z: d.state.z }, { x: 3, y: 0, z: 1 })
    }
    ordnance.step(1 / 30, car, (x, z) => fleet.nav.ground(x, z))
    if (step % 30 === 0) {
      for (const d of fleet.drones) {
        for (const v of [d.state.x, d.state.y, d.state.z, d.state.vx, d.state.vy, d.state.vz, d.state.yaw, d.state.pitch, d.state.roll, d.power]) expect(Number.isFinite(v), `drone ${d.id} (${d.kind}, ${d.role}, ${d.mode})`).toBe(true)
        if (d.sling) for (const p of d.sling.points) expect(Number.isFinite(p.x + p.y + p.z)).toBe(true)
      }
      for (const s of ordnance.shells) expect(Number.isFinite(s.x + s.y + s.z + s.vx + s.vy + s.vz)).toBe(true)
    }
  }
  expect(fleet.drones.filter((d) => !d.alive).length).toBeGreaterThan(fleet.drones.length * 0.5)
})

it('lays a pack in wait on hostile ground, that does nothing until a car is well inside and then all comes', async () => {
  const { AMBUSH, placeAmbushes } = await import('./ambush')
  const zones = placeAmbushes(world)
  expect(zones.length).toBe(AMBUSH.count)
  expect(placeAmbushes(world)).toEqual(zones)
  for (const a of zones) for (const b of zones) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(AMBUSH.apart)
  const zone = zones[0]
  const fleet = new Fleet(world, 0, 0, 0, { ambushes: [zone] })
  expect(fleet.drones.length).toBe(zone.drones)
  expect(fleet.drones.length).toBeLessThanOrEqual(AMBUSH.drones[1])
  const y = fleet.nav.ground(zone.x, zone.z) + 0.5
  // At the edge of it: nothing. Well inside: every one of them.
  const edge: Quarry = { x: zone.x + zone.radius * 0.95, y, z: zone.z, vx: 0, vy: 0, vz: 0 }
  for (let step = 0; step < 5 * 30; step++) fleet.update(1 / 30, edge)
  expect(fleet.drones.every((d) => d.faction === 'neutral')).toBe(true)
  const inside: Quarry = { x: zone.x + zone.radius * 0.4, y, z: zone.z, vx: 0, vy: 0, vz: 0 }
  for (let step = 0; step < 3 * 30; step++) fleet.update(1 / 30, inside)
  expect(fleet.drones.every((d) => d.mode === 'attack' && d.faction === 'enemy')).toBe(true)
})

it('leaves a car alone for a while after it has been set down somewhere, and keeps hostile ground clear of where travellers arrive', async () => {
  const { AMBUSH, placeAmbushes } = await import('./ambush')
  const zone = placeAmbushes(world)[0]
  const fleet = new Fleet(world, 0, 0, 0, { ambushes: [zone] })
  const inside: Quarry = { x: zone.x + zone.radius * 0.3, y: fleet.nav.ground(zone.x, zone.z) + 0.5, z: zone.z, vx: 0, vy: 0, vz: 0 }
  fleet.hush(10)
  for (let step = 0; step < 8 * 30; step++) fleet.update(1 / 30, inside)
  expect(fleet.drones.every((d) => d.faction === 'neutral')).toBe(true)
  for (let step = 0; step < 4 * 30; step++) fleet.update(1 / 30, inside)
  expect(fleet.drones.every((d) => d.mode === 'attack')).toBe(true)
  // With a traveller's point in the middle of what was hostile ground, that ground is hostile no longer.
  for (const other of placeAmbushes(world, [{ x: zone.x, z: zone.z }])) expect(Math.hypot(other.x - zone.x, other.z - zone.z)).toBeGreaterThanOrEqual(other.radius + AMBUSH.arrival)
})
