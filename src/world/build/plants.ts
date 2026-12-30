import { random, type Random } from '../../core/rng'
import { noise3 } from '../gen/noise3'
import type { MeshArrays } from './boxes'
import { ball, stick } from './rock'

type V = [number, number, number]
interface Soup {
  positions: number[]
  normals: number[]
  colors: number[]
}

const unit = (a: V): V => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const along = (a: V, d: V, s: number): V => [a[0] + d[0] * s, a[1] + d[1] * s, a[2] + d[2] * s]
const between = (rng: Random, a: number, b: number): number => a + (b - a) * rng()
const clamp = (v: number): number => Math.min(1, Math.max(0, v))
const soup = (): Soup => ({ positions: [], normals: [], colors: [] })

function finish(out: Soup): MeshArrays {
  const count = out.positions.length / 3
  const indices = new Uint32Array(count)
  for (let i = 0; i < count; i++) indices[i] = i
  return { positions: new Float32Array(out.positions), normals: new Float32Array(out.normals), uvs: new Float32Array(count * 2), indices, colors: new Float32Array(out.colors) }
}

const point = (out: Soup, p: V, n: V, light: number, kind: number, sway: number): void => {
  out.positions.push(p[0], p[1], p[2])
  out.normals.push(n[0], n[1], n[2])
  out.colors.push(light, kind, sway)
}

/** A round limb from `a` to `b`, of as many sides as asked, lit as round. Vertex colour as wood. */
function limb(out: Soup, a: V, b: V, ra: number, rb: number, sides: number, shade: number, swayA: number, swayB: number): void {
  const axis = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]])
  const side = unit(cross(axis, Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]))
  const other = cross(axis, side)
  const rim = (k: number): V => {
    const angle = (k / sides) * Math.PI * 2
    return [side[0] * Math.cos(angle) + other[0] * Math.sin(angle), side[1] * Math.cos(angle) + other[1] * Math.sin(angle), side[2] * Math.cos(angle) + other[2] * Math.sin(angle)]
  }
  for (let k = 0; k < sides; k++) {
    const n0 = rim(k)
    const n1 = rim(k + 1)
    const corners: Array<[V, V, number]> = [[along(a, n0, ra), n0, swayA], [along(a, n1, ra), n1, swayA], [along(b, n1, rb), n1, swayB], [along(a, n0, ra), n0, swayA], [along(b, n1, rb), n1, swayB], [along(b, n0, rb), n0, swayB]]
    for (const [p, n, sway] of corners) point(out, p, n, shade, 0, sway)
  }
}

/** One narrow leaf, as a shrub's. */
function blade(out: Soup, root: V, dir: V, across: V, length: number, width: number, n: V, light: number, tint: number, sway: number): void {
  const end = along(root, dir, length)
  const mid = along(root, dir, length * 0.45)
  for (const p of [root, along(mid, across, width), end, root, end, along(mid, across, -width)]) point(out, p, n, light, tint, sway)
}

/** A lump of twenty faces, or eighty, about `c`, coloured as leaf: the dark inside of a mass of foliage, or all of it from far off. */
function lump(out: Soup, c: V, radius: number, squash: number, heart: V, light: (p: V) => number, tint: number, swayOf: (p: V) => number, field: (x: number, y: number, z: number) => number, detail = 0): void {
  const { points, faces } = ball(detail)
  const shaped: V[] = points.map((q) => {
    const swell = 1 + field(c[0] * 3 + q[0] * 1.7, c[1] * 3 + q[1] * 1.7, c[2] * 3 + q[2] * 1.7) * 0.35
    return [c[0] + q[0] * radius * swell, c[1] + q[1] * radius * squash * swell, c[2] + q[2] * radius * swell]
  })
  for (const face of faces) {
    for (const k of face) {
      const p = shaped[k]
      point(out, p, unit([p[0] - heart[0], (p[1] - heart[1]) * 0.7 + 0.25, p[2] - heart[2]]), light(p), tint, swayOf(p))
    }
  }
}

/**
 * A juniper a unit tall, standing on the origin: a short twisted trunk, boughs leaving it low and
 * turning up, and its foliage in dense tufts at the ends of them, with the odd bough dead and bare.
 * `coarse` is the same tree from far off: the same trunk and boughs in fewer faces, each tuft one lump.
 */
