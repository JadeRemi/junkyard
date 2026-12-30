import { number, oneOf, toggle } from '../core/settings'

/** Everything the player can change in the menu. */
export const OPTIONS = {
  quality: oneOf('medium', ['low', 'medium', 'high'] as const),
  /** Most frames drawn a second; a fast screen otherwise doubles the work for little gain. */
  frameLimit: oneOf('60', ['30', '60', '120', 'off'] as const),
  /** Lower the render scale by itself to hold sixty frames a second. */
  holdFrameRate: toggle(true),
  renderScale: number(1, 0.5, 1),
  /** Multiplies exposure: below 1 darker, above brighter. */
  brightness: number(1, 0.5, 1.5),
  /** Below 1 is a flatter, softer picture; above is punchier. */
  contrast: number(0.94, 0.6, 1.2),
  motionBlur: toggle(true),
  /** How loud the sound is when it is on. Whether it is on is not kept: it starts off, every time. */
  volume: number(0.8, 0, 1),
  /** How edges are smoothed: within each frame, or over several. */
  antialias: oneOf('fxaa', ['fxaa', 'temporal'] as const),
  /** Wet ground, water, glass and bright metal mirror what is round them. */
  reflections: toggle(false),
  abs: toggle(true),
  traction: toggle(true),
  stability: toggle(true),
  manualGears: toggle(false),
  units: oneOf('kmh', ['kmh', 'mph'] as const),
  mapTurns: toggle(true),
  /** Whether the car's place is written under the minimap. */
  coords: toggle(true),
  /** Whether a travel point must be driven to before it can be travelled to. Off: all are known from the start. */
  travelFound: toggle(false),
  /** Whether the map shows only what the car has been near. */
  fog: toggle(true),
  /** Which of the upgrades that are owned are on the car. */
  barOn: toggle(true),
  chainsOn: toggle(true),
  jetOn: toggle(true),
  /** The colour the car is painted, and which body parts are on it; only what is owned shows. */
  paint: oneOf('grey', ['grey', 'sand', 'olive', 'oxide', 'signal', 'night', 'bone', 'black'] as const),
  rack: toggle(false),
  wing: toggle(false),
  steps: toggle(false),
  snorkel: toggle(false),
  /** How the headlamps were last set, and which view the car was last driven from: both come back as they were left. */
  headlamps: oneOf('normal', ['normal', 'far', 'dim'] as const),
  view: oneOf('chase', ['chase', 'cockpit'] as const),
  /** Real minutes one day takes; `off` stops the clock. */
  dayLength: oneOf('48', ['off', '12', '24', '48'] as const),
  weather: oneOf('auto', ['auto', 'clear', 'haze', 'cloudy', 'overcast', 'fog', 'rain', 'storm', 'dust'] as const),
}

export type Units = 'kmh' | 'mph'
