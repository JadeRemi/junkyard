import RAPIER from '@dimforge/rapier3d-compat'
import type { Controls } from '../core/input'
import { buoyancy, faceDrag, Intake, WADE, wetGrip, wheelDrag } from './wading'
import { AIR_DENSITY, bestGear, CAR_BODY, CAR_DRIVELINE, engineTorque, GRAVITY, rpmAt, type BodySpec, type DrivelineSpec } from './engine'
import { relax, ROAD_TYRE, slipAngle, slipRatio, tyreForce, type Surface, type TyreSpec } from './tyre'

type V3 = { x: number; y: number; z: number }
type Q = { x: number; y: number; z: number; w: number }

const add = (a: V3, b: V3): V3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z })
const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const mul = (a: V3, k: number): V3 => ({ x: a.x * k, y: a.y * k, z: a.z * k })
const dot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z
const cross = (a: V3, b: V3): V3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x })
const unit = (a: V3): V3 => mul(a, 1 / Math.max(1e-9, Math.hypot(a.x, a.y, a.z)))
const turn = (q: Q, v: V3): V3 => {
  const u = { x: q.x, y: q.y, z: q.z }
  const t = mul(cross(u, v), 2)
  return add(add(v, mul(t, q.w)), cross(u, t))
}
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

export interface AxleSpec {
  /** Metres ahead (+) or behind (−) of the centre of mass. */
  ahead: number
  halfTrack: number
  /** Spring rate at the wheel, N/m, and damper rates in bump and rebound, N·s/m. */
  spring: number
  bump: number
  rebound: number
  /** Anti-roll bar: N per metre of difference in compression between the two sides. */
  antiRoll: number
  /** Brake torque at one wheel at full pedal, N·m. */
  brake: number
  steers: boolean
  driven: boolean
}

/** Share of the engine's torque sent to the front axle; the rest goes to the rear. */
const FRONT_SHARE = 0.4

export interface CarSpec {
  body: BodySpec
  driveline: DrivelineSpec
  tyre: TyreSpec
  /** Pitch, yaw, roll inertia about the centre of mass, kg·m². */
  inertia: [number, number, number]
  /** Chassis box: half extents, and its centre above the centre of mass. */
  hull: [number, number, number]
  hullRise: number
  front: AxleSpec
  rear: AxleSpec
  /** Top mount above the centre of mass; spring free length; shortest length before the bump stop. */
  mountRise: number
  freeLength: number
  shortest: number
  wheelRadius: number
  wheelInertia: number
  engineInertia: number
  /** Lift coefficient × area, m²; positive presses the car down. */
  downforceArea: number
  /** Largest road-wheel angle, radians, and how fast it can move, rad/s. */
  lock: number
  steerRate: number
  handbrake: number
  /** Limited-slip: torque moved to the slower wheel per rad/s of difference, and its ceiling, N·m. */
  slipLock: number
  slipLockMax: number
}

export const CAR: CarSpec = {
  body: CAR_BODY,
  driveline: CAR_DRIVELINE,
  tyre: ROAD_TYRE,
  inertia: [2650, 2900, 640],
  hull: [0.9, 0.3, 2.2],
  hullRise: 0.24,
  front: { ahead: 1.344, halfTrack: 0.8, spring: 42000, bump: 2100, rebound: 4300, antiRoll: 17000, brake: 3100, steers: true, driven: true },
  rear: { ahead: -1.456, halfTrack: 0.8, spring: 39000, bump: 2000, rebound: 4100, antiRoll: 14000, brake: 1750, steers: false, driven: true },
  mountRise: 0.16,
  freeLength: 0.38,
  shortest: 0.2,
  wheelRadius: CAR_DRIVELINE.wheelRadius,
  wheelInertia: 1.4,
  engineInertia: 0.22,
  downforceArea: 0.55,
  lock: 0.56,
  steerRate: 2.6,
  handbrake: 3400,
  slipLock: 60,
  slipLockMax: 900,
}

/** Grip of a good road tyre on dry asphalt against the textbook curve's 1.0. */
export const DRY_ASPHALT: Surface = { grip: 1.11, rollingResistance: 0.012 }
/** Dry, loose ground off the road. */
export const EARTH: Surface = { grip: 0.62, rollingResistance: 0.045 }
export const WET_ASPHALT: Surface = { grip: 1.11 * 0.72, rollingResistance: 0.013 }

export interface Assists {
  abs: boolean
  traction: boolean
  /** Steering that corrects a slide and settles the car when the wheel is let go. */
  stability: boolean
}

