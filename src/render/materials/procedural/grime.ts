import { clamp, float, fract, max, mix, smoothstep, step, vec2, vec3 } from 'three/tsl'
import { cells, fbm, noise, type F, type V3 } from './noise'
import { HEIGHT_RANGE_MM, type TileInputs, type TileSurface } from './tile'

export const GRIME_TILE_METRES = 1

const sat = (x: F): F => clamp(x, 0, 1)

/**
 * One tileable square of what a vehicle picks up: not a tint, a layer with thickness.
 *
 * Mud thrown up as drops of every size that land, overlap and dry into a crust; the crust shrinks
 * and cracks into flakes; dust settles as fine grit over the lot. The height it returns is how thick
 * the dirt is at each point — zero is clean — so whatever wears this layer can show as much or as
 * little of it as it likes by cutting the height at a level, and the edge it gets is the edge of real
 * drops and flakes, not a soft fade. `tone` is the colour of the mud when dry.
 */
export function grimeSurface(input: TileInputs): TileSurface {
  const { uv, age, damage, seed, tone } = input
  const warp = vec2(fbm(uv, 7, 7, 3, 411, seed), fbm(uv, 7, 7, 3, 412, seed)).mul(0.012)
  const uw = uv.add(warp)

  // Drops at four sizes. Each is a dome with a slightly raised rim where it dried from the edge in.
  const drop = (cellsPerTile: number, layer: number, share: number, size: number): F => {
    const c = cells(uw, cellsPerTile, cellsPerTile, layer, seed)
    const radius = mix(size * 0.35, size, fract(c.z.mul(7.31)))
    const inside = smoothstep(radius, radius.mul(0.72), c.x)
    const rim = smoothstep(radius.mul(0.55), radius.mul(0.9), c.x).mul(inside).mul(0.35)
    return inside.mul(0.75).add(rim).mul(step(float(1).sub(share), c.z))
  }
  const big = drop(9, 413, 0.42, 0.42)
  const mid = drop(26, 414, 0.5, 0.4)
  const small = drop(70, 415, 0.55, 0.38)
  const fine = drop(190, 416, 0.5, 0.36)
  // Where drops have piled up it is a continuous coat; a slow field decides where that is.
  const coat = smoothstep(0.42, 0.7, fbm(uw, 3, 3, 4, 417, seed).mul(0.5).add(0.5).add(damage.mul(0.2)))
  const mud = sat(max(max(big, mid.mul(0.85)), max(small.mul(0.6), fine.mul(0.35))).add(coat.mul(0.55)))

  // The dried crust cracks into flakes; some flakes have fallen off and left a clean edge.
  const flakes = cells(uw, 38, 38, 418, seed)
  const crack = float(1).sub(smoothstep(0, 0.07, flakes.y.sub(flakes.x)))
  const shed = step(float(0.93).sub(age.mul(0.25)), flakes.z).mul(coat)
  const crust = mud.mul(float(1).sub(crack.mul(coat).mul(0.55))).mul(float(1).sub(shed.mul(0.85)))

  // Grit: single grains, and the texture of the dried surface itself.
  const grit = cells(uv, 240, 240, 419, seed)
  const grain = smoothstep(0.32, 0.12, grit.x).mul(step(0.55, grit.z))
  const tooth = fbm(uv, 150, 150, 3, 420, seed)
  const thickness = sat(crust.mul(0.82).add(grain.mul(0.12)).add(tooth.mul(0.05).mul(crust)))

  // Up to 15 mm of crust over a 1 mm floor, so clean reads as (almost) zero height.
  const mm = thickness.mul(15).add(1)
  const shade = float(1).add(fbm(uw, 5, 5, 3, 421, seed).mul(0.22)).add(tooth.mul(0.1))
  // Thick mud is darker and browner; a thin film and the rims of drops dry paler.
  let colour: V3 = mix(tone.mul(1.25).add(vec3(0.03, 0.03, 0.025)), tone.mul(0.72), smoothstep(0.15, 0.8, thickness)).mul(shade)
  colour = mix(colour, tone.mul(1.5), grain.mul(0.5))
  colour = colour.mul(float(1).sub(crack.mul(coat).mul(0.45)))

  const rough = mix(float(0.97), float(0.86), smoothstep(0.3, 0.9, thickness)).add(noise(uv, 60, 60, 422, seed).mul(0.03))

  return {
    albedo: clamp(colour, 0, 1),
    height: sat(mm.div(HEIGHT_RANGE_MM)),
    roughness: clamp(rough, 0.5, 1),
  }
}
