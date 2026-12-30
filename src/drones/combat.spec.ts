import { beforeAll, expect, it } from 'vitest'
import { GUN } from '../vehicle/ballistics'
import type { WorldData } from '../world/gen/types'
import { generateWorld } from '../world/gen/world'
import { burn, COMBAT, condition, damage, hullFor, lift, onRotor } from './combat'
import { Fleet } from './fleet'

let world: WorldData

beforeAll(() => {
  world = generateWorld(2026)
})

it('hurts a drone by what a round still carries, turns a share on plating, and finishes it when its hull is gone', () => {
  const scout = hullFor('scout')
  const near = damage('scout', scout, GUN.muzzle, false)
  expect(near.dealt).toBeCloseTo(COMBAT.round, 5)
  expect(scout.points).toBeCloseTo(COMBAT.hull.scout - COMBAT.round, 5)
  // Half the speed is a quarter of the energy.
  expect(damage('scout', hullFor('scout'), GUN.muzzle / 2, false).dealt).toBeCloseTo(COMBAT.round / 4, 5)
  // A hauler is plated, and takes several times what a scout does.
  expect(damage('hauler', hullFor('hauler'), GUN.muzzle, false).dealt).toBeCloseTo(COMBAT.round * (1 - COMBAT.armour.hauler), 5)
  const rounds = (kind: 'scout' | 'hauler'): number => {
    const hull = hullFor(kind)
    let n = 0
    while (!damage(kind, hull, GUN.muzzle * 0.85, false).destroyed) n++
    return n + 1
  }
  expect(rounds('scout')).toBeGreaterThanOrEqual(3)
  expect(rounds('scout')).toBeLessThanOrEqual(6)
  expect(rounds('hauler')).toBeGreaterThan(rounds('scout') * 3)
  // Finished, nothing more is done to it.
  const gone = hullFor('scout')
  gone.points = 0
  expect(damage('scout', gone, GUN.muzzle, false)).toEqual({ dealt: 0, lostRotor: false, destroyed: true })
})

it('takes rotors off with hits at the rim, slows what is left, and brings down one that has lost too many', () => {
  expect(onRotor(0.5, 0.05, 0, 0.6)).toBe(true)
  expect(onRotor(0.1, 0, 0.1, 0.6)).toBe(false)
  expect(onRotor(0.5, -0.4, 0, 0.6)).toBe(false)
  const hull = hullFor('hauler')
  let lost = 0
  let shots = 0
  while (condition('hauler', hull) !== 'destroyed' && shots < 40) {
    shots++
    if (damage('hauler', hull, GUN.muzzle * 0.9, true).lostRotor) lost++
    if (lost === 1) expect(lift('hauler', hull)).toBeCloseTo(5 / 6, 5)
  }
  // It flies on with two gone and not with three — or its hull gives out first, whichever comes sooner.
  expect(lost).toBeGreaterThanOrEqual(2)
  expect(hull.lost > COMBAT.spare.hauler || hull.points === 0).toBe(true)
  // A rotor hit is worth more than a hull hit on the same drone.
  expect(damage('hauler', hullFor('hauler'), GUN.muzzle, true).dealt).toBeGreaterThan(damage('hauler', hullFor('hauler'), GUN.muzzle, false).dealt * 2)
})

it('shows its state — sound, smoking, burning — and lets fire finish what it started', () => {
  const hull = hullFor('scout')
  expect(condition('scout', hull)).toBe('sound')
  hull.points = hull.full * (COMBAT.smoking - 0.05)
  expect(condition('scout', hull)).toBe('smoking')
  expect(burn('scout', hull, 5)).toBe(false)
  expect(hull.points).toBeCloseTo(hull.full * (COMBAT.smoking - 0.05), 5)
  hull.points = hull.full * (COMBAT.burning - 0.05)
  expect(condition('scout', hull)).toBe('burning')
  let seconds = 0
  while (!burn('scout', hull, 0.1) && seconds < 60) seconds += 0.1
  expect(seconds).toBeGreaterThan(2)
  expect(seconds).toBeLessThan(10)
  expect(condition('scout', hull)).toBe('destroyed')
})

