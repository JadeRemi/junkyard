import { TurretAim } from './turret'
import { TurretRig, type TurretShapes } from './turretrig'
import { Group, Object3D, Quaternion, SpotLight, Vector3, type BufferAttribute, type Mesh } from 'three/webgpu'
import type { MaterialSet } from '../render/materials/procedural/bake'
import { buildBody, type CarBody } from './body'
import type { Car } from './car'
import { Dents, type Hit } from './damage'
import { NEEDLE_SWEEP } from './interior'
import { glassCracks } from './paint'

const UP = new Vector3(0, 1, 0)
const AXLE = new Vector3(1, 0, 0)
const GRAVITY = 9.81

/** A part that has come off: it flies, falls, bounces once or twice and lies where it stops. */
interface Shed {
  mesh: Mesh
  velocity: Vector3
  spin: Vector3
  age: number
  home: { parent: Object3D; position: Vector3; quaternion: Quaternion }
}

/** The car as it is seen: bodywork that dents, wheels that steer, spin and ride their springs, lights, and what falls off. */
const AIM = new Vector3()
const INVERSE = new Quaternion()

export class CarRig {
  readonly group: Group
  /** Height of the ground under a point, for parts that fall off; the level decides. */
  ground: (x: number, z: number) => number = () => 0
  private readonly body: CarBody
  private readonly steer = new Quaternion()
  private readonly roll = new Quaternion()
  private readonly beams: SpotLight[] = []
  private readonly skins: Array<{ mesh: Mesh; dents: Dents }>
  private readonly shed: Shed[] = []
  /** The roof mount; it has nothing to draw until its model has been loaded. */
  readonly turret = new TurretAim()
  private turretRig: TurretRig | null = null
  private attached: CarBody['loose']
  private lit = 0

  constructor(private readonly car: Car, grime: MaterialSet) {
    this.body = buildBody(car.spec, grime)
    this.group = this.body.group
    this.attached = [...this.body.loose]
    this.skins = [this.body.shell, this.body.cabin].map((mesh) => ({
      mesh,
      dents: new Dents(mesh.geometry.getAttribute('position').array as Float32Array, { limit: 0.24, floor: this.body.floor + 0.14 }),
    }))
    for (const [x, y, z] of this.body.beams) {
      const beam = new SpotLight(0xfff1dc, 0, 170, 0.46, 0.7, 1.6)
      beam.position.set(x, y, z)
      const aim = new Object3D()
      aim.position.set(x * 0.6, y - 0.85, z - 30)
      beam.target = aim
      beam.visible = false
      this.beams.push(beam)
      this.group.add(beam, aim)
    }
  }

  mountTurret(shapes: TurretShapes, grime: MaterialSet): void {
    this.turretRig = new TurretRig(shapes, grime)
    this.turretRig.group.position.set(...this.body.mount)
    this.group.add(this.turretRig.group)
  }

  /**
   * Moves the roof mount toward a direction given in the world. The mount works in the car's own
   * frame, so the car turning under it is something it has to keep up with.
   */
  aim(dt: number, direction: Vector3): void {
    const local = AIM.copy(direction).applyQuaternion(INVERSE.copy(this.group.quaternion).invert())
    this.turret.step(dt, Math.atan2(-local.x, -local.z), Math.asin(Math.max(-1, Math.min(1, local.y))))
    this.turretRig?.update(this.turret, dt)
  }

  /** Where a round would leave from and which way, in the world; false unless the mount is up and on its target. */
  muzzle(at: Vector3, along: Vector3): boolean {
    return this.turret.raised >= 1 && this.turret.ready && (this.turretRig?.muzzle(at, along) ?? false)
  }

  /** Puts the drawn car exactly where the body is now, between frames, for anything that must leave from it. */
  sync(): void {
    const at = this.car.body.translation()
    const rot = this.car.body.rotation()
    this.group.position.set(at.x, at.y, at.z)
    this.group.quaternion.set(rot.x, rot.y, rot.z, rot.w)
  }

  kick(): void {
    this.turretRig?.kick()
  }

  /** How deep the worst dent is, metres. */
  get damage(): number {
    return Math.max(...this.skins.map((s) => s.dents.deepest()))
  }

  /**
   * A blow to the body, in its own frame. Dents the metal and glass round it, scrapes the paint,
   * cracks the glass if it lands high enough, and knocks off whatever is nearby and weak enough.
   * `velocity` is how the car is moving, in the world, for the parts that leave it.
   */
  hit(hit: Hit, velocity: Vector3): void {
    for (const { mesh, dents } of this.skins) {
      if (dents.apply(hit) === 0 && dents.wear.every((w) => w === 0)) continue
      const position = mesh.geometry.getAttribute('position') as BufferAttribute
      ;(position.array as Float32Array).set(dents.positions)
      position.needsUpdate = true
      const wear = mesh.geometry.getAttribute('wear') as BufferAttribute
      ;(wear.array as Float32Array).set(dents.wear)
      wear.needsUpdate = true
      mesh.geometry.computeVertexNormals()
    }
    // Glass does not dent, it cracks: a blow at or above the shoulder line, or any really hard one.
    const high = hit.point.y > this.body.belt - 0.15 ? 1 : 0.35
    glassCracks.value = Math.min(1, glassCracks.value + hit.strength * hit.strength * high * 0.9)

    const reach = 0.9 + hit.strength * 1.2
    this.attached = this.attached.filter((part) => {
      const d = Math.hypot(part.mesh.position.x - hit.point.x, part.mesh.position.y - hit.point.y, part.mesh.position.z - hit.point.z)
      if (d > reach || hit.strength < part.strength) return true
      this.drop(part.mesh, velocity, hit)
      return false
    })
  }

