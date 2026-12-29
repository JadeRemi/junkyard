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
  /**
   * What a hard enough blow does to it, where that is more than knocking it over:
   * `breaks` — it stands fixed, as if bolted down, until struck at `needs` m/s or more, then shears off;
   * `shatters` — struck so that it moves off at `needs` m/s or more, it goes to pieces;
   * `crumbles` — it loses chunks where it is struck, and only a very hard blow breaks it up.
   */
  fate?: 'breaks' | 'shatters' | 'crumbles'
  needs?: number
  /** Given, it is not a box but a round thing — a drum, a wheel, a pipe — with its axis along this side of its box. */
  round?: 'x' | 'y' | 'z'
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
  // A round prop rolls: its collider is a cylinder, laid over on its side when its axis is not the upright one.
  const half = Math.SQRT1_2
  const shape =
    prop.round === 'y'
      ? rapier.ColliderDesc.cylinder(prop.sy / 2, (prop.sx + prop.sz) / 4)
      : prop.round === 'x'
        ? rapier.ColliderDesc.cylinder(prop.sx / 2, (prop.sy + prop.sz) / 4).setRotation({ x: 0, y: 0, z: half, w: half })
        : prop.round === 'z'
          ? rapier.ColliderDesc.cylinder(prop.sz / 2, (prop.sx + prop.sy) / 4).setRotation({ x: half, y: 0, z: 0, w: half })
          : rapier.ColliderDesc.cuboid(prop.sx / 2, prop.sy / 2, prop.sz / 2)
  physics.createCollider(
    shape
      .setMass(prop.mass)
      .setFriction(0.7)
      .setRestitution(0.12),
    body,
  )
  return body
}

/** A piece of a broken box, in the box's own frame: where its middle is and its size. */
export interface Piece {
  x: number
  y: number
  z: number
  sx: number
  sy: number
  sz: number
}

/**
 * Breaks a box into about `pieces` smaller boxes that together fill it exactly: cut across its
 * longest side most, its shortest least, each cut a little off the even place so no two pieces are
 * alike. `rnd` gives numbers in 0..1.
 */
export function cutBox(sx: number, sy: number, sz: number, pieces: number, rnd: () => number): Piece[] {
  const sizes = [sx, sy, sz]
  // Cuts are shared out by length: start with one slab and keep halving the count along whichever side has the longest pieces.
  const counts = [1, 1, 1]
  while (counts[0] * counts[1] * counts[2] < pieces) {
    let longest = 0
    for (let a = 1; a < 3; a++) if (sizes[a] / counts[a] > sizes[longest] / counts[longest]) longest = a
    counts[longest]++
  }
  const edges = sizes.map((size, a) => {
    const at = [-size / 2]
    for (let k = 1; k < counts[a]; k++) at.push(-size / 2 + ((k + (rnd() - 0.5) * 0.5) / counts[a]) * size)
    at.push(size / 2)
    return at
  })
  const out: Piece[] = []
  for (let i = 0; i < counts[0]; i++) {
    for (let j = 0; j < counts[1]; j++) {
      for (let k = 0; k < counts[2]; k++) {
        out.push({
          x: (edges[0][i] + edges[0][i + 1]) / 2,
          y: (edges[1][j] + edges[1][j + 1]) / 2,
          z: (edges[2][k] + edges[2][k + 1]) / 2,
          sx: edges[0][i + 1] - edges[0][i],
          sy: edges[1][j + 1] - edges[1][j],
          sz: edges[2][k + 1] - edges[2][k],
        })
      }
    }
  }
  return out
}
