import type { Random } from '../../core/rng'
import { Run, type MeshArrays } from './boxes'

type V = [number, number, number]

/** What grows on buildings: how much of it, and how far up and off it is made at all. */
export const LEAF = {
  /** Above this height on a building, metres, no leaf is made: from the street none could be told from the mat under it. */
  reach: 46,
  /** Most leaves on one building, and in one square of the city; and the side of such a square, metres. */
  perBuilding: 12000,
  perCell: 30000,
  cell: 128,
  /** Leaves to a square metre of what is covered. */
  density: 11,
  /** A leaf's length, metres. */
  size: [0.2, 0.36] as [number, number],
  /** Leaves are drawn only this near the eye, metres: further off one is smaller than a pixel. */
  seen: 240,
}

const unit = (a: V): V => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const between = (rng: Random, a: number, b: number): number => a + (b - a) * rng()
const clamp = (v: number): number => Math.min(1, Math.max(0, v))

/**
 * Leaves and stems as loose triangles, for the material scrub is drawn with. Per vertex: how much
 * light gets to it, what it is (0 wood, otherwise a leaf, the number choosing its green), and how far
 * the wind moves it.
 */
export class LeafSoup {
  private readonly positions = new Run(new Float32Array(1152))
  private readonly normals = new Run(new Float32Array(1152))
  private readonly colors = new Run(new Float32Array(1152))

  get empty(): boolean {
    return this.positions.length === 0
  }

  get triangles(): number {
    return this.positions.length / 9
  }

  private point(p: V, n: V, light: number, kind: number, sway: number): void {
    this.positions.three(p[0], p[1], p[2])
    this.normals.three(n[0], n[1], n[2])
    this.colors.three(light, kind, sway)
  }

  /** One leaf: from its stalk at `root` out along `dir`, widest a little before half way. */
  leaf(root: V, dir: V, across: V, length: number, width: number, n: V, light: number, tint: number, sway: number): void {
    const ex = root[0] + dir[0] * length
    const ey = root[1] + dir[1] * length
    const ez = root[2] + dir[2] * length
    const mx = root[0] + dir[0] * length * 0.42
    const my = root[1] + dir[1] * length * 0.42
    const mz = root[2] + dir[2] * length * 0.42
    const wx = across[0] * width
    const wy = across[1] * width
    const wz = across[2] * width
    this.positions.push(root[0], root[1], root[2], mx + wx, my + wy, mz + wz, ex, ey, ez, root[0], root[1], root[2], ex, ey, ez, mx - wx, my - wy, mz - wz)
    this.normals.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2])
    const low = light * 0.8
    const held = sway * 0.6
    this.colors.push(low, tint, held, light, tint, sway, light, tint, sway, low, tint, held, light, tint, sway, light, tint, sway)
  }

  /** A three-sided stem from `a` to `b`. */
  stem(a: V, b: V, ra: number, rb: number, shade: number, swayA: number, swayB: number): void {
    const axis = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]])
    const side = unit(cross(axis, Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]))
    const other = cross(axis, side)
    const ring = (c: V, r: number): V[] =>
      [0, 1, 2].map((k) => {
        const angle = (k / 3) * Math.PI * 2
        const cs = Math.cos(angle) * r
        const sn = Math.sin(angle) * r
        return [c[0] + side[0] * cs + other[0] * sn, c[1] + side[1] * cs + other[1] * sn, c[2] + side[2] * cs + other[2] * sn] as V
      })
    const lower = ring(a, ra)
    const upper = ring(b, rb)
    for (let k = 0; k < 3; k++) {
      const j = (k + 1) % 3
      const n = unit(cross([lower[j][0] - lower[k][0], lower[j][1] - lower[k][1], lower[j][2] - lower[k][2]], [upper[k][0] - lower[k][0], upper[k][1] - lower[k][1], upper[k][2] - lower[k][2]]))
      const quad: Array<[V, number]> = [[lower[k], swayA], [lower[j], swayA], [upper[j], swayB], [lower[k], swayA], [upper[j], swayB], [upper[k], swayB]]
      for (const [p, sway] of quad) this.point(p, n, shade, 0, sway)
    }
  }

  /** Takes another soup's leaves, turned about the vertical and moved. */
  takeTurned(other: LeafSoup, yaw: number, dx: number, dy: number, dz: number): void {
    const c = Math.cos(yaw)
    const s = Math.sin(yaw)
    for (let i = 0; i < other.positions.length; i += 3) {
      const x = other.positions.at(i)
      const z = other.positions.at(i + 2)
      this.positions.three(dx + x * c + z * s, other.positions.at(i + 1) + dy, dz - x * s + z * c)
      const nx = other.normals.at(i)
      const nz = other.normals.at(i + 2)
      this.normals.three(nx * c + nz * s, other.normals.at(i + 1), -nx * s + nz * c)
      this.colors.three(other.colors.at(i), other.colors.at(i + 1), other.colors.at(i + 2))
    }
  }

  /**
   * The same leaves held small: which way each faces and what it is are told well enough in a byte apiece,
   * and nothing is said twice. There are millions; this is most of what the city keeps in memory.
   */
  packed(): { positions: Float32Array; normals: Int8Array; colors: Uint8Array } {
    const count = this.positions.length / 3
    const normals = new Int8Array(count * 4)
    const colors = new Uint8Array(count * 4)
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 3; k++) {
        normals[i * 4 + k] = Math.round(Math.max(-1, Math.min(1, this.normals.at(i * 3 + k))) * 127)
        colors[i * 4 + k] = Math.round(Math.max(0, Math.min(1, this.colors.at(i * 3 + k))) * 255)
      }
    }
    return { positions: this.positions.copy(), normals, colors }
  }

  arrays(): MeshArrays {
    const count = this.positions.length / 3
    const indices = new Uint32Array(count)
    for (let i = 0; i < count; i++) indices[i] = i
    return { positions: this.positions.copy(), normals: this.normals.copy(), uvs: new Float32Array(count * 2), indices, colors: this.colors.copy() }
  }
}