it('has raiders among the scouts that come for a car they see, circle it at a distance, and run when hurt enough', () => {
  const fleet = new Fleet(world)
  const raiders = fleet.drones.filter((d) => d.raider)
  expect(raiders.length).toBeGreaterThan(4)
  expect(raiders.length).toBeLessThan(fleet.drones.length / 2)
  for (const d of raiders) expect(d.kind).toBe('scout')
  const loop = world.roads[0]
  let i = 0
  while (loop.city[i] > 0.2) i += 20
  const car = { x: loop.x[i], y: loop.y[i] + 1, z: loop.z[i], vx: 0, vy: 0, vz: 0 }
  fleet.drones.forEach((d) => {
    d.state.x = car.x + 3000
    d.mode = 'transit'
    d.bored = 0
  })
  const raider = raiders[0]
  const calm = fleet.drones.find((d) => !d.raider && d.kind === 'hauler')!
  for (const d of [raider, calm]) {
    d.state.x = car.x + 120
    d.state.y = car.y + 30
    d.state.z = car.z
  }
  for (let t = 0; t < 14; t += 1 / 30) fleet.update(1 / 30, car)
  expect(raider.mode).toBe('attack')
  expect(calm.mode).not.toBe('attack')
  // Round and round on its ring: never on top of the car, never far off.
  let nearest = Infinity
  let furthest = 0
  for (let t = 0; t < 12; t += 1 / 30) {
    fleet.update(1 / 30, car)
    const away = Math.hypot(raider.state.x - car.x, raider.state.z - car.z)
    nearest = Math.min(nearest, away)
    furthest = Math.max(furthest, away)
  }
  expect(nearest).toBeGreaterThan(COMBAT.standOff[0] * 0.55)
  expect(furthest).toBeLessThan(COMBAT.standOff[1] * 1.6)
  // Hit until it has had enough: it breaks off and puts distance between itself and the car.
  let destroyed = false
  while (raider.hull.points / raider.hull.full >= COMBAT.breaks && !destroyed) destroyed = fleet.hurt(raider, GUN.muzzle * 0.5, false, { x: 0, y: 0, z: 0 }).destroyed
  expect(destroyed).toBe(false)
  fleet.update(1 / 30, car)
  expect(raider.mode).toBe('flee')
  const before = Math.hypot(raider.state.x - car.x, raider.state.z - car.z)
  for (let t = 0; t < 6; t += 1 / 30) fleet.update(1 / 30, car)
  expect(Math.hypot(raider.state.x - car.x, raider.state.z - car.z)).toBeGreaterThan(before + 40)
})

it('brings a finished drone down for good, and is not hurt further on the ground', () => {
  const fleet = new Fleet(world)
  const d = fleet.drones[0]
  d.state.y += 40
  let done = { dealt: 0, lostRotor: false, destroyed: false }
  let shots = 0
  while (!done.destroyed && shots++ < 30) done = fleet.hurt(d, GUN.muzzle, false, { x: 2, y: 1, z: 0 })
  expect(done.destroyed).toBe(true)
  expect(d.alive).toBe(false)
  expect(d.power).toBe(0)
  for (let t = 0; t < 30 && d.mode !== 'down'; t += 1 / 30) fleet.update(1 / 30, null)
  expect(d.mode).toBe('down')
  expect(fleet.hurt(d, GUN.muzzle, false, { x: 0, y: 0, z: 0 }).dealt).toBe(0)
  expect(COMBAT.loot.hauler.scrap[0]).toBeGreaterThan(COMBAT.loot.scout.scrap[0] + COMBAT.loot.scout.scrap[1])
})
