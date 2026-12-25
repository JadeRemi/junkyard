import { float, max, normalize, texture, uniform, uv, vec2, vec3, vec4, sqrt } from 'three/tsl'
import {
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  NodeMaterial,
  QuadMesh,
  RenderTarget,
  RepeatWrapping,
  UnsignedByteType,
  Vector2,
  Vector3,
  type Color,
  type Texture,
  type WebGPURenderer,
} from 'three/webgpu'
import type { F } from './noise'
import { HEIGHT_RANGE_MM, type TileGenerator } from './tile'

export interface TileLook {
  age: number
  damage: number
  tone: Color
  seed: number
}

/** A finished tile. `colour` holds albedo (square-root encoded) and height; `detail` holds normal xy, roughness, occlusion. */
export interface MaterialSet {
  colour: Texture
  detail: Texture
  tileMetres: number
}

const AO_DIRECTIONS = 8
const AO_RADII = [2.5, 8]

function target(size: number, half: boolean, mips: boolean): RenderTarget {
  const rt = new RenderTarget(size, size, { depthBuffer: false, type: half ? HalfFloatType : UnsignedByteType })
  rt.texture.wrapS = rt.texture.wrapT = RepeatWrapping
  rt.texture.magFilter = LinearFilter
  rt.texture.minFilter = mips ? LinearMipmapLinearFilter : LinearFilter
  rt.texture.generateMipmaps = mips
  rt.texture.anisotropy = mips ? 16 : 1
  return rt
}

/** Draws one material's tile on the GPU. Re-run `bake` whenever the look changes. */
export class TileBaker {
  readonly set: MaterialSet

  private readonly age = uniform(0)
  private readonly damage = uniform(0)
  private readonly tone = uniform(new Vector3(0.5, 0.5, 0.5))
  private readonly seed = uniform(new Vector2())
  private readonly field: RenderTarget
  private readonly colour: RenderTarget
  private readonly detail: RenderTarget
  private readonly fieldMaterial = new NodeMaterial()
  private readonly colourMaterial = new NodeMaterial()
  private readonly detailMaterial = new NodeMaterial()
  private readonly quad = new QuadMesh(this.fieldMaterial)

  constructor(
    private readonly renderer: WebGPURenderer,
    generate: TileGenerator,
    size: number,
    tileMetres: number,
  ) {
    this.field = target(size, true, false)
    this.colour = target(size, false, true)
    this.detail = target(size, false, true)
    this.set = { colour: this.colour.texture, detail: this.detail.texture, tileMetres }

    const surface = generate({ uv: uv(), age: this.age, damage: this.damage, tone: this.tone, seed: this.seed })
    this.fieldMaterial.fragmentNode = vec4(surface.height, surface.roughness, 0, 1)
    this.colourMaterial.fragmentNode = vec4(sqrt(surface.albedo), surface.height)

    // Normal and occlusion come from the finished height, read at full float precision.
    const texel = 1 / size
    const metresPerTexel = tileMetres / size
    const rise = HEIGHT_RANGE_MM / 1000
    const at = (dx: number, dy: number): F => texture(this.field.texture, uv().add(vec2(dx * texel, dy * texel))).x
    const centre = texture(this.field.texture, uv())
    const slopeX = at(1, 0).sub(at(-1, 0)).mul(rise / (2 * metresPerTexel))
    const slopeY = at(0, 1).sub(at(0, -1)).mul(rise / (2 * metresPerTexel))
    const normal = normalize(vec3(slopeX.negate(), slopeY.negate(), 1))
    let shade: F = float(0)
    for (const radius of AO_RADII) {
      for (let k = 0; k < AO_DIRECTIONS; k++) {
        const a = ((k + (radius > 4 ? 0.5 : 0)) / AO_DIRECTIONS) * Math.PI * 2
        const tangent = at(Math.cos(a) * radius, Math.sin(a) * radius)
          .sub(centre.x)
          .mul(rise / (radius * metresPerTexel))
        shade = shade.add(max(tangent, 0).div(tangent.abs().add(1)))
      }
    }
    const occlusion = float(1).sub(shade.div(AO_DIRECTIONS * AO_RADII.length).mul(1.5)).clamp(0, 1)
    this.detailMaterial.fragmentNode = vec4(normal.xy.mul(0.5).add(0.5), centre.y, occlusion)
  }

  bake(look: TileLook): void {
    this.age.value = look.age
    this.damage.value = look.damage
    this.tone.value.set(look.tone.r, look.tone.g, look.tone.b)
    this.seed.value.set((look.seed * 7.31) % 53, (look.seed * 3.17) % 47)
    const previous = this.renderer.getRenderTarget()
    this.draw(this.fieldMaterial, this.field)
    this.draw(this.colourMaterial, this.colour)
    this.draw(this.detailMaterial, this.detail)
    this.renderer.setRenderTarget(previous)
  }

  dispose(): void {
    this.field.dispose()
    this.colour.dispose()
    this.detail.dispose()
    this.fieldMaterial.dispose()
    this.colourMaterial.dispose()
    this.detailMaterial.dispose()
  }

  private draw(material: NodeMaterial, into: RenderTarget): void {
    this.quad.material = material
    this.renderer.setRenderTarget(into)
    this.quad.render(this.renderer)
  }
}
