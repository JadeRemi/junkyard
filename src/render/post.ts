import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { ao } from 'three/addons/tsl/display/GTAONode.js'
import { motionBlur } from 'three/addons/tsl/display/MotionBlur.js'
import { float, int, mrt, output, pass, saturation, screenUV, uniform, vec4, velocity } from 'three/tsl'
import { Color, RenderPipeline, type Camera, type Scene, type WebGPURenderer } from 'three/webgpu'
import type { Ambience } from './ambience'

/** The frame after the scene is drawn: motion blur from real per-pixel motion, bloom, grade, vignette. */
export class Post {
  /** 0 none .. 1 a full frame's travel smeared. */
  readonly blur = uniform(0)

  private readonly pipeline: RenderPipeline
  private readonly tint = uniform(new Color(1, 1, 1))
  private readonly colourfulness = uniform(1)
  /** How strongly creases and contact are darkened, 0 off .. 1 full. */
  readonly occlusion = uniform(0.8)
  /** Below 1 lifts shadows and holds highlights back, about middle grey; 1 leaves the picture as lit. */
  readonly contrast = uniform(0.94)
  private readonly glow

  constructor(renderer: WebGPURenderer, scene: Scene, camera: Camera) {
    const scenePass = pass(scene, camera)
    scenePass.setMRT(mrt({ output, velocity }))
    const beauty = scenePass.getTextureNode('output')
    const motion = scenePass.getTextureNode('velocity')

    // Ambient occlusion, worked out from the depth of the picture itself at half size: where surfaces
    // meet and in every crease, less of the sky gets in. It is what sits a car on the road and a
    // tower on the ground.
    // No normals are handed over: the add-on then works them out from the depth, which saves drawing the
    // scene a second time. Its typings do not say so; its code does.
    const shade = ao(scenePass.getTextureNode('depth'), null as never, camera)
    shade.resolutionScale = 0.5
    shade.radius.value = 1.4
    shade.thickness.value = 1.2
    const open = shade.getTextureNode().r
    // A streak is never longer than a small part of the screen: what rushes past close by keeps its
    // shape and is smeared a little, instead of dissolving next to a car that stays sharp.
    const smear = motion.xy.mul(this.blur)
    const longest = float(0.009)
    const moving = motionBlur(beauty, smear.mul(longest.div(smear.length().max(1e-6)).min(1)), int(10))
    // Only what is far brighter than a sunlit wall blooms: lamps, the sun's disc, glints.
    this.glow = bloom(moving, 0.1, 0.4, 2.4)
    const lit = moving.rgb.mul(open.oneMinus().mul(this.occlusion).oneMinus()).add(this.glow.rgb)
    // Contrast is set in the light itself, before the film curve: every value is moved toward or away
    // from middle grey by the same ratio, so colours keep their hue.
    const soft = lit.max(1e-4).div(0.18).pow(this.contrast).mul(0.18)
    const graded = saturation(soft, this.colourfulness).mul(this.tint)
    const fromCentre = screenUV.sub(0.5)
    const vignette = float(1).sub(fromCentre.dot(fromCentre).mul(0.55))

    this.pipeline = new RenderPipeline(renderer)
    this.pipeline.outputNode = vec4(graded.mul(vignette), 1)
  }

  apply(ambience: Ambience): void {
    this.tint.value.copy(ambience.tint)
    this.colourfulness.value = ambience.saturation
    this.glow.strength.value = ambience.bloom
  }

  render(): void {
    this.pipeline.render()
  }

  dispose(): void {
    this.pipeline.dispose()
  }
}