export interface Wheel {
  /** Left −1, right +1; front or rear axle. */
  readonly side: -1 | 1
  readonly axle: AxleSpec
  /** Spin, rad/s, positive rolling forward; and how far it has turned, radians. */
  spin: number
  angle: number
  steer: number
  /** Spring length now, metres; free length when the wheel hangs. */
  length: number
  onGround: boolean
  load: number
  /** Slip as the tyre feels it, after its lag. */
  kappa: number
  alpha: number
  /** Share of brake pressure the anti-lock lets through. */
  release: number
  /** Force a stopped tyre has built up to hold the car where it stands, along and across, newtons. */
  holdAlong: number
  holdAcross: number
  /** Handle of the collider under the tyre, −1 in the air. */
  ground: number
  /** How fast the contact patch slides over the ground, m/s. */
  slide: number
  /** Where the tyre meets the ground. */
  contact: V3
}

export interface Telemetry {
  /** Forward speed, m/s. */
  speed: number
  rpm: number
  /** 1.., or −1 reversing. */
  gear: number
  absActive: boolean
  tractionActive: boolean
  /** How much of the jet's burn is left, 0..1, and whether it is lit. */
  boost: number
  burning: boolean
}

const RPM = 60 / (2 * Math.PI)
const SUBSTEPS = 4
const REVERSE_RATIO = 3.3

/**
 * The car: one rigid body carried on four sprung wheels. Each step it finds the ground under every
 * wheel, works out spring, tyre, engine, brake and air forces, and hands them to the physics engine.
 * Forward is −z, right is +x, up is +y in the body's own frame.
 */
export class Car {
  readonly body: RAPIER.RigidBody
  readonly wheels: Wheel[]
  readonly telemetry: Telemetry = { speed: 0, rpm: 0, gear: 1, absActive: false, tractionActive: false, boost: 1, burning: false }
  /** What is bolted on that changes how it drives. */
  readonly fitted = { chains: false, boost: false, snorkel: false, floats: false }
  /** Asked to swim: with floats fitted and water round it, the car comes up, lies level and drives itself through the water. */
  swim = false
  /** Whether it is swimming now. */
  swimming = false
  /** Whether the driver is asking for the jet at this moment. */
  burn = false
  private tank = 1
  private sinceBurn = 10
  assists: Assists = { abs: true, traction: true, stability: true }
  /** With this set the gearbox changes only when asked; it still will not let the engine over-rev on a down-change. */
  manual = false
  surface: Surface = DRY_ASPHALT
  /** What a given collider is made of; null leaves the default surface. */
  surfaceOf: (collider: number) => Surface | null = () => null
  /** How far below the surface the ground really is at a point, metres: a pothole. The level says; none by default. */
  dipAt: (x: number, z: number) => number = () => 0
  /** The water over a point, if any: the height of its surface and the way it is running, m/s. The level says; none by default. */
  waterAt: (x: number, z: number) => { level: number; vx: number; vz: number } | null = () => null
  /** In water: how deep the deepest wheel stands, how much of the hull is under (0..1), whether the engine has drowned. */
  readonly wading = { depth: 0, afloat: 0, stalled: false }
  private readonly intake = new Intake()
  /** How much of the hull has filled with water, 0..1: it comes in while the car is afloat and runs out when it is not. */
  private flooded = 0