export function juniper(seed: number, coarse = false): MeshArrays {
  const rng = random(seed)
  const fine = random(seed + 9173)
  const field = noise3(seed * 5 + 3)
  const out = soup()
  const heart: V = [0, 0.62, 0]
  const light = (p: V): number => clamp(0.3 + (Math.hypot(p[0] - heart[0], p[1] - heart[1], p[2] - heart[2]) / 0.48) * 0.7)
  const swayOf = (p: V): number => clamp(p[1])
  const green = between(rng, 0.55, 1)

  const tuft = (c: V, radius: number): void => {
    if (coarse) {
      lump(out, c, radius * 1.25, 0.8, heart, light, green, swayOf, field)
      return
    }
    // Its foliage is fine and there is a great deal of it: a small dark heart to each tuft, so the sky does not show
    // through the crown, and round it more sprays than can be counted, darker under the tuft than on top of it.
    const lit = (p: V): number => light(p) * (0.6 + 0.4 * clamp(((p[1] - c[1]) / radius) * 0.5 + 0.5))
    lump(out, c, radius * 0.5, 0.8, heart, (p) => lit(p) * 0.5, green, swayOf, field)
    for (let b = 0; b < 72; b++) {
      const v = unit([between(fine, -1, 1), between(fine, -0.55, 1), between(fine, -1, 1)])
      const root = along(c, v, radius * between(fine, 0.3, 1))
      const dir = unit([v[0] + between(fine, -0.8, 0.8), v[1] + between(fine, -0.4, 0.8), v[2] + between(fine, -0.8, 0.8)])
      const across = unit(cross(dir, [between(fine, -1, 1), between(fine, -1, 1), between(fine, -1, 1)]))
      const n = unit([v[0] * 0.7 + root[0] - heart[0], v[1] * 0.7 + (root[1] - heart[1]) * 0.6 + 0.3, v[2] * 0.7 + root[2] - heart[2]])
      blade(out, root, dir, across, between(fine, 0.035, 0.06), between(fine, 0.011, 0.018), n, lit(root), clamp(green + between(fine, -0.25, 0.15)), swayOf(root))
    }
  }

  const nodes: Array<{ p: V; r: number }> = []
  let p: V = [0, -0.04, 0]
  let d: V = unit([between(rng, -0.3, 0.3), 1, between(rng, -0.3, 0.3)])
  const pieces = 7
  for (let k = 0; k < pieces; k++) {
    // An old juniper's trunk turns as it goes: no two pieces of it point the same way.
    d = unit([d[0] + between(rng, -0.38, 0.38), Math.abs(d[1]) + 0.25, d[2] + between(rng, -0.38, 0.38)])
    const q = along(p, d, 0.07)
    // Wide where it leaves the ground, and no two lengths of it quite as thick as each other.
    const girth = (v: number): number => 0.07 * (1 - v * 0.5) * (v === 0 ? 1.3 : 1)
    const r0 = girth(k / pieces)
    const r1 = girth((k + 1) / pieces) * between(rng, 0.9, 1.12)
    limb(out, p, q, r0, r1, coarse ? 4 : 7, 0.22 + rng() * 0.3, swayOf(p) * 0.3, swayOf(q) * 0.3)
    nodes.push({ p: q, r: r1 })
    p = q
  }
  tuft(along(p, d, 0.08), 0.16)

  const boughs = 7 + Math.floor(rng() * 3)
  for (let b = 0; b < boughs; b++) {
    const from = nodes[Math.floor(rng() * nodes.length)]
    const angle = (b / boughs) * Math.PI * 2 + between(rng, -0.4, 0.4)
    const lie = between(rng, 0.6, 1.4)
    let bd: V = unit([Math.cos(angle) * lie, between(rng, 0.15, 0.7), Math.sin(angle) * lie])
    let bp = from.p
    const dead = rng() < 0.16
    const length = between(rng, 0.2, 0.32)
    for (let k = 0; k < 3; k++) {
      // Out first, then up: the end of every bough reaches for the light.
      bd = unit([bd[0] + between(rng, -0.3, 0.3), bd[1] + 0.26, bd[2] + between(rng, -0.3, 0.3)])
      const bq = along(bp, bd, length / 3)
      const r0 = from.r * 0.55 * (1 - k * 0.27)
      limb(out, bp, bq, r0, r0 * 0.73, coarse ? 3 : 4, dead ? 0.85 : 0.35, swayOf(bp) * 0.5, swayOf(bq) * 0.5)
      const size = between(rng, 0.13, 0.2)
      if (!dead && (!coarse || k === 2)) tuft(along(bq, [between(rng, -0.4, 0.4), 0.5, between(rng, -0.4, 0.4)], size * 0.5), coarse ? size * 1.5 : size)
      bp = bq
    }
    if (dead) for (let t = 0; t < 2; t++) stick(out, bp, along(bp, unit([bd[0] + between(rng, -0.7, 0.7), bd[1] + between(rng, -0.2, 0.6), bd[2] + between(rng, -0.7, 0.7)]), between(rng, 0.08, 0.16)), 0.008, 0.003, [0.85, 0.9], [swayOf(bp), 1])
  }
  return finish(out)
}