/** One face of a building: where its foot starts, which way it runs and faces, and how long it is. */
export interface Wall {
  ox: number
  oz: number
  ux: number
  uz: number
  nx: number
  nz: number
  wide: number
}

/** How many more leaves may be made. */
export interface Allowance {
  left: number
}

const at = (w: Wall, s: number, y: number, out: number): V => [w.ox + w.ux * s + w.nx * out, y, w.oz + w.uz * s + w.nz * out]

/** A leaf growing off a wall at a place on it: hanging out and mostly down, lit as part of the mat it belongs to. */
function wallLeaf(soup: LeafSoup, rng: Random, w: Wall, s: number, y: number, out: number, depth: number): void {
  const along = between(rng, -0.9, 0.9)
  const down = between(rng, -1, 0.25)
  const off = between(rng, 0.15, 0.6)
  const dir = unit([w.ux * along + w.nx * off, down, w.uz * along + w.nz * off])
  const across = unit(cross(dir, [w.nx, 0.2, w.nz]))
  const lean = between(rng, -0.4, 0.4)
  const n = unit([w.nx + w.ux * lean, 0.45, w.nz + w.uz * lean])
  const length = between(rng, LEAF.size[0], LEAF.size[1])
  // One in eight is on its way out: yellowed, or brown already.
  const tint = rng() < 0.12 ? between(rng, 0.02, 0.22) : between(rng, 0.55, 1)
  soup.leaf(at(w, s, y, out), dir, across, length, length * between(rng, 0.3, 0.42), n, clamp(0.34 + depth * 0.5 + rng() * 0.3), tint, between(rng, 0.4, 1))
}

/**
 * A curtain of creeper over a stretch of wall from `top` down to `bottom`, standing `proud` of it:
 * leaves all over it and past its sides, thinning with height, and where its lower edge hangs free,
 * strands of different lengths trailing from it, so it ends in a fringe and not in a line.
 */