  private steer = 0
  private settled = false
  /** Seconds into a leap, or −1 when none is under way; and seconds until another may begin. */
  private leapClock = -1
  private leapRest = 0
  /** In the air from a leap: held level until it is down again. */
  private leapt = false
  /** Seconds left of being turned back onto its wheels in the air, after a leap from its roof. */
  private righting = 0
  private landing = 0
  private gear = 1
  private shifting = 0
  private throttleCut = 1
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 })

  constructor(
    private readonly world: RAPIER.World,
    readonly spec: CarSpec,
    position: V3,
  ) {
    const [pitch, yaw, roll] = spec.inertia
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(position.x, position.y, position.z)
        .setAdditionalMassProperties(spec.body.mass, { x: 0, y: 0, z: 0 }, { x: pitch, y: yaw, z: roll }, { x: 0, y: 0, z: 0, w: 1 })
        .setCanSleep(false)
        .setCcdEnabled(true),
    )
    // Rounded and slippery, and taking the lower friction of any pair: bodywork scrapes along a barrier,
    // it does not grip it.
    const [hx, hy, hz] = spec.hull
    const round = 0.07
    world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(hx - round, hy - round, hz - round, round)
        .setTranslation(0, spec.hullRise, 0)
        .setDensity(0)
        .setFriction(0.12)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
        .setRestitution(0.05),
      this.body,
    )
    const wheel = (axle: AxleSpec, side: -1 | 1): Wheel => ({ side, axle, spin: 0, angle: 0, steer: 0, length: spec.freeLength, onGround: false, load: 0, kappa: 0, alpha: 0, release: 1, holdAlong: 0, holdAcross: 0, ground: -1, slide: 0, contact: { x: 0, y: 0, z: 0 } })
    this.wheels = [wheel(spec.front, -1), wheel(spec.front, 1), wheel(spec.rear, -1), wheel(spec.rear, 1)]
  }

  /** Height of the centre of mass above flat ground when the car sits still. */
  static restHeight(spec: CarSpec): number {
    const weight = spec.body.mass * GRAVITY
    const wheelbase = spec.front.ahead - spec.rear.ahead
    const frontLoad = (weight * -spec.rear.ahead) / wheelbase / 2
    return spec.wheelRadius + spec.freeLength - frontLoad / spec.front.spring - spec.mountRise
  }

  /** Sets the car rolling straight ahead at a speed, as if it had always been going that fast. */
  warp(speed: number): void {
    const forward = turn(this.body.rotation(), { x: 0, y: 0, z: -1 })
    this.body.setLinvel(mul(forward, speed), true)
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true)
    for (const w of this.wheels) {
      w.spin = speed / this.spec.wheelRadius
      w.kappa = 0
      w.alpha = 0
    }
    this.gear = speed < 0 ? -1 : bestGear(this.spec.driveline, Math.max(0, speed))
    this.shifting = 0
  }

  /** Works out this step's forces from what the driver asks. Call once before each physics step. */
  update(asked: Controls, dt: number): void {
    const s = this.spec
    const body = this.body
    const at = body.translation()
    const rot = body.rotation()
    const lin = body.linvel()
    const ang = body.angvel()
    const forward = turn(rot, { x: 0, y: 0, z: -1 })
    const right = turn(rot, { x: 1, y: 0, z: 0 })
    const up = turn(rot, { x: 0, y: 1, z: 0 })
    const speed = dot(lin, forward)
    body.resetForces(true)
    body.resetTorques(true)

    // Reverse is braking held at a standstill; in reverse the two pedals swap.
    if (this.gear > 0 && speed < 0.6 && asked.brake > 0.1 && asked.throttle < 0.05) this.gear = -1
    else if (this.gear < 0 && speed > -0.6 && asked.throttle > 0.1) this.gear = 1
    const reversing = this.gear < 0
    let throttle = reversing ? asked.brake : asked.throttle
    // Water. One reading for the whole car: its surface is as good as level across a car's length.
    const water = this.waterAt(at.x, at.z)
    const [hx, hy, hz] = s.hull
    const floor = add(at, mul(up, s.hullRise - hy))
    const breathes = this.intake.update(water !== null && floor.y + (WADE.intake + (this.fitted.snorkel ? WADE.snorkel : 0)) * up.y < water.level, dt)
    if (!breathes) throttle = 0
    this.wading.stalled = !breathes
    this.wading.depth = 0
    this.wading.afloat = 0
    let waterForce = 0
    const pedal = reversing ? asked.throttle : asked.brake

    // Steering. A key is all or nothing, so full input must mean "as much as the tyres can use", not
    // full lock: at speed that is a fraction of a degree. The lock offered is the angle that asks for
    // about twice the grip there is — enough to reach the limit and feel it, never enough to throw
    // the car — and it is reached quickly, and let go of quicker still.
    const wheelbase = s.front.ahead - s.rear.ahead
    const pace = Math.abs(speed)
    const lock = Math.min(s.lock, (2 * 10.5 * wheelbase) / Math.max(pace * pace, 1) + 0.01)
    const wanted = clamp(asked.steer, -1, 1) * lock
    const returning = Math.abs(wanted) < Math.abs(this.steer)
    const rate = Math.max(0.12, lock * (returning ? 9 : 5.5))
    this.steer += clamp(wanted - this.steer, -rate * dt, rate * dt)

    // Stability: what a good driver's hands do without thinking. The front wheels are turned a little
    // further toward where the car is actually going (into a slide) and against any turning the
    // driver did not ask for — so with the wheel let go the car straightens and stays straight.
    let correction = 0
    if (this.assists.stability && pace > 3 && this.wheels.some((w) => w.onGround)) {
      const sideSpeed = dot(lin, right)
      const slip = Math.atan2(sideSpeed, Math.max(pace, 3))
      const turning = dot(ang, up)
      const askedTurn = clamp((-speed * Math.tan(this.steer)) / wheelbase, -11 / Math.max(pace, 5), 11 / Math.max(pace, 5))
      const fade = clamp((pace - 3) / 6, 0, 1)
      // Full opposite lock is allowed when the slide is big enough to need it.
      correction = clamp((slip * 1.0 + (turning - askedTurn) * 0.16) * fade * Math.sign(speed || 1), -0.32, 0.32)
    }
    const tan = Math.tan(clamp(this.steer + correction, -s.lock, s.lock))

    // Engine and gearbox, with the clutch taken as locked above idle.
    const driven = this.wheels.filter((w) => w.axle.driven)
    const drivenSpin = driven.reduce((sum, w) => sum + w.spin, 0) / driven.length
    const d = s.driveline
    const ratio = (reversing ? -REVERSE_RATIO : d.gears[this.gear - 1]) * d.finalDrive
    const rpm = Math.max(d.engine.idle + throttle * 1400 * Math.max(0, 1 - Math.abs(speed) / 6), Math.abs(drivenSpin * ratio) * RPM)
    if (this.shifting > 0) this.shifting -= dt
    else if (!reversing && !this.manual) {
      const road = Math.max(0, speed)
      // Judged on road speed, so wheelspin cannot talk the gearbox into a taller gear.
      if (rpmAt(d, this.gear, road) > 6750 && this.gear < d.gears.length) this.shift(this.gear + 1)
      else if (this.gear > 1) {
        const lower = rpmAt(d, this.gear - 1, road)
        if ((rpm < 2500 && lower < 5600) || (throttle > 0.9 && lower < 5900 && rpm < 4600)) this.shift(this.gear - 1)
      }
    }

    // Traction control eases the throttle while a driven tyre spins well past its grip peak.
    // Judged on how much faster the tread runs than the road, over a speed floor of its own: at a
    // crawl a little wheelspin is a large slip ratio, and cutting the throttle for it kills the launch.
    const excess = Math.max(...driven.map((w) => (w.onGround ? Math.abs(w.spin * s.wheelRadius - speed) / Math.max(Math.abs(speed), 4) : 0)))
    // Tighter once the car is moving: wheelspin at speed is what turns a straight into a slide.
    const free = pace > 18 ? 0.085 : 0.12
    const allowed = clamp(1 - (excess - free) / 0.14, 0.05, 1)
    const tractionActive = this.assists.traction && allowed < 0.98 && throttle > 0.05
    this.throttleCut += (allowed - this.throttleCut) * Math.min(1, 24 * dt)
    throttle *= this.assists.traction ? this.throttleCut : 1
    // Below idle the clutch is slipping: it can pass the engine's push but not its drag.
    const coupled = Math.abs(drivenSpin * ratio) * RPM >= d.engine.idle
    const turning = this.shifting > 0 ? engineTorque(d.engine, rpm, 0) * 0.3 : engineTorque(d.engine, rpm, throttle)
    // The engine's drag works against whichever way it is being turned. Rolling backwards in a forward gear it is
    // being turned backwards: its drag must slow that, not add to it — taken the other way round it drove a car that
    // had slid down a hill faster and faster backwards across the flat with nobody touching anything.
    const backwards = drivenSpin * ratio < 0
    const crank = coupled ? (turning < 0 && backwards ? -turning : turning) : Math.max(0, turning)
    const shaftTorque = crank * ratio * (crank > 0 ? d.efficiency : 1)
    // All four wheels are driven. Each axle gets its share, and with traction control on, no more
    // than its tyres can pass on — their grip times the load on them. Torque beyond that would only
    // spin them, and a spinning tyre has no sideways grip left to keep the car in line.
    const axleTorque = new Map<AxleSpec, number>()
    for (const axle of [s.front, s.rear]) {
      let torque = shaftTorque * (axle === s.front ? FRONT_SHARE : 1 - FRONT_SHARE)
      if (this.assists.traction) {
        let most = 0
        for (const w of this.wheels) if (w.axle === axle) most += this.bite(this.surfaceOf(w.ground) ?? this.surface) * Math.max(w.load, 500) * s.wheelRadius
        const cap = most * 0.97
        if (Math.abs(torque) > cap) torque = Math.sign(torque) * cap
      }
      axleTorque.set(axle, torque)
    }
    const geared = s.wheelInertia + (s.engineInertia * ratio * ratio) / driven.length

    // Ground under each wheel, and the spring and damper force it gives.
    const reach = s.freeLength + s.wheelRadius
    const down = mul(up, -1)
    const mounts: V3[] = []
    const normals: V3[] = []
    const springs: number[] = []
    const squeezed: number[] = []
    this.wheels.forEach((w, i) => {
      const mount = add(at, add(add(mul(right, w.side * w.axle.halfTrack), mul(up, s.mountRise)), mul(forward, w.axle.ahead)))
      mounts[i] = mount
      this.ray.origin = mount
      this.ray.dir = down
      const hit = this.world.castRayAndGetNormal(this.ray, reach, true, undefined, undefined, undefined, body)
      const before = this.settled ? w.length : Math.max(0.02, (hit?.timeOfImpact ?? reach) - s.wheelRadius)
      if (!hit) {
        w.onGround = false
        w.ground = -1
        w.length = s.freeLength
        springs[i] = 0
        squeezed[i] = 0
        normals[i] = up
        return
      }
      w.onGround = true
      w.ground = hit.collider.handle
      // Over a hole the wheel has that much further to reach before it finds the bottom.
      const dip = this.dipAt(mount.x + down.x * hit.timeOfImpact, mount.z + down.z * hit.timeOfImpact)
      w.length = Math.max(0.02, Math.min(reach, hit.timeOfImpact + dip) - s.wheelRadius)
      normals[i] = hit.normal
      const squeeze = s.freeLength - w.length
      const closing = (before - w.length) / dt
      // Coming down from a leap the dampers are shut hard: the landing is taken up once, not bounced on.
      // The handbrake held does the same for as long as it is held: a wheel that has found the ground is let up off it
      // only slowly, so the car that came down bouncing settles. It works through the springs alone — there is nothing
      // of it in the air, and it never pulls the car down.
      const held = this.landing > 0 || asked.handbrake
      const damper = closing * (closing > 0 ? w.axle.bump * (held ? 2.2 : 1) : w.axle.rebound * (asked.handbrake ? 5.5 : this.landing > 0 ? 4 : 1))
      const stop = Math.max(0, s.shortest - w.length) * w.axle.spring * 9
      squeezed[i] = squeeze
      springs[i] = Math.max(0, squeeze * w.axle.spring + damper + stop)
    })
    for (const pair of [
      [0, 1],
      [2, 3],
    ]) {
      const [l, r] = pair
      if (!this.wheels[l].onGround && !this.wheels[r].onGround) continue
      const bar = (squeezed[l] - squeezed[r]) * this.wheels[l].axle.antiRoll
      springs[l] = Math.max(0, springs[l] + bar)
      springs[r] = Math.max(0, springs[r] - bar)
    }

    // A leap. First the car squats — its springs let go for a moment and it sinks on them. Then it is thrown up:
    // a push through the body, square to the ground it stands on and a little towards plain up, of the size that
    // gives it its speed off the ground in the time the stroke takes. What comes after is ordinary flight.
    if (this.leapRest > 0) this.leapRest -= dt
    if (this.leapClock >= 0) {
      if (this.leapClock < LEAP.squat) {
        for (let i = 0; i < springs.length; i++) springs[i] *= 0.25
      } else {
        const lift = { x: up.x * 0.6, y: up.y * 0.6 + 0.4, z: up.z * 0.6 }
        const size = Math.hypot(lift.x, lift.y, lift.z)
        // Through its centre of mass, so it is thrown up and not over.
        body.addForce(mul(lift, (s.body.mass * (LEAP.speed / LEAP.push + GRAVITY)) / size), true)
      }
      this.leapClock += dt
      if (this.leapClock >= LEAP.squat + LEAP.push) {
        this.leapClock = -1
        this.leapRest = LEAP.rest
        this.leapt = true
      }
    }

    // Tyres and wheel spin.
    let absActive = false
    const h = dt / SUBSTEPS
    const radius = s.wheelRadius
    this.wheels.forEach((w, i) => {
      const axle = w.axle
      // Ackermann: the inner wheel turns tighter than the outer.
      w.steer = axle.steers && Math.abs(tan) > 1e-6 ? Math.atan((wheelbase * tan) / (wheelbase + w.side * axle.halfTrack * tan * -1)) : 0
      const other = this.wheels[i ^ 1]
      let drive = 0
      if (axle.driven) drive = (axleTorque.get(axle) ?? 0) / 2 + clamp((other.spin - w.spin) * s.slipLock, -s.slipLockMax, s.slipLockMax)
      const inertia = axle.driven ? geared : s.wheelInertia

      const easing = this.assists.abs && w.onGround && Math.abs(speed) > 2.5 && pedal > 0.05 ? clamp(1 - (-w.kappa - 0.095) / 0.06, 0.05, 1) : 1
      if (easing < 0.98) absActive = true
      w.release += (easing - w.release) * Math.min(1, 40 * dt)
      const braking = pedal * axle.brake * (this.assists.abs ? w.release : 1) + (asked.handbrake && !axle.steers ? s.handbrake : 0)

      w.load = springs[i]
      if (!w.onGround || w.load <= 0) {
        w.load = 0
        w.kappa = 0
        w.alpha = 0
        w.slide = 0
        w.spin += (drive / inertia) * dt
        const loss = (braking / inertia) * dt
        w.spin = Math.abs(w.spin) <= loss ? 0 : w.spin - Math.sign(w.spin) * loss
        w.angle += w.spin * dt
        return
      }

      const n = normals[i]
      const contact = add(mounts[i], mul(down, w.length + radius))
      const hub = add(lin, cross(ang, sub(contact, at)))
      const aim = add(mul(forward, Math.cos(w.steer)), mul(right, Math.sin(w.steer)))
      const heading = unit(sub(aim, mul(n, dot(aim, n))))
      const sideways = cross(heading, n)
      const along = dot(hub, heading)
      const across = dot(hub, sideways)

      let fx = 0
      let fy = 0
      const under = this.surfaceOf(w.ground) ?? this.surface
      // What the tyre has under it, as it grips it: with chains on, that is not the surface's own figure.
      const dry = this.fitted.chains ? { ...under, grip: this.bite(under) } : under
      const deep = water ? water.level - contact.y : 0
      const surface = deep > 0 ? { ...dry, grip: dry.grip * wetGrip(deep) } : dry
      if (deep > 0 && water) {
        this.wading.depth = Math.max(this.wading.depth, deep)
        // The water stands against the wheel: a force on the square of its speed through it.
        const through = { x: hub.x - water.vx, y: 0, z: hub.z - water.vz }
        const pace = Math.hypot(through.x, through.z)
        if (pace > 0.05) {
          const push = Math.min(wheelDrag(deep, radius, pace), (s.body.mass * WADE.hardest) / 6)
          waterForce += push
          body.addForceAtPoint(mul(through, -push / pace), add(contact, mul(n, Math.min(deep, radius) * 0.5)), true)
        }
      }
      const rolling = surface.rollingResistance * w.load * radius
      for (let k = 0; k < SUBSTEPS; k++) {
        w.kappa = relax(w.kappa, slipRatio(w.spin * radius, along), along, s.tyre.relaxationLong, h)
        w.alpha = relax(w.alpha, slipAngle(along, across), along, s.tyre.relaxationLat, h)
        const f = tyreForce(s.tyre, surface, w.load, w.kappa, w.alpha)
        // Engine first, then the tyre's reaction. The tyre can drag the wheel back to rolling speed but
        // not through it within one sub-step — a limit on the tyre's pull only: the engine must always
        // be free to push a wheel past rolling speed, or a wheel sitting exactly at it never drives.
        const pushed = w.spin + (drive / inertia) * h
        let spin = pushed - ((f.fx * radius) / inertia) * h
        if ((pushed * radius - along) * (spin * radius - along) < 0) spin = along / radius
        const loss = ((braking + rolling) / inertia) * h
        spin = Math.abs(spin) <= loss ? 0 : spin - Math.sign(spin) * loss
        w.spin = spin
        fx += f.fx
        fy += f.fy
      }
      fx /= SUBSTEPS
      fy /= SUBSTEPS
      // A tyre that is barely moving does not slip, it sticks: below walking pace the slip curves
      // give way to static friction, which builds up whatever force keeps the contact patch still
      // (a damper on its creep plus a memory of the force that has been needed), up to the grip limit.
      const carried = w.load / GRAVITY
      const limit = surface.grip * w.load
      w.slide = Math.hypot(w.spin * radius - along, across)
      w.contact = contact
      const still = 1 - clamp((Math.hypot(along, across) - 0.4) / 1.1, 0, 1)
      if (still > 0) {
        w.holdAcross = clamp(w.holdAcross - (carried * across * 0.12) / dt, -limit, limit)
        const stickAcross = clamp(w.holdAcross - (carried * across * 0.5) / dt, -limit, limit)
        fy = fy * (1 - still) + stickAcross * still
        if (w.spin === 0) {
          w.holdAlong = clamp(w.holdAlong - (carried * along * 0.12) / dt, -limit, limit)
          const stickAlong = clamp(w.holdAlong - (carried * along * 0.5) / dt, -limit, limit)
          fx = fx * (1 - still) + stickAlong * still
        } else w.holdAlong = 0
      } else {
        w.holdAcross = 0
        w.holdAlong = 0
      }
      w.angle += w.spin * dt
      body.addForceAtPoint(add(add(mul(heading, fx), mul(sideways, fy)), mul(n, w.load)), contact, true)
    })

    this.settled = true

    // The jet: a hard push along the car for as long as its burn lasts, then a wait while it comes back.
    const lit = this.fitted.boost && this.burn && this.tank > 0 && (this.telemetry.burning || this.tank > 0.2)
    if (lit) {
      this.tank = Math.max(0, this.tank - dt / BOOST.lasts)
      this.sinceBurn = 0
      body.addForce(mul(forward, s.body.mass * BOOST.push), true)
    } else {
      this.sinceBurn += dt
      // It comes back once the driver has let go of it and it has had a moment to cool.
      if (!this.burn && this.sinceBurn > BOOST.wait) this.tank = Math.min(1, this.tank + dt / BOOST.refill)
    }
    this.telemetry.burning = lit
    this.telemetry.boost = this.tank

    // The hull in water: lifted by what it displaces, slowed by what it must push aside, carried by the stream.
    const swims = this.swim && this.fitted.floats
    this.swimming = false
    if (water && water.level > floor.y - Math.abs(up.x) * hx - Math.abs(up.z) * hz - 0.4) {
      const columns = 9
      const footprint = (2 * hx * 2 * hz) / columns
      let wetted = 0
      let cx = 0
      let cy = 0
      let cz = 0
      for (let a = -1; a <= 1; a++) {
        for (let b = -1; b <= 1; b++) {
          const foot = add(add(floor, mul(right, a * hx * 0.67)), mul(forward, b * hz * 0.67))
          const under = Math.min(2 * hy, (water.level - foot.y) / Math.max(0.3, up.y))
          if (under <= 0) continue
          const lift = buoyancy(footprint, under) * (swims ? SWIM.lift : 1 - WADE.sinks * this.flooded)
          const point = add(foot, mul(up, under / 2))
          const moving = add(lin, cross(ang, sub(point, at)))
          // What rises through water is held back by it, harder than what moves along.
          const heave = faceDrag(WADE.hullDrag[2], footprint, moving.y) + -moving.y * footprint * under * 900
          body.addForceAtPoint({ x: 0, y: lift + heave, z: 0 }, point, true)
          wetted += under
          cx += point.x * under
          cy += point.y * under
          cz += point.z * under
        }
      }
      if (wetted > 0) {
        const mean = wetted / columns
        this.wading.afloat = mean / (2 * hy)
        const centre = { x: cx / wetted, y: cy / wetted, z: cz / wetted }
        const through = { x: lin.x - water.vx, y: 0, z: lin.z - water.vz }
        const ahead = dot(through, forward)
        const aside = dot(through, right)
        let fa = faceDrag(WADE.hullDrag[0], 2 * hx * mean, ahead)
        let fs = faceDrag(WADE.hullDrag[1], 2 * hz * mean, aside)
        const most = Math.max(0, s.body.mass * WADE.hardest - waterForce)
        const total = Math.hypot(fa, fs)
        if (total > most) {
          fa *= most / total
          fs *= most / total
        }
        body.addForceAtPoint(add(mul(forward, fa), mul(right, fs)), centre, true)
        // Water takes the spin out of anything turning in it.
        const [pitchI, yawI, rollI] = s.inertia
        const hold = this.wading.afloat * 2.2
        body.addTorque({ x: -ang.x * pitchI * hold, y: -ang.y * yawI * hold, z: -ang.z * rollI * hold }, true)
        if (swims) {
          // Swimming: the floats bring it up level whichever way it lay, it is pushed the way the pedals say and
          // turned the way the wheel says, and what water had got into it is pumped out. Its engine need not be running.
          this.swimming = true
          const level = cross(up, { x: 0, y: 1, z: 0 })
          body.addTorque({ x: level.x * rollI * SWIM.rights, y: 0, z: level.z * rollI * SWIM.rights }, true)
          const flat = Math.hypot(forward.x, forward.z) || 1
          const push = s.body.mass * SWIM.push * (asked.throttle - asked.brake) * Math.min(1, this.wading.afloat * 3)
          body.addForce({ x: (forward.x / flat) * push, y: 0, z: (forward.z / flat) * push }, true)
          body.addTorque({ x: 0, y: -asked.steer * yawI * SWIM.turns * Math.min(1, this.wading.afloat * 3), z: 0 }, true)
          this.flooded = Math.max(0, this.flooded - dt / SWIM.pumps)
        }
      }
    }

    this.flooded = clamp(this.flooded + (this.wading.afloat > 0.05 ? (dt * this.wading.afloat) / WADE.fills : -dt / WADE.drains), 0, 1)

    // Air: drag against the motion, and the body pressed down as speed rises.
    const fast = Math.hypot(lin.x, lin.y, lin.z)
    const air = add(mul(lin, -0.5 * AIR_DENSITY * s.body.dragArea * fast), mul(up, -0.5 * AIR_DENSITY * s.downforceArea * speed * speed))
    body.addForceAtPoint(air, at, true)
    // Off the ground a car is an arrow: the air swings its nose into the line of flight, keeps it
    // level across, and resists any tumbling — more firmly the faster it goes — so it comes down
    // the way it was going instead of on its nose or its side.
    const standing = this.wheels.filter((w) => w.onGround).length
    if (this.leapt && standing >= 1 && this.leapRest < LEAP.rest - 0.25) this.landing = 1.1
    else if (this.landing > 0) this.landing -= dt
    if (standing >= 3 && this.leapClock < 0 && this.leapRest < LEAP.rest - 0.25) this.leapt = false
    // Thrown up from its roof, it is brought round the shortest way until its wheels are under it: about the line
    // that lies across the way it leans, or — dead upside down, where no way is shorter — about its own length.
    if (this.righting > 0) {
      this.righting -= dt
      const tilt = Math.acos(Math.max(-1, Math.min(1, up.y)))
      if (tilt < 0.3 || standing >= 3) this.righting = 0
      else {
        let axis = cross(up, { x: 0, y: 1, z: 0 })
        let long = Math.hypot(axis.x, axis.y, axis.z)
        if (long < 0.08) {
          axis = forward
          long = 1
        }
        const rate = Math.min(LEAP.turn, tilt * 3.6) / long
        const blend = Math.min(1, dt * 10)
        body.setAngvel({ x: ang.x + (axis.x * rate - ang.x) * blend, y: ang.y + (axis.y * rate - ang.y) * blend, z: ang.z + (axis.z * rate - ang.z) * blend }, true)
      }
    }
    // A car thrown up by its own suspension is thrown up level and kept so, however slowly it was going.
    if (standing <= 1 && (fast > 8 || this.leapt) && this.righting <= 0) {
      const firm = Math.max(this.leapt ? 0.7 : 0, Math.min(1, (fast * fast) / (45 * 45)))
      const line = { x: lin.x / Math.max(fast, 1e-3), y: lin.y / Math.max(fast, 1e-3), z: lin.z / Math.max(fast, 1e-3) }
      // Its nose follows the line of flight only when that line is worth following: not straight up, off a standing leap.
      const follow = fast > 8 && !this.leapt ? 1 : 0
      const swing = cross(forward, line)
      const nose = { x: swing.x * follow, y: swing.y * follow, z: swing.z * follow }
      const level = cross(up, { x: 0, y: 1, z: 0 })
      const [pitch, yaw, rollInertia] = s.inertia
      const mean = (pitch + yaw + rollInertia) / 3
      body.addTorque(
        {
          x: mean * firm * (nose.x * 9 + level.x * 5 - ang.x * 4.5),
          y: mean * firm * (nose.y * 9 + level.y * 5 - ang.y * 4.5),
          z: mean * firm * (nose.z * 9 + level.z * 5 - ang.z * 4.5),
        },
        true,
      )
    }

    this.telemetry.speed = speed
    this.telemetry.rpm = Math.min(rpm, d.engine.redline)
    this.telemetry.gear = this.gear
    this.telemetry.absActive = absActive
    this.telemetry.tractionActive = tractionActive
  }

  /**
   * How hard a tyre grips a surface. Chains bite into loose ground the rubber only polishes — earth and
   * scree hold half as much again, enough to climb what the bare tyre spins on — and cost a little on
   * tarmac, where they stand the tread off the road.
   */
  private bite(surface: Surface): number {
    if (!this.fitted.chains) return surface.grip
    return surface.grip < 0.9 ? surface.grip * 1.6 : surface.grip * 0.94
  }

  /**
   * Throws the car into the air off its own suspension: it squats, then its springs are driven out
   * hard, and it leaves the ground the way it was going. Refused in the air, on fewer than three
   * wheels, during a leap or just after one.
   */
  leap(): boolean {
    if (this.leapClock >= 0 || this.leapRest > 0) return false
    if (this.wheels.filter((w) => w.onGround).length >= 3) {
      this.leapClock = 0
      return true
    }
    // On its roof or its side, lying on something: the same kick throws it up off whatever it lies on, and while it
    // is in the air it is turned back over onto its wheels.
    const body = this.body
    const up = turn(body.rotation(), { x: 0, y: 1, z: 0 })
    const lin = body.linvel()
    if (up.y > 0.45 || Math.abs(lin.y) > 3) return false
    this.ray.origin = body.translation()
    this.ray.dir = { x: 0, y: -1, z: 0 }
    if (!this.world.castRay(this.ray, 1.7, true, undefined, undefined, undefined, body)) return false
    body.setLinvel({ x: lin.x * 0.7, y: LEAP.over, z: lin.z * 0.7 }, true)
    this.righting = 1.6
    this.leapRest = LEAP.rest
    this.leapt = true
    return true
  }

  /** Asks for the next gear up (+1) or down (−1). Refused in reverse, mid-change, or if it would over-rev the engine. */
  shiftBy(step: 1 | -1): boolean {
    const d = this.spec.driveline
    const wanted = this.gear + step
    if (this.gear < 0 || this.shifting > 0 || wanted < 1 || wanted > d.gears.length) return false
    if (step < 0 && rpmAt(d, wanted, Math.max(0, this.telemetry.speed)) > d.engine.redline) return false
    this.shift(wanted)
    return true
  }

  private shift(gear: number): void {
    this.gear = gear
    this.shifting = 0.14
  }
}

