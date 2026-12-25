import type RAPIER from '@dimforge/rapier3d-compat'
import type { PropSkin } from './sites'

/** A thing that stands where it was put until something hits it, then moves as a body of its mass would. */
export interface LooseProp {
  skin: PropSkin
  x: number
  y: number
  z: number
  sx: number
  sy: number
  sz: number
  yaw: number
  tilt: number
  /** Kilograms. */
  mass: number
}

/** The turn a prop was built with: leaned about its own long axis, then turned about the vertical. */
export function propRotation(yaw: number, tilt: number): { x: number; y: number; z: number; w: number } {
  const cy = Math.cos(yaw / 2)
  const sy = Math.sin(yaw / 2)
  const ct = Math.cos(tilt / 2)
  const st = Math.sin(tilt / 2)
  return { x: cy * st, y: sy * ct, z: -sy * st, w: cy * ct }
}

/**
 * Makes the physical body for a loose prop: a box of its size and mass, asleep until touched. Asleep
 * bodies cost almost nothing, so thousands can stand in the level and only the few the car disturbs
 * are ever simulated.
 */
export function looseBody(physics: RAPIER.World, rapier: typeof RAPIER, prop: LooseProp): RAPIER.RigidBody {
  const body = physics.createRigidBody(
    rapier.RigidBodyDesc.dynamic()
      .setTranslation(prop.x, prop.y, prop.z)
      .setRotation(propRotation(prop.yaw, prop.tilt))
      .setLinearDamping(0.15)
      .setAngularDamping(0.6)
      .setCanSleep(true)
      .setSleeping(true),
  )
  physics.createCollider(
    rapier.ColliderDesc.cuboid(prop.sx / 2, prop.sy / 2, prop.sz / 2)
      .setMass(prop.mass)
      .setFriction(0.7)
      .setRestitution(0.12),
    body,
  )
  return body
}
