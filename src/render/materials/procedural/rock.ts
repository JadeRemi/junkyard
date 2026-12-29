import { clamp, float, fract, mix, smoothstep, step, vec2, vec3 } from 'three/tsl'
import { cells, fbm, noise, type F, type V3 } from './noise'
import { HEIGHT_LOW_MM, HEIGHT_RANGE_MM, type TileInputs, type TileSurface } from './tile'

export const ROCK_TILE_METRES = 3

const sat = (x: F): F => clamp(x, 0, 1)

/**
 * One tileable square of bedded desert stone, its beds running across the tile.
 *
 * Sandstone laid down in thin layers: the hard ones stand proud, the soft ones are eaten back and
 * pitted. Joints break it into blocks, each sitting at a slightly different level and a slightly
 * different colour; hairline cracks run between them. `age` is how long it has stood in the weather:
 * a dark varnish spreads over the faces and dust settles in everything low. `damage` opens the joints.
 * `tone` is the colour of the fresh stone.
 */
export function rockSurface(input: TileInputs): TileSurface {
  const { uv, age, damage, seed, tone } = input

  const warp = vec2(fbm(uv, 2, 2, 4, 311, seed), fbm(uv, 2, 2, 4, 312, seed)).mul(0.05)
  const uw = uv.add(warp)

  // Beds: fine layers, gathered into broad bands of harder and softer stone.
  const lamina = noise(uw, 1, 27, 313, seed).mul(0.6).add(noise(uw, 2, 63, 314, seed).mul(0.4))
  const hard = smoothstep(-0.2, 0.25, noise(uw, 1, 6, 315, seed).add(noise(uw, 2, 13, 325, seed).mul(0.4)))

  // Blocks many times longer than they are thick: the stone parts along its beds first, across them seldom.
  const blocks = cells(uw, 3, 13, 316, seed)
  const joint = float(1).sub(smoothstep(0, mix(0.018, 0.05, damage), blocks.y.sub(blocks.x).add(noise(uv, 44, 44, 317, seed).mul(0.008))))
  const hairs = cells(uw, 9, 31, 318, seed)
  const hairline = float(1)
    .sub(smoothstep(0, 0.028, hairs.y.sub(hairs.x)))
    .mul(smoothstep(0.5, 0.75, fbm(uv, 3, 3, 2, 319, seed).mul(0.5).add(0.5)))

  // Soft beds weather into pits; hard ones do not.
  const pits = cells(uv, 64, 64, 320, seed)
  const pit = smoothstep(0.1, 0.32, pits.x).oneMinus().mul(step(0.66, pits.z)).mul(hard.oneMinus())
  const grain = fbm(uv, 170, 170, 3, 321, seed)

  const dust = sat(age.mul(0.7).add(fbm(uw, 3, 3, 3, 326, seed).mul(0.3)).sub(0.2))

  let mm: F = fbm(uv, 3, 3, 4, 322, seed).mul(3.5)
  mm = mm.add(lamina.mul(2.6)).add(hard.mul(5.5))
  mm = mm.add(fract(blocks.z.mul(3.7)).sub(0.5).mul(3.2))
  mm = mm.sub(joint.mul(mix(11, 5, dust))).sub(hairline.mul(2.4)).sub(pit.mul(4.2))
  mm = mm.add(grain.mul(0.45))

  const stone = tone.mul(float(1).add(fbm(uw, 2, 2, 3, 323, seed).mul(0.16)))
  // Layer by layer the stone is paler or redder; the hard bands carry more iron.
  let colour: V3 = mix(stone.mul(0.84), stone.mul(vec3(1.13, 1.04, 0.92)), lamina.mul(0.5).add(0.5))
  colour = mix(colour, stone.mul(vec3(0.92, 0.74, 0.6)), hard.mul(0.45))
  colour = colour.mul(float(1).add(fract(blocks.z.mul(6.1)).sub(0.5).mul(0.09)))
  const varnish = smoothstep(0.42, 0.8, fbm(uv, 2, 4, 3, 324, seed).mul(0.5).add(0.5)).mul(age).mul(hard.mul(0.5).add(0.5))
  colour = mix(colour, colour.mul(vec3(0.5, 0.45, 0.46)), varnish.mul(0.7))
  colour = colour.mul(float(1).sub(joint.mul(0.5)).sub(hairline.mul(0.3)).sub(pit.mul(0.38)))
  // Dust lies in what is low, the colour of the ground the stone came from.
  const low = smoothstep(-5, 2, mm).oneMinus()
  colour = mix(colour, tone.mul(vec3(1.2, 1.12, 0.98)), dust.mul(low).mul(0.55))
  colour = colour.mul(float(1).add(grain.mul(0.07)))

  return {
    albedo: clamp(colour, 0, 1),
    height: sat(mm.add(HEIGHT_LOW_MM).div(HEIGHT_RANGE_MM)),
    roughness: sat(float(0.93).sub(varnish.mul(0.22)).add(pit.mul(0.05))),
  }
}
