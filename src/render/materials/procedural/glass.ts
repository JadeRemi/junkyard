import { clamp, float, mix, smoothstep, step, vec2, vec3 } from 'three/tsl'
import { cells, fbm, noise, type F, type V3 } from './noise'
import { HEIGHT_LOW_MM, HEIGHT_RANGE_MM, type TileInputs, type TileSurface } from './tile'

export const GLASS_TILE_METRES = 1.6

const sat = (x: F): F => clamp(x, 0, 1)

/**
 * One tileable square of window glass as it is after years with nobody to clean it, up the tile
 * being up the pane.
 *
 * What makes old glass look like glass is what is on it. Dust lies evenly and thickest toward the
 * bottom; rain has run down through it in streaks that are cleaner than what is either side, each
 * with a dried edge; where drops stood and dried they left rings; a few scratches catch the light.
 * `age` is how much of all that there is. `damage` is chips and the cracks that run from them.
 * `tone` is the tint of the glass itself. The albedo is what the dirt adds; where the pane is clean
 * it is the dark of the glass and the roughness is low — which is what lets it mirror.
 */
export function glassSurface(input: TileInputs): TileSurface {
  const { uv, age, damage, seed, tone } = input

  const film = sat(age.mul(0.75).add(fbm(uv, 2, 2, 4, 611, seed).mul(0.35)).add(smoothstep(0, 0.75, uv.y).oneMinus().mul(0.2)).sub(0.15))
  // Streaks: narrow, running the height of the tile, wandering a little, cleaner inside than out.
  const wander = fbm(uv, 1, 3, 2, 612, seed).mul(0.02)
  const run = noise(vec2(uv.x.add(wander), uv.y.mul(0.2)), 34, 1, 613, seed)
  const streak = smoothstep(0.45, 0.8, run).mul(smoothstep(0.2, 0.6, noise(uv, 9, 1, 614, seed).mul(0.5).add(0.5)))
  const edge = smoothstep(0.3, 0.45, run).mul(smoothstep(0.45, 0.62, run).oneMinus())
  // Rings where drops dried.
  const drops = cells(uv, 26, 26, 615, seed)
  const ring = smoothstep(0.2, 0.26, drops.x).mul(smoothstep(0.28, 0.34, drops.x).oneMinus()).mul(step(0.72, drops.z))
  const spot = smoothstep(0.02, 0.1, drops.x).oneMinus().mul(step(0.9, drops.z))
  // Scratches: hairs, mostly level, where something was dragged along the pane.
  const hair = cells(uv, 4, 70, 616, seed)
  const scratch = float(1).sub(smoothstep(0, 0.02, hair.y.sub(hair.x))).mul(step(0.86, hair.z))
  const stars = cells(uv, 5, 5, 617, seed)
  const chip = smoothstep(0.03, 0.1, stars.x).oneMinus().mul(step(float(0.97).sub(damage.mul(0.35)), stars.z))
  const crackLine = float(1).sub(smoothstep(0, 0.012, stars.y.sub(stars.x))).mul(step(float(0.9).sub(damage.mul(0.5)), stars.z)).mul(damage)

  const dirt = sat(film.mul(float(1).sub(streak.mul(0.75))).add(edge.mul(0.25).mul(age)).add(ring.mul(0.35).mul(age)).add(spot.mul(0.3)))
  const dusty: V3 = vec3(0.42, 0.37, 0.3)
  let colour: V3 = mix(tone, dusty, dirt.mul(0.85))
  colour = mix(colour, vec3(0.75, 0.78, 0.8), sat(scratch.mul(0.5).add(chip).add(crackLine.mul(0.8))))

  const mm: F = dirt.mul(0.25).sub(scratch.mul(0.4)).sub(chip.mul(1.5)).sub(crackLine.mul(0.8))
  return {
    albedo: clamp(colour, 0, 1),
    height: sat(mm.mul(2).add(HEIGHT_LOW_MM).div(HEIGHT_RANGE_MM)),
    roughness: sat(float(0.04).add(dirt.mul(0.7)).add(scratch.mul(0.5)).add(chip.mul(0.6)).add(crackLine.mul(0.4))),
  }
}