  /** The body as built: dents out, paint back, glass whole, everything that fell off back on. */
  repair(): void {
    for (const { mesh, dents } of this.skins) {
      dents.repair()
      const position = mesh.geometry.getAttribute('position') as BufferAttribute
      ;(position.array as Float32Array).set(dents.positions)
      position.needsUpdate = true
      const wear = mesh.geometry.getAttribute('wear') as BufferAttribute
      ;(wear.array as Float32Array).fill(0)
      wear.needsUpdate = true
      mesh.geometry.computeVertexNormals()
    }
    glassCracks.value = 0
    for (const part of this.shed) {
      part.home.parent.add(part.mesh)
      part.mesh.position.copy(part.home.position)
      part.mesh.quaternion.copy(part.home.quaternion)
    }
    this.shed.length = 0
    this.attached = [...this.body.loose]
  }

  /** Headlights and tail lights, 0 off .. 1 full; `braking` flares the tails. */
  lights(level: number, braking: boolean): void {
    if (Math.abs(level - this.lit) > 0.005) {
      this.lit = level
      for (const beam of this.beams) {
        beam.intensity = 340 * level
        beam.visible = level > 0.01
      }
      this.body.headlamps.emissiveIntensity = 5 * level
    }
    this.body.tails.emissiveIntensity = braking ? 7 : 1.6 * level
  }

  /** Copies the physics state onto the meshes and moves on whatever has fallen off. */
  update(dt = 0): void {
    const at = this.car.body.translation()
    const rot = this.car.body.rotation()
    this.group.position.set(at.x, at.y, at.z)
    this.group.quaternion.set(rot.x, rot.y, rot.z, rot.w)
    const spec = this.car.spec
    this.car.wheels.forEach((w, i) => {
      const wheel = this.body.wheels[i]
      wheel.position.set(w.side * w.axle.halfTrack, spec.mountRise - w.length, -w.axle.ahead)
      this.steer.setFromAxisAngle(UP, -w.steer)
      this.roll.setFromAxisAngle(AXLE, -w.angle)
      wheel.quaternion.copy(this.steer).multiply(this.roll)
    })

    // The cabin's moving parts: the wheel turns fourteen times as far as the road wheels, the needles follow speed and revs.
    const cabin = this.body.interior
    const front = this.car.wheels[0]
    cabin.wheel.rotation.z = -((front.steer + this.car.wheels[1].steer) / 2) * 14
    const t = this.car.telemetry
    cabin.speedNeedle.rotation.y = NEEDLE_SWEEP / 2 - Math.min(1, Math.abs(t.speed) / 95) * NEEDLE_SWEEP
    cabin.revNeedle.rotation.y = NEEDLE_SWEEP / 2 - Math.min(1, t.rpm / spec.driveline.engine.redline) * NEEDLE_SWEEP

    for (const part of this.shed) {
      if (part.age > 30 || dt <= 0) continue
      part.age += dt
      const p = part.mesh.position
      part.velocity.y -= GRAVITY * dt
      p.addScaledVector(part.velocity, dt)
      const floor = this.ground(p.x, p.z) + 0.04
      if (p.y < floor) {
        p.y = floor
        // Each landing keeps a third of the bounce and half the slide, and soon it lies still.
        part.velocity.y = part.velocity.y < -1.5 ? -part.velocity.y * 0.3 : 0
        part.velocity.x *= 0.5
        part.velocity.z *= 0.5
        part.spin.multiplyScalar(0.4)
      }
      part.mesh.rotateX(part.spin.x * dt)
      part.mesh.rotateY(part.spin.y * dt)
      part.mesh.rotateZ(part.spin.z * dt)
    }
  }

  private drop(mesh: Mesh, velocity: Vector3, hit: Hit): void {
    const scene = this.group.parent
    if (!scene) return
    const home = { parent: mesh.parent as Object3D, position: mesh.position.clone(), quaternion: mesh.quaternion.clone() }
    scene.attach(mesh)
    // It leaves with the car's speed, thrown the way the blow went and a little upward.
    const thrown = new Vector3(hit.push.x, hit.push.y, hit.push.z).applyQuaternion(this.group.quaternion).multiplyScalar(2 + hit.strength * 5)
    this.shed.push({
      mesh,
      velocity: velocity.clone().multiplyScalar(0.85).add(thrown).add(new Vector3(0, 2.2, 0)),
      spin: new Vector3((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14),
      age: 0,
      home,
    })
  }
}
