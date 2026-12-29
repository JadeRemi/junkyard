import { random, type Random } from '../../core/rng'
import { noise3 } from '../gen/noise3'
import type { MeshArrays } from './boxes'

type V = [number, number, number]

const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (a: V): V => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const between = (rng: Random, a: number, b: number): number => a + (b - a) * rng()

/** A ball of triangles, each split in four `detail` times: 20, 80, 320, 1280 faces from none to three. */
export function ball(detail: number): { points: V[]; faces: Array<[number, number, number]> } {
  const t = (1 + Math.sqrt(5)) / 2
  const points: V[] = (
    [
      [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
      [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
      [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
    ] as V[]
  ).map(unit)
  let faces: Array<[number, number, number]> = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ]
  for (let d = 0; d < detail; d++) {
    const mid = new Map<number, number>()
    const between2 = (a: number, b: number): number => {
      const key = a < b ? a * 100000 + b : b * 100000 + a
      const had = mid.get(key)
      if (had !== undefined) return had
      points.push(unit([points[a][0] + points[b][0], points[a][1] + points[b][1], points[a][2] + points[b][2]]))
      mid.set(key, points.length - 1)
      return points.length - 1
    }
    const next: Array<[number, number, number]> = []
    for (const [a, b, c] of faces) {
      const ab = between2(a, b)
      const bc = between2(b, c)
      const ca = between2(c, a)
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca])
    }
    faces = next
  }
  return { points, faces }
}

export interface Rock {
  arrays: MeshArrays
  /** The corners of its shape, three numbers each, for something solid of the same shape. */
  hull: Float32Array
  /** How far it reaches from its middle sideways, and how far up; and how far down its flat underside lies. */
  reach: number
  top: number
  base: number
}

/**
 * A boulder about one unit in radius, to be drawn `metres` to the unit.
 *
 * It starts as a ball and is made a rock the way rocks are made. It is lumpy on the scale of itself.
 * It has broken along flat planes — where a plane cuts it, everything beyond the plane is gone, which
 * leaves flat faces meeting in sharp edges. It is bedded: layer by layer it stands a little further
 * out or is eaten a little further back, which rings it with ledges. And it lies on the ground: its
 * underside is flat, to be sunk below the surface. The same seed at any `detail` is the same rock,
 * more or less finely made.
 *
 * UVs are metres across each face, the beds of the material running level. Vertex colour: how open
 * to the sky the point is (0 buried in a hollow .. 1), which bed it belongs to (0..1), and 0.
 */
