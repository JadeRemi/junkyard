/**
 * Marching cubes isosurface extraction over a scalar density grid.
 *
 * Conventions:
 *  - density > iso is solid; the emitted surface faces the empty side.
 *  - The grid is a flat Float32Array of sx*sy*sz samples, x fastest,
 *    then y, then z: idx = (z*sy + y)*sx + x.
 *  - A 1-sample apron is expected on every side: cells are meshed for
 *    corner coordinates in [1, s-3] so that central-difference
 *    gradients (used for smooth normals) never read out of bounds.
 *    Two chunks sharing a boundary sample plane therefore emit
 *    bitwise-identical border vertices and normals — no cracks.
 *
 * Vertices are shared through per-edge indices (each lattice edge is
 * keyed by its lower corner + axis), which cuts vertex count ~5x vs
 * naive emission and gives the welded topology needed for smooth
 * shading.
 *
 * Reference: Lorensen & Cline 1987; tables via Paul Bourke; apron
 * technique per GPU Gems 3 ch. 1 (Geiss 2007).
 */

import { EDGE_TABLE, TRI_TABLE } from './tables'

export interface MarchResult {
  positions: Float32Array
  normals: Float32Array
  indices: Uint32Array
  vertexCount: number
  indexCount: number
}

export interface MarchOptions {
  iso?: number
  /** World-space position of sample (0,0,0) — including the apron. */
  originX?: number
  originY?: number
  originZ?: number
  /** World-space distance between adjacent samples. */
  scale?: number
  /** One byte a column of cells, `sx * sz` of them: where it is 0 nothing is made. Not given, every cell is made. */
  cover?: Uint8Array
}

// Edge -> (lower-corner offset, axis). Axis: 0 = +x, 1 = +y, 2 = +z.
// Corner numbering follows Bourke: 0..3 on the z slice, 4..7 on z+1,
// with y being Bourke's vertical within a slice.
const EDGE_CORNER = new Int8Array([
  // dx, dy, dz, axis
  0, 0, 0, 0, // e0: 0-1 along x
  1, 0, 0, 1, // e1: 1-2 along y
  0, 1, 0, 0, // e2: 3-2 along x (lower corner 3)
  0, 0, 0, 1, // e3: 0-3 along y
  0, 0, 1, 0, // e4: 4-5 along x
  1, 0, 1, 1, // e5: 5-6 along y
  0, 1, 1, 0, // e6: 7-6 along x
  0, 0, 1, 1, // e7: 4-7 along y
  0, 0, 0, 2, // e8: 0-4 along z
  1, 0, 0, 2, // e9: 1-5 along z
  1, 1, 0, 2, // e10: 2-6 along z
  0, 1, 0, 2, // e11: 3-7 along z
])

/** Growable typed-array builders reused across calls via instance. */
class F32Builder {
  data: Float32Array
  length = 0
  constructor(capacity: number) {
    this.data = new Float32Array(capacity)
  }
  reset(): void {
    this.length = 0
  }
  push3(a: number, b: number, c: number): void {
    if (this.length + 3 > this.data.length) {
      const next = new Float32Array(this.data.length * 2)
      next.set(this.data)
      this.data = next
    }
    this.data[this.length++] = a
    this.data[this.length++] = b
    this.data[this.length++] = c
  }
}

class U32Builder {
  data: Uint32Array
  length = 0
  constructor(capacity: number) {
    this.data = new Uint32Array(capacity)
  }
  reset(): void {
    this.length = 0
  }
  push(v: number): void {
    if (this.length + 1 > this.data.length) {
      const next = new Uint32Array(this.data.length * 2)
      next.set(this.data)
      this.data = next
    }
    this.data[this.length++] = v
  }
}

/**
 * Reusable mesher. Create one per worker and call march() repeatedly;
 * internal scratch buffers are recycled between calls.
 */
export class MarchingCubes {
  private positions = new F32Builder(1 << 15)
  private normals = new F32Builder(1 << 15)
  private indices = new U32Builder(1 << 15)
  private edgeIndex = new Int32Array(0)

