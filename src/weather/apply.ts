import { Color } from 'three/webgpu'
import { copyAmbience, type Ambience } from '../render/ambience'
import type { Surface } from '../vehicle/tyre'
import type { WeatherParams } from './weather'

const GREY = new Color(0.42, 0.44, 0.47)
const OCHRE = new Color(0.62, 0.5, 0.33)

/** A place's clear-day air as the weather leaves it: clouded over, dimmed, thickened, greyed or turned to dust. */
export function weathered(base: Ambience, w: WeatherParams): Ambience {
  const a = copyAmbience(base)
  a.cloudCoverage = Math.min(1, Math.max(base.cloudCoverage * (1 - w.dark), w.cover))
  a.sunStrength = base.sunStrength * w.sun
  a.skyLight = base.skyLight * w.ambient * (1 - w.dark * 0.3)
  a.hazeDensity = base.hazeDensity * w.fog
  a.hazeCap = Math.min(0.985, base.hazeCap + (1 - base.hazeCap) * Math.min(1, (w.fog - 1) / 5))
  a.hazeColour.copy(base.hazeColour).lerp(GREY, w.dark * 0.8).lerp(OCHRE, w.dust * 0.85)
  a.hazeSunColour.copy(base.hazeSunColour).lerp(a.hazeColour, Math.min(1, w.dark + w.dust * 0.6))
  a.saturation = base.saturation * (1 - w.dark * 0.3)
  a.tint.copy(base.tint).lerp(new Color(0.95, 0.98, 1.03), w.dark * 0.6).lerp(new Color(1.1, 0.98, 0.8), w.dust * 0.6)
  // Under heavy cloud the eye opens up a little, though never enough to make a storm look like noon.
  a.exposure = base.exposure * (1 + w.dark * 0.45)
  a.bloom = base.bloom * (1 - w.dark * 0.5)
  return a
}

/** A surface as it grips when wet: water takes most from hard smooth ground, least from loose earth. */
export function wetted(surface: Surface, wetness: number, puddles: number, hard: boolean): Surface {
  const loss = hard ? 0.28 * wetness + 0.08 * puddles : 0.1 * wetness
  return { grip: surface.grip * (1 - loss), rollingResistance: surface.rollingResistance * (1 + (hard ? 0.1 : 0.5) * wetness) }
}