export function boulder(seed: number, detail: number, metres: number): Rock {
  const rng = random(seed)
  const lump = noise3(seed * 7 + 1)
  const flat = between(rng, 0.52, 0.88)
  const narrow = between(rng, 0.68, 1)
  const cuts: Array<{ n: V; d: number }> = []
  const count = 5 + Math.floor(rng() * 5)
  for (let k = 0; k < count; k++) {
    // Mostly steep faces and a top; never one from below, where it lies on the ground.
    const n = unit([rng() * 2 - 1, between(rng, -0.15, 1) * (rng() < 0.3 ? 1.6 : 0.5), rng() * 2 - 1])
    cuts.push({ n, d: between(rng, 0.52, 0.9) })
  }
  const lean = unit([between(rng, -0.22, 0.22), 1, between(rng, -0.22, 0.22)])
  const bed = between(rng, 0.2, 0.36)
  const bedShift = rng() * 10
  const layerOf = (p: V): number => Math.floor(dot(p, lean) / bed + bedShift + lump(p[0] * 0.8, p[1] * 0.8, p[2] * 0.8) * 0.35)
  const layerTone = (layer: number): number => {
    let h = (Math.imul(layer, 0x9e3779b1) ^ (seed >>> 0)) >>> 0
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0
    return ((h ^ (h >>> 13)) >>> 0) / 4294967296
  }
  const base = -0.36 * flat

  const { points, faces } = ball(detail)
  const open: number[] = []
  const tones: number[] = []
  const shaped: V[] = points.map((q) => {
    const swell = 1 + lump(q[0] * 1.4, q[1] * 1.4, q[2] * 1.4) * 0.24 + lump(q[0] * 3.1 + 9, q[1] * 3.1, q[2] * 3.1) * 0.09
    let p: V = [q[0] * swell, q[1] * swell, q[2] * swell]
    let cut = 0
    for (const { n, d } of cuts) {
      const over = dot(p, n) - d
      if (over > 0) {
        p = [p[0] - n[0] * over, p[1] - n[1] * over, p[2] - n[2] * over]
        cut = Math.max(cut, over)
      }
    }
    const layer = layerOf(p)
    const tone = layerTone(layer)
    if (detail >= 3) {
      // A hard bed stands out, a soft one is eaten back, across the bedding only.
      const along = dot(p, lean)
      const push = (tone - 0.5) * 0.15
      p = [p[0] + (p[0] - lean[0] * along) * push, p[1] + (p[1] - lean[1] * along) * push, p[2] + (p[2] - lean[2] * along) * push]
    }
    p = [p[0], p[1] * flat, p[2] * narrow]
    if (p[1] < base) p = [p[0], base, p[2]]
    // Hollows and the foot of it see less sky than its shoulders do.
    open.push(Math.min(1, Math.max(0, 0.62 + (swell - 1) * 1.5 + Math.min(0.25, (p[1] - base) * 0.5) - (cut > 0 ? 0 : 0.06))))
    tones.push(tone)
    return p
  })

  // What each corner's rounded direction would be: the faces round it, added up.
  const round: V[] = shaped.map(() => [0, 0, 0])
  const normals: V[] = faces.map(([a, b, c]) => {
    const n = cross([shaped[b][0] - shaped[a][0], shaped[b][1] - shaped[a][1], shaped[b][2] - shaped[a][2]], [shaped[c][0] - shaped[a][0], shaped[c][1] - shaped[a][1], shaped[c][2] - shaped[a][2]])
    for (const k of [a, b, c]) round[k] = [round[k][0] + n[0], round[k][1] + n[1], round[k][2] + n[2]]
    return unit(n)
  })

  const positions: number[] = []
  const outNormals: number[] = []
  const uvs: number[] = []
  const colors: number[] = []
  let reach = 0
  let top = 0
  faces.forEach((face, f) => {
    // Its underside is never seen.
    if (face.every((k) => shaped[k][1] <= base + 1e-9)) return
    const n = normals[f]
    const ax = Math.abs(n[0])
    const ay = Math.abs(n[1])
    const az = Math.abs(n[2])
    for (const k of face) {
      const p = shaped[k]
      positions.push(p[0], p[1], p[2])
      // Broken stone: each face flat, its edges only just softened.
      const soft = unit(round[k])
      const m = unit([n[0] * 0.8 + soft[0] * 0.2, n[1] * 0.8 + soft[1] * 0.2, n[2] * 0.8 + soft[2] * 0.2])
      outNormals.push(m[0], m[1], m[2])
      if (ay >= ax && ay >= az) uvs.push(p[0] * metres, p[2] * metres)
      else if (ax >= az) uvs.push(p[2] * metres, p[1] * metres)
      else uvs.push(p[0] * metres, p[1] * metres)
      colors.push(open[k], tones[k], 0)
      reach = Math.max(reach, Math.hypot(p[0], p[2]))
      top = Math.max(top, p[1])
    }
  })
  const indices = new Uint32Array(positions.length / 3)
  for (let i = 0; i < indices.length; i++) indices[i] = i

  // The same rock coarsely, for what stands in for it in a collision.
  const coarse = detail <= 1 ? shaped : boulderPoints(seed)
  const hull = new Float32Array(coarse.length * 3)
  coarse.forEach((p, i) => hull.set(p, i * 3))

  return { arrays: { positions: new Float32Array(positions), normals: new Float32Array(outNormals), uvs: new Float32Array(uvs), indices, colors: new Float32Array(colors) }, hull, reach, top, base: -base }
}

