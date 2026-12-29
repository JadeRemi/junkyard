import { TRAVEL, type TravelPoint } from '../world/gen/travel'

/**
 * Which travel points the player may use. With `revealed` every one is known from the start; without,
 * a point is known once the car has been brought up to it, and that is kept between sessions.
 */
export class Travel {
  /** Whether every point is known without having been found. */
  revealed = true
  private readonly found = new Set<number>()

  constructor(readonly points: readonly TravelPoint[]) {}

  known(id: number): boolean {
    return this.revealed || this.found.has(id)
  }

  /** The points that can be travelled to at this moment. */
  get usable(): TravelPoint[] {
    return this.points.filter((p) => this.known(p.id))
  }

  /** Tells it where the car is; returns a point found by that, if any. */
  update(x: number, z: number): TravelPoint | null {
    for (const point of this.points) {
      if (this.found.has(point.id) || Math.hypot(point.x - x, point.z - z) > TRAVEL.found) continue
      this.found.add(point.id)
      return point
    }
    return null
  }

  /**
   * Why the car may not travel as it is, or null if it may: it must be on its wheels, on the ground
   * and near enough still — a car is not taken out of a crash it is in the middle of.
   */
  refusal(car: { speed: number; upright: number; wheelsDown: number }): string | null {
    if (car.upright < 0.7) return 'Not while the car is on its side or its roof'
    if (car.wheelsDown < 3) return 'Not while the car is off the ground'
    if (Math.abs(car.speed) > 8) return 'Stop the car first'
    return null
  }

  /** How long the drive between two places is taken to have lasted, seconds. */
  static seconds(fromX: number, fromZ: number, to: TravelPoint): number {
    return Math.hypot(to.x - fromX, to.z - fromZ) / TRAVEL.pace
  }

  save(): number[] {
    return [...this.found].sort((a, b) => a - b)
  }

  /** Puts back what was kept; anything that is not a list of this level's point numbers is ignored. */
  restore(saved: unknown): void {
    if (!Array.isArray(saved)) return
    for (const id of saved) if (Number.isInteger(id) && id >= 0 && id < this.points.length) this.found.add(id as number)
  }
}
