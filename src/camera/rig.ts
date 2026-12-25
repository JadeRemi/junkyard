import { Quaternion, Vector3, type PerspectiveCamera } from 'three/webgpu'
import type { Car } from '../vehicle/car'
import { SEAT_EYE } from '../vehicle/interior'

export type View = 'chase' | 'cockpit'

const CHASE = { nearest: 3, farthest: 12, start: 6.2, fov: 55, fovFast: 68 }
const SEAT = new Vector3(...SEAT_EYE)
// The driver looks a little down the bonnet, which keeps the dials and the wheel rim in sight.
const GAZE = -0.12
const RIGHT = new Vector3(1, 0, 0)
/** Seconds a look is held after the mouse stops before the view drifts back behind the car. */
const HOLD = 2.5
const TOP_SPEED = 92

/**
 * The driver's two views of the car.
 * Chase: behind and above, following where the car is going more than where it points, so a slide
 * shows; the mouse wheel sets the distance. Cockpit: from the seat, the head leaning into the turn.
 * `orbit` is where the player has looked to by dragging the mouse; on the move it drifts back after a pause.
 */
export class CameraRig {
  view: View = 'chase'
  distance = CHASE.start
  readonly orbit = { yaw: 0, pitch: 0, idle: 0 }
  /**
   * How far a line from a point can run in a direction before it meets something solid, up to `max`.
   * Set by whoever owns the physics; without it the camera goes wherever it likes.
   */
  clear: (from: Vector3, direction: Vector3, max: number) => number = (_from, _direction, max) => max
  private reach = CHASE.start
  private readonly arm = new Vector3()

  private heading = Math.PI
  private started = false
  private readonly forward = new Vector3()
  private readonly velocity = new Vector3()
  private readonly target = new Vector3()
  private readonly rotation = new Quaternion()
  private readonly lean = new Quaternion()
  private readonly gaze = new Quaternion()

  constructor(
    private readonly camera: PerspectiveCamera,
    private readonly car: Car,
  ) {}

  toggle(): void {
    this.view = this.view === 'chase' ? 'cockpit' : 'chase'
  }

  /** Mouse travel in pixels: right turns the view right, down looks further down on the car. */
  look(dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return
    const cockpit = this.view === 'cockpit'
    this.orbit.yaw = Math.max(cockpit ? -2.3 : -Infinity, Math.min(cockpit ? 2.3 : Infinity, this.orbit.yaw - dx * 0.0042))
    this.orbit.pitch = Math.max(cockpit ? -0.7 : -0.32, Math.min(cockpit ? 0.5 : 1.05, this.orbit.pitch + dy * 0.0034))
    this.orbit.idle = 0
  }

  /** Wheel travel in pixels; toward the player moves the camera back. */
  zoom(pixels: number): void {
    this.distance = Math.min(CHASE.farthest, Math.max(CHASE.nearest, this.distance * Math.exp(pixels * 0.0012)))
  }

  /** A slow circle round the car, for when nobody is driving. */
  attract(clock: number): void {
    const at = this.car.body.translation()
    const a = clock * 0.11 + 0.6
    const r = 8.2
    if (Math.abs(this.camera.fov - 44) > 0.01) {
      this.camera.fov = 44
      this.camera.updateProjectionMatrix()
    }
    this.camera.position.set(at.x + Math.sin(a) * r, at.y + 1.35 + Math.sin(clock * 0.07) * 0.5, at.z + Math.cos(a) * r)
    this.camera.lookAt(at.x, at.y + 0.35, at.z)
    this.started = false
  }

  /** Forget the smoothing, for when the car has been moved by hand. */
  snap(): void {
    this.started = false
  }

  update(dt: number, clock: number): void {
    const at = this.car.body.translation()
    const rot = this.car.body.rotation()
    const lin = this.car.body.linvel()
    const turnRate = this.car.body.angvel().y
    this.rotation.set(rot.x, rot.y, rot.z, rot.w)
    this.forward.set(0, 0, -1).applyQuaternion(this.rotation)
    this.velocity.set(lin.x, 0, lin.z)
    const speed = this.velocity.length()
    const pace = Math.min(1, speed / TOP_SPEED)
    const shake = pace * pace
    const bump = (Math.sin(clock * 37.1) * 0.5 + Math.sin(clock * 61.7 + 1.3) * 0.3 + Math.sin(clock * 13.3 + 0.4) * 0.6) * 0.005 * shake
    const fov = CHASE.fov + (CHASE.fovFast - CHASE.fov) * pace * pace + (this.view === 'cockpit' ? 12 : 0)
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov
      this.camera.updateProjectionMatrix()
    }

    this.orbit.idle += dt
    if (this.orbit.idle > HOLD && speed > 3) {
      const back = Math.exp(-dt * 2.2)
      this.orbit.yaw = Math.atan2(Math.sin(this.orbit.yaw), Math.cos(this.orbit.yaw)) * back
      this.orbit.pitch *= back
    }

    if (this.view === 'cockpit') {
      this.camera.position.copy(SEAT).applyQuaternion(this.rotation).add(this.target.set(at.x, at.y + bump, at.z))
      this.lean.setFromAxisAngle(this.target.set(0, 1, 0), Math.max(-0.14, Math.min(0.14, turnRate * 0.16)) + this.orbit.yaw)
      this.gaze.setFromAxisAngle(RIGHT, GAZE - this.orbit.pitch)
      this.camera.quaternion.copy(this.rotation).multiply(this.lean).multiply(this.gaze)
      return
    }

    // Follow the direction of travel once the car is moving, the nose when it is not.
    const moving = Math.min(1, speed / 8) * (this.velocity.dot(this.forward) >= 0 ? 1 : 0)
    const wantX = this.forward.x * (1 - moving * 0.6) + (speed > 0.1 ? (this.velocity.x / speed) * moving * 0.6 : 0)
    const wantZ = this.forward.z * (1 - moving * 0.6) + (speed > 0.1 ? (this.velocity.z / speed) * moving * 0.6 : 0)
    const want = Math.atan2(wantX, wantZ)
    if (!this.started) {
      this.heading = want
      this.started = true
    }
    let turn = want - this.heading
    turn = Math.atan2(Math.sin(turn), Math.cos(turn))
    this.heading += turn * (1 - Math.exp(-dt * 5.5))
    const yaw = this.heading + this.orbit.yaw
    const dx = Math.sin(yaw)
    const dz = Math.cos(yaw)
    const height = 1.05 + this.distance * 0.2
    this.target.set(at.x, at.y + 0.75, at.z)
    // The arm from the car to the camera shortens at once when something is in the way and eases back out after.
    const full = Math.hypot(this.distance, height - 0.75)
    const tilt = Math.min(1.35, Math.max(0.03, Math.atan2(height - 0.75, this.distance) + this.orbit.pitch))
    this.arm.set(-dx * Math.cos(tilt), Math.sin(tilt), -dz * Math.cos(tilt))
    const free = Math.max(1.2, this.clear(this.target, this.arm, full + 0.4) - 0.4)
    this.reach = free < this.reach ? free : this.reach + (Math.min(free, full) - this.reach) * (1 - Math.exp(-dt * 4))
    const k = Math.min(full, this.reach)
    this.camera.position.set(this.target.x + this.arm.x * k, this.target.y + this.arm.y * k + bump, this.target.z + this.arm.z * k)
    this.camera.lookAt(this.target.x + dx * 5, this.target.y + bump * 2, this.target.z + dz * 5)
  }
}
