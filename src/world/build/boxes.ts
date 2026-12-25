/** Plain mesh data, safe to build in a worker and hand over without copying. */
export interface MeshArrays {
  positions: Float32Array
  normals: Float32Array
  uvs: Float32Array
  indices: Uint32Array
  /** Per-vertex data some materials read; what the three numbers mean is up to the mesh. */
  colors?: Float32Array
}

/** Several meshes' data as one mesh. Per-vertex extras are kept only if every part has them. */
export function joinArrays(parts: MeshArrays[]): MeshArrays {
  const vertices = parts.reduce((n, p) => n + p.positions.length / 3, 0)
  const joined: MeshArrays = {
    positions: new Float32Array(vertices * 3),
    normals: new Float32Array(vertices * 3),
    uvs: new Float32Array(vertices * 2),
    indices: new Uint32Array(parts.reduce((n, p) => n + p.indices.length, 0)),
  }
  let v = 0
  let k = 0
  for (const p of parts) {
    joined.positions.set(p.positions, v * 3)
    joined.normals.set(p.normals, v * 3)
    joined.uvs.set(p.uvs, v * 2)
    for (let i = 0; i < p.indices.length; i++) joined.indices[k++] = p.indices[i] + v
    v += p.positions.length / 3
  }
  return joined
}

/**
 * Axis-aligned boxes gathered into one mesh. UVs are world metres — along the wall and up it — so a
 * material runs unbroken across neighbouring boxes and its floors and bays land on the same grid
 * everywhere.
 */
export class BoxSoup {
  private readonly positions: number[] = []
  private readonly normals: number[] = []
  private readonly uvs: number[] = []
  private readonly indices: number[] = []

  get empty(): boolean {
    return this.indices.length === 0
  }

  add(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void {
    if (x1 - x0 < 1e-4 || y1 - y0 < 1e-4 || z1 - z0 < 1e-4) return
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], 2, 1)
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], 2, 1)
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], 0, 1)
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], 0, 1)
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], 0, 2)
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], 0, 2)
  }

  /**
   * A box of `size` centred at `centre`, turned by `yaw` about the vertical and leaned by `tilt`
   * about its own long horizontal axis. UVs are the box's own metres, so the material is not skewed.
   */
  addTurned(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, yaw: number, tilt = 0): void {
    const hx = sx / 2
    const hy = sy / 2
    const hz = sz / 2
    const cosY = Math.cos(yaw)
    const sinY = Math.sin(yaw)
    const cosT = Math.cos(tilt)
    const sinT = Math.sin(tilt)
    const place = (x: number, y: number, z: number): number[] => {
      const ty = y * cosT - z * sinT
      const tz = y * sinT + z * cosT
      return [cx + x * cosY + tz * sinY, cy + ty, cz - x * sinY + tz * cosY]
    }
    const turn = (x: number, y: number, z: number): number[] => {
      const ty = y * cosT - z * sinT
      const tz = y * sinT + z * cosT
      return [x * cosY + tz * sinY, ty, -x * sinY + tz * cosY]
    }
    const face = (corners: number[][], normal: number[], uvs: number[][]): void => {
      const base = this.positions.length / 3
      corners.forEach((c, i) => {
        const p = place(c[0], c[1], c[2])
        this.positions.push(p[0], p[1], p[2])
        const n = turn(normal[0], normal[1], normal[2])
        this.normals.push(n[0], n[1], n[2])
        this.uvs.push(uvs[i][0], uvs[i][1])
      })
      this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
    }
    const quad = (w: number, h: number): number[][] => [[0, 0], [w, 0], [w, h], [0, h]]
    face([[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]], [1, 0, 0], quad(sz, sy))
    face([[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]], [-1, 0, 0], quad(sz, sy))
    face([[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]], [0, 0, 1], quad(sx, sy))
    face([[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]], [0, 0, -1], quad(sx, sy))
    face([[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]], [0, 1, 0], quad(sx, sz))
    face([[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]], [0, -1, 0], quad(sx, sz))
  }

  /** Appends another soup's boxes to this one, moved by an offset. */
  take(other: BoxSoup, dx = 0, dy = 0, dz = 0): void {
    const base = this.positions.length / 3
    for (let i = 0; i < other.positions.length; i += 3) this.positions.push(other.positions[i] + dx, other.positions[i + 1] + dy, other.positions[i + 2] + dz)
    for (const v of other.normals) this.normals.push(v)
    for (const v of other.uvs) this.uvs.push(v)
    for (const i of other.indices) this.indices.push(base + i)
  }

  /** Appends another soup's boxes turned by `yaw` about the vertical through its own origin, then moved. */
  takeTurned(other: BoxSoup, yaw: number, dx: number, dy: number, dz: number): void {
    const base = this.positions.length / 3
    const c = Math.cos(yaw)
    const s = Math.sin(yaw)
    for (let i = 0; i < other.positions.length; i += 3) {
      const x = other.positions[i]
      const z = other.positions[i + 2]
      this.positions.push(dx + x * c + z * s, other.positions[i + 1] + dy, dz - x * s + z * c)
    }
    for (let i = 0; i < other.normals.length; i += 3) {
      const x = other.normals[i]
      const z = other.normals[i + 2]
      this.normals.push(x * c + z * s, other.normals[i + 1], -x * s + z * c)
    }
    for (const v of other.uvs) this.uvs.push(v)
    for (const i of other.indices) this.indices.push(base + i)
  }

  arrays(): MeshArrays {
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      uvs: new Float32Array(this.uvs),
      indices: new Uint32Array(this.indices),
    }
  }

  private quad(a: number[], b: number[], c: number[], d: number[], normal: number[], uAxis: number, vAxis: number): void {
    const base = this.positions.length / 3
    for (const p of [a, b, c, d]) {
      this.positions.push(p[0], p[1], p[2])
      this.normals.push(normal[0], normal[1], normal[2])
      this.uvs.push(p[uAxis], p[vAxis])
    }
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
}
