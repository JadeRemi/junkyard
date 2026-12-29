import { attribute, bumpMap, color, float, mix, mx_noise_float, normalLocal, normalWorld, positionLocal, smoothstep, step, texture, time, uniform, vec2, vec3 } from 'three/tsl'
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, type Node, Color } from 'three/webgpu'
import type { MaterialSet } from '../render/materials/procedural/bake'
import { worley } from '../render/materials/procedural/noise'
import { surfaceWeather } from '../render/materials/surface'

type F = Node<'float'>

/** How dirty everything that wears this layer is, 0 showroom .. 1 caked. Shared, so one dial moves all of it. */
export const dirtiness = uniform(0.85)

/** How badly the glass is cracked, 0 whole .. 1 crazed all over. */
export const glassCracks = uniform(0)
/** The colour the car is painted, under everything the years have done to it. */
export const paintColour = uniform(new Color(0x7b8a88))

/**
 * The baked grime tile read on a shape that has no useful UVs: projected along each of the object's
 * own three axes and mixed by which way the surface faces. Returns the dirt's colour and how thick
 * it is at this point, at the tile's full sharpness.
 */
function grimeAt(set: MaterialSet, scale: number): { colour: Node<'vec3'>; thickness: F; rough: F } {
  const p = positionLocal.div(set.tileMetres * scale)
  const facing = normalLocal.abs().pow(vec3(6, 6, 6))
  const w = facing.div(facing.x.add(facing.y).add(facing.z))
  const read = (tex: MaterialSet['colour']): Node<'vec4'> =>
    texture(tex, p.zy).mul(w.x).add(texture(tex, p.xz).mul(w.y)).add(texture(tex, p.xy).mul(w.z))
  const c = read(set.colour)
  const d = read(set.detail)
  return { colour: c.rgb.mul(c.rgb), thickness: c.a, rough: d.b }
}

/** How much of the layer shows where: a level the dirt's thickness is cut at, lower where it should be thicker. */
function coverage(thickness: F, amount: F): { on: F; relief: F } {
  // The level falls as the amount rises: first only the thickest drops show, then everything.
  const level = float(1.02).sub(amount.mul(1.02))
  const on = smoothstep(level, level.add(0.035), thickness)
  return { on, relief: on.mul(thickness.sub(level).max(0)) }
}

/**
 * The car's paint as it is after years in the waste. Under everything, a matte metallic with a fine
 * orange-peel. On it, a layer of dried mud and dust with real thickness, read from a baked tile at
 * full sharpness: drops, crust and flakes with hard edges, thickest low on the flanks and behind the
 * wheels, thinning upward to single spots; dust the same way on whatever faces the sky. Rain thins
 * the dust and turns what is left dark and glossy.
 * `sill` and `belt` are the heights of the body's underside and shoulder; `axles` where the wheels are.
 */
