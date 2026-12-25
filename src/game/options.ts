import { number, oneOf, toggle } from '../core/settings'

/** Everything the player can change in the menu. */
export const OPTIONS = {
  quality: oneOf('medium', ['low', 'medium', 'high'] as const),
  /** Most frames drawn a second; a fast screen otherwise doubles the work for little gain. */
  frameLimit: oneOf('60', ['30', '60', '120', 'off'] as const),
  /** Lower the render scale by itself to hold sixty frames a second. */
  dynamicResolution: toggle(false),
  renderScale: number(1, 0.5, 1),
  /** Multiplies exposure: below 1 darker, above brighter. */
  brightness: number(1, 0.5, 1.5),
  /** Below 1 is a flatter, softer picture; above is punchier. */
  contrast: number(0.94, 0.6, 1.2),
  motionBlur: toggle(true),
  abs: toggle(true),
  traction: toggle(true),
  stability: toggle(true),
  manualGears: toggle(false),
  units: oneOf('kmh', ['kmh', 'mph'] as const),
  mapTurns: toggle(true),
  /** Real minutes one day takes; `off` stops the clock. */
  dayLength: oneOf('48', ['off', '12', '24', '48'] as const),
  weather: oneOf('auto', ['auto', 'clear', 'haze', 'cloudy', 'overcast', 'fog', 'rain', 'storm', 'dust'] as const),
}

export type Units = 'kmh' | 'mph'
