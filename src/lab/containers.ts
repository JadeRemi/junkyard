import type RAPIER from '@dimforge/rapier3d-compat'
import { BufferAttribute, BufferGeometry, Euler, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Quaternion, Vector3, type Material } from 'three/webgpu'
import { containerBlock, containerMesh, containerSolids, type ContainerArrays } from '../world/build/container'
import { BOX, type Container } from '../world/gen/containers'

/** Side of the squares the boxes are gathered into for drawing, metres, and how near the eye a square is drawn in full. */
const SQUARE = 640
const NEAR = 380
/** How near the car a loose box must be to be given a body of its own, how far before it loses it, and how many may have one. */
const WAKE = 55
const SLEEP = 110
const BODIES = 8

export interface SolidBox {
  x: number
  y: number
  z: number
  hx: number
  hy: number
  hz: number
  yaw: number
  /** Its full turn, when it does not stand level. */
  rot?: { x: number; y: number; z: number; w: number }
}

interface Drawn {
  fine: InstancedMesh
  coarse: InstancedMesh
  x: number
  z: number
  reach: number
}

interface Loose {
  box: Container
  drawn: Drawn
  index: number
  at: Vector3
  turn: Quaternion
  body: RAPIER.RigidBody | null
}

/** How a box is turned: about the vertical, then nose up, then leaning. */
export function turnOf(box: Pick<Container, 'yaw' | 'pitch' | 'roll'>, into = new Quaternion()): Quaternion {
  return into.setFromEuler(new Euler(-box.roll, box.yaw, box.pitch, 'YZX'))
}

/**
 * Every shipping container in the level. They are drawn as instances — one mesh for each kind of box
 * in each square of the map, so the number of draws follows the squares in view and not the boxes —
 * in full near the eye and as plain blocks beyond. Those that stand or lie fixed are handed to the
 * level as boxes to be made solid near the car. Those lying loose get a body of their own when the
 * car comes near, are shoved by it, and stay wherever they were left.
 */
export class Containers {
  readonly group = new Group()
  private readonly squares: Drawn[] = []
  private readonly loose: Loose[] = []
  private readonly matrix = new Matrix4()
  private readonly one = new Vector3(1, 1, 1)
  private on = false

  constructor(
    readonly list: Container[],
    material: Material,
    private readonly physics: RAPIER.World,
    private readonly rapier: typeof RAPIER,
    solid: (box: SolidBox) => void,
  ) {
    const shapes = new Map<string, { fine: ContainerArrays; coarse: ContainerArrays }>()
    const gathered = new Map<string, Container[]>()
    for (const box of list) {
      const key = `${Math.floor(box.x / SQUARE)},${Math.floor(box.z / SQUARE)},${box.long}${box.high}${box.open ? 1 : 0}`
      const held = gathered.get(key)
      if (held) held.push(box)
      else gathered.set(key, [box])
    }
    const geometry = (arrays: ContainerArrays, paints: Float32Array, looks: Float32Array): BufferGeometry => {
      const g = new BufferGeometry()
      g.setAttribute('position', new BufferAttribute(arrays.positions, 3))
      g.setAttribute('normal', new BufferAttribute(arrays.normals, 3))
      g.setAttribute('uv', new BufferAttribute(arrays.uvs, 2))
      g.setAttribute('part', new BufferAttribute(arrays.parts, 1))
      g.setAttribute('paint', new InstancedBufferAttribute(paints, 3))
      g.setAttribute('look', new InstancedBufferAttribute(looks, 3))
      g.setIndex(new BufferAttribute(arrays.indices, 1))
      return g
    }
    const turn = new Quaternion()
    const at = new Vector3()
    const local = new Vector3()
    for (const [key, boxes] of gathered) {
      const kind = key.slice(key.lastIndexOf(',') + 1)
      const first = boxes[0]
      if (!shapes.has(kind)) shapes.set(kind, { fine: containerMesh(first.long, first.high, first.open), coarse: containerBlock(first.long, first.high) })
      const shape = shapes.get(kind)!
      const paints = new Float32Array(boxes.length * 3)
      const looks = new Float32Array(boxes.length * 3)
      boxes.forEach((box, i) => {
        paints.set(BOX.paints[box.paint % BOX.paints.length], i * 3)
        looks.set([box.wear, box.seed, box.burnt ? 1 : 0], i * 3)
      })
      const fine = new InstancedMesh(geometry(shape.fine, paints, looks), material, boxes.length)
      const coarse = new InstancedMesh(geometry(shape.coarse, paints, looks), material, boxes.length)
      let x = 0
      let z = 0
      for (const box of boxes) {
        x += box.x / boxes.length
        z += box.z / boxes.length
      }
      const drawn: Drawn = { fine, coarse, x, z, reach: 0 }
      boxes.forEach((box, i) => {
        turnOf(box, turn)
        at.set(box.x, box.y, box.z)
        this.matrix.compose(at, turn, this.one)
        fine.setMatrixAt(i, this.matrix)
        coarse.setMatrixAt(i, this.matrix)
        drawn.reach = Math.max(drawn.reach, Math.hypot(box.x - x, box.z - z) + 8)
        if (box.loose) {
          this.loose.push({ box, drawn, index: i, at: at.clone(), turn: turn.clone(), body: null })
          return
        }
        for (const part of containerSolids(box.long, box.high, box.open)) {
          local.set(part.x, part.y, part.z).applyQuaternion(turn)
          solid({ x: box.x + local.x, y: box.y + local.y, z: box.z + local.z, hx: part.sx / 2, hy: part.sy / 2, hz: part.sz / 2, yaw: box.yaw, rot: { x: turn.x, y: turn.y, z: turn.z, w: turn.w } })
        }
      })
      for (const mesh of [fine, coarse]) {
        mesh.instanceMatrix.needsUpdate = true
        mesh.computeBoundingSphere()
        mesh.castShadow = true
        mesh.receiveShadow = true
        this.group.add(mesh)
      }
      fine.visible = false
      this.squares.push(drawn)
    }
  }

