import type { Random } from '../core/rng'

export const GUN = {
  /** Speed at the muzzle, m/s, and rounds per second. */
  muzzle: 640,
  rate: 10,
  /** Mass of one round, kg; its momentum is what the car feels at the mount. */
  mass: 0.11,
  /** Drag: deceleration per (m/s)², 1/m. */
  drag: 0.00085,
  gravity: 9.81,
  /** Seconds a round flies before it is given up. */
  life: 2.6,
  /** One standard deviation of the cone, radians: cold, the most sustained fire adds, and what the car's turning adds per rad/s. */
  spread: 0.0016,
  spreadHot: 0.0085,
  spreadTurning: 0.006,
  /** Seconds of sustained fire to reach the widest cone, and to tighten again. */
  warm: 1.6,
  settle: 0.9,
  /** Every n-th round is a tracer. */
  tracerEvery: 3,
  /** How far the barrel slides back, metres, and how fast it returns, 1/s. */
  recoil: 0.045,
  recover: 14,
  capacity: 96,
}

export interface Round {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  age: number
  tracer: boolean
  live: boolean
}

export interface Strike {
  x: number
  y: number
  z: number
  /** Unit normal of what was struck. */
  nx: number
  ny: number
  nz: number
  /** The round's velocity as it arrived. */
  vx: number
  vy: number
  vz: number
  /** Whatever the caster said it hit. */
  what: unknown
  /** True when the round glanced off and flies on. */
  glanced: boolean
}

/** What a round would meet along a line: how far along, the surface normal there, and what it is. */
export type Cast = (x: number, y: number, z: number, dx: number, dy: number, dz: number, max: number) => { distance: number; nx: number; ny: number; nz: number; what: unknown } | null

/** Shallower than this to the surface, radians, a round skips off instead of stopping. */
const GLANCE = 0.16

/**
 * When to let a round go and how wide the cone is. Holding the trigger fires at a steady rate and
 * the cone opens as fire is sustained; letting go lets it close again.
 */
export class Trigger {
  /** 0 cold .. 1 as wide as it gets. */
  warmth = 0
  private owed = 0

  /** Advances by `dt`; returns how many rounds leave in this step. */
  pull(dt: number, held: boolean): number {
    if (!held) {
      this.owed = Math.min(this.owed, 0)
      this.owed = Math.min(0, this.owed + dt * GUN.rate)
      this.warmth = Math.max(0, this.warmth - dt / GUN.settle)
      return 0
    }
    this.owed += dt * GUN.rate
    let shots = 0
    while (this.owed >= 0) {
      this.owed -= 1
      shots++
    }
    this.warmth = Math.min(1, this.warmth + dt / GUN.warm)
    return shots
  }

  /** One standard deviation of the cone now, given how fast the mount is being swung, rad/s. */
  spread(turning: number): number {
    return GUN.spread + (GUN.spreadHot - GUN.spread) * this.warmth + GUN.spreadTurning * Math.abs(turning)
  }
}

function gauss(rnd: Random): number {
  return Math.sqrt(-2 * Math.log(Math.max(1e-12, rnd()))) * Math.cos(2 * Math.PI * rnd())
}

/** Rounds in flight: real bodies with speed, drop and drag, swept along their path each step so nothing is passed through. */
export class Rounds {
  readonly pool: Round[] = Array.from({ length: GUN.capacity }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, tracer: false, live: false }))
  private next = 0
  private fired = 0

  get flying(): number {
    return this.pool.reduce((n, r) => n + (r.live ? 1 : 0), 0)
  }

  /**
   * Lets one go from a point along a unit direction, thrown off by `spread` radians (one standard
   * deviation), carrying the velocity of whatever fired it.
   */
  fire(x: number, y: number, z: number, dx: number, dy: number, dz: number, spread: number, carried: [number, number, number], rnd: Random): Round {
    // Two unit vectors square to the direction, to push it off-axis along.
    const ax = Math.abs(dy) < 0.9 ? 0 : 1
    const ay = Math.abs(dy) < 0.9 ? 1 : 0
    let ux = ay * dz
    let uy = -ax * dz
    let uz = ax * dy - ay * dx
    const ul = Math.hypot(ux, uy, uz)
    ux /= ul
    uy /= ul
    uz /= ul
    const wx = dy * uz - dz * uy
    const wy = dz * ux - dx * uz
    const wz = dx * uy - dy * ux
    const a = gauss(rnd) * spread
    const b = gauss(rnd) * spread
    let fx = dx + ux * a + wx * b
    let fy = dy + uy * a + wy * b
    let fz = dz + uz * a + wz * b
    const fl = Math.hypot(fx, fy, fz)
    fx /= fl
    fy /= fl
    fz /= fl
    const round = this.pool[this.next]
    this.next = (this.next + 1) % this.pool.length
    round.x = x
    round.y = y
    round.z = z
    round.vx = fx * GUN.muzzle + carried[0]
    round.vy = fy * GUN.muzzle + carried[1]
    round.vz = fz * GUN.muzzle + carried[2]
    round.age = 0
    round.tracer = this.fired % GUN.tracerEvery === 0
    round.live = true
    this.fired++
    return round
  }

  step(dt: number, cast: Cast): Strike[] {
    const strikes: Strike[] = []
    for (const r of this.pool) {
      if (!r.live) continue
      r.age += dt
      if (r.age > GUN.life) {
        r.live = false
        continue
      }
      const speed = Math.hypot(r.vx, r.vy, r.vz)
      const slow = Math.max(0, 1 - GUN.drag * speed * dt)
      r.vx *= slow
      r.vy = r.vy * slow - GUN.gravity * dt
      r.vz *= slow
      const v = Math.hypot(r.vx, r.vy, r.vz)
      if (v < 1) {
        r.live = false
        continue
      }
      const travel = v * dt
      const dx = r.vx / v
      const dy = r.vy / v
      const dz = r.vz / v
      const hit = cast(r.x, r.y, r.z, dx, dy, dz, travel)
      if (!hit) {
        r.x += r.vx * dt
        r.y += r.vy * dt
        r.z += r.vz * dt
        continue
      }
      const x = r.x + dx * hit.distance
      const y = r.y + dy * hit.distance
      const z = r.z + dz * hit.distance
      const into = -(dx * hit.nx + dy * hit.ny + dz * hit.nz)
      const glanced = into > 0 && Math.asin(Math.min(1, into)) < GLANCE && v > 120
      strikes.push({ x, y, z, nx: hit.nx, ny: hit.ny, nz: hit.nz, vx: r.vx, vy: r.vy, vz: r.vz, what: hit.what, glanced })
      if (!glanced) {
        r.live = false
        continue
      }
      // Skips off: mirrored about the surface, with over a third of its speed lost, and lifted just clear.
      const keep = 0.62
      r.vx = (r.vx + 2 * into * v * hit.nx) * keep
      r.vy = (r.vy + 2 * into * v * hit.ny) * keep
      r.vz = (r.vz + 2 * into * v * hit.nz) * keep
      r.x = x + hit.nx * 0.02
      r.y = y + hit.ny * 0.02
      r.z = z + hit.nz * 0.02
    }
    return strikes
  }
}