export function curtain(soup: LeafSoup, rng: Random, w: Wall, from: number, to: number, top: number, bottom: number, proud: number, allowance: Allowance): void {
  const lo = Math.max(bottom, 0)
  const hi = Math.min(top, LEAF.reach)
  if (hi <= lo || to <= from) return
  const wanted = Math.min(allowance.left, Math.round((to - from) * (hi - lo) * LEAF.density))
  for (let k = 0; k < wanted; k++) {
    const s = between(rng, from - 0.3, to + 0.3)
    const y = between(rng, lo - 0.2, hi)
    const depth = rng()
    // Fewer the higher up: what is far overhead is seen as a mass, not as leaves.
    if (rng() < Math.max(0, (y - 18) / (LEAF.reach - 18)) * 0.85) continue
    wallLeaf(soup, rng, w, s, y, proud + 0.02 + depth * 0.14, depth)
    allowance.left--
  }
  if (bottom < 0.6 || bottom > LEAF.reach) return
  for (let s = from + rng() * 0.3; s < to && allowance.left > 0; s += between(rng, 0.3, 0.6)) {
    const length = 0.3 + rng() * rng() * 2.6
    let p = at(w, s, bottom + 0.1, proud * between(rng, 0.3, 1))
    const pieces = Math.max(1, Math.round(length / 0.22))
    for (let k = 0; k < pieces; k++) {
      const q: V = [p[0] + w.ux * between(rng, -0.04, 0.04) + w.nx * between(rng, -0.03, 0.02), p[1] - length / pieces, p[2] + w.uz * between(rng, -0.04, 0.04) + w.nz * between(rng, -0.03, 0.02)]
      soup.stem(p, q, 0.007, 0.006, 0.4, clamp(k / pieces), clamp((k + 1) / pieces))
      for (let l = 0; l < 2 && allowance.left > 0; l++) {
        wallLeaf(soup, rng, { ...w, ox: q[0], oz: q[2], nx: w.nx, nz: w.nz }, 0, q[1], 0.01, 0.6 + rng() * 0.4)
        allowance.left--
      }
      p = q
    }
  }
}

/**
 * A creeper climbing a wall from its foot: a stem as thick as an arm at the ground and a finger at
 * the top, going up one line of the building's grid — where a pier or a fin is, not across the
 * glass — and at floor after floor sending a runner out along the edge of the slab.
 */
export function creeper(soup: LeafSoup, rng: Random, w: Wall, s: number, foot: number, height: number, floor: number, allowance: Allowance): void {
  const top = Math.min(foot + height, LEAF.reach)
  if (top - foot < 1) return
  const pieces = Math.max(2, Math.round((top - foot) / 0.55))
  const leaves = (p: V, y: number, spread: number, count: number, depth: number): void => {
    for (let l = 0; l < count && allowance.left > 0; l++) {
      wallLeaf(soup, rng, { ...w, ox: p[0] - w.nx * 0.1, oz: p[2] - w.nz * 0.1 }, between(rng, -spread, spread), y + between(rng, -spread, spread), 0.06 + rng() * 0.12, depth)
      allowance.left--
    }
  }
  let along = s
  let p = at(w, along, foot, 0.1)
  let next = foot + floor
  for (let k = 0; k < pieces; k++) {
    const share = (k + 1) / pieces
    along += between(rng, -0.1, 0.1) + (s - along) * 0.3
    const y = foot + (top - foot) * share
    const q = at(w, along, y, 0.08 + rng() * 0.06)
    const thick = (v: number): number => 0.034 * (1 - v) + 0.007
    soup.stem(p, q, thick(k / pieces), thick(share), 0.45, 0.05, 0.05)
    // Thick with leaves low down, thinning toward the tip.
    leaves(q, y, 0.3 + (1 - share) * 0.45, Math.round(16 * (1 - share * 0.65)), 0.5 + rng() * 0.5)
    if (y >= next) {
      next += floor
      if (rng() < 0.6) {
        const way = rng() < 0.5 ? -1 : 1
        const reach = between(rng, 1, 4.5)
        let a = q
        let run = along
        for (let r = 0; r < Math.round(reach / 0.5); r++) {
          run += way * 0.5
          if (run < 0.1 || run > w.wide - 0.1) break
          const b = at(w, run, a[1] + between(rng, -0.07, 0.1), 0.08 + rng() * 0.05)
          soup.stem(a, b, 0.012, 0.01, 0.45, 0.1, 0.1)
          leaves(b, b[1], 0.35, 9, 0.4 + rng() * 0.6)
          a = b
        }
      }
    }
    p = q
  }
}

