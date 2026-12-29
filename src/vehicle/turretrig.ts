import { BoxGeometry, CylinderGeometry, Group, Mesh, type BufferGeometry, type Material, type Object3D, type Vector3 } from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { MaterialSet } from '../render/materials/procedural/bake'
import { mergeStatic } from '../render/merge'
import { worn } from './paint'
import { GUN } from './ballistics'
import type { TurretAim } from './turret'

/** The two shapes taken from the imported model, in its own units: the housing, and the gun about its pivot. */
export interface TurretShapes {
  housing: BufferGeometry
  gun: BufferGeometry
  /** Height of the gun's pivot above the housing's foot. */
  pivot: number
}

/** Metres per model unit: the housing comes out 0.6 m across. */
const SCALE = 0.0585
/** How far it sinks into the roof well when stowed, metres. */
const WELL = 0.14
/** Distance from the pivot to the mouth of the barrel, metres. */
const MUZZLE = 8.82 * SCALE + 0.06

/** Reads the model's shapes. Its own materials and textures were removed when it was converted; nothing of them is used. */
export async function loadTurret(url: string): Promise<TurretShapes> {
  const gltf = await new GLTFLoader().loadAsync(url)
  const housing = gltf.scene.getObjectByName('turret') as Mesh | undefined
  const gun = gltf.scene.getObjectByName('gun') as Mesh | undefined
  if (!housing?.geometry || !gun?.geometry) throw new Error('turret model: expected parts "turret" and "gun"')
  return { housing: housing.geometry, gun: gun.geometry, pivot: gun.position.y }
}

/**
 * The roof mount as drawn: the imported housing and gun under our own finishes, with the parts that
 * make it belong to the car built round them — a mounting ring bolted to the roof, a sensor pod, a
 * feed box, a cooling shroud and brake on the barrel, and the car's accent on the cradle.
 */
export class TurretRig {
  readonly group = new Group()
  private readonly lift = new Group()
  private readonly ring = new Group()
  private readonly cradle = new Group()
  private readonly barrel = new Group()
  private slide = 0

  constructor(shapes: TurretShapes, grime: MaterialSet) {
    const armour = worn(0x343d43, grime, 0.62, 0.35, 0.75)
    const dark = worn(0x15171a, grime, 0.46, 0.8, 0.45)
    const composite = worn(0x121416, grime, 0.8, 0.1, 0.8)
    const accent = worn(0xd9a441, grime, 0.5, 0.3, 0.6)
    const lens = worn(0x06080a, grime, 0.08, 0.4, 0.15, { hex: 0xd9a441, intensity: 1.4 })

    const part = (geometry: BufferGeometry, material: Material, parent: Object3D, x = 0, y = 0, z = 0): Mesh => {
      const mesh = new Mesh(geometry, material)
      mesh.position.set(x, y, z)
      mesh.castShadow = true
      mesh.receiveShadow = true
      parent.add(mesh)
      return mesh
    }

    // Fixed to the roof: the ring the mount turns in, and its bolts.
    part(new CylinderGeometry(0.345, 0.36, 0.028, 40), composite, this.group, 0, 0.014, 0)
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2
      part(new CylinderGeometry(0.011, 0.011, 0.012, 6), dark, this.group, Math.sin(a) * 0.335, 0.032, Math.cos(a) * 0.335)
    }
    this.group.add(this.lift)
    this.lift.add(this.ring)

    // The model points its gun along +z; the car's nose is −z.
    const housing = part(shapes.housing, armour, this.ring)
    housing.scale.setScalar(SCALE)
    housing.rotation.y = Math.PI
    const top = 4.54 * SCALE
    // Sensor pod on the left shoulder, feed box on the right, a hatch plate and the accent across the top.
    part(new BoxGeometry(0.1, 0.075, 0.13), composite, this.ring, -0.2, top * 0.62, -0.05)
    part(new CylinderGeometry(0.026, 0.026, 0.012, 16), lens, this.ring, -0.2, top * 0.62, -0.121).rotation.x = Math.PI / 2
    part(new CylinderGeometry(0.012, 0.012, 0.012, 12), lens, this.ring, -0.165, top * 0.62 + 0.022, -0.121).rotation.x = Math.PI / 2
    part(new BoxGeometry(0.11, 0.1, 0.2), dark, this.ring, 0.2, top * 0.5, 0.04)
    part(new BoxGeometry(0.03, 0.03, 0.16), composite, this.ring, 0.13, top * 0.72, 0.04).rotation.z = 0.5
    part(new BoxGeometry(0.2, 0.012, 0.16), composite, this.ring, 0, top + 0.004, 0.08)
    part(new BoxGeometry(0.035, 0.014, 0.16), accent, this.ring, 0, top + 0.006, 0.08)
    const mast = part(new CylinderGeometry(0.004, 0.006, 0.42, 6), dark, this.ring, 0.17, top + 0.2, 0.16)
    mast.castShadow = false

    this.cradle.position.set(0, shapes.pivot * SCALE, 0)
    this.ring.add(this.cradle)
    this.cradle.add(this.barrel)
    const gun = part(shapes.gun, dark, this.barrel)
    gun.scale.setScalar(SCALE)
    gun.rotation.y = Math.PI
    // Along the barrel: a slotted shroud at the root, a clamp, and a brake at the muzzle.
    const along = (geometry: BufferGeometry, material: Material, z: number): Mesh => {
      const mesh = part(geometry, material, this.barrel, 0, 0, -z)
      mesh.rotation.x = Math.PI / 2
      return mesh
    }
    along(new CylinderGeometry(0.052, 0.056, 0.15, 14, 1, true), armour, 0.27)
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2
      part(new BoxGeometry(0.012, 0.004, 0.1), composite, this.barrel, Math.sin(a) * 0.055, Math.cos(a) * 0.055, -0.27).rotation.z = -a
    }
    along(new CylinderGeometry(0.047, 0.047, 0.022, 14), accent, 0.36)
    along(new CylinderGeometry(0.05, 0.044, 0.07, 12), dark, 8.82 * SCALE + 0.02)
    for (const side of [-1, 1]) part(new BoxGeometry(0.02, 0.05, 0.05), composite, this.barrel, side * 0.05, 0, -(8.82 * SCALE + 0.02))
    mergeStatic(this.barrel)
    mergeStatic(this.ring)
    mergeStatic(this.group)
  }

  /** The barrel jumps back as a round leaves. */
  kick(): void {
    this.slide = GUN.recoil
  }

  /** Where the muzzle is and which way it points, in the world. False while stowed. */
  muzzle(at: Vector3, along: Vector3): boolean {
    if (!this.lift.visible) return false
    this.cradle.updateWorldMatrix(true, false)
    at.set(0, 0, -MUZZLE).applyMatrix4(this.cradle.matrixWorld)
    along.set(0, 0, -1).transformDirection(this.cradle.matrixWorld)
    return true
  }

  update(aim: TurretAim, dt = 0): void {
    this.slide *= Math.exp(-dt * GUN.recover)
    this.barrel.position.z = this.slide
    this.lift.position.y = (aim.raised - 1) * WELL
    this.lift.visible = aim.raised > 0.02
    this.ring.rotation.y = aim.yaw
    this.cradle.rotation.x = aim.pitch
  }
}
