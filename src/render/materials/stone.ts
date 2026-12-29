import { bumpMap, float, mix, mx_noise_float, normalWorld, normalWorldGeometry, positionView, positionWorld, smoothstep, step, texture, vec2, vec3 } from 'three/tsl'
import { MeshStandardNodeMaterial, type Node } from 'three/webgpu'
import type { MaterialSet } from './procedural/bake'
import { surfaceWeather } from './surface'

type V3 = Node<'vec3'>
type F = Node<'float'>

/**
 * A rock face, from where the point is and which way it faces — no UVs wanted, so it goes on any shape.
 *
 * It is stone seen from the side: the stone's tile laid up the wall, its beds level, read along
 * whichever way the wall runs so it is never smeared. The big beds of the land tint it in bands, a
 * bed thick and a little uneven. Nothing that size is one tone: within each big bed lie thin ones,
 * every few of them a dark ledge; dark streaks run down it where water has come off the top for ten
 * thousand years; and there are broad patches, paler and darker. Returns the colour and the tile's
 * own height there, 0..1.
 */
export function sheerStone(set: MaterialSet, normal: V3 = normalWorldGeometry): { albedo: V3; height: F } {
  const bed = positionWorld.y.add(mx_noise_float(positionWorld.xz.mul(0.02)).mul(4)).div(14)
  const within = bed.fract()
  const stone = mix(vec3(0.42, 0.26, 0.17), vec3(0.6, 0.44, 0.3), bed.floor().mul(0.37).fract()).mul(mix(0.72, 1.05, smoothstep(0.0, 0.45, within)))
  const alongX = step(normal.x.abs(), normal.z.abs())
  const wall = set.tileMetres * 2
  const side = mix(texture(set.colour, vec2(positionWorld.z, positionWorld.y).div(wall)), texture(set.colour, vec2(positionWorld.x, positionWorld.y).div(wall)), alongX)
  const thin = bed.mul(6).add(mx_noise_float(positionWorld.xz.mul(0.07)).mul(0.8)).fract()
  const ledges = smoothstep(0, 0.22, thin).mul(0.3).add(0.7)
  const streaks = smoothstep(-0.25, 0.5, mx_noise_float(vec3(positionWorld.x.mul(0.31), positionWorld.y.mul(0.03), positionWorld.z.mul(0.31)))).mul(0.28).add(0.72)
  const patches = mx_noise_float(positionWorld.mul(0.11)).mul(0.16).add(1)
  return { albedo: side.rgb.mul(side.rgb).mul(stone).mul(2.9).mul(ledges).mul(streaks).mul(patches), height: side.a }
}

/**
 * What the solid rock of the faces is drawn with. Its sides are `sheerStone`. What of it faces the
 * sky — ledges, the tops of blocks — carries the dust and grit of the ground; what faces down, the
 * roof of an overhang or a hollow, is darker: it sees no sky and is stained by what seeps out of it.
 * The tile's relief is stood up on the shape itself, so close to, the rock has tooth.
 */
export function cragMaterial(set: MaterialSet): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ metalness: 0 })
  const face = sheerStone(set, normalWorld)
  const up = normalWorld.y
  const lying = texture(set.colour, positionWorld.xz.div(set.tileMetres * 0.7))
  const grit = mx_noise_float(positionWorld.xz.mul(5.7)).mul(0.5).add(mx_noise_float(positionWorld.xz.mul(19)).mul(0.3)).add(1)
  const top = lying.rgb.mul(lying.rgb).mul(grit).mul(vec3(1.25, 1.12, 1))
  const flat = smoothstep(0.62, 0.9, up)
  const roof = float(1).sub(smoothstep(0.1, 0.7, up.negate()).mul(0.5))
  const dry = mix(face.albedo.mul(roof), top, flat)
  const wet = surfaceWeather.wetness
  material.colorNode = dry.mul(mix(1, 0.62, wet.mul(flat.mul(0.5).add(0.5))))
  material.roughnessNode = mix(float(0.94), float(0.55), wet.mul(flat).mul(0.6))
  const height = mix(face.height, lying.a, flat)
  // Far off the relief is smaller than a pixel and would only shimmer.
  const close = float(1).sub(smoothstep(14, 60, positionView.z.negate()))
  material.normalNode = bumpMap(height, close.mul(0.4))
  return material
}
