import { BOX } from '../gen/containers'

/** What a face of a container is, for its material. */
export const PART = { side: 0, end: 1, roof: 2, frame: 3, door: 4, fitting: 5, dark: 6, inside: 7, floor: 8 }

export interface ContainerArrays {
  positions: Float32Array
  normals: Float32Array
  /** Metres along the face and up it: the corrugation and the paint are laid out in these. */
  uvs: Float32Array
  parts: Float32Array
  indices: Uint32Array
}

type V = [number, number, number]

class Shape {
  readonly positions: number[] = []
  readonly normals: number[] = []
  readonly uvs: number[] = []
  readonly parts: number[] = []
  readonly indices: number[] = []

  /** A flat face: `at` its bottom-left corner seen from outside, `u` and `v` its sides. Its UV begins at `uv0`. */
  quad(at: V, u: V, v: V, part: number, uv0: [number, number] = [0, 0]): void {
    const base = this.positions.length / 3
    const lu = Math.hypot(...u)
    const lv = Math.hypot(...v)
    const n: V = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    const ln = Math.hypot(...n) || 1
    for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      this.positions.push(at[0] + u[0] * a + v[0] * b, at[1] + u[1] * a + v[1] * b, at[2] + u[2] * a + v[2] * b)
      this.normals.push(n[0] / ln, n[1] / ln, n[2] / ln)
      this.uvs.push(uv0[0] + lu * a, uv0[1] + lv * b)
      this.parts.push(part)
    }
    this.indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2)
  }

  /** A box by its middle and size, every face the same part, turned about the vertical through `pivot` by `turn`. */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, part: number, turn = 0, pivot: [number, number] = [0, 0]): void {
    const from = this.positions.length
    const x0 = cx - sx / 2
    const y0 = cy - sy / 2
    const z0 = cz - sz / 2
    this.quad([x0, y0, z0 + sz], [sx, 0, 0], [0, sy, 0], part)
    this.quad([x0 + sx, y0, z0], [-sx, 0, 0], [0, sy, 0], part)
    this.quad([x0 + sx, y0, z0 + sz], [0, 0, -sz], [0, sy, 0], part)
    this.quad([x0, y0, z0], [0, 0, sz], [0, sy, 0], part)
    this.quad([x0, y0 + sy, z0 + sz], [sx, 0, 0], [0, 0, -sz], part)
    this.quad([x0, y0, z0], [sx, 0, 0], [0, 0, sz], part)
    if (turn === 0) return
    const cos = Math.cos(turn)
    const sin = Math.sin(turn)
    for (let k = from; k < this.positions.length; k += 3) {
      const dx = this.positions[k] - pivot[0]
      const dz = this.positions[k + 2] - pivot[1]
      this.positions[k] = pivot[0] + dx * cos + dz * sin
      this.positions[k + 2] = pivot[1] - dx * sin + dz * cos
      const nx = this.normals[k]
      const nz = this.normals[k + 2]
      this.normals[k] = nx * cos + nz * sin
      this.normals[k + 2] = -nx * sin + nz * cos
    }
  }

  arrays(): ContainerArrays {
    return { positions: new Float32Array(this.positions), normals: new Float32Array(this.normals), uvs: new Float32Array(this.uvs), parts: new Float32Array(this.parts), indices: new Uint32Array(this.indices) }
  }
}

/**
 * One container. Its length runs along x with the doors at +x; it stands on y = −height/2. The walls
 * and roof are flat sheets set a little inside the frame — their corrugation is drawn by the
 * material — and everything else is there as steel: the four corner posts, the rails along the top
 * and the bottom, the eight corner castings standing just proud, the doors with their locking bars,
 * keepers, handles and hinges, and on a short box the fork pockets in the bottom rails.
 * Open, the doors are swung back and there is an inside: the same walls from within, and a board floor.
 */
