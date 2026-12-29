import { stream } from '../../core/rng'
import { RULES, type Road, type Terrain } from './types'

/** Smooth noise in 0..1 on a lattice of random values, repeatable for a seed. */
export function valueNoise(seed: number): (x: number, y: number) => number {
  const s = seed >>> 0
  const at = (ix: number, iy: number): number => {
    let h = (Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iy, 0x165667b1) ^ s) >>> 0
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0
    return ((h ^ (h >>> 15)) >>> 0) / 4294967296
  }
  return (x, y) => {
    const ix = Math.floor(x)
    const iy = Math.floor(y)
    const fx = x - ix
    const fy = y - iy
    const ux = fx * fx * (3 - 2 * fx)
    const uy = fy * fy * (3 - 2 * fy)
    const a = at(ix, iy)
    const b = at(ix + 1, iy)
    const c = at(ix, iy + 1)
    const d = at(ix + 1, iy + 1)
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
  }
}

export function fractal(noise: (x: number, y: number) => number, x: number, y: number, octaves: number): number {
  let sum = 0
  let amp = 1
  let norm = 0
  let f = 1
  for (let o = 0; o < octaves; o++) {
    sum += (noise(x * f + o * 17.3, y * f - o * 9.1) * 2 - 1) * amp
    norm += amp
    amp *= 0.5
    f *= 2
  }
  return sum / norm
}

export interface Blob {
  x: number
  z: number
  radius: number
}

export function cityAt(blobs: Blob[], x: number, z: number): number {
  let most = 0
  for (const b of blobs) {
    const d = Math.hypot(x - b.x, z - b.z) / b.radius
    const inside = d >= 1.15 ? 0 : d <= 0.85 ? 1 : (1.15 - d) / 0.3
    if (inside > most) most = inside
  }
  return most * most * (3 - 2 * most)
}

interface Channel {
  points: Array<[number, number]>
  width: number
  depth: number
}

/** Dry river beds: wandering lines from one edge of the map to another. */
function channels(seed: number): Channel[] {
  const rng = stream(seed, 'channels')
  const half = RULES.size / 2
  const made: Channel[] = []
  for (let c = 0; c < 2; c++) {
    const across = rng() < 0.5
    const a = (rng() - 0.5) * RULES.size * 0.7
    const b = (rng() - 0.5) * RULES.size * 0.7
    const points: Array<[number, number]> = []
    const steps = 80
    let wander = 0
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      wander += (rng() - 0.5) * 260
      wander *= 0.93
      const along = -half + t * RULES.size
      const side = a + (b - a) * t + wander + Math.sin(t * 9 + c) * 260
      points.push(across ? [along, side] : [side, along])
    }
    made.push({ points, width: 70 + rng() * 80, depth: 9 + rng() * 9 })
  }
  return made
}

function distanceToPath(points: Array<[number, number]>, x: number, z: number): number {
  let best = Infinity
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1]
    const [bx, bz] = points[i]
    const dx = bx - ax
    const dz = bz - az
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)))
    const d = Math.hypot(x - ax - dx * t, z - az - dz * t)
    if (d < best) best = d
  }
  return best
}

/** The ground before any road touches it: tilted plains, low ridges, dunes, dry channels, a levelled city. */
export function buildTerrain(seed: number, blobs: Blob[]): Terrain {
  const n = RULES.terrainResolution
  const size = RULES.size
  const height = new Float32Array(n * n)
  const city = new Float32Array(n * n)
  const broad = valueNoise(stream(seed, 'terrain-broad')() * 2 ** 32)
  const fine = valueNoise(stream(seed, 'terrain-fine')() * 2 ** 32)
  const tilt = stream(seed, 'terrain-tilt')
  const tiltX = (tilt() - 0.5) * 0.006
  const tiltZ = (tilt() - 0.5) * 0.006
  const beds = channels(seed)
  // Channels are found on a coarse grid first: most of the map is nowhere near one.
  const coarse = 64
  const near = new Uint8Array(coarse * coarse)
  for (let j = 0; j < coarse; j++) {
    for (let i = 0; i < coarse; i++) {
      const x = ((i + 0.5) / coarse - 0.5) * size
      const z = ((j + 0.5) / coarse - 0.5) * size
      near[j * coarse + i] = beds.some((b) => distanceToPath(b.points, x, z) < b.width * 2 + (size / coarse) * 0.75) ? 1 : 0
    }
  }
  for (let j = 0; j < n; j++) {
    const z = (j / (n - 1) - 0.5) * size
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1) - 0.5) * size
      const plains = fractal(broad, x / 4200, z / 4200, 4)
      const shaped = Math.sign(plains) * Math.abs(plains) ** 1.35
      const ridged = 1 - Math.abs(fractal(fine, x / 1300, z / 1300, 3))
      let h = x * tiltX + z * tiltZ + shaped * 46 + ridged * ridged * 13 + fractal(fine, x / 340, z / 340, 3) * 3.2
      const inCity = cityAt(blobs, x, z)
      // City ground is terraced nearly flat; the waste keeps its relief.
      h = h + (Math.round(h / 6) * 6 * 0.25 + h * 0.2 - h) * inCity
      if (near[Math.min(coarse - 1, Math.floor((j / n) * coarse)) * coarse + Math.min(coarse - 1, Math.floor((i / n) * coarse))]) {
        for (const bed of beds) {
          const d = distanceToPath(bed.points, x, z) / bed.width
          if (d < 2) {
            const t = Math.max(0, 1 - d / 2)
            h -= bed.depth * t * t * (3 - 2 * t) * (1 - inCity * 0.5)
          }
        }
      }
      const edge = Math.max(Math.abs(x), Math.abs(z)) / (size / 2)
      if (edge > 0.9) h += ((edge - 0.9) / 0.1) ** 2 * 45
      height[j * n + i] = h
      city[j * n + i] = inCity
    }
  }
  return { resolution: n, size, height, city, rock: new Float32Array(n * n) }
}

