import type { F, V2, V3 } from './noise'

/** Heights are built in millimetres and stored as 0..1 over this window. */
export const HEIGHT_LOW_MM = 15
export const HEIGHT_RANGE_MM = 34

/** What every tile generator is given. */
export interface TileInputs {
  /** 0..1 across the tile. */
  uv: V2
  /** 0 fresh .. 1 decades in the weather. */
  age: F
  /** 0 sound .. 1 falling apart. */
  damage: F
  /** Base colour of the material, linear. */
  tone: V3
  /** Moves every noise layer; two numbers below ~60. */
  seed: V2
}

/** What every tile generator returns. */
export interface TileSurface {
  /** Linear albedo. */
  albedo: V3
  /** 0..1 over the height window. */
  height: F
  roughness: F
}

export type TileGenerator = (input: TileInputs) => TileSurface
