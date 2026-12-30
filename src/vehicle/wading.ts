/** What water does to a car, in numbers. */
export const WADE = {
  density: 1000,
  /** Share of the hull's box that keeps water out: a car is not a boat, but it floats for a while. */
  sealed: 0.82,
  /** A hull held half under fills in twice this many seconds, and by then has lost this share of its lift; out of the water it drains in `drains`. */
  fills: 3.2,
  sinks: 0.86,
  drains: 5,
  /** Drag of a wheel through water, on its width times its wetted height. */
  wheelDrag: 1.1,
  tyreWidth: 0.3,
  /** Drag of the hull ahead, sideways and up or down, on its wetted faces. */
  hullDrag: [1.05, 1.3, 1.9] as [number, number, number],
  /** A tyre in water this deep has lost this share of its grip; in less, less. */
  gripDepth: 0.45,
  gripLoss: 0.5,
  /** However hard the water hits, it slows the car no faster than this, m/s²: a wall of water, not a wall. */
  hardest: 26,
  /** Seconds the air intake may be under before the engine stops, and seconds out of the water before it runs again. */
  drown: 0.6,
  restart: 3.5,
  /** Height of the air intake over the hull's floor, metres, and what a raised intake adds. */
  intake: 0.62,
  snorkel: 0.95,
}

/** How much of its grip a tyre keeps with `depth` metres of water over its contact patch. */
export function wetGrip(depth: number): number {
  if (depth <= 0) return 1
  return 1 - WADE.gripLoss * Math.min(1, depth / WADE.gripDepth)
}

/** Force of the water against a wheel moving through it at `speed`, newtons, opposing the motion. */
export function wheelDrag(depth: number, radius: number, speed: number): number {
  if (depth <= 0) return 0
  return 0.5 * WADE.density * WADE.wheelDrag * WADE.tyreWidth * Math.min(depth, radius * 2) * speed * speed
}

/** Lift on one column of the hull, newtons: its footprint times how much of its height is under. */
export function buoyancy(area: number, submerged: number): number {
  return WADE.density * 9.81 * area * Math.max(0, submerged) * WADE.sealed
}

/** Drag on a wetted face of `area` square metres moving at `speed` through the water, newtons, signed against the motion. */
export function faceDrag(coefficient: number, area: number, speed: number): number {
  return -0.5 * WADE.density * coefficient * area * speed * Math.abs(speed)
}

/** Keeps count of how long the intake has been under, and says whether the engine runs. */
export class Intake {
  private under = 0
  private out = 0
  stalled = false

  update(submerged: boolean, dt: number): boolean {
    if (submerged) {
      this.under += dt
      this.out = 0
      if (this.under > WADE.drown) this.stalled = true
    } else {
      this.under = 0
      if (this.stalled) {
        this.out += dt
        if (this.out > WADE.restart) {
          this.stalled = false
          this.out = 0
        }
      }
    }
    return !this.stalled
  }
}