/** Reads a terrain grid between its samples. */
export function sampleGrid(terrain: Terrain, grid: Float32Array, x: number, z: number): number {
  const n = terrain.resolution
  const u = Math.min(n - 1.001, Math.max(0, (x / terrain.size + 0.5) * (n - 1)))
  const v = Math.min(n - 1.001, Math.max(0, (z / terrain.size + 0.5) * (n - 1)))
  const i = Math.floor(u)
  const j = Math.floor(v)
  const fu = u - i
  const fv = v - j
  const a = grid[j * n + i]
  const b = grid[j * n + i + 1]
  const c = grid[(j + 1) * n + i]
  const d = grid[(j + 1) * n + i + 1]
  return a + (b - a) * fu + (c - a) * fv + (a - b - c + d) * fu * fv
}

/**
 * Shapes the ground to the roads: flat under every stretch that is not carried in the air, then
 * blending back to the natural ground — which is what makes embankments and cuttings.
 */
export function stampRoads(terrain: Terrain, roads: Road[]): void {
  const n = terrain.resolution
  const cell = terrain.size / (n - 1)
  const weight = new Float32Array(n * n)
  const level = new Float32Array(n * n)
  for (const road of roads) {
    const flat = road.width / 2 + 12
    const reach = flat + 46
    const span = Math.ceil(reach / cell)
    for (let i = 0; i < road.count; i++) {
      if (road.carriage[i] === 3) continue
      const gx = (road.x[i] / terrain.size + 0.5) * (n - 1)
      const gz = (road.z[i] / terrain.size + 0.5) * (n - 1)
      for (let dz = -span; dz <= span; dz++) {
        for (let dx = -span; dx <= span; dx++) {
          const cx = Math.round(gx) + dx
          const cz = Math.round(gz) + dz
          if (cx < 0 || cz < 0 || cx >= n || cz >= n) continue
          const d = Math.hypot((cx - gx) * cell, (cz - gz) * cell)
          if (d > reach) continue
          const t = Math.min(1, Math.max(0, (d - flat) / (reach - flat)))
          const w = 1 - t * t * (3 - 2 * t)
          const k = cz * n + cx
          if (w > weight[k]) {
            weight[k] = w
            // Well under the surface: the ground grid is far coarser than the road and must never show through it.
            level[k] = road.y[i] - 1.7
          }
        }
      }
    }
  }
  for (let k = 0; k < n * n; k++) if (weight[k] > 0) terrain.height[k] += (level[k] - terrain.height[k]) * weight[k]
  // Where two roads run near each other at different heights, the ground was shaped to the one whose claim was
  // stronger — which may leave it standing above the other. No road on the ground has ground above it: whatever is
  // still too high under each is taken down, and never anything raised.
  for (const road of roads) {
    const flat = road.width / 2 + 6
    const span = Math.ceil(flat / cell)
    for (let i = 0; i < road.count; i++) {
      if (road.carriage[i] === 3) continue
      const gx = (road.x[i] / terrain.size + 0.5) * (n - 1)
      const gz = (road.z[i] / terrain.size + 0.5) * (n - 1)
      for (let dz = -span; dz <= span; dz++) {
        for (let dx = -span; dx <= span; dx++) {
          const cx = Math.round(gx) + dx
          const cz = Math.round(gz) + dz
          if (cx < 0 || cz < 0 || cx >= n || cz >= n || Math.hypot((cx - gx) * cell, (cz - gz) * cell) > flat) continue
          const k = cz * n + cx
          if (terrain.height[k] > road.y[i] - 0.6) terrain.height[k] = road.y[i] - 0.6
        }
      }
    }
  }
}

/**
 * Levels the ground a site stands on. Whoever built a camp or a yard did not build it on a slope:
 * across the middle of each site the ground is brought to one height — what it averaged there — and
 * eased back into the land round it over the site's outer part, so there is a shelf with a bank
 * above it and a bank below, not a step.
 */
export function levelSites(terrain: Terrain, sites: ReadonlyArray<{ x: number; z: number; radius: number }>): void {
  const n = terrain.resolution
  const cell = terrain.size / (n - 1)
  for (const site of sites) {
    const reach = site.radius * 1.25
    const gx = (site.x / terrain.size + 0.5) * (n - 1)
    const gz = (site.z / terrain.size + 0.5) * (n - 1)
    const span = Math.ceil(reach / cell)
    let sum = 0
    let count = 0
    const cells: Array<[number, number]> = []
    for (let dz = -span; dz <= span; dz++) {
      for (let dx = -span; dx <= span; dx++) {
        const cx = Math.round(gx) + dx
        const cz = Math.round(gz) + dz
        if (cx < 0 || cz < 0 || cx >= n || cz >= n) continue
        const d = Math.hypot((cx - gx) * cell, (cz - gz) * cell)
        if (d > reach) continue
        cells.push([cz * n + cx, d])
        if (d < site.radius * 0.6) {
          sum += terrain.height[cz * n + cx]
          count++
        }
      }
    }
    if (count === 0) continue
    const level = sum / count
    for (const [k, d] of cells) {
      const t = Math.min(1, Math.max(0, (d - site.radius * 0.8) / (reach - site.radius * 0.8)))
      const hold = 1 - t * t * (3 - 2 * t)
      terrain.height[k] += (level - terrain.height[k]) * hold
    }
  }
}