/**
 * A yucca: a rosette of stiff pointed blades about a unit across, those at its heart upright, those
 * outside lying over, the oldest dried to straw and hanging down the stub of trunk under it; and on
 * some, the dry stalk it flowered on years ago.
 */
/**
 * Reeds: a clump of tall narrow blades standing in the wet at a water's edge, each bending its own way at the top,
 * green where the season has left them green and straw where it has not, with here and there a dark seed head.
 * One unit tall.
 */
export function reed(seed: number, coarse = false): MeshArrays {
  const rng = random(seed)
  const out = soup()
  const blades = coarse ? 16 : 54
  for (let b = 0; b < blades; b++) {
    const angle = rng() * Math.PI * 2
    const out0 = Math.sqrt(rng()) * 0.26
    const root: V = [Math.cos(angle) * out0, -0.02, Math.sin(angle) * out0]
    // Mostly up; leaning outward a little, more toward the outside of the clump.
    const lean = between(rng, 0.03, 0.22) + out0 * 0.5
    const way = angle + between(rng, -0.8, 0.8)
    const dir = unit([Math.cos(way) * lean, 1, Math.sin(way) * lean])
    const across = unit(cross(dir, [Math.cos(way + 1.4), 0, Math.sin(way + 1.4)]))
    const length = between(rng, 0.55, 1)
    const tint = rng() < 0.3 ? between(rng, 0.05, 0.3) : between(rng, 0.7, 1)
    const n = unit([Math.cos(angle) * 0.5, 0.6, Math.sin(angle) * 0.5])
    blade(out, root, dir, across, length, coarse ? 0.03 : 0.016, n, clamp(0.5 + out0 * 1.4), tint, 0.9)
    if (!coarse && b % 9 === 0) {
      // A seed head: a short dark spindle on a stalk of its own.
      const top = along(root, dir, length * 0.98)
      limb(out, along(root, dir, length * 0.7), top, 0.004, 0.004, 3, 0.5, 0.6, 0.9)
      limb(out, top, along(top, dir, 0.12), 0.014, 0.008, 4, 0.34, 0.9, 1)
    }
  }
  return finish(out)
}

