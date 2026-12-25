/** Magic Formula coefficients: stiffness, shape, peak, curvature. */
export interface Curve {
  B: number
  C: number
  D: number
  E: number
}

/** Pacejka's Magic Formula: force per unit load at slip `x` (slip ratio, or tangent of slip angle). */
export function magic(c: Curve, x: number): number {
  const bx = c.B * x
  return c.D * Math.sin(c.C * Math.atan(bx - c.E * (bx - Math.atan(bx))))
}

/** The slip at which the curve peaks, found once by search: the formula has no closed form for it. */
export function peakSlip(c: Curve): number {
  let lo = 0
  let hi = 1
  const g = (Math.sqrt(5) - 1) / 2
  for (let i = 0; i < 60; i++) {
    const a = hi - g * (hi - lo)
    const b = lo + g * (hi - lo)
    if (magic(c, a) < magic(c, b)) lo = a
    else hi = b
  }
  return (lo + hi) / 2
}

export interface TyreSpec {
  longitudinal: Curve
  lateral: Curve
  /** Load the curves were fitted at, newtons. */
  ratedLoad: number
  /** Share of grip lost for each rated load added: heavier-loaded tyres grip less per newton. */
  loadSensitivity: number
  /** Metres the tyre rolls before most of a new slip has built up. */
  relaxationLong: number
  relaxationLat: number
}

export interface Surface {
  /** Grip against dry asphalt = 1. */
  grip: number
  rollingResistance: number
}

/** Typical road-tyre sets from the literature (see docs/research/02-tyres.md); tuned later against §8.5. */
export const ROAD_TYRE: TyreSpec = {
  longitudinal: { B: 10, C: 1.9, D: 1, E: 0.97 },
  lateral: { B: 8.5, C: 1.5, D: 1.07, E: 0.2 },
  ratedLoad: 4000,
  loadSensitivity: 0.12,
  relaxationLong: 0.12,
  relaxationLat: 0.45,
}

const peaks = new WeakMap<Curve, number>()
function peakOf(c: Curve): number {
  let p = peaks.get(c)
  if (p === undefined) peaks.set(c, (p = peakSlip(c)))
  return p
}

export interface TyreForce {
  /** Along the wheel's heading, newtons; positive drives the car forward. */
  fx: number
  /** Across it, newtons; opposes the slip angle. */
  fy: number
}

/**
 * Force from one tyre at slip ratio `kappa` and slip angle `alpha` (radians) under `load` newtons.
 * Combined slip by the similarity method: both slips are scaled by where their own curve peaks, the
 * pure curves are read at the combined magnitude, and the result is shared out by direction — so
 * braking in a corner takes from the cornering force, and the total stays inside the grip ellipse.
 */
export function tyreForce(spec: TyreSpec, surface: Surface, load: number, kappa: number, alpha: number): TyreForce {
  if (load <= 0) return { fx: 0, fy: 0 }
  const grip = surface.grip * Math.max(0.3, 1 - spec.loadSensitivity * (load / spec.ratedLoad - 1))
  const kp = peakOf(spec.longitudinal)
  const ap = peakOf(spec.lateral)
  const sx = kappa / kp
  const sy = Math.tan(alpha) / ap
  const s = Math.hypot(sx, sy)
  if (s < 1e-9) return { fx: 0, fy: 0 }
  const fx = (sx / s) * magic(spec.longitudinal, s * kp) * grip * load
  const fy = -(sy / s) * magic(spec.lateral, s * ap) * grip * load
  return { fx, fy }
}

/** Below this ground speed the slip definitions are held at this speed, so they stay finite at rest. */
export const SLIP_SPEED_FLOOR = 1
/** The slowest the tyre is taken to roll when building slip up, so force can still develop at rest. */
export const RELAX_SPEED_FLOOR = 1.5

/** Slip ratio from the tread's speed (wheel spin × radius) and the hub's speed over the ground. */
export function slipRatio(treadSpeed: number, groundSpeed: number): number {
  return (treadSpeed - groundSpeed) / Math.max(Math.abs(groundSpeed), SLIP_SPEED_FLOOR)
}

/** Slip angle from the hub's velocity in the wheel's own frame; zero when rolling straight. */
export function slipAngle(forwardSpeed: number, sideSpeed: number): number {
  return Math.atan2(sideSpeed, Math.max(Math.abs(forwardSpeed), SLIP_SPEED_FLOOR))
}

/**
 * Lets a slip build up over a rolled distance instead of instantly (first-order lag in distance).
 * Solved exactly over the step, so it cannot overshoot or ring however long the step is.
 */
export function relax(current: number, target: number, groundSpeed: number, length: number, dt: number): number {
  const rolled = Math.max(Math.abs(groundSpeed), RELAX_SPEED_FLOOR) * dt
  return target + (current - target) * Math.exp(-rolled / length)
}
