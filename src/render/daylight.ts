import { Color } from 'three/webgpu'
import { copyAmbience, type Ambience } from './ambience'

const LATITUDE = (45 * Math.PI) / 180
const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Where the sun stands at an hour of the day, at 45° north on an equinox. Degrees; azimuth clockwise from north. */
export function sunAt(hour: number): { elevation: number; azimuth: number } {
  const h = ((hour - 12) / 12) * Math.PI
  const elevation = Math.asin(Math.cos(LATITUDE) * Math.cos(h))
  const azimuth = Math.PI + Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(LATITUDE))
  return { elevation: (elevation * 180) / Math.PI, azimuth: (((azimuth * 180) / Math.PI) % 360 + 360) % 360 }
}

export interface Daylight {
  /** The place's air as it is at this hour. */
  ambience: Ambience
  /** Where the sun really is, for the sky, even below the horizon. */
  sky: { elevation: number; azimuth: number }
  /** 0 full day .. 1 full night. */
  night: number
}

const DUSK = new Color(1, 0.5, 0.26)
const MOON = new Color(0.6, 0.7, 1)
const NIGHT_HAZE = new Color(0.02, 0.028, 0.045)

/**
 * A place's daytime air carried through the day: the sun sinks and reddens, the light hands over to
 * the moon, the sky's own light fades, and the eye opens up — though never enough to make night grey.
 */
export function daylight(base: Ambience, hour: number): Daylight {
  const sun = sunAt(hour)
  const el = sun.elevation
  const day = smooth(-7, 5, el)
  const low = 1 - smooth(2, 30, el)
  const a = copyAmbience(base)

  const sunUp = smooth(-3, 12, el)
  const moonUp = smooth(-4, -11, el)
  if (sunUp >= moonUp * 0.05) {
    a.sunElevation = Math.max(el, 2.5)
    a.sunAzimuth = sun.azimuth
    a.sunStrength = base.sunStrength * Math.max(0.0001, sunUp) ** 0.8
    a.sunColour.copy(base.sunColour).lerp(DUSK, low * 0.8)
  } else {
    a.sunElevation = Math.min(55, Math.max(14, -el * 0.9 + 8))
    a.sunAzimuth = (sun.azimuth + 180) % 360
    a.sunStrength = 0.3 * moonUp
    a.sunColour.copy(MOON)
  }

  a.skyLight = base.skyLight * (0.17 + 0.83 * day)
  // The eye opens up twice: a little whenever the sun is low and its light arrives at a slant, and
  // much more once it has gone.
  a.exposure = base.exposure * (2.1 - 1.1 * day) * (1 + 1.5 * (1 - smooth(1, 26, el)) * day)
  // Thinner toward evening than at noon would suggest: a low sun shining through thick haze turns the
  // whole view to milk.
  a.hazeDensity = base.hazeDensity * (1 - low * 0.45)
  a.hazeColour.copy(base.hazeColour).lerp(DUSK, low * day * 0.25).lerp(NIGHT_HAZE, 1 - day)
  a.hazeSunColour.copy(base.hazeSunColour).lerp(DUSK, low * 0.6).lerp(NIGHT_HAZE, 1 - day)
  a.saturation = base.saturation * (0.7 + 0.3 * day)
  a.bloom = base.bloom * (1.8 - 0.8 * day)
  a.tint.copy(base.tint).lerp(new Color(0.82, 0.9, 1.08), (1 - day) * 0.8)
  return { ambience: a, sky: sun, night: 1 - day }
}

export function clockText(hour: number): string {
  const h = Math.floor(hour) % 24
  const m = Math.floor((hour - Math.floor(hour)) * 60)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}
