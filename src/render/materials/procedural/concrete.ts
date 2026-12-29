import { glassSurface } from './glass'
import { abs, clamp, float, floor, fract, length, max, min, mix, pow, smoothstep, sqrt, step, vec2, vec3 } from 'three/tsl'
import { cells, fbm, noise, type F, type V2, type V3 } from './noise'
import { HEIGHT_LOW_MM, HEIGHT_RANGE_MM, type TileInputs, type TileSurface } from './tile'

/** What the formwork left on the face. */
export type ConcreteForm = 'board' | 'panel' | 'ribbed' | 'cast' | 'facade'

export const CONCRETE_FORMS: ConcreteForm[] = ['board', 'panel', 'ribbed', 'cast']

/** Metres of surface a façade tile covers: two bays by two floors. */
export const FACADE_TILE_METRES = 6.4

interface FormLayer {
  /** Relief the formwork left, mm. */
  relief: F
  /** Brightness factor per board or panel. */
  tint: F
  /** Where dirt gathers: joints, grooves, holes. */
  crevice: F
  /** How closed and smooth the cement skin is. */
  smooth: number
  /** Extra loss of the cement skin from the form itself (hammered rib tips). */
  bared: F
  /** Window glass set into the face, and which of it is smashed out. */
  glass?: F
  smashed?: F
}

const sat = (x: F): F => clamp(x, 0, 1)
const per = (tile: number, metres: number): number => Math.max(1, Math.round(tile / metres))

function boardForm(tile: number, uv: V2, seed: V2): FormLayer {
  const boards = per(tile, 0.15)
  const along = uv.y.mul(boards)
  const id = floor(along)
  const across = fract(along)
  const rand = cells(vec2(0.5, id.add(0.5).div(boards)), 1, boards, 71, seed)
  const offset = fract(rand.z.mul(7.13))
  const grainUv = vec2(uv.x.add(offset), uv.y)
  const grain = float(1).sub(abs(noise(grainUv, 9, boards * 9, 72, seed)))
  const fine = float(1).sub(abs(noise(grainUv, 22, boards * 22, 73, seed)))
  const edge = min(across, float(1).sub(across))
  const fin = float(1).sub(smoothstep(0, 0.06, edge))
  const finBreak = noise(vec2(uv.x, id.div(boards)), 70, boards, 74, seed).mul(0.5).add(0.5)
  return {
    relief: rand.z.sub(0.5).mul(3.6).add(pow(grain, 3).mul(1.3)).add(pow(fine, 4).mul(0.5)).add(fin.mul(finBreak).mul(2.2)),
    tint: float(1).add(offset.sub(0.5).mul(0.22)),
    crevice: fin.mul(0.8),
    smooth: 0.35,
    bared: float(0),
  }
}

function panelForm(tile: number, uv: V2, seed: V2): FormLayer {
  const panels = per(tile, 2)
  const p = uv.mul(panels)
  const f = fract(p)
  const edge = min(min(f.x, float(1).sub(f.x)), min(f.y, float(1).sub(f.y)))
  const joint = float(1).sub(smoothstep(0.002, 0.007, edge))
  const rim = float(1).sub(smoothstep(0, 0.07, edge))
  const rand = cells(floor(p).add(0.5).div(panels), panels, panels, 75, seed)
  const ties = per(tile, 1)
  const c = fract(uv.mul(ties)).sub(0.5)
  const dist = length(c).mul(tile / ties)
  const hole = float(1).sub(smoothstep(0.009, 0.015, dist))
  const collar = float(1).sub(smoothstep(0.015, 0.06, dist))
  return {
    relief: rand.z.sub(0.5).mul(1.6).sub(joint.mul(2.6)).sub(hole.mul(10)),
    tint: float(1).add(fract(rand.z.mul(5.3)).sub(0.5).mul(0.14)),
    crevice: max(max(joint, rim.mul(0.3)), max(hole, collar.mul(0.5))),
    smooth: 0.75,
    bared: float(0),
  }
}

