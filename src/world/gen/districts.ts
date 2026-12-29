import type { Random } from '../../core/rng'
import type { Archetype, Fate } from '../build/building'

export type DistrictKind = 'towers' | 'blocks' | 'old' | 'works'
export const DISTRICT_KINDS: DistrictKind[] = ['towers', 'blocks', 'old', 'works']

/** One part of the city with a character of its own: where it is, how far it reaches, and what it was. */
export interface District {
  x: number
  z: number
  radius: number
  kind: DistrictKind
}

interface Character {
  /** How likely each kind of building is to be what stands on a lot; what is not named does not stand here. */
  builds: Partial<Record<Archetype, number>>
  /** Height of a building that is not one of the long kinds, metres: the least, and how much more it may be. */
  height: [number, number]
  /** What became of its buildings: the share simply left, built on by those who stayed, gone green, and come down. */
  fates: Record<Fate, number>
}

/**
 * What each kind of district is.
 *
 * *Towers* — the centre: tall and close, points, twins and stepped towers, monoliths, a tower on a
 * podium; mostly just left. *Blocks* — where people lived: long panel blocks, gallery houses, walls
 * of flats, slabs, middling in height; much of it built on by those who stayed. *Old* — the part
 * that was old already: low, slabs and pods and overhangs, half of it gone green or come down.
 * *Works* — where things were made and kept: stacks, monoliths and slabs, low and wide, left as it
 * stood. What stands behind the street fronts in a district is as tall as that district builds.
 */
export const DISTRICTS: Record<DistrictKind, Character> = {
  towers: { builds: { point: 4, twin: 3, stepped: 3, monolith: 2, overhang: 2, slab: 1 }, height: [70, 260], fates: { left: 0.62, sprawl: 0.12, overgrown: 0.14, ruined: 0.12 } },
  blocks: { builds: { commie: 4, gallery: 3, wall: 2, slab: 3, pods: 1, point: 1 }, height: [34, 110], fates: { left: 0.34, sprawl: 0.38, overgrown: 0.18, ruined: 0.1 } },
  old: { builds: { slab: 3, pods: 3, overhang: 2, gallery: 1, stepped: 1 }, height: [22, 64], fates: { left: 0.2, sprawl: 0.2, overgrown: 0.34, ruined: 0.26 } },
  works: { builds: { stack: 4, monolith: 3, slab: 2 }, height: [20, 76], fates: { left: 0.6, sprawl: 0.06, overgrown: 0.16, ruined: 0.18 } },
}

/** The district a place belongs to: the one whose middle it is nearest, counting a large district's reach as further. */
export function districtAt(districts: readonly District[], x: number, z: number): District | null {
  let best: District | null = null
  let least = Infinity
  for (const d of districts) {
    const far = Math.hypot(d.x - x, d.z - z) / d.radius
    if (far < least) {
      least = far
      best = d
    }
  }
  return best
}

/** Draws one of the things a character names, as often as its number says. */
function weighted<T extends string>(table: Partial<Record<T, number>>, rng: Random): T {
  const entries = Object.entries(table) as Array<[T, number]>
  let total = 0
  for (const [, weight] of entries) total += weight
  let at = rng() * total
  for (const [name, weight] of entries) {
    at -= weight
    if (at <= 0) return name
  }
  return entries[entries.length - 1][0]
}

/** What stands on a lot in a district of this kind, and what became of it. */
export function drawBuilding(kind: DistrictKind, rng: Random): { build: Archetype; fate: Fate } {
  return { build: weighted(DISTRICTS[kind].builds, rng), fate: weighted(DISTRICTS[kind].fates, rng) }
}
