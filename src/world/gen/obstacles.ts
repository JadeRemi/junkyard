import { stream } from '../../core/rng'
import type { Road } from './types'

export type ObstacleKind = 'wreck' | 'blocks' | 'drums' | 'spill'

/** Something left on a road. It sits against one edge of the carriageway and never closes it. */
export interface Obstacle {
  /** Index of the road in the world's list, and the station it is at. */
  road: number
  station: number
  kind: ObstacleKind
  /** Which edge it is against: −1 the left edge looking up the stations, +1 the right. */
  side: -1 | 1
  /** How far in from that edge it reaches, metres. */
  reach: number
  /** How long a stretch it covers, metres. */
  length: number
  /** A number of its own, for laying out its pieces. */
  seed: number
}

export const OBSTACLE_RULES = {
  /** Width of road that must stay open beside any obstacle, metres. */
  clear: 8,
  /** No obstacle on a bend tighter than this radius, metres: there is nowhere to see it from. */
  minRadius: 650,
  /** Least distance between two obstacles on the same road, metres. */
  apart: 140,
}

const KINDS: Array<[ObstacleKind, number]> = [
  ['wreck', 4],
  ['spill', 3],
  ['drums', 2],
  ['blocks', 2],
]

/**
 * What has been left on the roads. More of it where the surface is worst — the same neglect — none
 * on tight bends, never two close together, and always against an edge with a clear way past: on the
 * divided loop that means the outer side of one carriageway, never across the median.
 */
export function placeObstacles(seed: number, roads: Road[]): Obstacle[] {
  const placed: Obstacle[] = []
  roads.forEach((road, r) => {
    if (road.kind === 'ramp') return
    const rng = stream(seed, 'obstacles', r)
    // The loop is two carriageways with a barrier between; an obstacle has only its own half to share.
    const usable = road.kind === 'loop' ? road.width / 2 - 0.6 : road.width
    const most = Math.max(0, Math.min(6.5, usable - OBSTACLE_RULES.clear))
    if (most < 2) return
    let since = OBSTACLE_RULES.apart
    for (let i = 20; i < road.count - 20; i++) {
      since += road.spacing
      if (since < OBSTACLE_RULES.apart) continue
      if (Math.abs(road.curvature[i]) > 1 / OBSTACLE_RULES.minRadius) continue
      // On a kilometre of sound road, about one; on a kilometre of the worst, about five.
      const chance = ((1 + road.wear[i] * 4) / 1000) * road.spacing
      if (rng() > chance) continue
      let roll = rng() * KINDS.reduce((sum, k) => sum + k[1], 0)
      let kind: ObstacleKind = 'wreck'
      for (const [name, weight] of KINDS) {
        roll -= weight
        if (roll <= 0) {
          kind = name
          break
        }
      }
      placed.push({
        road: r,
        station: i,
        kind,
        side: rng() < 0.5 ? -1 : 1,
        reach: 2.4 + rng() * (most - 2.4),
        length: kind === 'spill' ? 10 + rng() * 14 : kind === 'wreck' ? 5 + rng() * 6 : 3 + rng() * 5,
        seed: Math.floor(rng() * 2 ** 31),
      })
      since = 0
    }
  })
  return placed
}

/** How much road is left open beside an obstacle, metres. */
export function clearBeside(obstacle: Obstacle, road: Road): number {
  const usable = road.kind === 'loop' ? road.width / 2 - 0.6 : road.width
  return usable - obstacle.reach
}
