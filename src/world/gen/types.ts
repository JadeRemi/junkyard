import type { District } from './districts'
import type { Container } from './containers'
import type { Obstacle } from './obstacles'
import type { Water } from './water'

/** How a stretch of road is carried: on the ground, on fill, in a cut, or in the air. */
export type Carriage = 'grade' | 'embankment' | 'cutting' | 'viaduct'

export type RoadKind = 'loop' | 'secondary' | 'ramp'

/** A road as a table of stations at a fixed spacing: the one truth for mesh, collision, map and reset. */
export interface Road {
  kind: RoadKind
  closed: boolean
  /** Metres between stations. */
  spacing: number
  count: number
  /** Paved width, metres. */
  width: number
  x: Float32Array
  z: Float32Array
  /** Road surface height, metres. */
  y: Float32Array
  /** Signed curvature, 1/m; positive turns left when travelling up the stations. */
  curvature: Float32Array
  /** Cross-slope as a ratio, signed like the curvature: the outside of the bend is the high side. */
  bank: Float32Array
  /** Index into `CARRIAGES`. */
  carriage: Uint8Array
  /** How much of the city lies around this station, 0..1. */
  city: Float32Array
  /** How broken the surface is here: 0 sound .. 1 cracked through, patched and breaking up. */
  wear: Float32Array
  /** How much sand has drifted over it: 0 none .. 1 buried to the lane lines. */
  sand: Float32Array
  /** Spans that have come down: from the station where the deck still hangs on its pier to the station where its other end lies on the ground. */
  fallen?: Array<[number, number]>
  /** Stretches where the divider down the middle has gone, as stations from and to: a way across to the other side. */
  gaps?: Array<[number, number]>
}

export const CARRIAGES: Carriage[] = ['grade', 'embankment', 'cutting', 'viaduct']

export type SiteType = 'ruin' | 'camp' | 'scrap' | 'yard' | 'works' | 'wreck' | 'depot'
export const SITE_TYPES: SiteType[] = ['ruin', 'camp', 'scrap', 'yard', 'works', 'wreck', 'depot']

/** A place in the wastes worth driving to. */
export interface Site {
  id: number
  type: SiteType
  x: number
  z: number
  radius: number
}

/** Where one road passes over another. */
export interface Crossing {
  /** Index into `WorldData.roads` of the road on top, and its station there. */
  over: number
  overStation: number
  under: number
  underStation: number
  x: number
  z: number
}

export interface Terrain {
  /** Samples per side; the map spans `size` metres, centred on the origin. */
  resolution: number
  size: number
  height: Float32Array
  /** 0 open waste .. 1 deep in the city. */
  city: Float32Array
  /** What the ground is: 1 a bare rock face, about 0.5 scree under one, 0 open ground. */
  rock: Float32Array
  /** Where rock stands as a face, 0..1, and how far the ground under it was lowered, metres: see `world/volume/crag.ts`. */
  gate?: Float32Array
  crag?: Float32Array
  /** Height of the water's surface over each sample, and a little way under its banks; far below the ground where there is none. */
  water?: Float32Array
}

/** An old two-lane road out to a site: a line of points an even step apart, lying on the ground. */
export interface Track {
  /** The site it was laid for. */
  site: number
  width: number
  spacing: number
  count: number
  x: Float32Array
  y: Float32Array
  z: Float32Array
}

export interface WorldData {
  seed: number
  size: number
  terrain: Terrain
  /** The loop first, then the secondary highways. */
  roads: Road[]
  crossings: Crossing[]
  sites: Site[]
  tracks: Track[]
  /** The parts of the city, each with a character of its own. */
  districts: District[]
  /** The city's streets, in the same form as the old roads; `site` is −1. */
  streets: Track[]
  /** Where old roads and streets come onto the highways. */
  exits: Exit[]
  /** Holes in the road surface: where, how wide, how deep, metres. */
  potholes: Pothole[]
  obstacles: Obstacle[]
  /** Shipping containers, wherever they lie. */
  containers: Container[]
  /** Rivers and the lakes they end in. */
  water: Water
}

/** A hole worn through the surface of a road. */
export interface Pothole {
  x: number
  y: number
  z: number
  radius: number
  depth: number
}

/** A way off a highway: its parapet is open here on one side and a lane ramps up to it. */
export interface Exit {
  /** Index into `WorldData.roads` and the station there. */
  road: number
  station: number
  /** +1 on the highway's right when travelling up the stations, −1 on its left. */
  side: 1 | -1
  /** Which lane meets it, and which of the lane's ends. */
  kind: 'track' | 'street' | 'ramp' | 'break'
  lane: number
  end: 0 | 1
  /** Stations either side of `station` left open; a short gap where not given. */
  span?: number
}

/** Numbers the generator is held to; the specs read the same ones. */
export const RULES = {
  size: 12800,
  terrainResolution: 1024,
  spacing: 4,
  loopRadius: { min: 450, secondaryMin: 300 },
  loopLength: { min: 19000, max: 27000 },
  /** Steepest road, rise over run. */
  grade: 0.05,
  /** Tightest crest or dip, metres: at 330 km/h a tighter crest would lift the car off its tyres. */
  verticalRadius: 1300,
  maxBank: 0.08,
  /** Curves at or inside this radius carry full bank. */
  fullBankRadius: 700,
  clearance: 6.5,
  border: 700,
}

/** Bank a curve should carry for its curvature: proportional up to the cap, on the side that helps. */
export function bankFor(curvature: number): number {
  return Math.sign(curvature) * RULES.maxBank * Math.min(1, Math.abs(curvature) * RULES.fullBankRadius)
}