  march(density: Float32Array, sx: number, sy: number, sz: number, opts: MarchOptions = {}): MarchResult {
    const iso = opts.iso ?? 0
    const originX = opts.originX ?? 0
    const originY = opts.originY ?? 0
    const originZ = opts.originZ ?? 0
    const scale = opts.scale ?? 1
    const cover = opts.cover

    if (density.length !== sx * sy * sz) {
      throw new Error(`density length ${density.length} != ${sx}*${sy}*${sz}`)
    }

    const positions = this.positions
    const normals = this.normals
    const indices = this.indices
    positions.reset()
    normals.reset()
    indices.reset()

    // Edge vertex cache: 3 axes per sample.
    const edgeCount = sx * sy * sz * 3
    if (this.edgeIndex.length < edgeCount) {
      this.edgeIndex = new Int32Array(edgeCount)
    }
    const edgeIndex = this.edgeIndex
    edgeIndex.fill(-1, 0, edgeCount)

    const rowStride = sx
    const sliceStride = sx * sy

    // Emit (or fetch cached) vertex on the edge starting at corner
    // (cx,cy,cz) along `axis`. Returns the vertex index.
    const vertexOnEdge = (cx: number, cy: number, cz: number, axis: number): number => {
      const cIdx = (cz * sy + cy) * sx + cx
      const key = cIdx * 3 + axis
      const cached = edgeIndex[key]
      if (cached >= 0) return cached

      const stepX = axis === 0 ? 1 : 0
      const stepY = axis === 1 ? 1 : 0
      const stepZ = axis === 2 ? 1 : 0
      const nIdx = ((cz + stepZ) * sy + (cy + stepY)) * sx + (cx + stepX)

      const d0 = density[cIdx]
      const d1 = density[nIdx]
      let t = (iso - d0) / (d1 - d0)
      if (!Number.isFinite(t)) t = 0.5
      else if (t < 0) t = 0
      else if (t > 1) t = 1

      const px = originX + (cx + stepX * t) * scale
      const py = originY + (cy + stepY * t) * scale
      const pz = originZ + (cz + stepZ * t) * scale

      // Gradient via central differences at both corners, interpolated.
      const gx0 = density[cIdx + 1] - density[cIdx - 1]
      const gy0 = density[cIdx + rowStride] - density[cIdx - rowStride]
      const gz0 = density[cIdx + sliceStride] - density[cIdx - sliceStride]
      const gx1 = density[nIdx + 1] - density[nIdx - 1]
      const gy1 = density[nIdx + rowStride] - density[nIdx - rowStride]
      const gz1 = density[nIdx + sliceStride] - density[nIdx - sliceStride]
      let nx = gx0 + (gx1 - gx0) * t
      let ny = gy0 + (gy1 - gy0) * t
      let nz = gz0 + (gz1 - gz0) * t
      // Density increases into the solid; outward normal is -gradient.
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz)
      if (len > 1e-12) {
        nx /= -len
        ny /= -len
        nz /= -len
      } else {
        nx = 0
        ny = 1
        nz = 0
      }

      const idx = positions.length / 3
      positions.push3(px, py, pz)
      normals.push3(nx, ny, nz)
      edgeIndex[key] = idx
      return idx
    }

    // Cells whose 8 corners stay within the apron-guarded interior.
    const xEnd = sx - 2
    const yEnd = sy - 2
    const zEnd = sz - 2

    for (let z = 1; z < zEnd; z++) {
      for (let y = 1; y < yEnd; y++) {
        let base = (z * sy + y) * sx + 1
        for (let x = 1; x < xEnd; x++, base++) {
          if (cover && cover[z * sx + x] === 0) continue
          // Bourke corner order.
          const c0 = density[base]
          const c1 = density[base + 1]
          const c2 = density[base + 1 + rowStride]
          const c3 = density[base + rowStride]
          const c4 = density[base + sliceStride]
          const c5 = density[base + 1 + sliceStride]
          const c6 = density[base + 1 + rowStride + sliceStride]
          const c7 = density[base + rowStride + sliceStride]

          let cubeIndex = 0
          if (c0 < iso) cubeIndex |= 1
          if (c1 < iso) cubeIndex |= 2
          if (c2 < iso) cubeIndex |= 4
          if (c3 < iso) cubeIndex |= 8
          if (c4 < iso) cubeIndex |= 16
          if (c5 < iso) cubeIndex |= 32
          if (c6 < iso) cubeIndex |= 64
          if (c7 < iso) cubeIndex |= 128

          if (EDGE_TABLE[cubeIndex] === 0) continue

          const rowBase = cubeIndex * 16
          for (let t = 0; t < 16 && TRI_TABLE[rowBase + t] !== -1; t += 3) {
            const e0 = TRI_TABLE[rowBase + t]
            const e1 = TRI_TABLE[rowBase + t + 1]
            const e2 = TRI_TABLE[rowBase + t + 2]

            const i0 = vertexOnEdge(
              x + EDGE_CORNER[e0 * 4],
              y + EDGE_CORNER[e0 * 4 + 1],
              z + EDGE_CORNER[e0 * 4 + 2],
              EDGE_CORNER[e0 * 4 + 3],
            )
            const i1 = vertexOnEdge(
              x + EDGE_CORNER[e1 * 4],
              y + EDGE_CORNER[e1 * 4 + 1],
              z + EDGE_CORNER[e1 * 4 + 2],
              EDGE_CORNER[e1 * 4 + 3],
            )
            const i2 = vertexOnEdge(
              x + EDGE_CORNER[e2 * 4],
              y + EDGE_CORNER[e2 * 4 + 1],
              z + EDGE_CORNER[e2 * 4 + 2],
              EDGE_CORNER[e2 * 4 + 3],
            )

            if (i0 !== i1 && i1 !== i2 && i0 !== i2) {
              indices.push(i0)
              indices.push(i1)
              indices.push(i2)
            }
          }
        }
      }
    }

    return {
      positions: positions.data,
      normals: normals.data,
      indices: indices.data,
      vertexCount: positions.length / 3,
      indexCount: indices.length,
    }
  }
}
