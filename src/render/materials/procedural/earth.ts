import { clamp, float, fract, mix, smoothstep, step, vec2, vec3 } from 'three/tsl'
import { cells, fbm, noise, type F, type V3 } from './noise'
import { HEIGHT_LOW_MM, HEIGHT_RANGE_MM, type TileInputs, type TileSurface } from './tile'

export const EARTH_TILE_METRES = 4

const sat = (x: F): F => clamp(x, 0, 1)

/**
 * One tileable square of dry waste ground.
 *
 * Silt that was mud once: it dried into plates that curl at the edges, with stones lying on it.
 * `age` is how long the wind has worked on it — dust fills the cracks and rounds everything off.
 * `damage` is how broken the crust is: wider cracks, more loose stone. `tone` is the soil colour.
 */
export function earthSurface(input: TileInputs): TileSurface {
  const { uv, age, damage, seed, tone } = input

  const warp = vec2(fbm(uv, 3, 3, 4, 211, seed), fbm(uv, 3, 3, 4, 212, seed)).mul(0.045)
  const uw = uv.add(warp)

  const crust = smoothstep(0.3, 0.55, fbm(uv, 2, 2, 3, 213, seed).mul(0.5).add(0.5).add(damage.mul(0.25)))

  // Big plates where the mud lay deep, small ones where it was a skin; never one size throughout.
  const large = cells(uw, 8, 8, 214, seed)
  const small = cells(uw, 19, 19, 224, seed)
  const thin = smoothstep(0.4, 0.6, fbm(uv, 2, 2, 2, 225, seed).mul(0.5).add(0.5))
  const plates = mix(large, small, thin)
  const edge = mix(large.y.sub(large.x), small.y.sub(small.x).mul(0.6), thin).add(noise(uv, 50, 50, 226, seed).mul(0.012))
  const gap = mix(0.03, 0.09, damage)
  const crack = float(1).sub(smoothstep(0, gap, edge)).mul(crust)
  const curl = smoothstep(0.02, 0.3, edge).oneMinus().mul(smoothstep(0, 0.06, edge)).mul(crust)
  const shards = cells(uw, 44, 44, 215, seed)
  const fine = float(1).sub(smoothstep(0, 0.05, shards.y.sub(shards.x))).mul(crust).mul(0.5)

  const rocks = cells(uv, 60, 60, 216, seed)
  const rock = smoothstep(0.12, 0.34, rocks.x).oneMinus().mul(step(float(0.9).sub(damage.mul(0.25)), rocks.z))
  const pebbles = cells(uv, 210, 210, 217, seed)
  const pebble = smoothstep(0.14, 0.36, pebbles.x).oneMinus().mul(step(0.84, pebbles.z))

  const dust = sat(age.mul(0.9).add(fbm(uw, 3, 3, 3, 218, seed).mul(0.35)).sub(0.15))
  const ripple = noise(uv.add(warp.mul(2)), 3, 70, 219, seed).mul(dust)

  let mm: F = fbm(uv, 3, 3, 4, 220, seed).mul(3)
  mm = mm.add(fbm(uv, 120, 120, 3, 221, seed).mul(0.3))
  mm = mm.add(curl.mul(3.5)).add(fract(plates.z.mul(3.1)).sub(0.5).mul(1.6).mul(crust))
  mm = mm.sub(crack.mul(mix(9, 3, dust))).sub(fine.mul(1.5))
  mm = mm.add(ripple.mul(0.9))
  mm = mm.add(rock.mul(8)).add(pebble.mul(2.2))

  const soil = tone.mul(float(1).add(fbm(uw, 2, 2, 3, 222, seed).mul(0.22)).add(fbm(uv, 11, 11, 3, 223, seed).mul(0.12)))
  const plateTint = float(1).add(fract(plates.z.mul(6.3)).sub(0.5).mul(0.14).mul(crust))
  let colour: V3 = soil.mul(plateTint)
  colour = colour.mul(float(1).sub(crack.mul(mix(0.65, 0.25, dust))).sub(fine.mul(0.2)))
  colour = mix(colour, soil.mul(vec3(1.16, 1.12, 1.02)), dust.mul(0.6))
  const rockColour = mix(vec3(0.24, 0.23, 0.22), vec3(0.34, 0.27, 0.2), fract(rocks.z.mul(5.1))).mul(mix(0.7, 1.15, fract(rocks.z.mul(11.3))))
  colour = mix(colour, rockColour, rock)
  const pebbleColour = mix(vec3(0.2, 0.19, 0.18), vec3(0.4, 0.34, 0.27), fract(pebbles.z.mul(4.7)))
  colour = mix(colour, pebbleColour, pebble.mul(0.85))

  const rough = mix(float(0.94), float(0.82), max01(rock, pebble))

  return {
    albedo: clamp(colour, 0, 1),
    height: sat(mm.add(HEIGHT_LOW_MM).div(HEIGHT_RANGE_MM)),
    roughness: rough,
  }
}

function max01(a: F, b: F): F {
  return sat(a.add(b))
}