function ribbedForm(tile: number, uv: V2, seed: V2, age: F, damage: F): FormLayer {
  const ribs = per(tile, 0.05)
  const f = fract(uv.x.mul(ribs))
  const fromCentre = abs(f.sub(0.5)).mul(2)
  const profile = sat(float(0.66).sub(fromCentre).div(0.3))
  const struck = fbm(uv, 30, 44, 3, 76, seed).mul(0.5).add(0.5)
  const broken = smoothstep(0.42, 0.7, struck.add(damage.mul(0.45)).add(age.mul(0.12)))
  const chip = noise(uv, 180, 180, 77, seed).mul(0.5).add(0.5)
  return {
    relief: profile.mul(16).mul(float(1).sub(broken.mul(chip.mul(0.35).add(0.2)))),
    tint: float(1),
    crevice: float(1).sub(profile).mul(0.8),
    smooth: 0.5,
    bared: broken.mul(profile),
  }
}

/* Poured in lifts about a metre high: each lift a slightly different mix, a rough seam between them. */
function castForm(tile: number, uv: V2, seed: V2): FormLayer {
  const lifts = per(tile, 1)
  const wander = fbm(uv, 5, 1, 2, 78, seed).mul(0.05)
  const along = uv.y.add(wander).mul(lifts)
  const f = fract(along)
  const rand = cells(vec2(0.5, floor(along).add(0.5).div(lifts)), 1, lifts, 79, seed)
  const seam = float(1).sub(smoothstep(0, 0.035, min(f, float(1).sub(f))))
  const ragged = noise(uv, 90, 90, 80, seed).mul(0.5).add(0.5)
  return {
    relief: rand.z.sub(0.5).mul(1.5).sub(seam.mul(ragged).mul(1.8)),
    tint: float(1).add(fract(rand.z.mul(3.7)).sub(0.5).mul(0.16)),
    crevice: seam.mul(ragged).mul(0.9),
    smooth: 0.2,
    bared: seam.mul(ragged).mul(0.5),
  }
}

/* A wall of window bays, 3.2 m square: a deep opening in each, glass in most, plain panels between. */
function facadeForm(tile: number, uv: V2, seed: V2, damage: F): FormLayer {
  const bays = per(tile, 3.2)
  const p = uv.mul(bays)
  const f = fract(p)
  const rand = cells(floor(p).add(0.5).div(bays), bays, bays, 81, seed)
  const edge = min(min(f.x, float(1).sub(f.x)), min(f.y, float(1).sub(f.y)))
  const joint = float(1).sub(smoothstep(0.002, 0.006, edge))
  const acrossX = abs(f.x.sub(0.5))
  const sill = 0.27
  const head = 0.8
  const opening = float(1)
    .sub(smoothstep(0.34, 0.345, acrossX))
    .mul(smoothstep(sill, sill + 0.005, f.y))
    .mul(float(1).sub(smoothstep(head, head + 0.005, f.y)))
  const below = float(1).sub(smoothstep(0.3, 0.37, acrossX)).mul(float(1).sub(smoothstep(0, sill, f.y)).mul(0.6).add(0.4)).mul(step(f.y, sill))
  const mullion = float(1).sub(smoothstep(0.006, 0.012, abs(acrossX.sub(0.17))))
  return {
    relief: rand.z.sub(0.5).mul(1.4).sub(joint.mul(2.4)),
    tint: float(1).add(fract(rand.z.mul(5.3)).sub(0.5).mul(0.12)),
    crevice: max(joint, below.mul(0.75)),
    smooth: 0.7,
    bared: float(0),
    glass: opening.mul(float(1).sub(mullion.mul(0.85))),
    smashed: step(float(1.02).sub(damage.mul(0.75)), fract(rand.z.mul(9.1))),
  }
}

