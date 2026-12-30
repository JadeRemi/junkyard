import type { Terrain } from '../gen/types'
import { reachAt, shoreOf, streamSpeed, WATER, type Water } from '../gen/water'

/** A stretch of water as a mesh: a point at every ground sample it covers, each at the water's own level there. */
export interface WaterArrays {
  positions: Float32Array
  /** Metres of water over the ground at each point; negative where the sheet runs on under a bank. */
  depths: Float32Array
  /** For each point: the stream's velocity along x and z, m/s, and how still the water is — 0 a river, 1 a lake. */
  flows: Float32Array
  indices: Uint32Array
  /** Middle and reach of the piece, for culling. */
  x: number
  z: number
  radius: number
}

/** Side of a piece, in ground samples. */
const PIECE = 128

/**
 * The water's surface, in pieces. It is one welded sheet laid on the same lattice the ground is
 * drawn on — every second sample — and split the same way, so the depth carried at each point is
 * exactly the drawn ground's distance below it, and the waterline falls where the two really meet.
 * A river's points fall with it; where it runs into its lake the sheet simply levels out.
 */
export function buildWater(terrain: Terrain, water: Water): WaterArrays[] {
  const level = terrain.water
  if (!level) return []
  const n = terrain.resolution
  const cell = terrain.size / (n - 1)
  const pieces: WaterArrays[] = []
  const stride = 2
  for (let pj = 0; pj < n - 1; pj += PIECE) {
    for (let pi = 0; pi < n - 1; pi += PIECE) {
      const index = new Map<number, number>()
      const positions: number[] = []
      const depths: number[] = []
      const flows: number[] = []
      const indices: number[] = []
      const point = (i: number, j: number): number => {
        const k = j * n + i
        const held = index.get(k)
        if (held !== undefined) return held
        const x = i * cell - terrain.size / 2
        const z = j * cell - terrain.size / 2
        let still = 0
        for (const lake of water.lakes) {
          const d = Math.hypot(x - lake.x, z - lake.z) / shoreOf(lake, x - lake.x, z - lake.z)
          const t = Math.min(1, Math.max(0, (1.2 - d) / 0.4))
          still = Math.max(still, t * t * (3 - 2 * t))
        }
        let vx = 0
        let vz = 0
        const reach = still < 1 ? reachAt(water, x, z, 160) : null
        if (reach) {
          const across = Math.min(1, Math.abs(reach.across) / (reach.width / 2))
          const speed = streamSpeed(reach.depth) * (1 - 0.65 * across * across) * (1 - still)
          vx = reach.fx * speed
          vz = reach.fz * speed
        }
        const made = positions.length / 3
        positions.push(x, level[k], z)
        depths.push(level[k] - terrain.height[k])
        flows.push(vx, vz, reach ? still : 1)
        index.set(k, made)
        return made
      }
      for (let j = pj; j < Math.min(n - 1, pj + PIECE); j += stride) {
        for (let i = pi; i < Math.min(n - 1, pi + PIECE); i += stride) {
          const i1 = Math.min(n - 1, i + stride)
          const j1 = Math.min(n - 1, j + stride)
          const corners = [j * n + i, j * n + i1, j1 * n + i, j1 * n + i1]
          if (corners.some((k) => level[k] <= WATER.dry)) continue
          // Nothing of it shows where the ground stands over all four corners.
          if (corners.every((k) => terrain.height[k] >= level[k])) continue
          const a = point(i, j)
          const b = point(i1, j)
          const c = point(i, j1)
          const d = point(i1, j1)
          indices.push(a, c, b, b, c, d)
        }
      }
      if (indices.length === 0) continue
      let x0 = Infinity
      let x1 = -Infinity
      let z0 = Infinity
      let z1 = -Infinity
      for (let p = 0; p < positions.length; p += 3) {
        x0 = Math.min(x0, positions[p])
        x1 = Math.max(x1, positions[p])
        z0 = Math.min(z0, positions[p + 2])
        z1 = Math.max(z1, positions[p + 2])
      }
      pieces.push({ positions: new Float32Array(positions), depths: new Float32Array(depths), flows: new Float32Array(flows), indices: new Uint32Array(indices), x: (x0 + x1) / 2, z: (z0 + z1) / 2, radius: Math.hypot(x1 - x0, z1 - z0) / 2 })
    }
  }
  return pieces
}

/** How wet the ground is at each sample, for its look: 0 dry, 1 at the waterline, rising to 2 a metre and a half under. */
export function shoreAt(terrain: Terrain, k: number): number {
  const level = terrain.water ? terrain.water[k] : WATER.dry
  if (level <= WATER.dry) return 0
  return Math.min(2, Math.max(0, (level - terrain.height[k]) / 1.5 + 1))
}
