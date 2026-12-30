import { cameraPosition, dot, exp, float, fog, max, min, mix, normalize, positionWorld, pow, uniform } from 'three/tsl'
import { Color, Vector3, type Scene } from 'three/webgpu'

/** The air and light of a place. Every field eases when the place changes. */
export interface Ambience {
  /** Degrees above the horizon and clockwise from north (+z). */
  sunElevation: number
  sunAzimuth: number
  sunStrength: number
  sunColour: Color
  turbidity: number
  rayleigh: number
  mie: number
  cloudCoverage: number
  /** Haze at ground level, per metre, and how fast it thins with height, per metre. */
  hazeDensity: number
  hazeFalloff: number
  /** The most the haze may hide, so the far distance never whites out. */
  hazeCap: number
  hazeColour: Color
  /** Colour the haze takes looking toward the sun. */
  hazeSunColour: Color
  skyLight: number
  exposure: number
  tint: Color
  saturation: number
  bloom: number
  /** Half-width of the ground the sun's shadow map covers, metres. */
  shadowReach: number
}

export type Location = 'yard' | 'badlands' | 'city' | 'world'
export const LOCATIONS: Location[] = ['yard', 'badlands', 'city', 'world']
export const LOCATION_LABELS: Record<Location, string> = { yard: 'Yard', badlands: 'Waste', city: 'City', world: 'World' }
type Place = Exclude<Location, 'world'>

export const AMBIENCE: Record<Place, Ambience> = {
  /* Neutral clear day for judging materials. */
  yard: {
    sunElevation: 34,
    sunAzimuth: 62,
    sunStrength: 5,
    sunColour: new Color(1, 0.95, 0.88),
    turbidity: 2,
    rayleigh: 1,
    mie: 0.005,
    cloudCoverage: 0.4,
    hazeDensity: 0.00045,
    hazeFalloff: 0.012,
    hazeCap: 0.5,
    hazeColour: new Color(0.55, 0.63, 0.74),
    hazeSunColour: new Color(0.9, 0.82, 0.7),
    skyLight: 0.26,
    exposure: 0.36,
    tint: new Color(1, 1, 1),
    saturation: 1,
    bloom: 0.03,
    shadowReach: 20,
  },
  /* Open waste: hard high sun, bleached ground, ochre dust hanging low and thick toward the horizon. */
  badlands: {
    sunElevation: 46,
    sunAzimuth: 205,
    sunStrength: 6.2,
    sunColour: new Color(1, 0.93, 0.8),
    turbidity: 3,
    rayleigh: 1.1,
    mie: 0.006,
    cloudCoverage: 0.12,
    // Thin, and never more than half of what is seen: far ground keeps its own colours and its shadows; it is not painted over.
    hazeDensity: 0.0005,
    hazeFalloff: 0.016,
    hazeCap: 0.5,
    hazeColour: new Color(0.56, 0.54, 0.5),
    hazeSunColour: new Color(0.78, 0.66, 0.48),
    skyLight: 0.27,
    exposure: 0.25,
    tint: new Color(1.05, 1, 0.9),
    saturation: 1,
    bloom: 0.03,
    shadowReach: 110,
  },
  /* Between towers: low sun cut into slabs of light, cold shade, grey smog that swallows the far blocks. */
  city: {
    sunElevation: 21,
    sunAzimuth: 232,
    sunStrength: 5.4,
    sunColour: new Color(1, 0.86, 0.7),
    turbidity: 9,
    rayleigh: 1.6,
    mie: 0.02,
    cloudCoverage: 0.62,
    hazeDensity: 0.0015,
    hazeFalloff: 0.006,
    hazeCap: 0.68,
    hazeColour: new Color(0.47, 0.5, 0.53),
    hazeSunColour: new Color(0.7, 0.6, 0.47),
    skyLight: 0.21,
    exposure: 0.4,
    tint: new Color(0.94, 0.98, 1.04),
    saturation: 0.92,
    bloom: 0.07,
    shadowReach: 300,
  },
}

const NUMBERS = [
  'sunElevation',
  'sunAzimuth',
  'sunStrength',
  'turbidity',
  'rayleigh',
  'mie',
  'cloudCoverage',
  'hazeDensity',
  'hazeFalloff',
  'hazeCap',
  'skyLight',
  'exposure',
  'saturation',
  'bloom',
  'shadowReach',
] as const
const COLOURS = ['sunColour', 'hazeColour', 'hazeSunColour', 'tint'] as const

export function copyAmbience(from: Ambience): Ambience {
  const copy = { ...from }
  for (const key of COLOURS) copy[key] = from[key].clone()
  return copy
}

/** Moves `now` toward `goal` by `share`; returns how far apart they still are, 0 when arrived. */
export function easeAmbience(now: Ambience, goal: Ambience, share: number): number {
  let apart = 0
  for (const key of NUMBERS) {
    const span = Math.abs(goal[key]) + 1e-6
    now[key] += (goal[key] - now[key]) * share
    apart = Math.max(apart, Math.abs(goal[key] - now[key]) / span)
  }
  for (const key of COLOURS) now[key].lerp(goal[key], share)
  return apart < 0.004 ? 0 : apart
}

export function sunDirection(ambience: Ambience, into: Vector3): Vector3 {
  const elevation = (ambience.sunElevation * Math.PI) / 180
  const azimuth = (ambience.sunAzimuth * Math.PI) / 180
  return into.set(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation))
}

/**
 * Haze over everything solid: denser near the ground, thinning with height, lit warm toward the sun.
 * The amount along the view ray is the exact integral of a density that falls off exponentially with
 * height (Wenzel 2006; Quilez, "Better fog"), with extinction capped.
 */
export class Haze {
  private readonly density = uniform(0.001)
  private readonly falloff = uniform(0.01)
  private readonly cap = uniform(0.8)
  private readonly colour = uniform(new Color())
  private readonly sunColour = uniform(new Color())
  private readonly toSun = uniform(new Vector3(0, 1, 0))

  constructor(scene: Scene) {
    const ray = positionWorld.sub(cameraPosition)
    const distance = ray.length()
    const direction = normalize(ray)
    const climb = direction.y.mul(distance).mul(this.falloff)
    const steady = climb.abs().max(1e-3).mul(climb.sign().add(climb.equal(0).select(1, 0)))
    const thinning = float(1).sub(exp(steady.negate())).div(steady)
    const amount = this.density.mul(distance).mul(exp(cameraPosition.y.mul(this.falloff).negate())).mul(thinning)
    const hidden = min(this.cap, float(1).sub(exp(amount.negate())))
    // Only a narrow cone round the sun takes its colour, and only part of the way: looking into a low
    // sun should glow, not bury the road in light.
    const sunward = pow(max(dot(direction, this.toSun), 0), 14).mul(0.55)
    scene.fogNode = fog(mix(this.colour, this.sunColour, sunward), hidden)
  }

  apply(ambience: Ambience, toSun: Vector3): void {
    this.density.value = ambience.hazeDensity
    this.falloff.value = ambience.hazeFalloff
    this.cap.value = ambience.hazeCap
    this.colour.value.copy(ambience.hazeColour)
    this.sunColour.value.copy(ambience.hazeSunColour)
    this.toSun.value.copy(toSun)
  }
}
