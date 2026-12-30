import { stream } from '../core/rng'
import type { Site } from '../world/gen/types'

export const SALVAGE = {
  /**
   * How close the car must come, metres; how slow it must be, m/s; and for how long, seconds. As set it is taken the
   * moment the car reaches it, at any speed — before the car can run into the case.
   */
  reach: 6.5,
  still: Infinity,
  hold: 0,
  /** How far the scanner sees a find, metres, and how often it sweeps, seconds. */
  scan: 320,
  sweep: 2.5,
}

/** Something worth stopping for, left at a site. What it is, is not decided here. */
export interface Find {
  id: number
  site: number
  x: number
  z: number
}

/** One to three finds a site, by its size, each somewhere between its middle and its edge. Same seed, same finds. */
export function placeFinds(seed: number, sites: readonly Site[]): Find[] {
  const finds: Find[] = []
  for (const site of sites) {
    const rnd = stream(seed, 'finds', site.id)
    const count = 1 + Math.min(2, Math.floor((site.radius / 60) * (0.6 + rnd() * 0.8)))
    for (let k = 0; k < count; k++) {
      const a = (k / count + rnd() * 0.25) * Math.PI * 2
      const r = site.radius * (0.22 + rnd() * 0.42)
      finds.push({ id: finds.length, site: site.id, x: site.x + Math.sin(a) * r, z: site.z + Math.cos(a) * r })
    }
  }
  return finds
}

export type SalvageEvent = { kind: 'found'; find: Find } | { kind: 'taken'; find: Find }

/**
 * The finds and what the player has done about them. A find is unknown until the scanner sweeps
 * over it, then it is on the map; it is taken by bringing the car up to it.
 */
export class Salvage {
  readonly known = new Set<number>()
  readonly taken = new Set<number>()
  /** The find the car is standing by, if any, and how far through taking it, 0..1. */
  beside: Find | null = null
  progress = 0
  private sinceSweep = SALVAGE.sweep

  constructor(readonly finds: readonly Find[]) {}

  get total(): number {
    return this.finds.length
  }

  /** Known finds still lying where they were left. */
  get marked(): Find[] {
    return this.finds.filter((f) => this.known.has(f.id) && !this.taken.has(f.id))
  }

  /** The nearest known find not yet taken, with its distance, for a pointer on the screen. */
  nearest(x: number, z: number): { find: Find; distance: number } | null {
    let best: { find: Find; distance: number } | null = null
    for (const find of this.finds) {
      if (!this.known.has(find.id) || this.taken.has(find.id)) continue
      const distance = Math.hypot(find.x - x, find.z - z)
      if (!best || distance < best.distance) best = { find, distance }
    }
    return best
  }

  update(dt: number, x: number, z: number, speed: number): SalvageEvent[] {
    const events: SalvageEvent[] = []
    this.sinceSweep += dt
    if (this.sinceSweep >= SALVAGE.sweep) {
      this.sinceSweep = 0
      for (const find of this.finds) {
        if (this.known.has(find.id) || Math.hypot(find.x - x, find.z - z) > SALVAGE.scan) continue
        this.known.add(find.id)
        if (!this.taken.has(find.id)) events.push({ kind: 'found', find })
      }
    }

    let beside: Find | null = null
    let least = SALVAGE.reach
    for (const find of this.finds) {
      if (this.taken.has(find.id)) continue
      const distance = Math.hypot(find.x - x, find.z - z)
      if (distance < least) {
        least = distance
        beside = find
      }
    }
    if (beside !== this.beside) this.progress = 0
    this.beside = beside
    if (beside && Math.abs(speed) < SALVAGE.still) {
      this.progress = Math.min(1, this.progress + dt / SALVAGE.hold)
      if (this.progress >= 1) {
        this.taken.add(beside.id)
        this.known.add(beside.id)
        events.push({ kind: 'taken', find: beside })
        this.beside = null
        this.progress = 0
      }
    } else {
      this.progress = Math.max(0, this.progress - dt * 2)
    }
    return events
  }

  /** What to keep between sessions. */
  save(): { known: number[]; taken: number[] } {
    return { known: [...this.known].sort((a, b) => a - b), taken: [...this.taken].sort((a, b) => a - b) }
  }

  /** Puts back what was kept; anything that is not a list of this world's find numbers is ignored. */
  restore(saved: unknown): void {
    if (typeof saved !== 'object' || saved === null) return
    const { known, taken } = saved as { known?: unknown; taken?: unknown }
    const valid = (list: unknown): number[] => (Array.isArray(list) ? list.filter((id): id is number => Number.isInteger(id) && id >= 0 && id < this.finds.length) : [])
    for (const id of valid(known)) this.known.add(id)
    for (const id of valid(taken)) {
      this.taken.add(id)
      this.known.add(id)
    }
  }
}