export function containerMesh(long: 0 | 1, high: 0 | 1, open: boolean): ContainerArrays {
  const s = new Shape()
  const L = BOX.long[long]
  const W = BOX.wide
  const H = BOX.high[high]
  const hl = L / 2
  const hw = W / 2
  const hh = H / 2
  const post = 0.16
  const inset = 0.022

  // Walls and roof. UVs run from the blind end along the box, and from the bottom rail up.
  s.quad([-hl + post, -hh + 0.16, hw - inset], [L - post * 2, 0, 0], [0, H - 0.28, 0], PART.side, [post, 0.16])
  s.quad([hl - post, -hh + 0.16, -hw + inset], [-(L - post * 2), 0, 0], [0, H - 0.28, 0], PART.side, [post, 0.16])
  s.quad([-hl + inset, -hh + 0.16, -hw + post], [0, 0, W - post * 2], [0, H - 0.28, 0], PART.end, [post, 0.16])
  s.quad([-hl + 0.1, hh - 0.03, hw - 0.08], [L - 0.2, 0, 0], [0, 0, -(W - 0.16)], PART.roof)
  s.quad([-hl + 0.1, -hh + 0.13, -hw + 0.08], [L - 0.2, 0, 0], [0, 0, W - 0.16], PART.dark)

  // The frame.
  for (const ex of [-1, 1]) {
    for (const ez of [-1, 1]) {
      s.box(ex * (hl - post / 2), 0, ez * (hw - post / 2), post, H - 0.2, post, PART.frame)
      for (const ey of [-1, 1]) s.box(ex * (hl - 0.089 + 0.008), ey * (hh - 0.059), ez * (hw - 0.081 + 0.008), 0.178, 0.118, 0.162, PART.frame)
    }
  }
  for (const ez of [-1, 1]) {
    s.box(0, hh - 0.06, ez * (hw - 0.03), L - 0.36, 0.1, 0.06, PART.frame)
    s.box(0, -hh + 0.08, ez * (hw - 0.05), L - 0.36, 0.16, 0.1, PART.frame)
    if (long === 0) for (const fx of [-1.03, 1.03]) s.quad(ez > 0 ? [fx - 0.18, -hh + 0.025, hw + 0.002] : [fx + 0.18, -hh + 0.025, -hw - 0.002], [ez > 0 ? 0.36 : -0.36, 0, 0], [0, 0.115, 0], PART.dark)
  }
  for (const ex of [-1, 1]) {
    s.box(ex * (hl - 0.05), hh - 0.07, 0, 0.1, 0.12, W - 0.33, PART.frame)
    s.box(ex * (hl - 0.06), -hh + 0.08, 0, 0.12, 0.16, W - 0.33, PART.frame)
  }

  const leaf = W / 2 - post - 0.012
  const tall = H - 0.3
  if (!open) {
    // The doors: two leaves, each with two locking bars from sill to header, their keepers, a handle on each bar and four hinges.
    for (const ez of [-1, 1]) {
      const mid = ez * (0.006 + leaf / 2)
      s.quad([hl - 0.035, -hh + 0.16, mid + leaf / 2], [0, 0, -leaf], [0, tall, 0], PART.door, [mid - leaf / 2 + hw, 0.16])
      for (const bar of [0.22, 0.7]) {
        const bz = ez * (0.006 + leaf * bar)
        s.box(hl - 0.005, 0, bz, 0.04, tall + 0.1, 0.04, PART.fitting)
        for (const ey of [-1, 1]) s.box(hl + 0.002, ey * (tall / 2 + 0.02), bz, 0.06, 0.09, 0.1, PART.fitting)
        s.box(hl + 0.02, -hh + 1.15 + bar * 0.2, bz + ez * 0.16, 0.03, 0.05, 0.36, PART.fitting)
        s.box(hl + 0.015, -hh + 1.15 + bar * 0.2, bz + ez * 0.3, 0.05, 0.12, 0.05, PART.fitting)
      }
      for (let k = 0; k < 4; k++) s.box(hl - 0.01, -hh + 0.4 + (k * (tall - 0.5)) / 3, ez * (hw - post + 0.02), 0.05, 0.16, 0.12, PART.frame)
    }
  } else {
    // Swung right back, each leaf a little short of lying on the side wall, and the inside there to be seen.
    for (const ez of [-1, 1]) {
      const pivot: [number, number] = [hl - 0.02, ez * (hw - 0.04)]
      s.box(hl - 0.02 + leaf / 2, 0, ez * (hw - 0.04), leaf, tall, 0.05, PART.door, -ez * (Math.PI * 0.5 + 0.62 + (ez > 0 ? 0.2 : 0)), pivot)
    }
    s.quad([hl, -hh + 0.16, hw - 0.07], [-(L - post), 0, 0], [0, H - 0.28, 0], PART.inside)
    s.quad([-hl + post, -hh + 0.16, -hw + 0.07], [L - post, 0, 0], [0, H - 0.28, 0], PART.inside)
    s.quad([-hl + 0.07, -hh + 0.16, hw - post], [0, 0, -(W - post * 2)], [0, H - 0.28, 0], PART.inside)
    s.quad([-hl + 0.1, hh - 0.08, -hw + 0.08], [L - 0.1, 0, 0], [0, 0, W - 0.16], PART.inside)
    s.quad([-hl + 0.1, -hh + 0.17, hw - 0.08], [L - 0.1, 0, 0], [0, 0, -(W - 0.16)], PART.floor)
  }
  return s.arrays()
}

/** The same box from far off: its six faces and nothing else. */
export function containerBlock(long: 0 | 1, high: 0 | 1): ContainerArrays {
  const s = new Shape()
  const L = BOX.long[long]
  const W = BOX.wide
  const H = BOX.high[high]
  s.quad([-L / 2, -H / 2, W / 2], [L, 0, 0], [0, H, 0], PART.side)
  s.quad([L / 2, -H / 2, -W / 2], [-L, 0, 0], [0, H, 0], PART.side)
  s.quad([-L / 2, -H / 2, -W / 2], [0, 0, W], [0, H, 0], PART.end)
  s.quad([L / 2, -H / 2, W / 2], [0, 0, -W], [0, H, 0], PART.door)
  s.quad([-L / 2, H / 2, W / 2], [L, 0, 0], [0, 0, -W], PART.roof)
  s.quad([-L / 2, -H / 2, -W / 2], [L, 0, 0], [0, 0, W], PART.dark)
  return s.arrays()
}

/** What stops a car: one box for a shut container; for an open one its floor, walls, roof and blind end. Local middle and size each. */
export function containerSolids(long: 0 | 1, high: 0 | 1, open: boolean): Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }> {
  const L = BOX.long[long]
  const W = BOX.wide
  const H = BOX.high[high]
  if (!open) return [{ x: 0, y: 0, z: 0, sx: L, sy: H, sz: W }]
  return [
    { x: 0, y: -H / 2 + 0.085, z: 0, sx: L, sy: 0.17, sz: W },
    { x: 0, y: H / 2 - 0.05, z: 0, sx: L, sy: 0.1, sz: W },
    { x: 0, y: 0, z: W / 2 - 0.04, sx: L, sy: H, sz: 0.08 },
    { x: 0, y: 0, z: -W / 2 + 0.04, sx: L, sy: H, sz: 0.08 },
    { x: -L / 2 + 0.04, y: 0, z: 0, sx: 0.08, sy: H, sz: W },
  ]
}