export function carPaint(hex: number, grime: MaterialSet, sill: number, belt: number, axles: number[], nose: number): MeshPhysicalNodeMaterial {
  const material = new MeshPhysicalNodeMaterial({ metalness: 0.3, roughness: 0.6, clearcoat: 0.14, clearcoatRoughness: 0.4 })
  const p = positionLocal
  const height = p.y.sub(sill).div(belt - sill)
  const wet = surfaceWeather.wetness

  // Which way a point faces decides how marks run on it: along the car on its flanks and decks, across it on nose and tail.
  const flank = normalLocal.x.abs().greaterThan(0.55)
  const deck = normalLocal.y.abs().greaterThan(0.6)
  const along = flank.select(p.z, p.x)
  const upright = float(1).sub(smoothstep(0.35, 0.8, normalLocal.y.abs()))

  // Where dirt gathers: low down, behind each wheel, and on what faces up.
  let spray: F = float(0)
  for (const z of axles) spray = spray.add(smoothstep(1.6, 0.25, p.z.sub(z + 0.6).abs()).mul(0.5))
  const low = smoothstep(1.25, 0.05, height)
  const up = smoothstep(0.2, 0.9, normalWorld.y)
  // Rain has run down the upright panels in channels and taken the dust with it; between them it dried in tear lines.
  const run = mx_noise_float(vec3(along.mul(26), p.y.mul(1.1), 4.2)).mul(0.5).add(0.5)
  const thread = mx_noise_float(vec3(along.mul(95), p.y.mul(2.6), 9.1)).mul(0.5).add(0.5)
  const washed = smoothstep(0.55, 0.8, run).mul(upright)
  const tears = smoothstep(0.6, 0.82, thread.mul(0.65).add(run.oneMinus().mul(0.35)))
    .mul(upright)
    .mul(smoothstep(0.2, 0.9, height))
    .mul(float(1).sub(smoothstep(1.0, 1.08, height)))
    .mul(dirtiness)
  const amount = low
    .mul(0.85)
    .add(spray.mul(smoothstep(1.3, 0.1, height)))
    .add(up.mul(0.78))
    .mul(dirtiness.mul(1.25))
    .mul(float(1).sub(wet.mul(0.35)))
    .mul(float(1).sub(washed.mul(0.5)))
    .clamp(0, 1)

  const mud = grimeAt(grime, 1)
  const speck = grimeAt(grime, 0.37)
  const layer = coverage(mud.thickness, amount)
  // Fine spatter reaches further up than the heavy mud, and a little of it is everywhere.
  const spots = coverage(speck.thickness, amount.mul(0.9).max(dirtiness.mul(0.42)).mul(float(1).sub(wet.mul(0.3))))
  const on = layer.on.max(spots.on.mul(0.85))
  const relief = layer.relief.add(spots.relief.mul(0.4))

  // The paint itself: panels a shade apart, one door replaced from another car, the decks bleached by the sun.
  // Each pressed panel has aged its own way: a band of the car a shade lighter or darker than the next, and mottled within.
  const band = p.z.div(0.86).floor().add(step(0, p.x).mul(7.3))
  const aged = band.mul(12.9898).sin().mul(43758.5453).fract().sub(0.5).mul(0.3)
  const panels = mx_noise_float(vec3(p.x.mul(0.9), p.y.mul(0.6), p.z.mul(1.4))).mul(0.14).add(aged)
  const swapped = step(-0.42, p.z).mul(step(p.z, 0.44)).mul(step(0.5, normalLocal.x)).mul(step(p.y, belt - 0.02))
  const bleached = up.mul(mx_noise_float(p.mul(1.7)).mul(0.35).add(0.6)).clamp(0, 1)
  // The colour is the car's own to change: read each frame, so a respray shows at once.
  paintColour.value.setHex(hex)
  const fresh = mix(paintColour, color(0x70493c), swapped).mul(float(1).add(panels))
  const grey = fresh.r.add(fresh.g).add(fresh.b).div(3)
  const base = mix(mix(fresh, vec3(grey, grey, grey).mul(1.5).add(0.02), bleached.mul(0.42)), mud.colour.mul(0.5), tears.mul(0.5))
  // What lies on top is dry pale dust; what is thrown up from below is darker earth.
  const dust = mix(mud.colour, vec3(0.47, 0.41, 0.32), up.mul(0.75))
  const dirt = mix(dust, speck.colour, spots.on.mul(float(1).sub(layer.on))).mul(mix(1, 0.45, wet))

  // Scratches: the seams of long thin cells, so each is a hairline running a hand or an arm's length, in patches.
  const across = deck.select(p.x, p.y)
  const lengthwise = deck.select(p.z, along)
  const lines = worley(vec2(lengthwise.mul(1.7).add(mx_noise_float(p.mul(3.1)).mul(0.5)), across.mul(48)), vec2(4096, 4096), vec2(5.3, 2.1))
  const scuffed = smoothstep(0.0, 0.45, mx_noise_float(vec3(p.z.mul(1.3), p.y.mul(2.2), p.x.mul(1.3))))
  const scratch = float(1).sub(smoothstep(0.0, 0.055, lines.y.sub(lines.x))).mul(step(lines.z, 0.55)).mul(scuffed)
  // Stone chips: thick on the nose and behind the wheels, a few everywhere.
  const face = deck.select(p.xz, flank.select(p.zy, p.xy))
  const pits = worley(face.mul(95), vec2(4096, 4096), vec2(1.7, 8.9))
  const peppered = smoothstep(nose + 1.2, nose + 0.1, p.z).mul(0.2).add(spray.mul(smoothstep(0.9, 0.1, height)).mul(0.24)).add(low.mul(0.05)).add(0.01)
  const chip = step(pits.z, peppered).mul(float(1).sub(smoothstep(0.1, 0.32, pits.x)))

  // Where the body has been hit: the paint is scuffed to primer round the blow and scraped to bright
  // steel at its centre, in the grain of the dirt tile so the edge is ragged, and no dirt is left on it.
  const battered = attribute('wear', 'float')
  const struck = battered.add(speck.thickness.sub(0.35).mul(0.45))
  const ragged = struck.add(scratch.mul(0.3)).add(chip.mul(0.4))
  const primed = smoothstep(0.12, 0.3, ragged)
  const bare = smoothstep(0.45, 0.7, ragged)
  // Bare steel does not stay bright: chips, old scratches and the lowest edge of every panel have rusted.
  const seeded = smoothstep(0.05, 0.6, mx_noise_float(p.mul(5.5)))
  const edge = smoothstep(0.17, 0.0, height).mul(smoothstep(0.3, 0.7, speck.thickness))
  // And in places it has gone through the paint in whole patches, ragged at the edge, worst low down and round the arches.
  const patchy = mx_noise_float(p.mul(2.3)).mul(0.5).add(0.5).add(low.mul(0.16)).add(spray.mul(0.12))
  const blotch = smoothstep(0.6, 0.66, patchy.add(speck.thickness.sub(0.5).mul(0.22)))
  const rust = chip.mul(0.9).add(scratch.mul(0.3)).add(edge.mul(0.7)).mul(seeded).add(blotch.mul(0.92)).mul(float(1).sub(smoothstep(0.3, 0.6, battered))).clamp(0, 1)
  const rusty = mix(vec3(0.3, 0.13, 0.05), vec3(0.16, 0.07, 0.035), mx_noise_float(p.mul(60)).mul(0.5).add(0.5))
  const scraped = mix(mix(mix(base, vec3(0.36, 0.35, 0.33), primed), vec3(0.62, 0.62, 0.6), bare), rusty, rust)
  const clean = on.mul(float(1).sub(smoothstep(0.12, 0.3, struck)))

  material.colorNode = mix(scraped, dirt, clean)
  const lacquer = float(0.58).add(mx_noise_float(p.mul(7)).mul(0.05)).add(bleached.mul(0.22)).add(tears.mul(0.25))
  const worked = mix(mix(lacquer, float(0.3), bare).add(primed.mul(float(1).sub(bare)).mul(0.35)), float(0.93), rust)
  material.roughnessNode = mix(worked, mix(mud.rough, float(0.3), wet.mul(0.8)), clean).clamp(0.06, 1)
  material.metalnessNode = mix(float(0.3).mul(float(1).sub(primed)), float(0.95), bare).mul(float(1).sub(rust)).mul(float(1).sub(clean))
  material.clearcoatNode = float(0.14)
    .mul(float(1).sub(on))
    .mul(float(1).sub(primed))
    .mul(float(1).sub(bleached.mul(0.7)))
    .mul(float(1).sub(tears.mul(0.6)))
    .add(wet.mul(0.4))
    .clamp(0, 1)
  material.clearcoatRoughnessNode = mix(float(0.4), float(0.05), wet)
  // Relief: the dirt stands on the paint, scratches and chips are cut into it, rust scales up out of it,
  // scraped metal is scored along the car — all far coarser than the lacquer's own peel.
  const scored = mx_noise_float(vec3(p.x.mul(240), p.y.mul(240), p.z.mul(6))).mul(bare).mul(0.004)
  const cut = scratch.mul(-0.002).add(chip.mul(-0.0035)).add(rust.mul(mx_noise_float(p.mul(140)).mul(0.5).add(0.5)).mul(0.004))
  // Pressed steel is never flat: panels are faintly wavy, and years of knocks have left shallow dings.
  const wavy = mx_noise_float(p.mul(5.5)).mul(0.0022).add(mx_noise_float(p.mul(17)).mul(0.0009))
  const dings = worley(face.mul(6.5), vec2(4096, 4096), vec2(2.9, 4.4))
  const dinged = step(dings.z, 0.3).mul(smoothstep(0.42, 0.0, dings.x)).mul(-0.0035)
  const peel = mx_noise_float(p.mul(260)).mul(0.0006)
  material.normalNode = bumpMap(relief.mul(float(1).sub(primed)).mul(0.11).add(scored).add(cut.mul(float(1).sub(clean))).add(wavy).add(dinged).add(peel), float(1))
  return material
}

