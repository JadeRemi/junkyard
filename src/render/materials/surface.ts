import { abs, attribute, dFdx, dFdy, exp, float, fract, inverseSqrt, max, min, mix, mx_noise_float, normalMap, normalViewGeometry, normalWorldGeometry, positionView, positionViewDirection, positionWorld, smoothstep, sqrt, step, texture, uniform, uv, vec2, vec3 } from 'three/tsl'
import { MeshStandardNodeMaterial, type Node } from 'three/webgpu'
import type { MaterialSet } from './procedural/bake'
import type { F, V2, V3 } from './procedural/noise'

/** Shared by every world material: what the weather has left on surfaces. */
export const surfaceWeather = {
  /** 0 dry .. 1 soaked. */
  wetness: uniform(0),
  /** 0 none .. 1 standing water wherever it can lie. */
  puddles: uniform(0),
}

const sat = (x: F): F => x.clamp(0, 1)

interface Shading {
  albedo: V3
  roughness: F
  /** Extra standing-water level from the shape of the thing, 0..1. */
  basin: F
}

interface Context {
  /** Mesh UV, metres. */
  metres: V2
  /** The tile's own height at this point, 0..1. */
  height: F
}

export interface SurfaceOptions {
  /** How much the material drinks: concrete darkens a lot when wet, bitumen hardly at all. */
  porosity?: number
  /**
   * Lay the tile over itself, shifted, and show one or the other in slow irregular patches, so its
   * one-off features (a patch, a pothole, a big stone) stop lining up every tile. Only for materials
   * with no grid of their own: a shifted copy of boards or window bays would not line up.
   */
  scatter?: boolean
  /** How deep the tile's relief is drawn, metres. Larger than life on purpose: at life size it would not read. */
  depth?: number
  /** Changes made to the tile by the thing it is on, before the weather. */
  overlay?: (shading: Shading, context: Context) => Shading
}

