/** Plain mesh data, safe to build in a worker and hand over without copying. */
export interface MeshArrays {
  positions: Float32Array
  normals: Float32Array
  uvs: Float32Array
  indices: Uint32Array
  /** Per-vertex data some materials read; what the three numbers mean is up to the mesh. */
  colors?: Float32Array
  /** For the ground: how wet each point is, from the water beside or over it. */
  shores?: Float32Array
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
  const coloured = parts.length > 0 && parts.every((p) => p.colors !== undefined)
  if (coloured) joined.colors = new Float32Array(vertices * 3)
  let v = 0
  let k = 0
  for (const p of parts) {
    if (coloured) joined.colors!.set(p.colors!, v * 3)
    joined.positions.set(p.positions, v * 3)
    joined.normals.set(p.normals, v * 3)
    joined.uvs.set(p.uvs, v * 2)
    for (let i = 0; i < p.indices.length; i++) joined.indices[k++] = p.indices[i] + v
    v += p.positions.length / 3
  }
  return joined
}

/** Numbers gathered in a block that doubles when full: no list of boxed numbers, nothing to clear up after. */
export class Run<T extends Float32Array | Uint32Array> {
  length = 0

  constructor(private data: T) {}

  push(...values: number[]): void {
    const need = this.length + values.length
    if (need > this.data.length) {
      const grown = new (this.data.constructor as new (n: number) => T)(Math.max(need, this.data.length * 2))
      grown.set(this.data.subarray(0, this.length))
      this.data = grown
    }
    for (let i = 0; i < values.length; i++) this.data[this.length + i] = values[i]
    this.length = need
  }

  /** Three at once, without the list a call of any length makes. */
  three(a: number, b: number, c: number): void {
    if (this.length + 3 > this.data.length) this.push(a, b, c)
    else {
      this.data[this.length] = a
      this.data[this.length + 1] = b
      this.data[this.length + 2] = c
      this.length += 3
    }
  }

  at(i: number): number {
    return this.data[i]
  }

  copy(): T {
    return this.data.slice(0, this.length) as T
  }
}

/**
 * Axis-aligned boxes gathered into one mesh. UVs are world metres — along the wall and up it — so a
 * material runs unbroken across neighbouring boxes and its floors and bays land on the same grid
 * everywhere.
 */
export class BoxSoup {
  private readonly positions = new Run(new Float32Array(72))
  private readonly normals = new Run(new Float32Array(72))
  private readonly uvs = new Run(new Float32Array(48))
  private readonly indices = new Run(new Uint32Array(36))

  get empty(): boolean {
    return this.indices.length === 0
  }

  /**
   * When set, every box added that stands on the ground and is big enough to stop a car is also written here,
   * six numbers each (x0, y0, z0, x1, y1, z1): what is drawn there can then be made solid.
   */
  grounded: number[] | null = null