export function yucca(seed: number, coarse = false): MeshArrays {
  const rng = random(seed)
  const out = soup()
  const trunk = rng() < 0.55 ? between(rng, 0.06, 0.3) : 0.02
  const stalk = rng() < 0.45 ? between(rng, 0.8, 1.35) : 0
  const lean: V = [between(rng, -0.06, 0.06), trunk, between(rng, -0.06, 0.06)]
  if (trunk > 0.05) limb(out, [0, -0.03, 0], lean, 0.055, 0.05, coarse ? 4 : 6, 0.5, 0, 0)
  const green = between(rng, 0.7, 1)
  const blades = coarse ? 14 : 46
  const one = (angle: number, elevation: number, length: number, width: number, tint: number, sway: number): void => {
    const dir: V = [Math.cos(angle) * Math.cos(elevation), Math.sin(elevation), Math.sin(angle) * Math.cos(elevation)]
    const across = unit(cross(dir, Math.abs(dir[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0]))
    const flat = unit(cross(across, dir))
    const up: V = flat[1] < 0 ? [-flat[0], -flat[1], -flat[2]] : flat
    const n = unit([up[0] * 0.6 + Math.cos(angle) * 0.5, up[1] * 0.6 + 0.3, up[2] * 0.6 + Math.sin(angle) * 0.5])
    const root = along(lean, dir, 0.03)
    // A blade that hangs lies on the ground where it meets it: it does not go on down through it.
    const mid = along(root, dir, length * 0.5)
    const tip = along(root, dir, length)
    mid[1] = Math.max(0.012, mid[1])
    tip[1] = Math.max(0.006, tip[1])
    const l = along(root, across, -width)
    const r = along(root, across, width)
    if (coarse) {
      point(out, l, n, 0.5, tint, 0)
      point(out, r, n, 0.5, tint, 0)
      point(out, tip, n, 1, tint, sway)
      return
    }
    const ml = along(mid, across, -width * 0.85)
    const mr = along(mid, across, width * 0.85)
    for (const [p, lit, s] of [[l, 0.45, 0], [r, 0.45, 0], [mr, 0.8, sway * 0.4], [l, 0.45, 0], [mr, 0.8, sway * 0.4], [ml, 0.8, sway * 0.4], [ml, 0.8, sway * 0.4], [mr, 0.8, sway * 0.4], [tip, 1, sway]] as Array<[V, number, number]>) point(out, p, n, lit, tint, s)
  }
  for (let b = 0; b < blades; b++) {
    const share = b / blades
    const elevation = Math.PI / 2 - 0.12 - share * 1.55 + between(rng, -0.12, 0.12)
    one(b * 2.39996 + between(rng, -0.1, 0.1), elevation, between(rng, 0.36, 0.5), coarse ? 0.04 : 0.021, share > 0.86 ? between(rng, 0.05, 0.3) : clamp(green + between(rng, -0.12, 0.1)), 0.16)
  }
  // What it has shed hangs on: a skirt of dead blades down the trunk.
  if (trunk > 0.05) for (let b = 0; b < (coarse ? 5 : 16); b++) one(rng() * Math.PI * 2, between(rng, -1.25, -0.5), between(rng, 0.2, 0.34), coarse ? 0.035 : 0.018, between(rng, 0.02, 0.12), 0.1)
  if (stalk > 0) {
    const top = along(lean, [between(rng, -0.08, 0.08), 1, between(rng, -0.08, 0.08)], stalk)
    stick(out, lean, top, 0.012, 0.006, [0.75, 0.9], [0, 0.6])
    if (!coarse) {
      for (let t = 0; t < 7; t++) {
        const at = along(lean, [top[0] - lean[0], top[1] - lean[1], top[2] - lean[2]], between(rng, 0.62, 1))
        const angle = rng() * Math.PI * 2
        stick(out, at, along(at, unit([Math.cos(angle), 0.7, Math.sin(angle)]), between(rng, 0.05, 0.11)), 0.004, 0.002, [0.8, 0.9], [0.5, 0.7])
      }
    }
  }
  return finish(out)
}

/**
 * A column cactus a unit tall: a ribbed trunk as thick as a post, rounded off at the top, and on
 * the older ones an arm or two leaving it sideways and turning up. The ribs are in its shape and
 * in its light — bright along each crest, dark in each fold.
 */
export function cactus(seed: number, coarse = false): MeshArrays {
  const rng = random(seed)
  const out = soup()
  const ribs = 9
  const around = coarse ? 6 : 18
  const green = between(rng, 0.8, 1)
  const tube = (path: V[], radius: number): void => {
    // The last ring is the crown: drawn in to nothing over the last of its length.
    const rings: Array<{ c: V; r: number; side: V; other: V }> = []
    const steps = coarse ? 1 : 3
    const centres: V[] = []
    const radii: number[] = []
    for (let i = 0; i + 1 < path.length; i++) {
      for (let s = 0; s < steps; s++) {
        centres.push(along(path[i], [path[i + 1][0] - path[i][0], path[i + 1][1] - path[i][1], path[i + 1][2] - path[i][2]], s / steps))
        radii.push(radius)
      }
    }
    const last = path[path.length - 1]
    const before = path[path.length - 2]
    const tipDir = unit([last[0] - before[0], last[1] - before[1], last[2] - before[2]])
    centres.push(last, along(last, tipDir, radius * 0.55), along(last, tipDir, radius * 0.85))
    radii.push(radius, radius * 0.72, radius * 0.08)
    for (let i = 0; i < centres.length; i++) {
      const a = centres[Math.max(0, i - 1)]
      const b = centres[Math.min(centres.length - 1, i + 1)]
      const axis = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]])
      const side = unit(cross(axis, Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]))
      rings.push({ c: centres[i], r: radii[i], side, other: cross(axis, side) })
    }
    const corner = (ring: (typeof rings)[number], k: number): { p: V; n: V; lit: number } => {
      const angle = (k / around) * Math.PI * 2
      const crest = Math.cos(ribs * angle)
      const n: V = [ring.side[0] * Math.cos(angle) + ring.other[0] * Math.sin(angle), ring.side[1] * Math.cos(angle) + ring.other[1] * Math.sin(angle), ring.side[2] * Math.cos(angle) + ring.other[2] * Math.sin(angle)]
      return { p: along(ring.c, n, ring.r * (coarse ? 1 : 1 + crest * 0.2)), n, lit: coarse ? 0.78 : 0.62 + crest * 0.38 }
    }
    for (let i = 0; i + 1 < rings.length; i++) {
      for (let k = 0; k < around; k++) {
        const a = corner(rings[i], k)
        const b = corner(rings[i], k + 1)
        const c = corner(rings[i + 1], k + 1)
        const d = corner(rings[i + 1], k)
        for (const v of [a, b, c, a, c, d]) point(out, v.p, v.n, v.lit, green, 0)
      }
    }
  }
  const top: V = [between(rng, -0.04, 0.04), 1, between(rng, -0.04, 0.04)]
  tube([[0, -0.06, 0], [top[0] * 0.5, 0.5, top[2] * 0.5], top], 0.085)
  const arms = Math.floor(rng() * 3.2)
  for (let a = 0; a < arms; a++) {
    const angle = rng() * Math.PI * 2
    const from = between(rng, 0.28, 0.58)
    const out2: V = [Math.cos(angle), 0, Math.sin(angle)]
    const root: V = [top[0] * from, from, top[2] * from]
    const elbow = along(along(root, out2, between(rng, 0.2, 0.27)), [0, 1, 0], 0.05)
    tube([root, along(root, out2, 0.12), elbow, along(elbow, [out2[0] * 0.06, 1, out2[2] * 0.06], Math.min(0.92 - from, between(rng, 0.2, 0.42)))], 0.06)
  }
  return finish(out)
}