/**
 * One tileable square of concrete, from noise alone.
 *
 * Built the way the real thing ages: the formwork leaves a relief and a cement skin; air leaves
 * pits; the mix underneath is stones in a sandy matrix; weather wears the skin off and stains it;
 * movement cracks it; rusting steel pushes pieces off and shows through.
 */
export function concreteSurface(form: ConcreteForm, input: TileInputs, tile: number): TileSurface {
  const { uv, age, damage, seed, tone } = input

  const warp = vec2(fbm(uv, 6, 6, 3, 11, seed), fbm(uv, 6, 6, 3, 12, seed)).mul(0.012)
  const uw = uv.add(warp)

  const layer =
    form === 'board'
      ? boardForm(tile, uv, seed)
      : form === 'panel'
        ? panelForm(tile, uv, seed)
        : form === 'ribbed'
          ? ribbedForm(tile, uv, seed, age, damage)
          : form === 'facade'
            ? facadeForm(tile, uv, seed, damage)
            : castForm(tile, uv, seed)

  const undulation = fbm(uv, 3, 3, 3, 1, seed)
  const grain = fbm(uv, 256, 256, 3, 2, seed)
  const cloud = fbm(uw, 2, 2, 2, 3, seed)
  const mottle = fbm(uw, 9, 9, 4, 15, seed)

  // Air pockets against the form: bug holes come in clusters where the pour was poorly vibrated.
  const cluster = smoothstep(0.38, 0.62, fbm(uv, 6, 6, 2, 16, seed).mul(0.5).add(0.5))
  const bug = cells(uv, 70, 70, 4, seed)
  const bugRadius = mix(0.06, 0.24, fract(bug.z.mul(7.3)))
  const bugShape = bug.x.add(noise(uv, 150, 150, 44, seed).mul(0.07))
  const pit = float(1).sub(smoothstep(bugRadius.mul(0.55), bugRadius, bugShape)).mul(step(0.86, bug.z)).mul(cluster.mul(0.85).add(0.15))
  const pin = cells(uv, 190, 190, 5, seed)
  const pinhole = float(1).sub(smoothstep(0.1, 0.2, pin.x)).mul(step(0.9, pin.z)).mul(cluster)

  // The mix under the skin: angular stones packed in a sandy matrix.
  const stones = cells(uw, 200, 200, 6, seed)
  const pebble = smoothstep(0.04, 0.22, stones.y.sub(stones.x)).mul(step(0.3, stones.z))
  const dome = pebble.mul(float(1).sub(stones.x.mul(0.7)))
  const grit = cells(uw, 420, 420, 7, seed)
  const sand = smoothstep(0.2, 0.45, grit.x).oneMinus()

  // Cracks follow the zero lines of a slow, bent field, so they wander and branch instead of closing
  // into cells; a second field decides where each one is let through, so they start and stop.
  const jag = vec2(fbm(uv, 22, 22, 3, 13, seed), fbm(uv, 22, 22, 3, 14, seed)).mul(0.014)
  const cu = uv.add(jag)
  // Distance to a field's zero line in tile units (value over slope), so a crack keeps its width
  // where the field runs flat instead of swelling into a blot.
  const toLine = (field: (at: V2) => F): F => {
    const e = 0.002
    const here = field(cu)
    const slope = length(vec2(field(cu.add(vec2(e, 0))).sub(here), field(cu.add(vec2(0, e))).sub(here))).div(e)
    return abs(here).div(max(slope, 0.6))
  }
  const lineA = toLine((at) => fbm(at, 2, 3, 2, 31, seed, 0.35))
  const lineB = toLine((at) => fbm(at, 3, 2, 2, 34, seed, 0.35))
  const gateA = smoothstep(0, 0.2, fbm(uv, 3, 3, 2, 35, seed).mul(0.5).add(0.5).add(damage.mul(0.7)).sub(0.8))
  const gateB = smoothstep(0, 0.2, fbm(uv, 3, 3, 2, 36, seed).mul(0.5).add(0.5).add(damage.mul(0.7)).sub(0.98))
  const width = mix(0.6, 2.4, damage).mul(noise(uv, 24, 24, 32, seed).mul(0.4).add(0.8)).div(tile * 1000)
  const within = (line: F, reach: F | number): F => float(1).sub(smoothstep(0, reach, line))
  const crack = max(within(lineA, width).mul(gateA), within(lineB, width.mul(0.7)).mul(gateB))
  const crackHalo = max(within(lineA, 0.009).mul(gateA), within(lineB, 0.007).mul(gateB))
  const craze = cells(uw, 19, 19, 9, seed)
  const crazed = smoothstep(0.75, 1.1, age.mul(0.7).add(damage.mul(0.4)).add(fbm(uv, 3, 3, 2, 33, seed).mul(0.4)))
  const hair = float(1).sub(smoothstep(0, 0.025, craze.y.sub(craze.x))).mul(crazed)

  // Spalls: whole pieces pushed off, with a broken, scalloped edge; more of them along cracks.
  const scallop = cells(uw, 16, 16, 17, seed)
  const lump = fbm(uw, 2, 2, 5, 41, seed).mul(0.5).add(0.5).add(crackHalo.mul(0.1)).add(scallop.x.sub(0.5).mul(0.05))
  const threshold = mix(0.9, 0.57, damage)
  const spall = smoothstep(threshold, threshold.add(0.012), lump)
  const deep = smoothstep(threshold.add(0.045), threshold.add(0.1), lump)
  const floorNoise = fbm(uv, 48, 48, 3, 42, seed)

  // Weather takes the cement skin off slowly and unevenly.
  const worn = sat(age.mul(0.55).add(fbm(uv, 7, 7, 3, 43, seed).mul(0.4)).sub(0.36).add(layer.bared))
  const bared = max(spall, worn)

  let mm: F = layer.relief.mul(float(1).sub(spall.mul(0.9)))
  mm = mm.add(undulation.mul(0.9)).add(grain.mul(0.12))
  mm = mm.sub(pit.mul(1.9)).sub(pinhole.mul(0.6))
  mm = mm.sub(spall.mul(deep.mul(6).add(5))).add(spall.mul(floorNoise).mul(1.8))
  mm = mm.sub(worn.mul(0.6)).add(bared.mul(dome).mul(mix(0.5, 2.2, spall))).add(bared.mul(sand).mul(0.25))
  mm = mm.sub(crack.mul(3.5).mul(float(1).sub(spall.mul(0.5)))).sub(hair.mul(0.4))

  // Reinforcement: a mesh of bars a little under the surface, seen where a spall goes deep enough.
  const bar = (coord: F, spacing: number): F => {
    const d = abs(fract(coord.mul(per(tile, spacing))).sub(0.5)).mul(tile / per(tile, spacing))
    return sqrt(sat(float(1).sub(d.div(0.008).mul(d.div(0.008)))))
  }
  const bars = max(bar(uv.y, 0.2), bar(uv.x, 0.25).mul(0.9))
  const barTop = bars.mul(8).sub(12).sub(float(1).sub(deep).mul(100))
  const steel = step(mm, barTop).mul(step(0.05, bars)).mul(deep)
  mm = max(mm, barTop)

  // Colour.
  const base = tone.mul(layer.tint).mul(float(1).add(cloud.mul(0.22)).add(mottle.mul(0.16)).add(grain.mul(0.05)))
  const stoneShade = mix(0.5, 1.15, fract(stones.z.mul(13.1)))
  const stoneColour = mix(vec3(0.3, 0.295, 0.285), vec3(0.45, 0.4, 0.33), fract(stones.z.mul(5.7))).mul(stoneShade)
  const matrix = base.mul(vec3(0.66, 0.63, 0.58)).mul(sand.mul(0.16).add(0.92))
  const insides = mix(matrix, stoneColour, pebble)
  let colour: V3 = mix(base, insides, sat(bared.mul(spall.mul(0.45).add(0.6))))
  colour = colour.mul(float(1).sub(pit.mul(0.25)).sub(pinhole.mul(0.12)))
  colour = colour.mul(float(1).sub(crack.mul(0.75)).sub(hair.mul(0.2)))

  // Dirt: washed down the face in streaks, held in every crevice, lying in broad patches.
  const streak = pow(sat(noise(uv, 46, 2, 51, seed).mul(0.55).add(0.5).add(fbm(uv, 3, 3, 2, 52, seed).mul(0.3))), 2.2)
  const fineStreak = pow(sat(noise(uv, 130, 3, 53, seed).mul(0.5).add(0.5)), 3)
  const patch = sat(fbm(uw, 2, 2, 4, 54, seed).mul(0.6).add(0.5))
  const dirt = sat(age.mul(streak.mul(0.75).add(fineStreak.mul(0.35)).add(patch.mul(0.5)).add(layer.crevice.mul(0.9)).add(pit.mul(0.5))))
  colour = mix(colour, colour.mul(vec3(0.36, 0.335, 0.3)), dirt.mul(0.9))

  // Lime leached out of cracks dries white beside them.
  const leach = age.mul(crackHalo).mul(sat(noise(uv, 60, 4, 55, seed).mul(0.6).add(0.45))).mul(float(1).sub(crack))
  colour = mix(colour, vec3(0.7, 0.69, 0.66), leach.mul(0.3))

  // Growth where it stays damp, pale lichen discs on the oldest faces.
  const dampField = fbm(uw, 3, 3, 4, 56, seed).mul(0.5).add(0.5).add(layer.crevice.mul(0.2))
  const growth = smoothstep(0.56, 0.8, dampField).mul(smoothstep(0.35, 0.9, age))
  colour = mix(colour, colour.mul(vec3(0.5, 0.58, 0.34)), growth.mul(0.6))
  const lichen = cells(uv, 40, 40, 10, seed)
  const disc = float(1).sub(smoothstep(0.16, 0.26, lichen.x)).mul(step(0.82, lichen.z)).mul(smoothstep(0.55, 1, age))
  colour = mix(colour, vec3(0.5, 0.5, 0.4), disc.mul(0.55))

  // Rust: the bars themselves, and what they bleed into the hole around them.
  const rust = vec3(0.17, 0.075, 0.035).mul(floorNoise.mul(0.35).add(1))
  colour = mix(colour, colour.mul(vec3(0.78, 0.6, 0.47)), deep.mul(0.45))
  colour = mix(colour, rust, steel)

  let rough: F = float(0.92 - 0.22 * layer.smooth)
  rough = rough.add(bared.mul(0.08)).add(dirt.mul(0.05)).add(growth.mul(0.06)).add(pit.mul(0.1))
  rough = mix(rough, float(0.78), steel)

  // Glass sits deep in its opening; smashed panes are just the dark behind them.
  if (layer.glass && layer.smashed) {
    // Each pane is glass as glass ages — dust thickest at the foot, rain's streaks, the rings of dried drops,
    // scratches, chips — and no two alike: the same recipe as any other pane, read at a place of its own for each bay.
    const bays = Math.max(1, Math.round(tile / 3.2))
    const bay = uv.mul(bays)
    const which = cells(floor(bay).add(0.5).div(bays), bays, bays, 83, seed).z
    const pane = glassSurface({ uv: fract(bay).add(vec2(fract(which.mul(13.7)), fract(which.mul(7.1)))), age, damage, seed, tone: vec3(0.018, 0.022, 0.026) })
    colour = mix(colour, mix(pane.albedo, vec3(0.006, 0.006, 0.007), layer.smashed), layer.glass)
    rough = mix(rough, mix(pane.roughness, float(0.95), layer.smashed), layer.glass)
    mm = mix(mm, float(-13), layer.glass)
  }

  return {
    albedo: clamp(colour, 0, 1),
    height: sat(mm.add(HEIGHT_LOW_MM).div(HEIGHT_RANGE_MM)),
    roughness: clamp(rough, 0.3, 1),
  }
}
