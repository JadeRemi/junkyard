export interface Vec {
  x: number
  y: number
  z: number
}

/** A blow to the body, in the body's own frame. */
export interface Hit {
  /** Where on the bodywork it landed. */
  point: Vec
  /** Which way the body was pushed: into the metal from the point. A unit vector. */
  push: Vec
  /** 0 a nudge that barely marks .. 1 a strike at forty kilometres an hour into something solid. */
  strength: number
}

/** A change of speed in one step smaller than this is the tyres and the road, not a blow. m/s. */
export const BLOW = 1.15
/** The change of speed of a full-strength blow. m/s. */
export const FULL_BLOW = 6.5

/**
 * Reads a blow off the car's own motion. Tyres, springs and gravity change its velocity by
 * centimetres a second per step; a wall changes it by metres. So a jump in velocity across one
 * physics step is a blow, its size is the jump, and its direction is the way the car was shoved.
 * Returns the jump and its direction in the world, or null when nothing hit.
 */
export function detectBlow(before: Vec, after: Vec): { speed: number; direction: Vec } | null {
  const dx = after.x - before.x
  const dy = after.y - before.y
  const dz = after.z - before.z
  const speed = Math.hypot(dx, dy, dz)
  if (speed < BLOW) return null
  return { speed, direction: { x: dx / speed, y: dy / speed, z: dz / speed } }
}

export function blowStrength(speed: number): number {
  return Math.min(1, Math.max(0, (speed - BLOW) / (FULL_BLOW - BLOW)))
}

/**
 * Where on a box a shove from outside must have landed, given which way the box was shoved: on the
 * face it came from, where the line back through the centre leaves the box.
 * `half` are the box's half extents and `rise` its centre above the frame's origin.
 */
export function strikePoint(push: Vec, half: [number, number, number], rise: number): Vec {
  const fx = Math.abs(push.x) > 1e-6 ? half[0] / Math.abs(push.x) : Infinity
  const fy = Math.abs(push.y) > 1e-6 ? half[1] / Math.abs(push.y) : Infinity
  const fz = Math.abs(push.z) > 1e-6 ? half[2] / Math.abs(push.z) : Infinity
  const reach = Math.min(fx, fy, fz)
  // `+ 0` turns a negative zero into a plain one.
  return { x: -push.x * reach + 0, y: -push.y * reach + rise, z: -push.z * reach + 0 }
}

export interface DentOptions {
  /** The furthest any point of the body may ever be pushed from where it was built, metres. */
  limit: number
  /** Points below this height are the floor and sills, which a road blow does not fold. */
  floor: number
}

/**
 * The lasting shape of a body that has been hit. It keeps the body as built, and for every point how
 * far it has been pushed in and how battered the surface there is; each blow pushes the points round
 * it further, less and less as they near the limit, so the tenth blow on one corner adds little.
 */
export class Dents {
  /** The body as it is now. Same layout as the positions it was given. */
  readonly positions: Float32Array
  /** How battered the surface is at each point, 0 untouched .. 1 down to bare metal. */
  readonly wear: Float32Array
  private readonly pushed: Float32Array

  private readonly built: Float32Array

  constructor(
    built: Float32Array,
    private readonly options: DentOptions,
  ) {
    // Its own copy: whoever owns the array it was given is free to overwrite it with the dented shape.
    this.built = Float32Array.from(built)
    this.positions = Float32Array.from(built)
    this.wear = new Float32Array(built.length / 3)
    this.pushed = new Float32Array(built.length / 3)
  }

  /** Applies a blow. Returns how many points moved. */
  apply(hit: Hit): number {
    const s = Math.min(1, Math.max(0, hit.strength))
    const radius = 0.32 + 0.8 * s
    const depth = 0.05 + 0.17 * s
    const { limit, floor } = this.options
    let moved = 0
    for (let i = 0; i < this.pushed.length; i++) {
      const bx = this.built[i * 3]
      const by = this.built[i * 3 + 1]
      const bz = this.built[i * 3 + 2]
      const d = Math.hypot(bx - hit.point.x, by - hit.point.y, bz - hit.point.z)
      if (d >= radius) continue
      // Full at the centre, nothing at the rim, smooth between — a dish, not a step.
      const t = 1 - (d / radius) * (d / radius)
      const share = t * t
      this.wear[i] = Math.min(1, this.wear[i] + share * (0.35 + 0.65 * s))
      if (by < floor) continue
      const before = this.pushed[i]
      const now = Math.min(limit, before + depth * share * (1 - before / limit))
      if (now - before < 1e-5) continue
      this.pushed[i] = now
      // Every point remembers one direction: the one it was first pushed in, blended toward the latest.
      const px = this.positions[i * 3] - bx
      const py = this.positions[i * 3 + 1] - by
      const pz = this.positions[i * 3 + 2] - bz
      let dx = px + hit.push.x * (now - before)
      let dy = py + hit.push.y * (now - before)
      let dz = pz + hit.push.z * (now - before)
      const length = Math.hypot(dx, dy, dz)
      if (length > limit) {
        dx *= limit / length
        dy *= limit / length
        dz *= limit / length
      }
      this.positions[i * 3] = bx + dx
      this.positions[i * 3 + 1] = by + dy
      this.positions[i * 3 + 2] = bz + dz
      moved++
    }
    return moved
  }

  /** The body as built again. */
  repair(): void {
    this.positions.set(this.built)
    this.wear.fill(0)
    this.pushed.fill(0)
  }

  /** The furthest any point has moved from where it was built. */
  deepest(): number {
    let most = 0
    for (let i = 0; i < this.pushed.length; i++) {
      most = Math.max(most, Math.hypot(this.positions[i * 3] - this.built[i * 3], this.positions[i * 3 + 1] - this.built[i * 3 + 1], this.positions[i * 3 + 2] - this.built[i * 3 + 2]))
    }
    return most
  }
}