  /** Squares drawn in full, and loose boxes that have a body at this moment. */
  get counts(): { squares: number; full: number; bodies: number; boxes: number } {
    return { squares: this.squares.length, full: this.squares.filter((s) => s.fine.visible).length, bodies: this.loose.filter((l) => l.body).length, boxes: this.list.length }
  }

  enable(on: boolean): void {
    this.on = on
    if (!on) for (const one of this.loose) this.rest(one)
  }

  private rest(one: Loose): void {
    if (!one.body) return
    this.physics.removeRigidBody(one.body)
    one.body = null
  }

  update(eye: Vector3, carX: number, carZ: number): void {
    for (const square of this.squares) {
      const full = Math.hypot(square.x - eye.x, square.z - eye.z) < NEAR + square.reach
      square.fine.visible = full
      square.coarse.visible = !full
    }
    if (!this.on) return
    let awake = 0
    for (const one of this.loose) if (one.body) awake++
    for (const one of this.loose) {
      const gap = Math.hypot(one.at.x - carX, one.at.z - carZ)
      if (!one.body) {
        if (gap > WAKE || awake >= BODIES) continue
        const size = [BOX.long[one.box.long] / 2, BOX.high[one.box.high] / 2, BOX.wide / 2]
        one.body = this.physics.createRigidBody(this.rapier.RigidBodyDesc.dynamic().setTranslation(one.at.x, one.at.y + 0.03, one.at.z).setRotation(one.turn).setLinearDamping(0.25).setAngularDamping(0.6))
        this.physics.createCollider(this.rapier.ColliderDesc.cuboid(size[0], size[1], size[2]).setMass(BOX.mass[one.box.long]).setFriction(0.62).setRestitution(0.04), one.body)
        awake++
        continue
      }
      const t = one.body.translation()
      const r = one.body.rotation()
      one.at.set(t.x, t.y, t.z)
      one.turn.set(r.x, r.y, r.z, r.w)
      if (gap > SLEEP) {
        this.rest(one)
        awake--
      }
      if (one.body && one.body.isSleeping()) continue
      this.matrix.compose(one.at, one.turn, this.one)
      one.drawn.fine.setMatrixAt(one.index, this.matrix)
      one.drawn.coarse.setMatrixAt(one.index, this.matrix)
      one.drawn.fine.instanceMatrix.needsUpdate = true
      one.drawn.coarse.instanceMatrix.needsUpdate = true
    }
  }
}
