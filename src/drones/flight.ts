/** What a kind of drone can do. */
export interface DroneSpec {
  /** Metres across, for keeping apart and for being hit. */
  size: number
  maxSpeed: number
  /** Level acceleration and climb rate it can command, m/s² and m/s. */
  maxAccel: number
  maxClimb: number
  /** Seconds for the rotors to deliver a change in thrust. */
  response: number
  /** Degrees per second it can turn its nose. */
  yawRate: number
}

export const SCOUT: DroneSpec = { size: 1.3, maxSpeed: 46, maxAccel: 15, maxClimb: 11, response: 0.22, yawRate: 170 }
export const HAULER: DroneSpec = { size: 3, maxSpeed: 17, maxAccel: 4.5, maxClimb: 4, response: 0.6, yawRate: 55 }

export interface DroneState {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  /** Acceleration the rotors are delivering now. */
  ax: number
  ay: number
  az: number
  /** Heading, radians: 0 faces −z, positive turns toward +x. */
  yaw: number
  /** Nose-down positive, and lean to the right positive, radians. */
  pitch: number
  roll: number
}

export function droneAt(x: number, y: number, z: number, yaw = 0): DroneState {
  return { x, y, z, vx: 0, vy: 0, vz: 0, ax: 0, ay: 0, az: 0, yaw, pitch: 0, roll: 0 }
}

const GRAVITY = 9.81
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/**
 * One step of flight toward a wanted velocity.
 *
 * A multirotor moves by tilting its thrust: it cannot change velocity at once, only acceleration, and
 * even that lags the command by the time the rotors take to spin up. So the wanted velocity becomes a
 * wanted acceleration, limited to what the craft can do; the delivered acceleration chases it; and the
 * body's lean is read back off the delivered acceleration — which is why it banks into turns, dips its
 * nose to go, and rocks back as it stops.
 */
export function fly(s: DroneState, spec: DroneSpec, wantX: number, wantY: number, wantZ: number, dt: number, face?: number): void {
  const level = Math.hypot(wantX, wantZ)
  const trim = level > spec.maxSpeed ? spec.maxSpeed / level : 1
  const wx = wantX * trim
  const wz = wantZ * trim
  const wy = clamp(wantY, -spec.maxClimb, spec.maxClimb)

  // Ask for the acceleration that would close the gap in about half a second, within limits.
  let cx = (wx - s.vx) * 2.2
  let cz = (wz - s.vz) * 2.2
  const asked = Math.hypot(cx, cz)
  if (asked > spec.maxAccel) {
    cx *= spec.maxAccel / asked
    cz *= spec.maxAccel / asked
  }
  const cy = clamp((wy - s.vy) * 2.5, -spec.maxAccel * 0.6, spec.maxAccel * 0.6)

  const follow = 1 - Math.exp(-dt / spec.response)
  s.ax += (cx - s.ax) * follow
  s.ay += (cy - s.ay) * follow
  s.az += (cz - s.az) * follow

  s.vx += s.ax * dt
  s.vy += s.ay * dt
  s.vz += s.az * dt
  s.x += s.vx * dt
  s.y += s.vy * dt
  s.z += s.vz * dt

  // Nose toward where it is going once it is moving; otherwise toward what it was asked to face.
  const speed = Math.hypot(s.vx, s.vz)
  const heading = speed > 1.5 ? Math.atan2(s.vx, -s.vz) : (face ?? s.yaw)
  let turn = heading - s.yaw
  turn = Math.atan2(Math.sin(turn), Math.cos(turn))
  const most = ((spec.yawRate * Math.PI) / 180) * dt
  s.yaw += clamp(turn, -most, most)

  // Lean read off the delivered acceleration, in the craft's own frame.
  const fx = Math.sin(s.yaw)
  const fz = -Math.cos(s.yaw)
  const forward = s.ax * fx + s.az * fz
  const right = s.ax * -fz + s.az * fx
  const ease = 1 - Math.exp(-dt * 6)
  s.pitch += (clamp(Math.atan2(forward, GRAVITY), -0.6, 0.6) - s.pitch) * ease
  s.roll += (clamp(Math.atan2(right, GRAVITY), -0.7, 0.7) - s.roll) * ease
}