/** Any other part — trim, glass, rubber, metal — carrying the same layer, sharp, with thickness. */
export function worn(hex: number, grime: MaterialSet, roughness: number, metalness: number, dusty: number, emissive?: { hex: number; intensity: number }, marked = true): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ metalness })
  if (emissive) {
    material.emissive.setHex(emissive.hex)
    material.emissiveIntensity = emissive.intensity
  }
  const wet = surfaceWeather.wetness
  const up = smoothstep(0.1, 0.9, normalWorld.y)
  const amount = up.mul(0.55).add(0.22).mul(dusty).mul(dirtiness.mul(1.3)).mul(float(1).sub(wet.mul(0.35))).clamp(0, 1)
  const mud = grimeAt(grime, 0.6)
  const layer = coverage(mud.thickness, amount)
  // Knocks and rubs: metal parts chip and the chips rust; plastic and rubber scuff pale. Rubbed patches lose their finish.
  const p = positionLocal
  const flank = normalLocal.x.abs().greaterThan(0.55)
  const face = normalLocal.y.abs().greaterThan(0.6).select(p.xz, flank.select(p.zy, p.xy))
  const pits = worley(face.mul(70), vec2(4096, 4096), vec2(6.1, 3.3))
  const chip = marked ? step(pits.z, 0.03).mul(float(1).sub(smoothstep(0.1, 0.3, pits.x))) : float(0)
  const rubbed = marked ? smoothstep(0.25, 0.7, mx_noise_float(p.mul(9))).mul(0.5) : float(0)
  const own = color(hex)
  const mark = metalness > 0.3 ? mix(vec3(0.3, 0.13, 0.05), vec3(0.17, 0.08, 0.04), mx_noise_float(p.mul(80)).mul(0.5).add(0.5)) : own.mul(1.35).add(0.02)
  // Unmarked finishes take the plain values: a blend of nothing but constants is refused by Firefox's shader validator.
  const surface = marked ? mix(own.mul(float(1).sub(rubbed.mul(0.18))), mark, chip) : own
  material.colorNode = mix(surface, mud.colour.mul(mix(1, 0.45, wet)), layer.on)
  const finish = marked ? mix(float(roughness).add(rubbed.mul(0.22)), float(0.9), chip) : float(roughness)
  material.roughnessNode = mix(finish, mix(mud.rough, float(0.3), wet.mul(0.8)), layer.on).clamp(0.04, 1)
  material.metalnessNode = float(metalness).mul(float(1).sub(chip)).mul(float(1).sub(layer.on))
  // Cast and moulded parts have a grain of their own, coarser the rougher the finish.
  const grain = marked ? mx_noise_float(p.mul(190)).mul(0.0005 + roughness * 0.0012).add(mx_noise_float(p.mul(38)).mul(0.0008)) : float(0)
  material.normalNode = bumpMap(layer.relief.mul(0.09).add(chip.mul(-0.003).mul(float(1).sub(layer.on))).add(grain.mul(float(1).sub(layer.on))), float(1))
  return material
}