function boulderPoints(seed: number): V[] {
  const coarse = boulder(seed, 1, 1).hull
  const out: V[] = []
  for (let i = 0; i < coarse.length; i += 3) out.push([coarse[i], coarse[i + 1], coarse[i + 2]])
  return out
}

/** Adds a three-sided stick from `a` to `b`. */
export function stick(out: { positions: number[]; normals: number[]; colors: number[] }, a: V, b: V, ra: number, rb: number, shade: [number, number], sway: [number, number]): void {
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
    const quad: Array<[V, number]> = [[lower[k], 0], [lower[j], 0], [upper[j], 1], [lower[k], 0], [upper[j], 1], [upper[k], 1]]
    const n = unit(cross([lower[j][0] - lower[k][0], lower[j][1] - lower[k][1], lower[j][2] - lower[k][2]], [upper[k][0] - lower[k][0], upper[k][1] - lower[k][1], upper[k][2] - lower[k][2]]))
    for (const [p, end] of quad) {
      out.positions.push(p[0], p[1], p[2])
      out.normals.push(n[0], n[1], n[2])
      out.colors.push(shade[end], 0, sway[end])
    }
  }
}

export type ShrubKind = 'sage' | 'thorn' | 'dead'

/**
 * A desert shrub about half a unit in radius, standing on the origin: woody stems that leave the
 * root at every angle and fork, and — unless it is dead — sprays of narrow leaves at the ends of
 * its twigs. No cards with pictures of leaves on them: every stem and every leaf is there.
 *
 * Vertex colour: how much light gets to the point (dark at the heart, light at the outside), what
 * it is (0 wood, otherwise leaf, the number choosing its green), and how far the wind moves it
 * (0 at the root .. 1 at the tips). Leaves take the direction out from the heart of the bush as
 * their own, so the bush is lit as the mound it is and not as a heap of flat scraps.
 */
