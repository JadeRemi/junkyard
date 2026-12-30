import { stream } from '../core/rng'
import { sampleGrid } from '../world/gen/terrain'
import type { WorldData } from '../world/gen/types'
import { WATER, waterAt } from '../world/gen/water'

/** Ground where a car is likely to be set upon, in numbers. */
export const AMBUSH = {
  /** How many such places a world has, and how wide each is across, metres, least and most. */
  count: 6,
  radius: [380, 620] as [number, number],
  /** How few and how many drones lie in wait in one. */
  drones: [4, 6] as [number, number],
  /** Never nearer each other than this, nor this near where the car starts. */
  apart: 1700,
  clear: 1100,
  /** How far beyond its edge a place must be from any point a traveller arrives at. */
  arrival: 260,
}

export interface Ambush {
  x: number
  z: number
  radius: number
  /** How many wait there. */
  drones: number
}

/**
 * The places of a world where drones lie in wait: out in the waste, away from the city, from water and from each
 * other, and not on top of where the car is put down at the start. The same places for the same world.
 */
export function placeAmbushes(world: Pick<WorldData, 'seed' | 'size' | 'terrain' | 'roads'>, keepOff: ReadonlyArray<{ x: number; z: number }> = []): Ambush[] {
  const rng = stream(world.seed, 'ambush')
  const t = world.terrain
  const out: Ambush[] = []
  const start = world.roads[0]
  const reach = world.size / 2 - 900
  for (let tries = 0; tries < 400 && out.length < AMBUSH.count; tries++) {
    const x = (rng() - 0.5) * 2 * reach
    const z = (rng() - 0.5) * 2 * reach
    const radius = AMBUSH.radius[0] + rng() * (AMBUSH.radius[1] - AMBUSH.radius[0])
    const drones = AMBUSH.drones[0] + Math.floor(rng() * (AMBUSH.drones[1] - AMBUSH.drones[0] + 1))
    if (sampleGrid(t, t.city, x, z) > 0.05 || waterAt(t, x, z) > WATER.dry) continue
    if (out.some((o) => Math.hypot(o.x - x, o.z - z) < AMBUSH.apart)) continue
    if (start && Math.hypot(start.x[0] - x, start.z[0] - z) < AMBUSH.clear + radius) continue
    // Nor over anywhere a traveller is set down: arriving is not walking into it.
    if (keepOff.some((p) => Math.hypot(p.x - x, p.z - z) < radius + AMBUSH.arrival)) continue
    out.push({ x, z, radius, drones })
  }
  return out
}
