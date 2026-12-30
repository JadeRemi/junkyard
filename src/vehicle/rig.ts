import type { BodyPart } from '../game/economy'
import { buildFittings, type Fittings } from './fittings'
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
const ALONG = new Vector3(0, 0, 1)
const GRAVITY = 9.81

/** A part that has come off: it flies, falls, bounces once or twice and lies where it stops. */
interface Shed {
  mesh: Mesh
  velocity: Vector3
  spin: Vector3
  age: number
  home: { parent: Object3D; position: Vector3; quaternion: Quaternion }
}

/** How the headlamps are set: as they come, thrown far down the road, or dipped. */
export type BeamMode = 'normal' | 'far' | 'dim'
export const BEAM_MODES: BeamMode[] = ['normal', 'far', 'dim']
/**
 * Each setting: how bright, how far the light is let reach, how wide the cone, how quickly it falls off, how far the
 * beam is aimed below level thirty metres out, and how bright the lamps themselves look. Far is a narrower beam
 * aimed higher that carries twice as far, and only a little brighter where it lands near the car.
 */
export const BEAMS: Record<BeamMode, { candela: number; reach: number; angle: number; decay: number; drop: number; glow: number }> = {
  normal: { candela: 340, reach: 170, angle: 0.46, decay: 1.6, drop: 0.85, glow: 5 },
  far: { candela: 430, reach: 360, angle: 0.34, decay: 1.25, drop: 0.3, glow: 6.5 },
  dim: { candela: 130, reach: 90, angle: 0.5, decay: 1.7, drop: 1.5, glow: 2.2 },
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
  private readonly lean = new Quaternion()
  private readonly sway = new Quaternion()
  private readonly beams: SpotLight[] = []
  private readonly skins: Array<{ mesh: Mesh; dents: Dents }>
  private readonly shed: Shed[] = []
  /** The roof mount; it has nothing to draw until its model has been loaded. */
  readonly turret = new TurretAim()
  private turretRig: TurretRig | null = null
  private attached: CarBody['loose']
  /** Parts knocked loose but not yet off: where they belong, how they have dropped, and how they are swinging. */
  private readonly hung: Array<{ part: CarBody['loose'][number]; home: Quaternion; lean: Quaternion; swing: number; rate: number }> = []
  /** How far each wheel has been knocked out of true, radians: leaning in or out at the top, and pointing in or out. */
  private readonly bent = [0, 1, 2, 3].map(() => ({ camber: 0, toe: 0 }))
  private readonly was = new Vector3()
  private lit = 0
  private readonly fittings: Fittings

  constructor(private readonly car: Car, grime: MaterialSet, rubber?: MaterialSet, pane?: MaterialSet) {
    this.body = buildBody(car.spec, grime, rubber, pane)
    this.group = this.body.group
    this.attached = [...this.body.loose]
    this.skins = [this.body.shell, this.body.cabin].map((mesh) => ({
      mesh,
      dents: new Dents(mesh.geometry.getAttribute('position').array as Float32Array, { limit: 0.24, floor: this.body.floor + 0.14 }),
    }))
    this.group.add(this.body.far)
    this.fittings = buildFittings(car.spec, grime)
    this.group.add(this.fittings.bar, this.fittings.jet, ...Object.values(this.fittings.body))
    this.fittings.chains.forEach((set, i) => this.body.wheels[i].add(set))
    this.fit({ bar: false, chains: false, boost: false })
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
  aim(dt: number, direction: Vector3, state?: { heat: number; locked: boolean }): void {
    const local = AIM.copy(direction).applyQuaternion(INVERSE.copy(this.group.quaternion).invert())
    this.turret.step(dt, Math.atan2(-local.x, -local.z), Math.asin(Math.max(-1, Math.min(1, local.y))))
    this.turretRig?.update(this.turret, dt, state)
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

  /** How far off, metres, the car is drawn as its plain self; a little slack either way so it does not flicker at the line. */
  static readonly FAR = 110

  private distant = false
  private shownNear: Array<{ part: Object3D; visible: boolean }> = []

  /**
   * Tells the car how far the eye is from it. Beyond `CarRig.FAR` everything it is made of is put away
   * and the plain car stands in for it — six hundred triangles for the sixty thousand of the full one;
   * within it, everything is put back as it was.
   */
  seenFrom(distance: number): void {
    const far = this.distant ? distance > CarRig.FAR * 0.9 : distance > CarRig.FAR
    if (far === this.distant) return
    this.distant = far
    if (far) {
      // Not its lamps: a light put away and brought back makes every surface it falls on be built again.
      this.shownNear = this.group.children.filter((part) => part !== this.body.far && !(part as SpotLight).isLight).map((part) => ({ part, visible: part.visible }))
      for (const { part } of this.shownNear) part.visible = false
    } else {
      for (const { part, visible } of this.shownNear) part.visible = visible
      this.shownNear = []
    }
    this.body.far.visible = far
  }

  /** Whether the plain car is what is being drawn. */
  get plain(): boolean {
    return this.distant
  }

  /** Shows what is bolted on and hides what is not. */
  fit(on: { bar: boolean; chains: boolean; boost: boolean }): void {
    // Put away for distance, a part is changed in what it will be when it is brought back.
    if (this.distant) {
      for (const kept of this.shownNear) {
        if (kept.part === this.fittings.bar) kept.visible = on.bar
        if (kept.part === this.fittings.jet) kept.visible = on.boost
      }
      for (const set of this.fittings.chains) set.visible = on.chains
      this.barFitted = on.bar
      return
    }
    this.fittings.bar.visible = on.bar
    for (const set of this.fittings.chains) set.visible = on.chains
    this.fittings.jet.visible = on.boost
    this.barFitted = on.bar
  }

  /** Shows the body parts that are on the car and hides the rest. */
  dress(on: Partial<Record<BodyPart, boolean>>): void {
    for (const [name, group] of Object.entries(this.fittings.body) as Array<[BodyPart, Group]>) {
      const fitted = on[name] ?? false
      const kept = this.shownNear.find((k) => k.part === group)
      if (kept) kept.visible = fitted
      else group.visible = fitted
    }
  }

  private beamMode: BeamMode = 'normal'

  /** Whether the bar is on: a blow to the nose lands on it and not on the bodywork. */
  barFitted = false

  /** Lights the jet's flame as hard as it burns, 0..1, and says where it leaves the pipe, in the world. */
  flame(level: number, out: Vector3): void {
    this.fittings.flame.visible = level > 0.01
    this.fittings.burn.value = level
    this.fittings.flame.scale.set(0.85 + level * 0.15, 0.85 + level * 0.15, 0.4 + level * 0.6)
    const [x, y, z] = this.fittings.nozzle
    out.set(x, y, z).applyQuaternion(this.group.quaternion).add(this.group.position)
  }

  /** Where each exhaust ends, in the world, written into `out`; returns how many. */
  exhausts(out: Vector3[]): number {
    this.body.exhausts.forEach(([x, y, z], k) => out[k]?.set(x, y, z).applyQuaternion(this.group.quaternion).add(this.group.position))
    return Math.min(out.length, this.body.exhausts.length)
  }

  /** How many parts hang loose, and the worst a wheel is out of true, radians. */
  get loosened(): number {
    return this.hung.length
  }

  get wheelsOut(): number {
    return Math.max(...this.bent.map((b) => Math.max(Math.abs(b.camber), Math.abs(b.toe))))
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
      const hanging = this.hung.findIndex((h) => h.part === part)
      // A part already hanging by a fixing comes off at half the blow it took to loosen it.
      if (d > reach || hit.strength < part.strength * (hanging >= 0 ? 0.5 : 1)) return true
      if (hanging < 0 && hit.strength < part.strength * 1.7) {
        // Loosened, not lost: it drops on what still holds it and swings there.
        const axis = new Vector3(Math.random() - 0.5, 0, Math.random() - 0.5).normalize()
        this.hung.push({ part, home: part.mesh.quaternion.clone(), lean: new Quaternion().setFromAxisAngle(axis, 0.3 + Math.random() * 0.45), swing: 0, rate: 2 + hit.strength * 6 })
        return true
      }
      if (hanging >= 0) {
        part.mesh.quaternion.copy(this.hung[hanging].home)
        this.hung.splice(hanging, 1)
      }
      this.drop(part.mesh, velocity, hit)
      return false
    })
    // A hard blow at a corner bends what the wheel there hangs on: it leans and points off true from then on.
    if (hit.strength > 0.4) {
      this.car.wheels.forEach((w, i) => {
        const d = Math.hypot(w.side * w.axle.halfTrack - hit.point.x, -w.axle.ahead - hit.point.z)
        if (d > 1.15) return
        const much = (hit.strength - 0.4) * (1 - d / 1.15)
        const bend = this.bent[i]
        // Pushed in at the bottom or the top by where the blow landed; toed by which side of the hub it struck.
        bend.camber = Math.max(-0.12, Math.min(0.12, bend.camber + much * 0.16 * (hit.point.y < 0 ? 1 : -1) * w.side))
        bend.toe = Math.max(-0.07, Math.min(0.07, bend.toe + much * 0.1 * Math.sign(-w.axle.ahead - hit.point.z || 1) * w.side))
      })
    }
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
    for (const h of this.hung) h.part.mesh.quaternion.copy(h.home)
    this.hung.length = 0
    for (const bend of this.bent) {
      bend.camber = 0
      bend.toe = 0
    }
    for (const part of this.shed) {
      part.home.parent.add(part.mesh)
      part.mesh.position.copy(part.home.position)
      part.mesh.quaternion.copy(part.home.quaternion)
    }
    this.shed.length = 0
    this.attached = [...this.body.loose]
  }

  /** Headlights and tail lights, 0 off .. 1 full; `braking` flares the tails. */
  lights(level: number, braking: boolean, mode: BeamMode = 'normal'): void {
    if (Math.abs(level - this.lit) > 0.005 || mode !== this.beamMode) {
      this.lit = level
      this.beamMode = mode
      const b = BEAMS[mode]
      this.beams.forEach((beam, k) => {
        beam.intensity = b.candela * level
        beam.distance = b.reach
        beam.angle = b.angle
        beam.decay = b.decay
        beam.visible = level > 0.01
        // Far, the beams are lifted to look down the road; dipped, they fall short in front of the car.
        const [x, y, z] = this.body.beams[k]
        beam.target.position.set(x * 0.6, y - b.drop, z - 30)
      })
      this.body.headlamps.emissiveIntensity = b.glow * level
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
      wheel.position.set(w.side * w.axle.halfTrack, Math.min(this.body.axle, spec.mountRise - w.length), -w.axle.ahead)
      this.steer.setFromAxisAngle(UP, -w.steer + this.bent[i].toe)
      this.roll.setFromAxisAngle(AXLE, -w.angle)
      this.lean.setFromAxisAngle(ALONG, this.bent[i].camber)
      wheel.quaternion.copy(this.steer).multiply(this.lean).multiply(this.roll)
    })

    // What hangs loose swings: thrown about by every change in the car's speed, and settling when it runs steady.
    if (dt > 0 && this.hung.length > 0) {
      const v = this.car.body.linvel()
      const jolt = Math.hypot(v.x - this.was.x, v.y - this.was.y, v.z - this.was.z) / dt
      this.was.set(v.x, v.y, v.z)
      for (const h of this.hung) {
        h.rate += (-h.swing * 60 - h.rate * 3.2 + (Math.random() - 0.5) * jolt * 1.6) * dt
        h.swing = Math.max(-0.6, Math.min(0.6, h.swing + h.rate * dt))
        this.sway.setFromAxisAngle(ALONG, h.swing)
        h.part.mesh.quaternion.copy(h.home).multiply(h.lean).multiply(this.sway)
      }
    }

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