/**
 * A creosote bush about a unit tall: a dozen thin stems leaving one root and opening outward like
 * a hand, bare for most of their length, small dark leaves toward their ends — more air than bush.
 */
export function creosote(seed: number, coarse = false): MeshArrays {
  const rng = random(seed)
  const out = soup()
  const green = between(rng, 0.5, 0.85)
  if (coarse) {
    const field = noise3(seed * 7 + 1)
    const { points, faces } = ball(1)
    const shaped: V[] = points.map((q) => {
      const t = (q[1] + 1) / 2
      const swell = 1 + field(q[0] * 2.3, q[1] * 2.3, q[2] * 2.3) * 0.35
      return [q[0] * 0.6 * (0.3 + 0.7 * t) * swell, t * 0.82 * swell, q[2] * 0.6 * (0.3 + 0.7 * t) * swell]
    })
    for (const face of faces) {
      for (const k of face) {
        const p = shaped[k]
        point(out, p, unit([p[0], p[1] * 0.5 + 0.3, p[2]]), clamp(0.45 + p[1] * 0.6), green, clamp(p[1]))
      }
    }
    return finish(out)
  }
  const tips: Array<{ p: V; dir: V }> = []
  const lit = (p: V): number => clamp(0.4 + p[1] * 0.65)
  const grow = (from: V, dir: V, length: number, radius: number, forks: boolean): void => {
    let p = from
    let d = dir
    const pieces = forks ? 4 : 2
    for (let k = 0; k < pieces; k++) {
      d = unit([d[0] + between(rng, -0.25, 0.25), d[1] + between(rng, -0.05, 0.25), d[2] + between(rng, -0.25, 0.25)])
      const q = along(p, d, length / pieces)
      stick(out, p, q, radius * (1 - (k / pieces) * 0.5), radius * (1 - ((k + 1) / pieces) * 0.5), [lit(p) * 0.75, lit(q) * 0.75], [clamp(p[1]), clamp(q[1])])
      if (forks && k > 0 && rng() < 0.7) grow(q, unit([d[0] + between(rng, -0.7, 0.7), d[1] + between(rng, 0, 0.5), d[2] + between(rng, -0.7, 0.7)]), length * between(rng, 0.3, 0.5), radius * 0.6, false)
      if (k >= pieces - 2) tips.push({ p: q, dir: d })
      p = q
    }
  }
  const stems = 11 + Math.floor(rng() * 4)
  for (let s = 0; s < stems; s++) {
    const angle = (s / stems) * Math.PI * 2 + between(rng, -0.3, 0.3)
    const lie = between(rng, 0.3, 0.8)
    grow([Math.cos(angle) * 0.03, 0, Math.sin(angle) * 0.03], unit([Math.cos(angle) * lie, 1, Math.sin(angle) * lie]), between(rng, 0.7, 1), 0.009, true)
  }
  for (const tip of tips) {
    for (let b = 0; b < 8; b++) {
      const root = along(tip.p, tip.dir, -rng() * 0.13)
      const dir = unit([tip.dir[0] + between(rng, -1, 1), tip.dir[1] + between(rng, -0.4, 0.8), tip.dir[2] + between(rng, -1, 1)])
      const across = unit(cross(dir, [between(rng, -1, 1), between(rng, -1, 1), between(rng, -1, 1)]))
      blade(out, root, dir, across, between(rng, 0.03, 0.05), between(rng, 0.01, 0.015), unit([root[0], 0.5, root[2]]), lit(root), clamp(green + between(rng, -0.15, 0.15)), clamp(root[1]))
    }
  }
  return finish(out)
}

