export const TURRET = {
  /** Fastest the ring and the cradle turn, rad/s, and how hard their motors pull, rad/s². */
  yawRate: 2.8,
  pitchRate: 1.9,
  accel: 16,
  /** How strongly the servo chases an error, 1/s. */
  gain: 9,
  /** Cradle travel, radians. */
  lowest: -0.14,
  highest: 1.31,
  /** The lowest the barrel may point along the roof, fore and aft. */
  overRoof: 0.03,
  /** Seconds to rise out of the roof or sink back. */
  deploy: 0.7,
}

function wrap(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle))
}

/** The lowest pitch allowed at a yaw: free to the sides, held above the roof fore and aft. */
export function lowestAt(yaw: number): number {
  const side = Math.sin(yaw) ** 2
  return TURRET.overRoof + (TURRET.lowest - TURRET.overRoof) * side
}

/**
 * The roof mount's two axes. Yaw is measured from the car's nose, positive to the left; pitch is up.
 * Each axis is a motor with a top speed and a limit on how fast that speed changes, chasing its
 * target — so it swings, slows and settles instead of snapping.
 */
export class TurretAim {
  yaw = 0
  pitch = 0
  yawRate = 0
  pitchRate = 0
  /** 0 stowed in the roof, 1 raised. */
  raised = 0
  ready = false

  toggle(): void {
    this.ready = !this.ready
  }

  /** True once raised and pointing within `tolerance` radians of where it was last asked to. */
  settled(tolerance = 0.02): boolean {
    return this.raised >= 1 && Math.abs(this.yawError) < tolerance && Math.abs(this.pitchError) < tolerance
  }

  private yawError = 0
  private pitchError = 0

  step(dt: number, wantYaw: number, wantPitch: number): void {
    // Stowing: face forward and level first, then sink.
    const home = !this.ready
    const targetYaw = home ? 0 : wantYaw
    const floor = lowestAt(this.yaw)
    const targetPitch = home ? TURRET.overRoof : Math.min(TURRET.highest, Math.max(floor, wantPitch))
    const facing = Math.abs(wrap(this.yaw)) < 0.05 && Math.abs(this.pitch - TURRET.overRoof) < 0.05
    const lift = this.ready ? 1 : facing ? -1 : 0
    this.raised = Math.min(1, Math.max(0, this.raised + (lift * dt) / TURRET.deploy))
    if (this.raised < 1 && this.ready) {
      this.yawRate = 0
      this.pitchRate = 0
      return
    }

    this.yawError = wrap(targetYaw - this.yaw)
    this.pitchError = targetPitch - this.pitch
    this.yawRate = drive(this.yawRate, this.yawError, TURRET.yawRate, dt)
    this.pitchRate = drive(this.pitchRate, this.pitchError, TURRET.pitchRate, dt)
    this.yaw = wrap(this.yaw + this.yawRate * dt)
    this.pitch += this.pitchRate * dt
    // The stops are hard: the cradle cannot pass them whatever its speed.
    const low = lowestAt(this.yaw)
    if (this.pitch < low) {
      this.pitch = low
      this.pitchRate = Math.max(0, this.pitchRate)
    } else if (this.pitch > TURRET.highest) {
      this.pitch = TURRET.highest
      this.pitchRate = Math.min(0, this.pitchRate)
    }
  }
}

function drive(rate: number, error: number, top: number, dt: number): number {
  // No faster than can still be braked to a stop within the remaining error.
  const brakable = Math.sqrt(2 * TURRET.accel * Math.abs(error))
  const wanted = Math.sign(error) * Math.min(top, brakable, Math.abs(error) * TURRET.gain)
  const change = Math.max(-TURRET.accel * dt, Math.min(TURRET.accel * dt, wanted - rate))
  return rate + change
}