/** A lit material over a baked tile. Mesh UVs are in metres. */
export function surfaceMaterial(set: MaterialSet, options: SurfaceOptions = {}): MeshStandardNodeMaterial {
  const porosity = options.porosity ?? 0.85
  const material = new MeshStandardNodeMaterial()
  const flatUv = uv()
  const distance = positionView.z.negate()

  // Depth. The tile's height map is not only for lighting: the surface is drawn as if it really had
  // that relief. Looking across it, what is seen at a point lies further along the line of sight the
  // lower it is — so the texture is read from where that line meets the height, not from the flat
  // face. The frame that turns the line of sight into the surface's own directions is built from how
  // position and UV change across the screen, so no mesh needs tangents.
  const face = normalViewGeometry
  const dp1 = dFdx(positionView)
  const dp2 = dFdy(positionView)
  const du1 = dFdx(flatUv)
  const du2 = dFdy(flatUv)
  const p2n = dp2.cross(face)
  const np1 = face.cross(dp1)
  const tangent = p2n.mul(du1.x).add(np1.mul(du2.x))
  const bitangent = p2n.mul(du1.y).add(np1.mul(du2.y))
  const unit = inverseSqrt(max(tangent.dot(tangent), bitangent.dot(bitangent)).max(1e-12))
  const eye = positionViewDirection
  const slant = vec2(eye.dot(tangent.mul(unit)), eye.dot(bitangent.mul(unit))).div(eye.dot(face).max(0.3))
  const relief = options.depth ?? 0.07
  const close = float(1).sub(smoothstep(5, 30, distance))
  // Two steps: read the height, step to where the sight line would be at that height, read again.
  const first = texture(set.colour, flatUv.div(set.tileMetres)).a
  const guess = flatUv.sub(slant.mul(float(1).sub(first)).mul(relief).mul(close))
  const second = texture(set.colour, guess.div(set.tileMetres)).a
  const metres = flatUv.sub(slant.mul(float(1).sub(first.add(second).mul(0.5))).mul(relief).mul(close))

  // Sharpness. Mip-mapping blurs a little early on surfaces seen at a slant; the bias takes it back.
  const sharp = float(-0.65)
  const read = (at: Node<'vec2'>): { colour: Node<'vec4'>; detail: Node<'vec4'> } => ({
    colour: texture(set.colour, at).bias(sharp),
    detail: texture(set.detail, at).bias(sharp),
  })
  const at = metres.div(set.tileMetres)
  let { colour, detail } = read(at)
  if (options.scatter) {
    // The tile laid over itself, shifted. One or the other shows, never a blend of the two — a blend
    // of two different patterns is a blur — and the edge between them follows the surface's own
    // relief, so it hides along stones and cracks.
    const other = read(at.add(vec2(0.37, 0.61)))
    const field = mx_noise_float(positionWorld.xz.mul(0.09)).add(mx_noise_float(positionWorld.xz.mul(0.31)).mul(0.5))
    const pick = smoothstep(-0.015, 0.015, field.add(other.colour.a.sub(colour.a).mul(0.35)))
    colour = mix(colour, other.colour, pick)
    detail = mix(detail, other.detail, pick)
  }
  // Distance. A tile sharp enough to stand on has nothing left to show at forty metres: its grain is
  // smaller than a pixel and averages to a flat tone. So further away the same tile is read several
  // times larger and takes over — the eye gets grain at every range, and the repeat is broken twice.
  const spread = options.scatter ? 5.3 : 3
  const wide = read((options.scatter ? vec2(metres.y, metres.x.negate()) : metres).div(set.tileMetres * spread).add(vec2(0.19, 0.43)))
  const away = smoothstep(6, 34, distance).mul(0.82)
  colour = mix(colour, wide.colour, away)
  detail = mix(detail, wide.detail, away)

  const height = colour.a
  const up = sat(normalWorldGeometry.y)
  const wet = surfaceWeather.wetness
  const drift = mx_noise_float(positionWorld.mul(0.13)).mul(0.07).add(mx_noise_float(positionWorld.mul(0.021)).mul(0.06)).add(1)

  // Nothing outdoors is one clean value. Broad stains come and go over metres; dirt settles wherever
  // the baked occlusion says there is a hollow; and roughness wanders, so highlights break up.
  const stain = smoothstep(0.1, 0.75, mx_noise_float(positionWorld.mul(0.55)).mul(0.6).add(mx_noise_float(positionWorld.mul(2.1)).mul(0.4)).add(0.45))
  const hollow = float(1).sub(detail.a).mul(1.6).clamp(0, 1)
  const grime = stain.mul(0.2).add(hollow.mul(0.3)).clamp(0, 0.5)
  const patchy = mx_noise_float(positionWorld.mul(31)).mul(0.07).add(mx_noise_float(positionWorld.mul(5.3)).mul(0.05))
  let shading: Shading = {
    // Hollows are darker than the occlusion map alone makes them: light does not get into a crack.
    albedo: colour.rgb.mul(colour.rgb).mul(drift).mul(mix(0.62, 1.08, smoothstep(0.25, 0.6, height))).mul(float(1).sub(grime)).mul(mix(vec3(1, 1, 1), vec3(0.93, 0.88, 0.8), stain.mul(0.6))),
    roughness: detail.b.add(patchy).add(grime.mul(0.12)).clamp(0.05, 1),
    basin: float(0),
  }
  if (options.overlay) shading = options.overlay(shading, { metres, height })

  // Lows get wet first and dry last; water stands as a film in the grain's lows while the peaks stay matt.
  const damp = sat(wet.mul(1.7).sub(height.mul(0.75).mul(float(1).sub(wet))))
  const film = damp.mul(float(1).sub(smoothstep(0.25, 0.8, height))).mul(mix(0.5, 1, up))
  // Water stands only where the ground dips: a slow field stands in for the slab's own unevenness.
  const dips = mx_noise_float(positionWorld.xz.mul(0.37)).mul(0.5).add(mx_noise_float(positionWorld.xz.mul(1.9)).mul(0.12)).add(0.5)
  const depth = surfaceWeather.puddles.mul(0.62).add(dips).add(shading.basin).sub(1).sub(height.sub(0.44).mul(0.6))
  const pool = smoothstep(0, 0.05, depth).mul(smoothstep(0.82, 0.97, normalWorldGeometry.y)).mul(step(0.01, surfaceWeather.puddles))

  let albedo = shading.albedo.mul(mix(1, mix(0.78, 0.5, porosity), damp))
  albedo = mix(albedo, albedo.mul(0.68).add(vec3(0.01, 0.012, 0.014)), pool)

  let rough: F = shading.roughness
  rough = mix(rough.mul(mix(1, 0.7, damp)), 0.16, film.mul(0.85))
  rough = mix(rough, 0.035, pool)

  const flat = float(1).sub(film.mul(0.5)).mul(float(1).sub(pool))
  // The baked relief, stood up harder than it was measured so it reads at driving distance, plus a
  // fine grain that only exists close to the eye: near, every surface has tooth; far, it would only shimmer.
  const near = float(1).sub(smoothstep(6, 28, positionView.z.negate()))
  const grain = vec2(mx_noise_float(positionWorld.mul(140)), mx_noise_float(positionWorld.mul(140).add(vec3(17.3, 5.1, 9.7)))).mul(0.07).mul(near)
  const xy = detail.rg.mul(2).sub(1).mul(2.3).add(grain).clamp(-0.97, 0.97).mul(flat)
  const z = sqrt(float(1).sub(xy.dot(xy)).clamp(0, 1))

  material.colorNode = albedo
  material.roughnessNode = rough
  material.metalnessNode = float(0)
  material.aoNode = mix(detail.a, 1, pool)
  material.normalNode = normalMap(vec3(xy, z).mul(0.5).add(0.5))
  return material
}

