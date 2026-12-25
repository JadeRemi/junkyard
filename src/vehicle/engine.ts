export interface EngineSpec {
  /** Full-throttle torque at the crank, newton-metres, by rpm, ascending. */
  torque: Array<[rpm: number, nm: number]>
  idle: number
  redline: number
  /** Drag torque with the throttle shut, at redline, newton-metres. */
  braking: number
}

export interface DrivelineSpec {
  engine: EngineSpec
  gears: number[]
  finalDrive: number
  /** Share of crank power that reaches the wheels. */
  efficiency: number
  wheelRadius: number
}

export interface BodySpec {
  mass: number
  /** Drag coefficient × frontal area, m². */
  dragArea: number
  rollingResistance: number
}

export const AIR_DENSITY = 1.225
export const GRAVITY = 9.81

/** ≈ 427 kW at 6000 rpm, 770 N·m through the middle, geared to run out of revs near 335 km/h. */
export const CAR_DRIVELINE: DrivelineSpec = {
  engine: {
    torque: [
      [1000, 430],
      [2000, 600],
      [3000, 720],
      [3500, 760],
      [4500, 770],
      [5500, 720],
      [6000, 680],
      [6500, 615],
      [7000, 530],
    ],
    idle: 850,
    redline: 7000,
    braking: 95,
  },
  gears: [3.3, 2.1, 1.52, 1.18, 0.95, 0.777],
  finalDrive: 3.45,
  efficiency: 0.88,
  wheelRadius: 0.34,
}

export const CAR_BODY: BodySpec = { mass: 1650, dragArea: 0.66, rollingResistance: 0.012 }

const RPM_PER_RAD_S = 60 / (2 * Math.PI)

/** Crank torque at `rpm` for a throttle of 0..1: the full-load curve scaled down, less the engine's own drag. */
export function engineTorque(engine: EngineSpec, rpm: number, throttle: number): number {
  const t = Math.min(1, Math.max(0, throttle))
  const curve = engine.torque
  let full: number
  if (rpm <= curve[0][0]) full = curve[0][1]
  else if (rpm >= engine.redline) full = 0
  else {
    let i = 1
    while (i < curve.length - 1 && curve[i][0] < rpm) i++
    const [r0, t0] = curve[i - 1]
    const [r1, t1] = curve[i]
    full = t0 + ((t1 - t0) * (rpm - r0)) / (r1 - r0)
  }
  const drag = engine.braking * Math.min(1, Math.max(0, rpm / engine.redline))
  return full * t - drag * (1 - t)
}

export function enginePower(engine: EngineSpec, rpm: number): number {
  return (engineTorque(engine, rpm, 1) * rpm) / RPM_PER_RAD_S
}

/** Engine speed for a road speed in a gear (1-based), with the clutch locked. */
export function rpmAt(d: DrivelineSpec, gear: number, speed: number): number {
  return (speed / d.wheelRadius) * d.gears[gear - 1] * d.finalDrive * RPM_PER_RAD_S
}

/** Push at the driven tyres for a road speed in a gear, newtons. */
export function driveForce(d: DrivelineSpec, gear: number, speed: number, throttle: number): number {
  const rpm = Math.max(d.engine.idle, rpmAt(d, gear, speed))
  const ratio = d.gears[gear - 1] * d.finalDrive
  const torque = engineTorque(d.engine, rpm, throttle)
  return (torque * ratio * (torque > 0 ? d.efficiency : 1)) / d.wheelRadius
}

/** What holds the car back on a level road, newtons. */
export function roadLoad(body: BodySpec, speed: number): number {
  return 0.5 * AIR_DENSITY * body.dragArea * speed * speed + body.rollingResistance * body.mass * GRAVITY
}

/** The fastest steady speed on a level road in any gear, m/s, and whether power or gearing sets it. */
export function topSpeed(d: DrivelineSpec, body: BodySpec): { speed: number; gear: number; limitedBy: 'power' | 'gearing' } {
  let best = { speed: 0, gear: 1, limitedBy: 'power' as 'power' | 'gearing' }
  for (let gear = 1; gear <= d.gears.length; gear++) {
    const ceiling = ((d.engine.redline / RPM_PER_RAD_S) * d.wheelRadius) / (d.gears[gear - 1] * d.finalDrive)
    let reached = 0
    for (let v = 1; v <= ceiling; v += 0.05) {
      if (driveForce(d, gear, v, 1) >= roadLoad(body, v)) reached = v
      else if (reached > 0) break
    }
    if (reached > best.speed) best = { speed: reached, gear, limitedBy: reached > ceiling - 0.1 ? 'gearing' : 'power' }
  }
  return best
}

/** The gear that pushes hardest at a road speed without over-revving. */
export function bestGear(d: DrivelineSpec, speed: number): number {
  let best = 1
  let most = -Infinity
  for (let gear = 1; gear <= d.gears.length; gear++) {
    if (rpmAt(d, gear, speed) > d.engine.redline) continue
    const force = driveForce(d, gear, speed, 1)
    if (force > most) {
      most = force
      best = gear
    }
  }
  return best
}
