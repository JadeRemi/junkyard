import { Color, type RenderTarget, type WebGPURenderer } from 'three/webgpu'
import { ASPHALT_TILE_METRES, asphaltSurface } from '../render/materials/procedural/asphalt'
import { fieldTarget, TileBaker, type MaterialSet } from '../render/materials/procedural/bake'
import { concreteSurface, FACADE_TILE_METRES } from '../render/materials/procedural/concrete'
import { EARTH_TILE_METRES, earthSurface } from '../render/materials/procedural/earth'
import { GRIME_TILE_METRES, grimeSurface } from '../render/materials/procedural/grime'
import { METAL_TILE_METRES, metalSurface } from '../render/materials/procedural/metal'
import { GLASS_TILE_METRES, glassSurface } from '../render/materials/procedural/glass'
import { RUBBER_TILE_METRES, rubberSurface } from '../render/materials/procedural/rubber'
import { ROCK_TILE_METRES, rockSurface } from '../render/materials/procedural/rock'
import type { TileGenerator } from '../render/materials/procedural/tile'

export type MaterialName = 'board' | 'panel' | 'ribbed' | 'cast' | 'facade' | 'asphalt' | 'earth' | 'rock' | 'rubber' | 'glass' | 'sheet' | 'plate' | 'hull' | 'grime'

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
  rock: { generate: rockSurface, tileMetres: ROCK_TILE_METRES, tone: new Color(0.53, 0.42, 0.32) },
  rubber: { generate: rubberSurface, tileMetres: RUBBER_TILE_METRES, tone: new Color(0.085, 0.085, 0.09) },
  glass: { generate: glassSurface, tileMetres: GLASS_TILE_METRES, tone: new Color(0.1, 0.13, 0.14) },
  sheet: { generate: (i) => metalSurface('sheet', i), tileMetres: METAL_TILE_METRES, tone: new Color(0.3, 0.33, 0.3) },
  plate: { generate: (i) => metalSurface('plate', i), tileMetres: METAL_TILE_METRES, tone: new Color(0.42, 0.2, 0.12) },
  hull: { generate: (i) => metalSurface('plate', i), tileMetres: METAL_TILE_METRES, tone: new Color(0.16, 0.24, 0.3) },
  grime: { generate: grimeSurface, tileMetres: GRIME_TILE_METRES, tone: new Color(0.2, 0.158, 0.11) },
}

export const MATERIAL_NAMES = Object.keys(RECIPES) as MaterialName[]

/** Every baked tile the scenes use. */
export class Materials {
  private readonly bakers = new Map<MaterialName, TileBaker>()

  private readonly field: RenderTarget

  constructor(renderer: WebGPURenderer, size: number) {
    this.field = fieldTarget(size)
    for (const name of MATERIAL_NAMES) {
      const recipe = RECIPES[name]
      this.bakers.set(name, new TileBaker(renderer, recipe.generate, size, recipe.tileMetres, this.field))
    }
  }

  /** Every tile's shaders made ready, one tile after another, the page awake between them. */
  async compile(report: (done: number, of: number) => Promise<void>): Promise<void> {
    let done = 0
    for (const name of MATERIAL_NAMES) {
      await this.bakers.get(name)!.compile()
      await report(++done, MATERIAL_NAMES.length)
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
    this.field.dispose()
  }
}
