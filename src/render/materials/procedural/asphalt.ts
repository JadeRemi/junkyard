import { abs, clamp, float, floor, fract, length, max, min, mix, smoothstep, step, vec2, vec3 } from 'three/tsl'
import { cells, fbm, noise, type F, type V2, type V3 } from './noise'
import { HEIGHT_LOW_MM, HEIGHT_RANGE_MM, type TileInputs, type TileSurface } from './tile'

export const ASPHALT_TILE_METRES = 4

const sat = (x: F): F => clamp(x, 0, 1)

/**
 * One tileable square of road surface.
 *
 * Crushed stone packed in black bitumen. New, the binder coats everything and the road is near
 * black; traffic and sun wear the film off the stone tops and it turns grey. Then it cracks along
 * and across the lane, breaks into blocks, loses stones, gets sealed with tar, patched, and holed.
 * `tone` tints the stone. Lane wear and markings are not here: they belong to the road, not the tile.
 */
export function asphaltSurface(input: TileInputs): TileSurface {
  const { uv, age, damage, seed, tone } = input
  const tile = ASPHALT_TILE_METRES

  const warp = vec2(fbm(uv, 5, 5, 3, 111, seed), fbm(uv, 5, 5, 3, 112, seed)).mul(0.01)
  const uw = uv.add(warp)

  // Patches: rectangles cut out and relaid later, so they are younger than the road around them.
  const blocks = vec2(2, 3)
  const cell = uv.mul(blocks)
  const inCell = fract(cell)
  const lot = cells(floor(cell).add(0.5).div(blocks), 2, 3, 113, seed).z
  const patched = step(float(1.03).sub(damage.mul(0.3)), lot)
  const border = min(min(inCell.x, float(1).sub(inCell.x)), min(inCell.y, float(1).sub(inCell.y)))
  const patchSeam = float(1).sub(smoothstep(0.004, 0.016, border)).mul(patched)
  const years = mix(age, age.mul(0.25), patched)
  const harm = mix(damage, damage.mul(0.3), patched)

  // The stone: small chippings everywhere, a larger one here and there.
  const chips = cells(uw, 340, 340, 114, seed)
  const chip = smoothstep(0.03, 0.2, chips.y.sub(chips.x))
  const coarse = cells(uw, 130, 130, 115, seed)
  const lump = smoothstep(0.05, 0.22, coarse.y.sub(coarse.x)).mul(step(0.78, coarse.z))
  const stone = max(chip, lump)
  const id = mix(chips.z, coarse.z, lump)

  // Ravelling: stones plucked out, leaving pits that join up.
  const ravelField = fbm(uv, 9, 9, 3, 116, seed).mul(0.5).add(0.5)
  const ravel = smoothstep(0.72, 0.92, ravelField.add(harm.mul(0.45)).add(years.mul(0.12)))
  const plucked = ravel.mul(step(0.45, fract(id.mul(3.3))))

  // Cracks: long ones along the lane and across it, and block cracking where the base has failed.
  const jag = vec2(fbm(uv, 24, 24, 3, 117, seed), fbm(uv, 24, 24, 3, 118, seed)).mul(0.012)
  const cu = uv.add(jag)
  const toLine = (field: (at: V2) => F): F => {
    const e = 0.002
    const here = field(cu)
    const slope = length(vec2(field(cu.add(vec2(e, 0))).sub(here), field(cu.add(vec2(0, e))).sub(here))).div(e)
    return abs(here).div(max(slope, 0.6))
  }
  const within = (line: F, reach: F | number): F => float(1).sub(smoothstep(0, reach, line))
  const alongLane = toLine((at) => fbm(at, 3, 1, 2, 119, seed, 0.3))
  const acrossLane = toLine((at) => fbm(at, 1, 2, 2, 120, seed, 0.3))
  const gateAlong = smoothstep(0, 0.2, fbm(uv, 1, 3, 2, 121, seed).mul(0.5).add(0.5).add(harm.mul(0.8)).sub(0.85))
  const gateAcross = smoothstep(0, 0.2, fbm(uv, 3, 1, 2, 122, seed).mul(0.5).add(0.5).add(harm.mul(0.8)).sub(0.95))
  const width = mix(1.2, 4.5, harm).mul(noise(uv, 20, 20, 123, seed).mul(0.4).add(0.8)).div(tile * 1000)
  const lineNear = min(alongLane.add(float(1).sub(gateAlong)), acrossLane.add(float(1).sub(gateAcross)))
  const long = max(within(alongLane, width).mul(gateAlong), within(acrossLane, width).mul(gateAcross))

  const plates = cells(uw.add(jag), 30, 30, 124, seed)
  const failed = smoothstep(0.78, 0.9, fbm(uv, 2, 2, 3, 125, seed).mul(0.5).add(0.5).add(harm.mul(0.4)))
  const blockCrack = float(1).sub(smoothstep(0, 0.035, plates.y.sub(plates.x))).mul(failed)
  const sunk = failed.mul(fract(plates.z.mul(4.1)).sub(0.5)).mul(4)

  // Tar poured along some of the long cracks: a wide, smooth, black band that hides the crack.
  const sealGate = smoothstep(0.5, 0.7, fbm(uv, 2, 2, 2, 126, seed).mul(0.5).add(0.5)).mul(smoothstep(0.15, 0.4, damage))
  const sealWidth = noise(uv, 14, 14, 127, seed).mul(0.002).add(0.0065)
  const seal = max(within(lineNear, sealWidth).mul(sealGate), patchSeam)
  const crack = max(long.mul(float(1).sub(seal)), blockCrack)

  // Potholes: the surfacing gone down to the broken stone base.
  const holeField = fbm(uw, 3, 3, 4, 128, seed).mul(0.5).add(0.5).add(blockCrack.mul(0.05))
  const holeAt = mix(0.97, 0.7, harm)
  const hole = smoothstep(holeAt, holeAt.add(0.01), holeField)
  const holeDeep = smoothstep(holeAt.add(0.02), holeAt.add(0.08), holeField)
  const rubble = cells(uv, 90, 90, 129, seed)
  const loose = smoothstep(0.15, 0.5, rubble.x).oneMinus()

  // How much binder is left on the stone tops, and how much dust lies in the gaps.
  const bare = sat(years.mul(0.95).add(fbm(uv, 4, 4, 3, 130, seed).mul(0.3)).add(0.05))
  const dust = sat(years.mul(0.75).add(fbm(uw, 3, 3, 3, 131, seed).mul(0.4)).sub(0.2))

  let mm: F = fbm(uv, 3, 3, 3, 132, seed).mul(1.2)
  // The stones stand well proud of the binder between them: this is what a tyre grips and what catches the light.
  mm = mm.add(stone.mul(float(1).sub(chips.x.mul(0.6))).mul(lump.mul(1.6).add(2.6)))
  mm = mm.sub(plucked.mul(2.2)).add(sunk)
  mm = mm.sub(crack.mul(5))
  mm = mix(mm, float(0.7).add(noise(uv, 60, 60, 133, seed).mul(0.15)), seal)
  mm = mix(mm, loose.mul(3).sub(holeDeep.mul(9).add(9)).add(fbm(uv, 30, 30, 3, 134, seed).mul(2)), hole)

  const binder = vec3(0.022, 0.022, 0.024)
  const shade = mix(0.6, 1.15, fract(id.mul(13.1)))
  const rock = mix(vec3(0.5, 0.5, 0.49), vec3(0.62, 0.57, 0.5), fract(id.mul(5.7))).mul(tone).mul(shade)
  const top = mix(binder.mul(1.7), rock, bare.mul(0.9))
  let colour: V3 = mix(binder, top, stone.mul(float(1).sub(plucked.mul(0.8))))
  colour = mix(colour, vec3(0.2, 0.175, 0.14), float(1).sub(stone).mul(dust).mul(0.55).add(plucked.mul(dust).mul(0.35)))
  colour = colour.mul(float(1).add(fbm(uw, 2, 2, 3, 135, seed).mul(0.16)))
  colour = colour.mul(float(1).sub(crack.mul(0.8)))
  colour = mix(colour, vec3(0.014, 0.014, 0.016), seal)
  const base = mix(vec3(0.2, 0.17, 0.13), vec3(0.3, 0.27, 0.22), fract(rubble.z.mul(7.7))).mul(loose.mul(0.5).add(0.6))
  colour = mix(colour, base, hole)

  let rough: F = mix(mix(float(0.5), float(0.82), bare), float(0.62), float(1).sub(stone))
  rough = rough.add(dust.mul(0.14)).add(plucked.mul(0.1))
  rough = mix(rough, float(0.3), seal)
  rough = mix(rough, float(0.95), hole)

  return {
    albedo: clamp(colour, 0, 1),
    height: sat(mm.add(HEIGHT_LOW_MM).div(HEIGHT_RANGE_MM)),
    roughness: clamp(rough, 0.2, 1),
  }
}
