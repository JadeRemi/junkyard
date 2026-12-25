import { Color, type WebGPURenderer } from 'three/webgpu'
import { ASPHALT_TILE_METRES, asphaltSurface } from '../render/materials/procedural/asphalt'
import { TileBaker, type MaterialSet } from '../render/materials/procedural/bake'
import { concreteSurface, FACADE_TILE_METRES } from '../render/materials/procedural/concrete'
import { EARTH_TILE_METRES, earthSurface } from '../render/materials/procedural/earth'
import { GRIME_TILE_METRES, grimeSurface } from '../render/materials/procedural/grime'
import { METAL_TILE_METRES, metalSurface } from '../render/materials/procedural/metal'
import type { TileGenerator } from '../render/materials/procedural/tile'

export type MaterialName = 'board' | 'panel' | 'ribbed' | 'cast' | 'facade' | 'asphalt' | 'earth' | 'sheet' | 'plate' | 'hull' | 'grime'

interface Recipe {
  generate: TileGenerator
  tileMetres: number
  tone: Color
}

const CONCRETE_TILE = 4

const RECIPES: Record<MaterialName, Recipe> = {
  board: { generate: (i) => concreteSurface('board', i, CONCRETE_TILE), tileMetres: CONCRETE_TILE, tone: new Color(0.47, 0.455, 0.43) },
  panel: { generate: (i) => concreteSurface('panel', i, CONCRETE_TILE), tileMetres: CONCRETE_TILE, tone: new Color(0.52, 0.515, 0.5) },
  ribbed: { generate: (i) => concreteSurface('ribbed', i, CONCRETE_TILE), tileMetres: CONCRETE_TILE, tone: new Color(0.44, 0.43, 0.41) },
  cast: { generate: (i) => concreteSurface('cast', i, CONCRETE_TILE), tileMetres: CONCRETE_TILE, tone: new Color(0.4, 0.395, 0.385) },
  facade: { generate: (i) => concreteSurface('facade', i, FACADE_TILE_METRES), tileMetres: FACADE_TILE_METRES, tone: new Color(0.46, 0.45, 0.43) },
  asphalt: { generate: asphaltSurface, tileMetres: ASPHALT_TILE_METRES, tone: new Color(0.42, 0.42, 0.42) },
  earth: { generate: earthSurface, tileMetres: EARTH_TILE_METRES, tone: new Color(0.36, 0.285, 0.195) },
  sheet: { generate: (i) => metalSurface('sheet', i), tileMetres: METAL_TILE_METRES, tone: new Color(0.3, 0.33, 0.3) },
  plate: { generate: (i) => metalSurface('plate', i), tileMetres: METAL_TILE_METRES, tone: new Color(0.42, 0.2, 0.12) },
  hull: { generate: (i) => metalSurface('plate', i), tileMetres: METAL_TILE_METRES, tone: new Color(0.16, 0.24, 0.3) },
  grime: { generate: grimeSurface, tileMetres: GRIME_TILE_METRES, tone: new Color(0.2, 0.158, 0.11) },
}

export const MATERIAL_NAMES = Object.keys(RECIPES) as MaterialName[]

/** Every baked tile the scenes use. */
export class Materials {
  private readonly bakers = new Map<MaterialName, TileBaker>()

  constructor(renderer: WebGPURenderer, size: number) {
    for (const name of MATERIAL_NAMES) {
      const recipe = RECIPES[name]
      this.bakers.set(name, new TileBaker(renderer, recipe.generate, size, recipe.tileMetres))
    }
  }

  set(name: MaterialName): MaterialSet {
    return this.bakers.get(name)!.set
  }

  bake(age: number, damage: number, seed: number): void {
    MATERIAL_NAMES.forEach((name, i) => this.bakers.get(name)!.bake({ age, damage, tone: RECIPES[name].tone, seed: seed + i * 5 }))
  }

  dispose(): void {
    for (const baker of this.bakers.values()) baker.dispose()
  }
}