  add(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void {
    if (x1 - x0 < 1e-4 || y1 - y0 < 1e-4 || z1 - z0 < 1e-4) return
    if (this.grounded && y0 < 0.45 && y1 - y0 >= 1.1 && x1 - x0 >= 0.28 && z1 - z0 >= 0.28) this.grounded.push(x0, y0, z0, x1, y1, z1)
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
        this.positions.three(p[0], p[1], p[2])
        const n = turn(normal[0], normal[1], normal[2])
        this.normals.three(n[0], n[1], n[2])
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

  /**
   * A drum, a tank, a pipe, a silo: a round thing of `size` centred at `centre`, its axis along the
   * named side of the box it would fill, turned and leaned as a box would be. Sixteen flat sides,
   * shaded round; its ends closed. UVs run round it and along it in metres.
   */
  addRound(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, yaw: number, tilt: number, axis: 'x' | 'y' | 'z', sides = 16): void {
    const cosY = Math.cos(yaw)
    const sinY = Math.sin(yaw)
    const cosT = Math.cos(tilt)
    const sinT = Math.sin(tilt)
    const turn = (x: number, y: number, z: number): number[] => {
      const ty = y * cosT - z * sinT
      const tz = y * sinT + z * cosT
      return [x * cosY + tz * sinY, ty, -x * sinY + tz * cosY]
    }
    // In the thing's own frame: `along` is its axis, `a` and `b` the two directions across it.
    const size = { x: sx, y: sy, z: sz }
    const [a, b]: Array<'x' | 'y' | 'z'> = axis === 'x' ? ['y', 'z'] : axis === 'y' ? ['z', 'x'] : ['x', 'y']
    const half = size[axis] / 2
    const point = (ring: number, end: number, scale = 1): { p: number[]; n: number[] } => {
      const angle = (ring / sides) * Math.PI * 2
      const local = { x: 0, y: 0, z: 0 }
      local[axis] = end * half
      local[a] = (Math.cos(angle) * size[a] * scale) / 2
      local[b] = (Math.sin(angle) * size[b] * scale) / 2
      const normal = { x: 0, y: 0, z: 0 }
      normal[a] = Math.cos(angle)
      normal[b] = Math.sin(angle)
      const t = turn(local.x, local.y, local.z)
      return { p: [cx + t[0], cy + t[1], cz + t[2]], n: turn(normal.x, normal.y, normal.z) }
    }
    const girth = Math.PI * (size[a] + size[b]) * 0.5
    const side = this.positions.length / 3
    for (let r = 0; r <= sides; r++) {
      for (const end of [-1, 1]) {
        const { p, n } = point(r, end)
        this.positions.push(p[0], p[1], p[2])
        this.normals.push(n[0], n[1], n[2])
        this.uvs.push((r / sides) * girth, (end + 1) * half)
      }
    }
    for (let r = 0; r < sides; r++) {
      const k = side + r * 2
      this.indices.push(k, k + 2, k + 1, k + 1, k + 2, k + 3)
    }
    for (const end of [-1, 1]) {
      const centre = this.positions.length / 3
      const axisNormal = { x: 0, y: 0, z: 0 }
      axisNormal[axis] = end
      const n = turn(axisNormal.x, axisNormal.y, axisNormal.z)
      const middle = { x: 0, y: 0, z: 0 }
      middle[axis] = end * half
      const m = turn(middle.x, middle.y, middle.z)
      this.positions.push(cx + m[0], cy + m[1], cz + m[2])
      this.normals.push(n[0], n[1], n[2])
      this.uvs.push(0, 0)
      for (let r = 0; r <= sides; r++) {
        const { p } = point(r, end)
        const angle = (r / sides) * Math.PI * 2
        this.positions.push(p[0], p[1], p[2])
        this.normals.push(n[0], n[1], n[2])
        this.uvs.push((Math.cos(angle) * size[a]) / 2, (Math.sin(angle) * size[b]) / 2)
      }
      for (let r = 0; r < sides; r++) {
        if (end > 0) this.indices.push(centre, centre + 1 + r, centre + 2 + r)
        else this.indices.push(centre, centre + 2 + r, centre + 1 + r)
      }
    }
  }

  /** Appends another soup's boxes to this one, moved by an offset. */
  take(other: BoxSoup, dx = 0, dy = 0, dz = 0): void {
    const base = this.positions.length / 3
    for (let i = 0; i < other.positions.length; i += 3) this.positions.push(other.positions.at(i) + dx, other.positions.at(i + 1) + dy, other.positions.at(i + 2) + dz)
    for (let i = 0; i < other.normals.length; i++) this.normals.push(other.normals.at(i))
    for (let i = 0; i < other.uvs.length; i++) this.uvs.push(other.uvs.at(i))
    for (let i = 0; i < other.indices.length; i++) this.indices.push(base + other.indices.at(i))
  }

  /** Appends another soup's boxes turned by `yaw` about the vertical through its own origin, then moved. */
  takeTurned(other: BoxSoup, yaw: number, dx: number, dy: number, dz: number): void {
    const base = this.positions.length / 3
    const c = Math.cos(yaw)
    const s = Math.sin(yaw)
    for (let i = 0; i < other.positions.length; i += 3) {
      const x = other.positions.at(i)
      const z = other.positions.at(i + 2)
      this.positions.three(dx + x * c + z * s, other.positions.at(i + 1) + dy, dz - x * s + z * c)
    }
    for (let i = 0; i < other.normals.length; i += 3) {
      const x = other.normals.at(i)
      const z = other.normals.at(i + 2)
      this.normals.three(x * c + z * s, other.normals.at(i + 1), -x * s + z * c)
    }
    for (let i = 0; i < other.uvs.length; i++) this.uvs.push(other.uvs.at(i))
    for (let i = 0; i < other.indices.length; i++) this.indices.push(base + other.indices.at(i))
  }

  arrays(): MeshArrays {
    return {
      positions: this.positions.copy(),
      normals: this.normals.copy(),
      uvs: this.uvs.copy(),
      indices: this.indices.copy(),
    }
  }

  private quad(a: number[], b: number[], c: number[], d: number[], normal: number[], uAxis: number, vAxis: number): void {
    const base = this.positions.length / 3
    for (const p of [a, b, c, d]) {
      this.positions.three(p[0], p[1], p[2])
      this.normals.three(normal[0], normal[1], normal[2])
      this.uvs.push(p[uAxis], p[vAxis])
    }
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
}