export function shrub(seed: number, kind: ShrubKind): MeshArrays {
  const rng = random(seed)
  const out = { positions: [] as number[], normals: [] as number[], colors: [] as number[] }
  const stems = kind === 'dead' ? 9 + Math.floor(rng() * 4) : 7 + Math.floor(rng() * 3)
  const height = kind === 'thorn' ? 0.62 : kind === 'dead' ? 0.4 : 0.5
  const heart: V = [0, height * 0.45, 0]
  const tips: Array<{ p: V; dir: V }> = []
  const light = (p: V): number => Math.min(1, 0.28 + (Math.hypot(p[0] - heart[0], p[1] - heart[1], p[2] - heart[2]) / height) * 0.75)
  const swayAt = (p: V): number => Math.min(1, Math.max(0, p[1] / height))

  const grow = (from: V, dir: V, length: number, radius: number, depth: number): void => {
    const pieces = depth === 0 ? 4 : 2
    let p = from
    let d = dir
    for (let k = 0; k < pieces; k++) {
      // Wood does not grow straight: every piece turns a little, and on the whole upwards.
      d = unit([d[0] + between(rng, -0.42, 0.42), d[1] + between(rng, -0.12, 0.4), d[2] + between(rng, -0.42, 0.42)])
      const step = length / pieces
      const q: V = [p[0] + d[0] * step, Math.max(0.02, p[1] + d[1] * step), p[2] + d[2] * step]
      const r0 = radius * (1 - (k / pieces) * 0.45)
      const r1 = radius * (1 - ((k + 1) / pieces) * 0.45)
      stick(out, p, q, r0, r1, [light(p) * 0.8, light(q) * 0.8], [swayAt(p), swayAt(q)])
      if (depth < 1 && k > 0) {
        const forks = kind === 'dead' ? 2 : 1 + Math.floor(rng() * 2)
        for (let f = 0; f < forks; f++) grow(q, unit([d[0] + between(rng, -0.9, 0.9), d[1] + between(rng, -0.2, 0.6), d[2] + between(rng, -0.9, 0.9)]), length * between(rng, 0.38, 0.6), r1 * 0.7, depth + 1)
      }
      p = q
    }
    tips.push({ p, dir: d })
  }
  for (let s = 0; s < stems; s++) {
    const angle = (s / stems) * Math.PI * 2 + between(rng, -0.3, 0.3)
    const out2 = kind === 'thorn' ? between(rng, 0.25, 0.75) : between(rng, 0.5, 1.25)
    grow([Math.cos(angle) * 0.03, 0, Math.sin(angle) * 0.03], unit([Math.cos(angle) * out2, 1, Math.sin(angle) * out2]), height * between(rng, 0.8, 1.15), kind === 'dead' ? 0.008 : 0.011, 0)
  }

  if (kind !== 'dead') {
    const green = between(rng, 0.2, 1)
    for (const tip of tips) {
      const blades = kind === 'thorn' ? 7 : 14 + Math.floor(rng() * 5)
      for (let b = 0; b < blades; b++) {
        const back = rng() * 0.16
        const root: V = [tip.p[0] - tip.dir[0] * back, tip.p[1] - tip.dir[1] * back, tip.p[2] - tip.dir[2] * back]
        const dir = unit([tip.dir[0] + between(rng, -0.9, 0.9), tip.dir[1] + between(rng, -0.3, 0.9), tip.dir[2] + between(rng, -0.9, 0.9)])
        const length = kind === 'thorn' ? between(rng, 0.03, 0.05) : between(rng, 0.04, 0.075)
        const width = kind === 'thorn' ? 0.006 : between(rng, 0.008, 0.014)
        const across = unit(cross(dir, [between(rng, -1, 1), between(rng, -1, 1), between(rng, -1, 1)]))
        const end: V = [root[0] + dir[0] * length, root[1] + dir[1] * length, root[2] + dir[2] * length]
        const mid: V = [root[0] + dir[0] * length * 0.45, root[1] + dir[1] * length * 0.45, root[2] + dir[2] * length * 0.45]
        const a: V = [mid[0] + across[0] * width, mid[1] + across[1] * width, mid[2] + across[2] * width]
        const c: V = [mid[0] - across[0] * width, mid[1] - across[1] * width, mid[2] - across[2] * width]
        const n = unit([end[0] - heart[0], (end[1] - heart[1]) * 0.6 + 0.35, end[2] - heart[2]])
        const tint = Math.min(1, Math.max(0.05, green + between(rng, -0.18, 0.18)))
        for (const p of [root, a, end, root, end, c]) {
          out.positions.push(p[0], p[1], p[2])
          out.normals.push(n[0], n[1], n[2])
          out.colors.push(light(p), tint, swayAt(p))
        }
      }
    }
  }
  const count = out.positions.length / 3
  const indices = new Uint32Array(count)
  for (let i = 0; i < count; i++) indices[i] = i
  return { positions: new Float32Array(out.positions), normals: new Float32Array(out.normals), uvs: new Float32Array(count * 2), indices, colors: new Float32Array(out.colors) }
}

/**
 * The same shrub from far off: one low, uneven mound of a few dozen faces, coloured and lit as the
 * leafy one is, so that swapping one for the other at a distance changes nothing that can be seen.
 */