/** A physics world with gravity and a step length; `tilt` leans gravity to stand in for a slope along z. */
export { RAPIER }

/** The jet: seconds a full burn lasts, the push it gives in m/s², the wait before it starts to come back, and how long that takes. */
export const BOOST = { lasts: 2.4, push: 10.5, wait: 1.2, refill: 7 }

/** A leap: how long the car squats, how long the push lasts, the speed it leaves the ground at, and the wait before the next. */
/** Swimming on floats: how many times its plain buoyancy lifts it, how hard it is pushed (m/s²) and turned, how firmly it is brought level, and the seconds it takes to pump a full hull dry. */
export const SWIM = { lift: 2.6, push: 2.4, turns: 1.3, rights: 9, pumps: 3 }

/** The last two are for a car on its roof: how fast it is thrown up, m/s, and the fastest it is turned back over, rad/s. */
export const LEAP = { squat: 0.13, push: 0.1, speed: 7.4, rest: 1.1, over: 6.4, turn: 5.2 }

export async function createWorld(step: number, gravity: V3 = { x: 0, y: -GRAVITY, z: 0 }): Promise<RAPIER.World> {
  await RAPIER.init()
  const world = new RAPIER.World(gravity)
  world.timestep = step
  return world
}

/** A level slab to drive on, its top at y = 0. */
export function addGround(world: RAPIER.World, halfSize = 6000): RAPIER.Collider {
  return world.createCollider(RAPIER.ColliderDesc.cuboid(halfSize, 0.5, halfSize).setTranslation(0, -0.5, 0).setFriction(0.6))
}
