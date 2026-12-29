/** A box standing on the ground: where its middle is, its half sizes, how it is turned, and how high its top is. */
export interface Occluder {
  x: number
  z: number
  hx: number
  hz: number
  yaw: number
  top: number
}

/** A region to be tested: an upright box round whatever might be hidden. */
export interface Region {
  x: number
  z: number
  half: number
  top: number
}

const BINS = 360
const TWO_PI = Math.PI * 2

/**
 * What can be seen over what, from one eye: a horizon. For each direction round the eye it holds how
 * steeply a ray must climb to clear the solid things that stand that way, and how far off the thing
 * setting that limit ends. Anything further away whose top lies under the horizon in every direction
 * it spans cannot be seen, and need not be drawn. Buildings are ideal for it: they stand on the
 * ground, so everything below their roof line is blocked, and in a street they shut out nearly all
 * of the city behind them.
 * Every step errs toward showing: a box hides only the directions it fills completely, only as high
 * as its far edge, and only what lies wholly behind it.
 */
export class Horizon {
  private readonly rise = new Float32Array(BINS)
  private readonly ends = new Float32Array(BINS)
  private ex = 0
  private ey = 0
  private ez = 0

  /** Starts a new horizon for an eye at this point. */
  begin(x: number, y: number, z: number): void {
    this.ex = x
    this.ey = y
    this.ez = z
    this.rise.fill(-Infinity)
    this.ends.fill(0)
  }

  /** Lets a box stand in the way. Boxes whose tops are below the eye hide nothing and are skipped. */
  add(o: Occluder): void {
    if (o.top <= this.ey) return
    const c = Math.cos(o.yaw)
    const s = Math.sin(o.yaw)
    let far = 0
    let near = Infinity
    let from = 0
    let to = 0
    let base = 0
    for (let k = 0; k < 4; k++) {
      const lx = k & 1 ? o.hx : -o.hx
      const lz = k & 2 ? o.hz : -o.hz
      const dx = o.x + lx * c + lz * s - this.ex
      const dz = o.z - lx * s + lz * c - this.ez
      const d = Math.hypot(dx, dz)
      far = Math.max(far, d)
      near = Math.min(near, d)
      const a = Math.atan2(dx, dz)
      if (k === 0) base = a
      // Angles measured from the first corner, so a box across the ±π seam is one span and not two.
      let rel = a - base
      if (rel > Math.PI) rel -= TWO_PI
      if (rel < -Math.PI) rel += TWO_PI
      from = Math.min(from, rel)
      to = Math.max(to, rel)
    }
    // Too close or all round the eye: its span cannot be trusted.
    if (near < 1 || to - from > Math.PI * 0.9) return
    const steep = (o.top - this.ey) / far
    const step = TWO_PI / BINS
    // Only directions it fills from edge to edge: one bin in from each side.
    const first = Math.ceil((base + from) / step) + 1
    const last = Math.floor((base + to) / step) - 1
    for (let b = first; b <= last; b++) {
      const k = ((b % BINS) + BINS) % BINS
      if (steep > this.rise[k]) {
        this.rise[k] = steep
        this.ends[k] = far
      }
    }
  }

  /** True when nothing of the region can be seen from the eye over what has been added. */
  hides(r: Region): boolean {
    const dx = r.x - this.ex
    const dz = r.z - this.ez
    const middle = Math.hypot(dx, dz)
    const reach = r.half * Math.SQRT2
    const near = middle - reach
    if (near <= 1) return false
    const steep = (r.top - this.ey) / near
    const centre = Math.atan2(dx, dz)
    const spread = Math.asin(Math.min(1, reach / middle))
    const step = TWO_PI / BINS
    // Every direction it could be seen in: one bin out on each side.
    const first = Math.floor((centre - spread) / step) - 1
    const last = Math.ceil((centre + spread) / step) + 1
    if (last - first >= BINS) return false
    for (let b = first; b <= last; b++) {
      const k = ((b % BINS) + BINS) % BINS
      if (this.rise[k] < steep || this.ends[k] >= near) return false
    }
    return true
  }
}