/**
 * What is left standing of a column cactus that has been broken off: a hand's height of its ribbed
 * trunk, torn unevenly across, the wet pale flesh of its inside showing in the break.
 */
export function cactusStump(seed: number): MeshArrays {
  const rng = random(seed)
  const out = soup()
  const ribs = 9
  const around = 18
  const radius = 0.085
  const rim: Array<{ low: V; high: V; n: V; lit: number }> = []
  for (let k = 0; k <= around; k++) {
    const angle = ((k % around) / around) * Math.PI * 2
    const crest = Math.cos(ribs * angle)
    const n: V = [Math.cos(angle), 0, Math.sin(angle)]
    const r = radius * (1 + crest * 0.2)
    // Torn, not cut: the break stands higher on one side than the other, and no two ribs end level.
    const tall = 0.17 + Math.cos(angle - 1.1) * 0.05 + (k % around === 0 ? 0 : between(rng, -0.025, 0.025))
    rim.push({ low: [n[0] * r, -0.06, n[2] * r], high: [n[0] * r, tall, n[2] * r], n, lit: 0.62 + crest * 0.38 })
  }
  rim[around] = { ...rim[0] }
  const heart: V = [0, 0.13, 0]
  for (let k = 0; k < around; k++) {
    const a = rim[k]
    const b = rim[k + 1]
    for (const [p, n, lit] of [[a.low, a.n, a.lit], [b.low, b.n, b.lit], [b.high, b.n, b.lit], [a.low, a.n, a.lit], [b.high, b.n, b.lit], [a.high, a.n, a.lit]] as Array<[V, V, number]>) point(out, p, n, lit, 0.9, 0)
    // The break: flesh, far paler than the skin, hollowed toward the middle.
    for (const [p, lit] of [[a.high, 0.95], [b.high, 0.95], [heart, 0.7]] as Array<[V, number]>) point(out, p, [0, 1, 0], lit, 0.16, 0)
  }
  return finish(out)
}

/** What is left of a juniper snapped off at the foot: a short length of trunk, its top pale new wood and splinters. */
export function juniperStump(seed: number): MeshArrays {
  const rng = random(seed)
  const out = soup()
  const top: V = [between(rng, -0.02, 0.02), 0.13, between(rng, -0.02, 0.02)]
  limb(out, [0, -0.04, 0], top, 0.09, 0.066, 7, 0.3, 0, 0)
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2
    const b = ((k + 1) / 7) * Math.PI * 2
    for (const p of [[top[0] + Math.cos(a) * 0.066, top[1], top[2] + Math.sin(a) * 0.066], [top[0] + Math.cos(b) * 0.066, top[1], top[2] + Math.sin(b) * 0.066], [top[0], top[1] + 0.012, top[2]]] as V[]) point(out, p, [0, 1, 0], 1, 0, 0)
  }
  for (let k = 0; k < 6; k++) {
    const a = rng() * Math.PI * 2
    const from: V = [top[0] + Math.cos(a) * 0.05, top[1] - 0.01, top[2] + Math.sin(a) * 0.05]
    stick(out, from, along(from, unit([Math.cos(a) * 0.4, 1, Math.sin(a) * 0.4]), between(rng, 0.04, 0.1)), 0.012, 0.002, [0.95, 1], [0, 0])
  }
  return finish(out)
}
