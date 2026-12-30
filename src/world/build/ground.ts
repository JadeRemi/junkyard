import type { Terrain } from '../gen/types'
import type { MeshArrays } from './boxes'
import { shoreAt } from './water'

/** Terrain samples along a tile's side at its finest. */
export const TILE_CELLS = 64
/** Sample strides of the levels of detail, finest first. */
export const TILE_STRIDES = [2, 4, 8, 16]

/** How far the land is carried on beyond the edge of the map, metres, and how far inside the edge the car is stopped. */
export const BEYOND = { reach: 6000, wall: 5 }

/**
 * The land past the edge of the map. The terrain ends at a line; this carries it on from that line,
 * at the height it has there, far enough to be lost in the haze — so the edge is never a cut with
 * nothing beyond it. One strip right round, a point at every eighth sample of the edge.
 */
export function buildBeyond(terrain: Terrain): MeshArrays {
  const n = terrain.resolution
  const half = terrain.size / 2
  const cell = terrain.size / (n - 1)
  const step = 8
  const rim: Array<[number, number]> = []
  for (let i = 0; i < n - 1; i += step) rim.push([i, 0])
  for (let j = 0; j < n - 1; j += step) rim.push([n - 1, j])
  for (let i = n - 1; i > 0; i -= step) rim.push([i, n - 1])
  for (let j = n - 1; j > 0; j -= step) rim.push([0, j])
  const count = rim.length * 2
  const positions = new Float32Array(count * 3)
  const normals = new Float32Array(count * 3)
  const uvs = new Float32Array(count * 2)
  const colors = new Float32Array(count * 3)
  const out = (half + BEYOND.reach) / half
  rim.forEach(([i, j], k) => {
    const x = i * cell - half
    const z = j * cell - half
    const h = terrain.height[j * n + i]
    // A little under the edge itself, so the two never fight for the same pixels.
    positions.set([x, h - 0.05, z, x * out, h - 0.05, z * out], k * 6)
    normals.set([0, 1, 0, 0, 1, 0], k * 6)
    uvs.set([x, z, x * out, z * out], k * 4)
  })
  const indices: number[] = []
  for (let k = 0; k < rim.length; k++) {
    const a = k * 2
    const b = ((k + 1) % rim.length) * 2
    indices.push(a, a + 1, b, b, a + 1, b + 1)
  }
  return { positions, normals, uvs, indices: new Uint32Array(indices), colors, shores: new Float32Array(count) }
}

/** How many tiles there are along each side of the ground. */
export function tilesAcross(terrain: Terrain): number {
  return Math.ceil((terrain.resolution - 1) / TILE_CELLS)
}

/**
 * One square of the ground at one level of detail. UVs are world metres and normals come from the
 * full-detail heights, so neighbouring tiles — at any level — shade alike across their shared edge.
 * A coarse level takes the lowest height it stands for, so from far off the ground never rises
 * through a road that was cut into it. Round the edge hangs a skirt that hides the gap to a
 * neighbour drawn at another level.
 */
export function buildGroundTile(terrain: Terrain, tileX: number, tileZ: number, stride: number): MeshArrays {
  const res = terrain.resolution
  const cell = terrain.size / (res - 1)
  const i0 = tileX * TILE_CELLS
  const j0 = tileZ * TILE_CELLS
  const i1 = Math.min(res - 1, i0 + TILE_CELLS)
  const j1 = Math.min(res - 1, j0 + TILE_CELLS)
  const columns: number[] = []
  const rows: number[] = []
  for (let i = i0; i < i1; i += stride) columns.push(i)
  columns.push(i1)
  for (let j = j0; j < j1; j += stride) rows.push(j)
  rows.push(j1)
  const nx = columns.length
  const nz = rows.length
  const at = (i: number, j: number): number => terrain.height[Math.min(res - 1, Math.max(0, j)) * res + Math.min(res - 1, Math.max(0, i))]
  const reach = stride >= 4 ? stride / 2 : 0
  const heightAt = (i: number, j: number): number => {
    if (reach === 0) return at(i, j)
    let lowest = Infinity
    for (let dj = -reach; dj <= reach; dj += 1) for (let di = -reach; di <= reach; di += 1) lowest = Math.min(lowest, at(i + di, j + dj))
    return lowest
  }

  const ring = 2 * (nx + nz) - 4
  const count = nx * nz + ring
  const positions = new Float32Array(count * 3)
  const normals = new Float32Array(count * 3)
  const uvs = new Float32Array(count * 2)
  // How built-up each point is, for the material: the city's ground is not the desert's.
  const colors = new Float32Array(count * 3)
  const shores = new Float32Array(count)
  const put = (k: number, i: number, j: number, drop: number): void => {
    const x = i * cell - terrain.size / 2
    const z = j * cell - terrain.size / 2
    positions[k * 3] = x
    positions[k * 3 + 1] = heightAt(i, j) - drop
    positions[k * 3 + 2] = z
    const sx = (at(i + 1, j) - at(i - 1, j)) / (2 * cell)
    const sz = (at(i, j + 1) - at(i, j - 1)) / (2 * cell)
    const len = Math.hypot(sx, 1, sz)
    normals[k * 3] = -sx / len
    normals[k * 3 + 1] = 1 / len
    normals[k * 3 + 2] = -sz / len
    uvs[k * 2] = x
    uvs[k * 2 + 1] = z
    const here = Math.min(res - 1, Math.max(0, j)) * res + Math.min(res - 1, Math.max(0, i))
    colors[k * 3] = terrain.city[here]
    colors[k * 3 + 1] = terrain.rock[here]
    // Where the ground lies under solid rock, by how much: the rock comes up through it, and the two must look one.
    colors[k * 3 + 2] = terrain.crag ? Math.min(1, terrain.crag[here] / 1.2) : 0
    shores[k] = shoreAt(terrain, here)
  }
  for (let b = 0; b < nz; b++) for (let a = 0; a < nx; a++) put(b * nx + a, columns[a], rows[b], 0)

  const indices: number[] = []
  for (let b = 0; b < nz - 1; b++) {
    for (let a = 0; a < nx - 1; a++) {
      const k = b * nx + a
      indices.push(k, k + nx, k + 1, k + 1, k + nx, k + nx + 1)
    }
  }
  // The skirt: the rim walked once round, each rim point with a twin hanging below it.
  const rim: number[] = []
  for (let a = 0; a < nx; a++) rim.push(a)
  for (let b = 1; b < nz; b++) rim.push(b * nx + nx - 1)
  for (let a = nx - 2; a >= 0; a--) rim.push((nz - 1) * nx + a)
  for (let b = nz - 2; b >= 1; b--) rim.push(b * nx)
  const drop = stride * cell * 0.35 + 2
  rim.forEach((top, r) => {
    const a = top % nx
    const b = Math.floor(top / nx)
    put(nx * nz + r, columns[a], rows[b], drop)
  })
  for (let r = 0; r < rim.length; r++) {
    const next = (r + 1) % rim.length
    const t0 = rim[r]
    const t1 = rim[next]
    const s0 = nx * nz + r
    const s1 = nx * nz + next
    indices.push(t0, t1, s0, t1, s1, s0)
  }
  return { positions, normals, uvs, indices: new Uint32Array(indices), colors, shores }
}
