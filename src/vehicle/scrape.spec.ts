import { expect, it } from 'vitest'
import type { Controls } from '../core/input'
import { addGround, CAR, Car, createWorld, RAPIER } from './car'

const STEP = 1 / 120

/** A long wall beside the car made of separate 4 m panels, the way the road's parapets are built. */
function wall(x: number): { vertices: Float32Array; indices: Uint32Array } {
  const vertices: number[] = []
  const indices: number[] = []
  for (let z = 20; z > -600; z -= 4) {
    const base = vertices.length / 3
    vertices.push(x, -0.2, z, x, 1.1, z, x, -0.2, z - 4, x, 1.1, z - 4)
    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2)
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) }
}

it('slides along a panelled barrier without catching on the joints', async () => {
  const world = await createWorld(STEP)
  addGround(world)
  const panels = wall(2.6)
  world.createCollider(RAPIER.ColliderDesc.trimesh(panels.vertices, panels.indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(0.5))
  const car = new Car(world, CAR, { x: 0, y: Car.restHeight(CAR) + 0.02, z: 0 })
  const idle: Controls = { throttle: 0, brake: 0, steer: 0, handbrake: false }
  for (let i = 0; i < 180; i++) {
    car.update(idle, STEP)
    world.step()
  }
  car.warp(30)

  let touched = false
  let slowest = Infinity
  let worstDrop = 0
  let last = 30
  let furthestRight = 0
  for (let step = 0; step < 6 * 120; step++) {
    // Lean on the wall for four seconds, then let go.
    const leaning = step < 4 * 120
    car.update({ throttle: 0.35, brake: 0, steer: leaning ? 0.3 : -0.05, handbrake: false }, STEP)
    world.step()
    const at = car.body.translation()
    furthestRight = Math.max(furthestRight, at.x)
    if (at.x + CAR.hull[0] > 2.5) touched = true
    if (step % 12 === 11) {
      const speed = car.telemetry.speed
      if (touched) {
        slowest = Math.min(slowest, speed)
        worstDrop = Math.max(worstDrop, last - speed)
      }
      last = speed
    }
  }
  expect(touched).toBe(true)
  // It never gets through the wall, never stops dead, and never loses a lump of speed at once.
  expect(furthestRight + CAR.hull[0]).toBeLessThan(2.75)
  expect(slowest).toBeGreaterThan(20)
  expect(worstDrop).toBeLessThan(2.5)
  expect(Math.abs(car.body.rotation().x) + Math.abs(car.body.rotation().z)).toBeLessThan(0.2)
})