export function shrubMound(seed: number, kind: ShrubKind): MeshArrays {
  const rng = random(seed + 77)
  const lump = noise3(seed * 3 + 5)
  // A little smaller than the bush it stands for: that one is half air, and a solid shape its full size reads as twice the plant.
  const height = kind === 'thorn' ? 0.6 : kind === 'dead' ? 0.36 : 0.48
  const wide = kind === 'thorn' ? 0.3 : 0.4
  const green = kind === 'dead' ? 0 : between(rng, 0.3, 0.9)
  const { points, faces } = ball(1)
  const shaped: V[] = points.map((q) => {
    const swell = 1 + lump(q[0] * 2.1, q[1] * 2.1, q[2] * 2.1) * 0.3
    return [q[0] * wide * swell, Math.max(0, (q[1] * 0.62 + 0.42) * height * swell), q[2] * wide * swell]
  })
  const positions: number[] = []
  const normals: number[] = []
  const colors: number[] = []
  for (const face of faces) {
    if (face.every((k) => shaped[k][1] <= 1e-9)) continue
    for (const k of face) {
      const p = shaped[k]
      positions.push(p[0], p[1], p[2])
      const n = unit([p[0], (p[1] - height * 0.45) * 0.6 + 0.35 * height, p[2]])
      normals.push(n[0], n[1], n[2])
      colors.push(Math.min(1, 0.62 + (p[1] / height) * 0.38), kind === 'dead' ? 0 : green, Math.min(1, p[1] / height))
    }
  }
  const count = positions.length / 3
  const indices = new Uint32Array(count)
  for (let i = 0; i < count; i++) indices[i] = i
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), uvs: new Float32Array(count * 2), indices, colors: new Float32Array(colors) }
}

/**
 * A tuft of dry grass a unit tall: a few dozen blades from one root, the outer ones lying over.
 * Vertex colour as a shrub's leaf, so the same material draws it.
 */
export function tuft(seed: number): MeshArrays {
  const rng = random(seed)
  const blades = 16 + Math.floor(rng() * 8)
  const positions: number[] = []
  const normals: number[] = []
  const colors: number[] = []
  for (let b = 0; b < blades; b++) {
    const angle = rng() * Math.PI * 2
    const lie = rng() * rng() * 1.1
    const length = between(rng, 0.45, 1)
    const dir: V = unit([Math.cos(angle) * lie, 1, Math.sin(angle) * lie])
    const across: V = [-Math.sin(angle) * 0.022, 0, Math.cos(angle) * 0.022]
    const root: V = [Math.cos(angle) * rng() * 0.06, 0, Math.sin(angle) * rng() * 0.06]
    // Bent over part way up: two pieces, the upper one lying further out.
    const knee: V = [root[0] + dir[0] * length * 0.55, dir[1] * length * 0.55, root[2] + dir[2] * length * 0.55]
    const end: V = [knee[0] + dir[0] * length * 0.45 + Math.cos(angle) * lie * 0.2, knee[1] + dir[1] * length * 0.3, knee[2] + dir[2] * length * 0.45 + Math.sin(angle) * lie * 0.2]
    const n = unit([Math.cos(angle) * 0.5, 1, Math.sin(angle) * 0.5])
    const tint = between(rng, 0.02, 0.16)
    const tri = (p: V, q: V, r: V, heights: [number, number, number]): void => {
      ;[p, q, r].forEach((v, i) => {
        positions.push(v[0], v[1], v[2])
        normals.push(n[0], n[1], n[2])
        colors.push(0.5 + heights[i] * 0.5, tint, heights[i])
      })
    }
    const l: V = [root[0] - across[0], 0, root[2] - across[2]]
    const r: V = [root[0] + across[0], 0, root[2] + across[2]]
    const kl: V = [knee[0] - across[0] * 0.7, knee[1], knee[2] - across[2] * 0.7]
    const kr: V = [knee[0] + across[0] * 0.7, knee[1], knee[2] + across[2] * 0.7]
    tri(l, r, kr, [0, 0, 0.55])
    tri(l, kr, kl, [0, 0.55, 0.55])
    tri(kl, kr, end, [0.55, 0.55, 1])
  }
  const count = positions.length / 3
  const indices = new Uint32Array(count)
  for (let i = 0; i < count; i++) indices[i] = i
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), uvs: new Float32Array(count * 2), indices, colors: new Float32Array(colors) }
}