/**
 * The glass: dark, dirty at the edges, and — once it has been hit — cracked. Cracks are the borders
 * between cells of a cellular pattern; a cell cracks free when the damage passes the cell's own
 * number, so the crazing spreads patch by patch instead of fading in.
 */
export function glassMaterial(grime: MaterialSet, pane?: MaterialSet): MeshStandardNodeMaterial {
  const material = worn(0x06090c, grime, 0.07, 0, 0.5, undefined, false)
  const base = material.colorNode as Node<'vec3'>
  const rough = material.roughnessNode as Node<'float'>
  const facing = normalLocal.abs()
  const flat = facing.x.greaterThan(facing.y.max(facing.z)).select(positionLocal.zy, facing.y.greaterThan(facing.z).select(positionLocal.xz, positionLocal.xy))
  const big = worley(flat.mul(7), vec2(4096, 4096), vec2(3.1, 7.7))
  const fine = worley(flat.mul(26), vec2(4096, 4096), vec2(9.3, 1.9))
  const broken = step(big.z, glassCracks)
  const line = float(1).sub(smoothstep(0, 0.035, big.y.sub(big.x))).mul(step(big.z, glassCracks.mul(1.6)))
  const craze = float(1).sub(smoothstep(0, 0.06, fine.y.sub(fine.x))).mul(broken)
  const crack = line.max(craze.mul(0.8)).clamp(0, 1)
  let colour: Node<'vec3'> = base
  let dull: Node<'float'> = rough
  if (pane) {
    // What years have left on the pane: dust thickest low down, the cleaner streaks rain ran in, rings where drops
    // dried, a few scratches — read from the pane's own tile, laid up the glass.
    const laid = flat.div(pane.tileMetres)
    const film = texture(pane.colour, laid)
    const finish = texture(pane.detail, laid).b
    const dirt = finish.sub(0.04).div(0.7).clamp(0, 1)
    colour = mix(colour, film.rgb.mul(film.rgb), dirt.mul(0.8))
    dull = dull.max(finish)
  }
  // Rain stands on glass as beads: more of them the wetter it is, the larger ones creeping down the pane. Each is a
  // small lens — bright where it catches the sky, and smooth where the dusty glass round it is not.
  const wet = surfaceWeather.wetness
  const still = worley(flat.mul(46), vec2(4096, 4096), vec2(5.3, 2.1))
  const creeping = worley(vec2(flat.x.mul(19), flat.y.mul(19).add(time.mul(0.9))), vec2(4096, 4096), vec2(8.7, 4.4))
  const bead = smoothstep(0.1, 0.22, still.x).oneMinus().mul(step(still.z, wet.mul(0.7))).max(smoothstep(0.14, 0.3, creeping.x).oneMinus().mul(step(creeping.z, wet.mul(0.35))))
  material.colorNode = mix(mix(colour, vec3(0.62, 0.66, 0.68), crack.mul(0.75)), vec3(0.34, 0.39, 0.44), bead.mul(0.55))
  material.roughnessNode = mix(mix(dull, float(0.55), crack.max(broken.mul(0.35))), float(0.03), bead)
  return material
}
