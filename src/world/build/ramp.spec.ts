import RAPIER from '@dimforge/rapier3d-compat'
import { expect, it } from 'vitest'
import type { Controls } from '../../core/input'
import { addGround, CAR, Car, createWorld, DRY_ASPHALT } from '../../vehicle/car'
import { flight, type Ramp, type RampKind } from '../gen/ramps'
import { rampSurface } from './ramp'

const STEP = 1 / 120

/** Drives the car at a ramp standing on flat ground, at the speed the ramp is meant for; says where it came down and how. */
async function taken(ramp: Ramp, speed: number): Promise<{ flew: number; upright: number; highest: number }> {
  const world = await createWorld(STEP)
  addGround(world)
  const surface = rampSurface(ramp)
  world.createCollider(RAPIER.ColliderDesc.trimesh(surface.positions, surface.indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(0.5))
  // The car faces −z; the ramp is laid that way, its foot at the origin.
  const car = new Car(world, CAR, { x: 0, y: Car.restHeight(CAR) + 0.02, z: 170 })
  car.surface = DRY_ASPHALT
  let left = false
  let flew = -1
  let highest = 0
  let upright = 1
  for (let step = 0; step < 30 / STEP && flew < 0; step++) {
    const z = car.body.translation().z
    const asked: Controls = { throttle: car.telemetry.speed < speed ? 1 : 0, brake: 0, steer: Math.max(-0.2, Math.min(0.2, -car.body.translation().x * 0.05)), handbrake: false }
    car.update(z < -ramp.length - 0.5 ? { ...asked, throttle: 0 } : asked, STEP)
    world.step()
    const down = car.wheels.some((w) => w.onGround)
    if (z < -ramp.length && !down) left = true
    if (left) {
      highest = Math.max(highest, car.body.translation().y)
      if (down) {
        flew = -ramp.length - car.body.translation().z
        const q = car.body.rotation()
        upright = 1 - 2 * (q.x * q.x + q.z * q.z)
      }
    }
  }
  return { flew, upright, highest }
}

const on = (kind: RampKind, length: number, rise: number, steepens: number, speed: number): Ramp => ({ id: 0, kind, x: 0, y: 0, z: 0, heading: -Math.PI / 2, length, rise, width: 3.4, steepens, speed, lands: 0, role: 'kicker', mate: -1, flag: false, flimsy: false, seed: 1 })

it('lands the car, driven at a ramp at the speed it is meant for, about where the numbers said, on its wheels', async () => {
  for (const ramp of [on('boards', 7, 1.5, 1, 21), on('plates', 10, 2.5, 1, 27), on('frame', 12, 2.2, 1.6, 30)]) {
    const said = flight(ramp, ramp.speed, () => 0).reach
    const got = await taken(ramp, ramp.speed)
    expect(got.flew, `${ramp.kind}: said ${said.toFixed(1)} m`).toBeGreaterThan(said * 0.55)
    expect(got.flew, `${ramp.kind}: said ${said.toFixed(1)} m`).toBeLessThan(said * 1.35)
    expect(got.highest).toBeGreaterThan(ramp.rise + 0.4)
    expect(got.upright).toBeGreaterThan(0.75)
  }
})

it('lets a slow car simply drive up and off the end', async () => {
  const ramp = on('plates', 9, 1.6, 1, 22)
  const got = await taken(ramp, 7)
  expect(got.flew).toBeGreaterThanOrEqual(0)
  expect(got.flew).toBeLessThan(9)
  expect(got.upright).toBeGreaterThan(0.6)
})