export interface RoadLayout {
  /** Paved width, metres; UV x runs across it from 0. */
  width: number
  lanes: number
  laneWidth: number
  /** The mesh carries wear and sand per vertex (its colour's red and green), and the road shows them. */
  decays?: boolean
}

/**
 * Asphalt as a road: what traffic and paint add to the tile. UV x is metres across, UV y metres along.
 * Two polished wheel tracks and an oil line per lane, edge lines and dashed dividers worn to patches,
 * dust blown onto the shoulders, and ruts that hold water.
 */
export function roadMaterial(set: MaterialSet, layout: RoadLayout): MeshStandardNodeMaterial {
  const shoulder = (layout.width - layout.lanes * layout.laneWidth) / 2
  return surfaceMaterial(set, {
    porosity: 0.35,
    scatter: true,
    depth: 0.08,
    overlay: (shading, { metres, height }) => {
      const across = metres.x.sub(shoulder)
      const lane = across.div(layout.laneWidth)
      const inLanes = step(0, across).mul(step(across, layout.lanes * layout.laneWidth))
      const fromCentre = fract(lane).sub(0.5).mul(layout.laneWidth)
      const track = exp(abs(fromCentre).sub(0.85).div(0.3).pow(2).negate()).mul(inLanes)
      const oil = exp(fromCentre.div(0.28).pow(2).negate()).mul(inLanes)
      const patchy = mx_noise_float(vec3(metres.x.mul(0.5), metres.y.mul(0.045), 3.1)).mul(0.5).add(0.5)

      let albedo = shading.albedo.mul(float(1).add(track.mul(0.14))).mul(float(1).sub(oil.mul(patchy).mul(0.3)))
      let roughness = shading.roughness.sub(track.mul(0.13)).sub(oil.mul(patchy).mul(0.1))

      // How this stretch has aged, as the level's generator decided it.
      const aged = layout.decays ? attribute('color', 'vec3') : vec3(0, 0, 0)
      const wear = aged.x
      const sand = aged.y
      // Wear: the surface breaks into darker, rougher islands with pale dusty cracks between, and
      // bleaches where it has not broken.
      const islands = mx_noise_float(vec3(metres.mul(0.42), 2.2)).mul(0.6).add(mx_noise_float(vec3(metres.mul(1.9), 6.1)).mul(0.4)).add(0.5)
      // Only the worst stretches break up at all; cracks are fine lines, not a pattern.
      const worst = smoothstep(0.4, 0.75, wear)
      const broken = smoothstep(0.62, 0.74, islands).mul(worst)
      const veins = smoothstep(0.965, 0.995, float(1).sub(mx_noise_float(vec3(metres.mul(6.5), 9.4)).abs())).mul(smoothstep(0.25, 0.7, wear))
      albedo = mix(albedo, albedo.mul(0.78), broken)
      albedo = mix(albedo, vec3(0.16, 0.15, 0.135), veins.mul(0.45))
      albedo = mix(albedo, albedo.mul(1.15).add(0.008), wear.mul(float(1).sub(broken)).mul(0.4))
      roughness = roughness.add(broken.mul(0.1)).add(veins.mul(0.06))

      // Paint: lines sit where the layout says; what is left of them is what the stone tops have not shed.
      const half = 0.075
      const line = (centre: F): F => float(1).sub(smoothstep(half - 0.012, half + 0.012, abs(centre)))
      const edges = max(line(across), line(across.sub(layout.lanes * layout.laneWidth)))
      const nearest = abs(fract(lane.add(0.5)).sub(0.5)).mul(layout.laneWidth)
      const inner = step(0.5, lane).mul(step(lane, layout.lanes - 0.5))
      const dash = step(fract(metres.y.div(18)), 6 / 18)
      const dividers = line(nearest).mul(inner).mul(dash)
      const worn = mx_noise_float(vec3(metres.mul(1.7), 7.3)).mul(0.5).add(mx_noise_float(vec3(metres.mul(9), 1.9)).mul(0.25)).add(0.5)
      const kept = smoothstep(0.42, 0.62, worn.add(float(0.55).sub(height).mul(0.9)))
      const paint = max(edges, dividers).mul(kept).mul(float(1).sub(wear.mul(0.8)))
      albedo = mix(albedo, vec3(0.5, 0.49, 0.45).mul(worn.mul(0.3).add(0.75)), paint.mul(0.92))
      roughness = mix(roughness, 0.62, paint)

      // Dust and grit drift onto the shoulders and against the edge.
      const toEdge = min(metres.x, float(layout.width).sub(metres.x))
      const drift = float(1).sub(smoothstep(0, shoulder + 0.6, toEdge)).mul(mx_noise_float(vec3(metres.mul(0.35), 5.5)).mul(0.5).add(0.6))
      const settled = sat(drift.mul(1.5).sub(height.mul(0.7)))
      albedo = mix(albedo, vec3(0.27, 0.225, 0.17), settled.mul(0.8))
      roughness = mix(roughness, 0.95, settled)

      // Sand: blown across in tongues, lying deepest in the lows of the surface, burying the lines.
      const tongues = mx_noise_float(vec3(metres.x.mul(0.16), metres.y.mul(0.05), 4.4)).mul(0.6).add(mx_noise_float(vec3(metres.mul(0.9), 8.8)).mul(0.25)).add(0.5)
      const buried = sat(sand.mul(1.5).add(tongues).sub(1).mul(2.2).sub(height.sub(0.44).mul(1.2)))
      albedo = mix(albedo, vec3(0.3, 0.25, 0.185).mul(mx_noise_float(vec3(metres.mul(7), 1.3)).mul(0.12).add(1)), buried)
      roughness = mix(roughness, 0.96, buried)

      return { albedo, roughness: roughness.clamp(0.2, 1), basin: track.mul(0.22).sub(buried) }
    },
  })
}