/**
 * Growth heaped on something — banked against a wall's foot, matted on a roof: leaves all over the
 * heap, lit as the one rounded mass it is, and twigs standing out of it so its outline is not the
 * outline of a box.
 */
export function mound(soup: LeafSoup, rng: Random, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, allowance: Allowance): void {
  if (y0 > LEAF.reach) return
  const w = x1 - x0
  const d = z1 - z0
  const h = y1 - y0
  const top = w * d
  const sides = 2 * (w + d) * h
  const heart: V = [(x0 + x1) / 2, y0, (z0 + z1) / 2]
  const surface = (): { p: V; out: V } => {
    if (rng() * (top + sides) < top) return { p: [between(rng, x0, x1), y1, between(rng, z0, z1)], out: [0, 1, 0] }
    const y = between(rng, y0, y1)
    const round = rng() * 2 * (w + d)
    if (round < w) return { p: [x0 + round, y, z0], out: [0, 0, -1] }
    if (round < 2 * w) return { p: [x0 + round - w, y, z1], out: [0, 0, 1] }
    if (round < 2 * w + d) return { p: [x0, y, z0 + round - 2 * w], out: [-1, 0, 0] }
    return { p: [x1, y, z0 + round - 2 * w - d], out: [1, 0, 0] }
  }
  const leafAt = (root: V, depth: number): void => {
    const n = unit([(root[0] - heart[0]) / Math.max(1, w), ((root[1] - heart[1]) / Math.max(1, h)) * 0.8 + 0.45, (root[2] - heart[2]) / Math.max(1, d)])
    const dir = unit([n[0] + between(rng, -0.9, 0.9), n[1] * 0.4 + between(rng, -0.6, 0.6), n[2] + between(rng, -0.9, 0.9)])
    const across = unit(cross(dir, [between(rng, -1, 1), between(rng, 0.2, 1), between(rng, -1, 1)]))
    const length = between(rng, LEAF.size[0], LEAF.size[1])
    const tint = rng() < 0.15 ? between(rng, 0.02, 0.22) : between(rng, 0.5, 1)
    soup.leaf(root, dir, across, length, length * between(rng, 0.3, 0.42), n, clamp(0.36 + depth * 0.6), tint, between(rng, 0.4, 1))
  }
  const wanted = Math.min(allowance.left, Math.round((top + sides) * LEAF.density))
  for (let k = 0; k < wanted; k++) {
    const { p, out } = surface()
    const depth = rng()
    const far = 0.02 + depth * 0.2
    leafAt([p[0] + out[0] * far, p[1] + out[1] * far, p[2] + out[2] * far], depth)
    allowance.left--
  }
  const twigs = Math.min(14, Math.round((top + sides) / 3))
  for (let t = 0; t < twigs && allowance.left > 8; t++) {
    const { p, out } = surface()
    const dir = unit([out[0] + between(rng, -0.6, 0.6), out[1] * 0.5 + between(rng, 0.3, 1), out[2] + between(rng, -0.6, 0.6)])
    const length = between(rng, 0.4, 1.1)
    const end: V = [p[0] + dir[0] * length, p[1] + dir[1] * length, p[2] + dir[2] * length]
    soup.stem(p, end, 0.012, 0.005, 0.42, 0.2, 1)
    for (let l = 0; l < 8; l++) {
      const back = rng() * 0.7
      leafAt([end[0] - dir[0] * length * back, end[1] - dir[1] * length * back, end[2] - dir[2] * length * back], 0.7 + rng() * 0.3)
      allowance.left--
    }
  }
}

/** The four faces of a block, each running from one corner of its foot. */
export function wallsOf(x0: number, z0: number, x1: number, z1: number): [Wall, Wall, Wall, Wall] {
  return [
    { ox: x1, oz: z0, ux: 0, uz: 1, nx: 1, nz: 0, wide: z1 - z0 },
    { ox: x0, oz: z0, ux: 0, uz: 1, nx: -1, nz: 0, wide: z1 - z0 },
    { ox: x0, oz: z1, ux: 1, uz: 0, nx: 0, nz: 1, wide: x1 - x0 },
    { ox: x0, oz: z0, ux: 1, uz: 0, nx: 0, nz: -1, wide: x1 - x0 },
  ]
}
