import { AdditiveBlending, BoxGeometry, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicNodeMaterial, PlaneGeometry, type BufferGeometry, type Material, type MeshStandardNodeMaterial, type Object3D, type Vector3 } from 'three/webgpu'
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
/** How stiff each sprung part is, 1/s: the barrel's slide, the cradle's nod and the mount's jolt in its ring. */
const SPRING = { slide: 34, flick: 26, jolt: 30 }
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
  /** The sensor pod on its own pivot: it looks about when there is nothing to look at. */
  private readonly eye = new Group()
  private readonly flash = new Group()
  private readonly lens: MeshStandardNodeMaterial
  private readonly shroud: MeshStandardNodeMaterial
  /** Each of these is a weight on a spring: where it is, and how fast it is going. */
  private slide = 0
  private slideRate = 0
  private flick = 0
  private flickRate = 0
  private jolt = 0
  private joltRate = 0
  private lit = 0
  private clock = 0
  private glow = 0
  private keen = 0

  constructor(shapes: TurretShapes, grime: MaterialSet) {
    const armour = worn(0x343d43, grime, 0.62, 0.35, 0.75)
    const dark = worn(0x15171a, grime, 0.46, 0.8, 0.45)
    const composite = worn(0x121416, grime, 0.8, 0.1, 0.8)
    const accent = worn(0xd9a441, grime, 0.5, 0.3, 0.6)
    const lens = worn(0x06080a, grime, 0.08, 0.4, 0.15, { hex: 0xd9a441, intensity: 1.4 })
    this.lens = lens
    // The shroud round the root of the barrel is the part that shows the heat: dull red, then orange, as the barrel fills.
    this.shroud = worn(0x343d43, grime, 0.62, 0.35, 0.75, { hex: 0xff4a12, intensity: 0 })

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
    this.eye.position.set(-0.2, top * 0.62, -0.05)
    this.ring.add(this.eye)
    part(new BoxGeometry(0.1, 0.075, 0.13), composite, this.eye, 0, 0, 0)
    part(new CylinderGeometry(0.026, 0.026, 0.012, 16), lens, this.eye, 0, 0, -0.071).rotation.x = Math.PI / 2
    part(new CylinderGeometry(0.012, 0.012, 0.012, 12), lens, this.eye, 0.035, 0.022, -0.071).rotation.x = Math.PI / 2
    part(new CylinderGeometry(0.02, 0.026, 0.03, 10), dark, this.ring, -0.2, top * 0.62 - 0.05, -0.05)
    part(new BoxGeometry(0.11, 0.1, 0.2), dark, this.ring, 0.2, top * 0.5, 0.04)
    part(new BoxGeometry(0.03, 0.03, 0.16), composite, this.ring, 0.13, top * 0.72, 0.04).rotation.z = 0.5
    part(new BoxGeometry(0.2, 0.012, 0.16), composite, this.ring, 0, top + 0.004, 0.08)
    // One thin line of the car's colour let into the hatch plate, flush with it, between two dark keepers.
    part(new BoxGeometry(0.014, 0.0135, 0.13), accent, this.ring, 0, top + 0.0045, 0.08)
    for (const end of [-1, 1]) part(new BoxGeometry(0.03, 0.015, 0.01), dark, this.ring, 0, top + 0.0045, 0.08 + end * 0.07)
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
    along(new CylinderGeometry(0.052, 0.056, 0.15, 14, 1, true), this.shroud, 0.27)
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2
      part(new BoxGeometry(0.012, 0.004, 0.1), composite, this.barrel, Math.sin(a) * 0.055, Math.cos(a) * 0.055, -0.27).rotation.z = -a
    }
    // The marking band on the barrel: narrow, with a steel keeper ring either side of it.
    along(new CylinderGeometry(0.0465, 0.0465, 0.012, 20), accent, 0.36)
    along(new CylinderGeometry(0.049, 0.049, 0.006, 20), dark, 0.351)
    along(new CylinderGeometry(0.049, 0.049, 0.006, 20), dark, 0.369)
    along(new CylinderGeometry(0.05, 0.044, 0.07, 12), dark, 8.82 * SCALE + 0.02)
    for (const side of [-1, 1]) part(new BoxGeometry(0.02, 0.05, 0.05), composite, this.barrel, side * 0.05, 0, -(8.82 * SCALE + 0.02))
    mergeStatic(this.barrel)
    mergeStatic(this.eye)
    // The flash at the muzzle: three leaves of light crossed along the barrel and a disc across it, there for two frames.
    const fire = new MeshBasicNodeMaterial({ color: 0xffc070, transparent: true, opacity: 0.9, blending: AdditiveBlending, depthWrite: false, side: DoubleSide })
    fire.fog = false
    for (let k = 0; k < 3; k++) {
      const leaf = new Mesh(new PlaneGeometry(0.16, 0.5), fire)
      leaf.rotation.set(Math.PI / 2, (k / 3) * Math.PI, 0, 'ZYX')
      leaf.position.z = -0.2
      this.flash.add(leaf)
    }
    const disc = new Mesh(new PlaneGeometry(0.3, 0.3), fire)
    disc.position.z = -0.03
    this.flash.add(disc)
    this.flash.position.z = -MUZZLE
    this.flash.visible = false
    this.barrel.add(this.flash)
    mergeStatic(this.ring)
    mergeStatic(this.group)
  }

  /**
   * A round leaves. The barrel is driven back and comes forward on its spring; the cradle is knocked up a
   * touch and settles; the whole mount jolts in its ring; and for two frames there is fire at the muzzle.
   */
  kick(): void {
    this.slideRate = GUN.recoil * SPRING.slide * Math.E
    this.flickRate += 0.55
    this.joltRate += (Math.random() - 0.5) * 0.5
    this.lit = 0.045
    this.flash.rotation.z = Math.random() * Math.PI
    this.flash.scale.setScalar(0.75 + Math.random() * 0.6)
  }

  /** Where the muzzle is and which way it points, in the world. False while stowed. */
  muzzle(at: Vector3, along: Vector3): boolean {
    if (!this.lift.visible) return false
    this.cradle.updateWorldMatrix(true, false)
    at.set(0, 0, -MUZZLE).applyMatrix4(this.cradle.matrixWorld)
    along.set(0, 0, -1).transformDirection(this.cradle.matrixWorld)
    return true
  }

  /**
   * `heat` 0..1 is how hot the barrel is; `locked` whether the gun is laid on something. Nothing here
   * snaps: the mount rises out of the roof slowing as it comes and seats itself with a small overshoot,
   * everything knocked by a shot rides back on a spring, the glow of the barrel and the brightness of the
   * lens follow what they show a little behind it, and the sensor pod, with nothing to look at, sweeps
   * slowly from side to side and turns back to the front when there is.
   */
  update(aim: TurretAim, dt = 0, state: { heat: number; locked: boolean } = { heat: 0, locked: false }): void {
    this.clock += dt
    const spring = (at: number, rate: number, stiff: number): [number, number] => {
      // A critically damped spring, stepped so that it cannot run away however long the frame.
      const steps = Math.max(1, Math.ceil(dt * 240))
      const h = dt / steps
      for (let k = 0; k < steps; k++) {
        rate += (-stiff * stiff * at - 2 * stiff * rate) * h
        at += rate * h
      }
      return [at, rate]
    }
    ;[this.slide, this.slideRate] = spring(this.slide, this.slideRate, SPRING.slide)
    ;[this.flick, this.flickRate] = spring(this.flick, this.flickRate, SPRING.flick)
    ;[this.jolt, this.joltRate] = spring(this.jolt, this.joltRate, SPRING.jolt)
    this.barrel.position.z = this.slide
    // Rising: fast at first, slowing, a little past its seat and back onto it.
    const t = Math.min(1, Math.max(0, aim.raised))
    const eased = 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2
    this.lift.position.y = (eased - 1) * WELL
    this.lift.visible = aim.raised > 0.02
    this.ring.rotation.y = aim.yaw + this.jolt * 0.02
    this.cradle.rotation.x = aim.pitch + this.flick * 0.02
    this.lit -= dt
    this.flash.visible = this.lit > 0
    const ease = (rate: number): number => 1 - Math.exp(-dt * rate)
    this.glow += (state.heat - this.glow) * ease(3)
    this.shroud.emissiveIntensity = this.glow ** 2.2 * 2.6
    this.keen += ((state.locked ? 1 : 0) - this.keen) * ease(7)
    // Laid on something the lens burns steadily; searching, it breathes.
    this.lens.emissiveIntensity = 1.1 + this.keen * 2.4 + (1 - this.keen) * 0.35 * Math.sin(this.clock * 2.4)
    const sweep = Math.sin(this.clock * 0.7) * 0.75
    this.eye.rotation.y += (sweep * (1 - this.keen) - this.eye.rotation.y) * ease(5)
  }
}
