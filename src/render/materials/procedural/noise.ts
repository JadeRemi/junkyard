import { Fn, dot, float, floor, fract, length, max, min, mix, step, vec2, vec3 } from 'three/tsl'
import type { Node } from 'three/webgpu'

export type F = Node<'float'>
export type V2 = Node<'vec2'>
export type V3 = Node<'vec3'>

/* Sinless hash: the same bits on every GPU, which a sin-based hash does not give. */
const hash22 = Fn(
  ([p]: [V2]) => {
    const q = fract(vec3(p.x, p.y, p.x).mul(vec3(0.1031, 0.103, 0.0973))).toVar()
    q.addAssign(dot(q, q.yzx.add(33.33)))
    return fract(q.xx.add(q.yz).mul(q.zy))
  },
  { p: 'vec2', return: 'vec2' },
)

/** Gradient noise in about −1..1 that repeats every `period` lattice cells. */
export const gnoise = Fn(
  ([p, period, seed]: [V2, V2, V2]) => {
    const i = floor(p)
    const f = fract(p)
    const u = f.mul(f).mul(f).mul(f.mul(f.mul(6).sub(15)).add(10))
    const corner = (ox: number, oy: number): F => {
      const o = vec2(ox, oy)
      const g = hash22(i.add(o).mod(period).add(seed)).mul(2).sub(1)
      return dot(g, f.sub(o))
    }
    return mix(mix(corner(0, 0), corner(1, 0), u.x), mix(corner(0, 1), corner(1, 1), u.x), u.y).mul(1.6)
  },
  { p: 'vec2', period: 'vec2', seed: 'vec2', return: 'float' },
)

/** Cellular noise that repeats every `period` cells: x nearest point, y second nearest, z a random id of the nearest. */
export const worley = Fn(
  ([p, period, seed]: [V2, V2, V2]) => {
    const i = floor(p)
    const f = fract(p)
    const f1 = float(8).toVar()
    const f2 = float(8).toVar()
    const id = float(0).toVar()
    for (let y = -1; y <= 1; y++) {
      for (let x = -1; x <= 1; x++) {
        const o = vec2(x, y)
        const r = hash22(i.add(o).mod(period).add(seed))
        const d = length(o.add(r).sub(f))
        const nearer = step(d, f1)
        f2.assign(min(f2, max(f1, d)))
        id.assign(mix(id, fract(r.x.mul(31.7).add(r.y.mul(17.3))), nearer))
        f1.assign(min(f1, d))
      }
    }
    return vec3(f1, f2, id)
  },
  { p: 'vec2', period: 'vec2', seed: 'vec2', return: 'vec3' },
)

function layerSeed(seed: number, octave: number): [number, number] {
  return [(seed * 12.9898 + octave * 31.71) % 97, (seed * 78.233 + octave * 13.37) % 89]
}

/** One octave of tileable noise at `fx` × `fy` cells per tile. */
export function noise(uv: V2, fx: number, fy: number, seed: number, worldSeed: V2): F {
  const [sx, sy] = layerSeed(seed, 0)
  return gnoise(uv.mul(vec2(fx, fy)), vec2(fx, fy), worldSeed.add(vec2(sx, sy)))
}

/** Tileable fractal noise in about −1..1; frequencies double per octave so every octave still tiles. */
export function fbm(uv: V2, fx: number, fy: number, octaves: number, seed: number, worldSeed: V2, gain = 0.5): F {
  let sum: F = float(0)
  let amp = 1
  let norm = 0
  for (let o = 0; o < octaves; o++) {
    const kx = fx * 2 ** o
    const ky = fy * 2 ** o
    const [sx, sy] = layerSeed(seed, o)
    sum = sum.add(gnoise(uv.mul(vec2(kx, ky)), vec2(kx, ky), worldSeed.add(vec2(sx, sy))).mul(amp))
    norm += amp
    amp *= gain
  }
  return sum.div(norm)
}

/** Tileable cellular noise at `fx` × `fy` cells per tile. */
export function cells(uv: V2, fx: number, fy: number, seed: number, worldSeed: V2): V3 {
  const [sx, sy] = layerSeed(seed, 0)
  return worley(uv.mul(vec2(fx, fy)), vec2(fx, fy), worldSeed.add(vec2(sx, sy)))
}
