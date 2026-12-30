/**
 * Every sound the game can make, and the recordings each is made from.
 *
 * Each sound is one or more files under `sounds/`. A file named in `RECORDED` is a recording and is
 * fetched; any other is made by the game itself from the recipe for its name (`synth.ts`), so every
 * sound here is heard whether or not anyone has recorded it. Several files for one sound are variants: one is drawn each time, never the
 * same twice running, and played at a pitch and loudness drawn within the ranges given, so that no
 * two shots, knocks or footfalls are alike. Recordings are used as they are — 44.1 or 48 kHz, 16 bit
 * or better, Ogg Vorbis or Opus at a rate that leaves no artefact, or FLAC.
 */
export type Bus = 'car' | 'world' | 'ambient'

export interface SoundDef {
  /** Files, relative to `sounds/`. */
  files: string[]
  bus: Bus
  /** Played round and round until stopped. Its start is drawn afresh each time, so two of the same are never in step. */
  loop?: boolean
  gain: number
  /** Least and most it is played at, as a ratio of its own pitch, and of its own loudness. */
  pitch?: [number, number]
  vary?: [number, number]
  /** Heard at full within the first distance, metres, and not at all beyond the second. Not given, it has no place: it is heard the same everywhere. */
  reach?: [number, number]
  /** Which is kept when there are more sounds than voices: higher over lower. */
  priority: number
  /** For a running thing recorded at several speeds: the value each file was recorded at, in the order of `files`. */
  recordedAt?: number[]
}

/**
 * The files that are there as recordings under `public/sounds/`. A sound's file that is not named here is not
 * asked for from the server at all: it is made by `synth.ts`. None are recordings yet.
 */
export const RECORDED: readonly string[] = []

