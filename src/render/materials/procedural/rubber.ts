import { clamp, float, fract, mix, smoothstep, step, vec3 } from 'three/tsl'
import { cells, fbm, noise, type F, type V3 } from './noise'
import { HEIGHT_LOW_MM, HEIGHT_RANGE_MM, type TileInputs, type TileSurface } from './tile'

export const RUBBER_TILE_METRES = 0.5

const sat = (x: F): F => clamp(x, 0, 1)

/**
 * One tileable square of tyre rubber, its length running round the tyre.
 *
 * Moulded rubber is not smooth: fine ribs run round it from the mould, thin vent whiskers and their
 * stubs stand out of it, and a row of raised marks goes round the wall. `age` is how long it has
 * been out: the black goes brown-grey, fine cracks open across the ribs where it flexes, and dust
 * packs into everything low. `damage` is cuts and scuffs — pale scrapes where it has met a kerb.
 * `tone` is the colour of the rubber new.
 */
export function rubberSurface(input: TileInputs): TileSurface {
  const { uv, age, damage, seed, tone } = input

  // Mould ribs round the tyre, very fine, with a coarser ring every so often.
  const ribs = noise(uv, 1, 90, 511, seed)
  const rings = smoothstep(0.75, 0.95, noise(uv, 1, 11, 512, seed))
  // Raised marks in a band: blocks of differing length, as lettering is from a little way off.
  const band = smoothstep(0.02, 0.04, uv.y.sub(0.42).abs().oneMinus().sub(0.9))
  const marks = cells(uv, 22, 3, 513, seed)
  const mark = step(0.45, marks.z).mul(smoothstep(0.0, 0.06, marks.y.sub(marks.x))).mul(band)
  // Flex cracks: short, across the ribs, where the wall bends at every turn of the wheel.
  const flex = cells(uv, 60, 9, 514, seed)
  const crack = float(1).sub(smoothstep(0, 0.035, flex.y.sub(flex.x))).mul(smoothstep(0.35, 0.8, age)).mul(smoothstep(0.4, 0.7, fbm(uv, 3, 3, 2, 515, seed).mul(0.5).add(0.5)))
  // Scuffs: pale, dragged round the tyre.
  const scuff = smoothstep(0.55, 0.85, fbm(uv, 2, 14, 3, 516, seed).mul(0.5).add(0.5)).mul(damage)
  const cuts = cells(uv, 9, 30, 517, seed)
  const cut = float(1).sub(smoothstep(0, 0.02, cuts.y.sub(cuts.x))).mul(step(float(0.93).sub(damage.mul(0.2)), cuts.z))
  const grain = fbm(uv, 180, 180, 2, 518, seed)

  let mm: F = ribs.mul(0.35).add(rings.mul(0.9)).add(mark.mul(1.6)).add(grain.mul(0.18))
  mm = mm.sub(crack.mul(1.4)).sub(cut.mul(2.6)).sub(scuff.mul(0.3))

  const dust = sat(age.mul(0.8).add(fbm(uv, 3, 3, 3, 519, seed).mul(0.3)).sub(0.25))
  const low = smoothstep(-0.6, 0.5, mm).oneMinus()
  // Aged rubber blooms brown; new, it is a blue-black.
  let colour: V3 = mix(tone, tone.mul(vec3(1.55, 1.3, 1.05)).add(0.012), age.mul(0.7))
  colour = colour.mul(float(1).add(fract(marks.z.mul(7.3)).sub(0.5).mul(0.06)))
  colour = mix(colour, vec3(0.2, 0.19, 0.17), scuff.mul(0.55))
  colour = colour.mul(float(1).sub(crack.mul(0.45)).sub(cut.mul(0.5)))
  colour = mix(colour, vec3(0.3, 0.25, 0.19), dust.mul(low).mul(0.75))

  return {
    albedo: clamp(colour, 0, 1),
    height: sat(mm.mul(3).add(HEIGHT_LOW_MM).div(HEIGHT_RANGE_MM)),
    roughness: sat(float(0.86).add(dust.mul(0.1)).sub(mark.mul(0.08)).add(scuff.mul(0.06))),
  }
}
