import { abs, clamp, float, fract, max, mix, pow, sin, smoothstep, step, vec2, vec3 } from 'three/tsl'
import { cells, fbm, noise, type F, type V3 } from './noise'
import { HEIGHT_LOW_MM, HEIGHT_RANGE_MM, type TileInputs, type TileSurface } from './tile'

export const METAL_TILE_METRES = 2

/** Flat plate, or sheet rolled into corrugations. */
export type MetalForm = 'plate' | 'sheet'

const sat = (x: F): F => clamp(x, 0, 1)

/**
 * One tileable square of painted steel left outdoors.
 *
 * Paint over steel. The paint chalks and fades; it chips first at edges, scratches and wherever water
 * sits; under every chip the steel rusts, the rust creeps under the paint around it and blisters it,
 * and rain carries rust down the face in streaks. `tone` is the paint colour. `age` fades the paint
 * and spreads the rust; `damage` adds dents, scratches and holes rusted right through.
 */
export function metalSurface(form: MetalForm, input: TileInputs): TileSurface {
  const { uv, age, damage, seed, tone } = input
  const tile = METAL_TILE_METRES
  const warp = vec2(fbm(uv, 5, 5, 3, 311, seed), fbm(uv, 5, 5, 3, 312, seed)).mul(0.015)
  const uw = uv.add(warp)

  // Shape: corrugations 76 mm apart for sheet, with a lap joint every metre; plate is flat with weld seams.
  const waves = Math.round(tile / 0.076)
  const corrugation = form === 'sheet' ? sin(uv.x.mul(waves * 2 * Math.PI)).mul(0.5).add(0.5) : float(0.5)
  const panels = form === 'sheet' ? 2 : 1
  const acrossPanel = fract(uv.x.mul(panels))
  const lap = float(1).sub(smoothstep(0.004, 0.012, acrossPanel.min(float(1).sub(acrossPanel))))
  const seamV = fract(uv.y.mul(form === 'sheet' ? 1 : 2))
  const seam = float(1).sub(smoothstep(0.003, 0.01, seamV.min(float(1).sub(seamV))))
  const joint = max(lap, seam.mul(form === 'sheet' ? 0.5 : 1))

  // Dents: broad shallow dishes, more of them with damage.
  const dentField = cells(uw, 5, 5, 313, seed)
  const dent = smoothstep(0.05, 0.5, dentField.x).oneMinus().mul(step(float(0.95).sub(damage.mul(0.6)), dentField.z))

  // Where the paint has gone: a slow field, pulled up along joints and in the troughs where water sits.
  const wet = form === 'sheet' ? float(1).sub(corrugation).mul(0.12) : float(0)
  const exposure = fbm(uw, 3, 3, 5, 314, seed).mul(0.5).add(0.5).add(fbm(uv, 22, 22, 3, 315, seed).mul(0.12)).add(joint.mul(0.22)).add(wet).add(dent.mul(0.1))
  const line = mix(0.92, 0.42, sat(age.mul(0.8).add(damage.mul(0.35))))
  const bare = smoothstep(line, line.add(0.02), exposure)
  const creeping = smoothstep(line.sub(0.09), line, exposure).mul(float(1).sub(bare))
  const blister = cells(uv, 60, 60, 316, seed)
  const blistered = creeping.mul(smoothstep(0.15, 0.42, blister.x).oneMinus())

  // Scratches: thin, long, mostly along one direction.
  const scratchNoise = noise(vec2(uv.x.add(fbm(uv, 2, 9, 2, 317, seed).mul(0.05)), uv.y), 3, 150, 318, seed)
  const scratch = pow(sat(float(1).sub(abs(scratchNoise)).sub(0.9).mul(10)), 2).mul(smoothstep(0.1, 0.7, damage.add(age.mul(0.4))))

  // Rusted through: only the worst of the bare patches, only with real damage.
  const hole = smoothstep(line.add(0.2), line.add(0.215), exposure).mul(smoothstep(0.55, 0.9, damage))

  // Rust washed down the face below every bare patch.
  const run = pow(sat(noise(uv, 34, 2, 319, seed).mul(0.6).add(0.45)), 2.4).mul(sat(age.mul(1.3))).mul(float(1).sub(bare))
  const streak = run.mul(smoothstep(line.sub(0.3), line.sub(0.02), fbm(vec2(uw.x, uw.y.add(0.07)), 3, 2, 3, 314, seed).mul(0.5).add(0.5)))

  const grain = fbm(uv, 180, 180, 3, 320, seed)
  const rustGrain = cells(uv, 140, 140, 321, seed)
  let mm: F = corrugation.sub(0.5).mul(form === 'sheet' ? 17 : 0)
  mm = mm.add(joint.mul(form === 'sheet' ? 1.6 : -1.2)).sub(dent.mul(9))
  mm = mm.add(blistered.mul(0.9)).sub(bare.mul(0.25)).add(bare.mul(rustGrain.x.sub(0.5)).mul(0.9))
  mm = mm.sub(scratch.mul(0.3)).add(grain.mul(0.06))
  mm = mix(mm, float(-14), hole)

  const chalk = sat(age.mul(0.75).add(fbm(uw, 4, 4, 3, 322, seed).mul(0.25)))
  const faded = mix(tone, tone.mul(0.55).add(vec3(0.3, 0.3, 0.29)), chalk.mul(0.6))
  const paint = faded.mul(float(1).add(fbm(uv, 9, 9, 3, 323, seed).mul(0.08))).mul(float(1).sub(joint.mul(0.25)))
  const rustDark = vec3(0.105, 0.045, 0.022)
  const rustBright = vec3(0.3, 0.13, 0.045)
  const rust = mix(rustDark, rustBright, sat(fbm(uv, 26, 26, 4, 324, seed).mul(0.7).add(0.45))).mul(rustGrain.x.mul(0.35).add(0.8))
  let colour: V3 = mix(paint, vec3(0.34, 0.33, 0.32), scratch.mul(0.7))
  colour = mix(colour, mix(colour, rust, 0.75), streak.mul(0.6))
  colour = mix(colour, mix(colour, rust, 0.6), blistered.add(creeping.mul(0.25)))
  colour = mix(colour, rust, bare)
  colour = mix(colour, vec3(0.008, 0.008, 0.009), hole)

  let rough: F = mix(float(0.42), float(0.7), chalk)
  rough = mix(rough, float(0.3), scratch)
  rough = mix(rough, float(0.93), max(bare, streak.mul(0.6)))
  rough = mix(rough, float(1), hole)

  return {
    albedo: clamp(colour, 0, 1),
    height: sat(mm.add(HEIGHT_LOW_MM).div(HEIGHT_RANGE_MM)),
    roughness: clamp(rough, 0.2, 1),
  }
}