export const SOUNDS = {
  // The car.
  engine: { files: ['car/engine-1200.ogg', 'car/engine-2600.ogg', 'car/engine-4200.ogg', 'car/engine-6200.ogg'], bus: 'car', loop: true, gain: 0.7, priority: 9, recordedAt: [1200, 2600, 4200, 6200] },
  engineLoad: { files: ['car/intake-2600.ogg', 'car/intake-5200.ogg'], bus: 'car', loop: true, gain: 0.5, priority: 8, recordedAt: [2600, 5200] },
  tyresRoad: { files: ['car/tyres-asphalt.ogg'], bus: 'car', loop: true, gain: 0.45, priority: 6 },
  tyresEarth: { files: ['car/tyres-gravel.ogg'], bus: 'car', loop: true, gain: 0.5, priority: 6 },
  tyresWet: { files: ['car/tyres-wet.ogg'], bus: 'car', loop: true, gain: 0.45, priority: 6 },
  skid: { files: ['car/skid-1.ogg', 'car/skid-2.ogg'], bus: 'car', loop: true, gain: 0.6, priority: 7 },
  windRush: { files: ['car/wind-rush.ogg'], bus: 'car', loop: true, gain: 0.5, priority: 5 },
  jet: { files: ['car/jet.ogg'], bus: 'car', loop: true, gain: 0.8, priority: 8 },
  leap: { files: ['car/leap-1.ogg', 'car/leap-2.ogg'], bus: 'car', gain: 0.8, pitch: [0.94, 1.06], vary: [0.85, 1], priority: 7 },
  landing: { files: ['car/landing-1.ogg', 'car/landing-2.ogg', 'car/landing-3.ogg'], bus: 'car', gain: 0.9, pitch: [0.9, 1.08], vary: [0.7, 1], priority: 7 },
  blow: { files: ['car/blow-1.ogg', 'car/blow-2.ogg', 'car/blow-3.ogg', 'car/blow-4.ogg'], bus: 'car', gain: 1, pitch: [0.86, 1.1], vary: [0.6, 1], priority: 9 },
  thump: { files: ['car/thump-1.ogg', 'car/thump-2.ogg', 'car/thump-3.ogg'], bus: 'car', gain: 1, pitch: [0.88, 1.08], vary: [0.6, 1], priority: 9 },
  plantHit: { files: ['world/plant-1.ogg', 'world/plant-2.ogg', 'world/plant-3.ogg'], bus: 'car', gain: 0.8, pitch: [0.85, 1.15], vary: [0.5, 1], priority: 6 },
  scrape: { files: ['car/scrape.ogg'], bus: 'car', loop: true, gain: 0.6, priority: 6 },
  gearChange: { files: ['car/shift-1.ogg', 'car/shift-2.ogg'], bus: 'car', gain: 0.4, pitch: [0.96, 1.05], vary: [0.8, 1], priority: 4 },
  // The gun.
  shot: { files: ['gun/shot-1.ogg', 'gun/shot-2.ogg', 'gun/shot-3.ogg', 'gun/shot-4.ogg', 'gun/shot-5.ogg'], bus: 'car', gain: 0.9, pitch: [0.95, 1.05], vary: [0.85, 1], priority: 8 },
  casing: { files: ['gun/casing-1.ogg', 'gun/casing-2.ogg', 'gun/casing-3.ogg'], bus: 'world', gain: 0.35, pitch: [0.9, 1.15], vary: [0.5, 1], reach: [1.5, 18], priority: 2 },
  ricochet: { files: ['gun/ricochet-1.ogg', 'gun/ricochet-2.ogg', 'gun/ricochet-3.ogg'], bus: 'world', gain: 0.6, pitch: [0.85, 1.2], vary: [0.6, 1], reach: [6, 220], priority: 5 },
  impactHard: { files: ['gun/impact-concrete-1.ogg', 'gun/impact-concrete-2.ogg', 'gun/impact-concrete-3.ogg'], bus: 'world', gain: 0.6, pitch: [0.9, 1.12], vary: [0.6, 1], reach: [5, 200], priority: 4 },
  impactSoft: { files: ['gun/impact-earth-1.ogg', 'gun/impact-earth-2.ogg'], bus: 'world', gain: 0.5, pitch: [0.9, 1.12], vary: [0.6, 1], reach: [4, 150], priority: 3 },
  barrelHot: { files: ['gun/overheat.ogg'], bus: 'car', gain: 0.6, priority: 6 },
  // Out in the world.
  rotors: { files: ['world/rotors-small.ogg', 'world/rotors-heavy.ogg'], bus: 'world', loop: true, gain: 0.7, reach: [10, 320], priority: 5 },
  droneShot: { files: ['world/drone-shot-1.ogg', 'world/drone-shot-2.ogg'], bus: 'world', gain: 0.7, pitch: [0.95, 1.06], vary: [0.8, 1], reach: [12, 420], priority: 7 },
  droneDown: { files: ['world/drone-crash-1.ogg', 'world/drone-crash-2.ogg'], bus: 'world', gain: 0.9, pitch: [0.9, 1.08], reach: [10, 380], priority: 7 },
  rocketLaunch: { files: ['world/rocket-launch-1.ogg', 'world/rocket-launch-2.ogg'], bus: 'world', gain: 0.9, pitch: [0.92, 1.08], reach: [14, 520], priority: 8 },
  grenadeThrow: { files: ['world/grenade-throw-1.ogg', 'world/grenade-throw-2.ogg'], bus: 'world', gain: 0.7, pitch: [0.9, 1.12], reach: [8, 220], priority: 6 },
  fenceDown: { files: ['world/fence-1.ogg', 'world/fence-2.ogg', 'world/fence-3.ogg'], bus: 'car', gain: 0.75, pitch: [0.88, 1.14], vary: [0.5, 1], priority: 6 },
  river: { files: ['world/river.ogg'], bus: 'world', loop: true, gain: 0.6, priority: 4 },
  wade: { files: ['car/wade.ogg'], bus: 'car', loop: true, gain: 0.7, priority: 6 },
  propKnock: { files: ['world/knock-1.ogg', 'world/knock-2.ogg', 'world/knock-3.ogg', 'world/knock-4.ogg'], bus: 'world', gain: 0.7, pitch: [0.8, 1.2], vary: [0.4, 1], reach: [4, 120], priority: 5 },
  shatter: { files: ['world/shatter-1.ogg', 'world/shatter-2.ogg'], bus: 'world', gain: 0.8, pitch: [0.9, 1.1], reach: [5, 160], priority: 6 },
  thunder: { files: ['world/thunder-1.ogg', 'world/thunder-2.ogg', 'world/thunder-3.ogg'], bus: 'ambient', gain: 1, pitch: [0.9, 1.05], vary: [0.6, 1], priority: 8 },
  find: { files: ['world/find-taken.ogg'], bus: 'car', gain: 0.6, priority: 6 },
  // What a place sounds like, standing still.
  bedWaste: { files: ['ambient/waste.ogg'], bus: 'ambient', loop: true, gain: 0.5, priority: 3 },
  bedCity: { files: ['ambient/city-empty.ogg'], bus: 'ambient', loop: true, gain: 0.5, priority: 3 },
  bedWind: { files: ['ambient/wind.ogg'], bus: 'ambient', loop: true, gain: 0.6, priority: 3 },
  bedRain: { files: ['ambient/rain.ogg'], bus: 'ambient', loop: true, gain: 0.7, priority: 4 },
  bedRainRoof: { files: ['ambient/rain-under-cover.ogg'], bus: 'ambient', loop: true, gain: 0.6, priority: 4 },
  bedNight: { files: ['ambient/night.ogg'], bus: 'ambient', loop: true, gain: 0.4, priority: 2 },
} satisfies Record<string, SoundDef>

export type SoundName = keyof typeof SOUNDS
export const SOUND_NAMES = Object.keys(SOUNDS) as SoundName[]
