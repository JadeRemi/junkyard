import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { ao } from 'three/addons/tsl/display/GTAONode.js'
import { fxaa } from 'three/addons/tsl/display/FXAANode.js'
import { motionBlur } from 'three/addons/tsl/display/MotionBlur.js'
import { ssr } from 'three/addons/tsl/display/SSRNode.js'
import { traa } from 'three/addons/tsl/display/TRAANode.js'
import { convertToTexture, float, int, metalness, mrt, normalView, output, packNormalToRGB, pass, renderOutput, roughness, sample, saturation, screenUV, smoothstep, uniform, unpackRGBToNormal, vec4, velocity } from 'three/tsl'
import { Color, RenderPipeline, UnsignedByteType, type Camera, type Node, type Scene, type WebGPURenderer } from 'three/webgpu'
import type { Ambience } from './ambience'

export interface PostOptions {
  /** Edges smoothed over several frames, not within one. */
  temporal: boolean
  /** What is wet or polished mirrors what is round it. */
  reflections: boolean
}

/** The frame after the scene is drawn: motion blur from real per-pixel motion, bloom, grade, vignette. */
export class Post {
  /** 0 none .. 1 a full frame's travel smeared. */
  readonly blur = uniform(0)

  private readonly tint = uniform(new Color(1, 1, 1))
  private readonly colourfulness = uniform(1)
  /** How strongly creases and contact are darkened, 0 off .. 1 full. */
  readonly occlusion = uniform(0.8)
  /** Below 1 lifts shadows and holds highlights back, about middle grey; 1 leaves the picture as lit. */
  readonly contrast = uniform(0.94)
  private bloomAsked = 0

  private glow!: ReturnType<typeof bloom>
  private pipeline!: RenderPipeline
  private drawn!: ReturnType<typeof pass>
  private built: PostOptions = { temporal: false, reflections: false }

  constructor(
    private readonly renderer: WebGPURenderer,
    private readonly scene: Scene,
    private readonly camera: Camera,
  ) {
    this.build(this.built)
  }

  /** Chooses how edges are smoothed and whether the wet and the polished mirror what is round them; rebuilt only when that changes. */
  set(options: PostOptions): void {
    if (options.temporal === this.built.temporal && options.reflections === this.built.reflections) return
    this.pipeline.dispose()
    this.build(options)
  }

  private build(options: PostOptions): void {
    this.built = { ...options }
    const { scene, camera } = this
    const scenePass = pass(scene, camera)
    this.drawn = scenePass
    // With reflections every surface also records which way it faces and how polished it is.
    scenePass.setMRT(options.reflections ? mrt({ output, velocity, facing: packNormalToRGB(normalView), finish: vec4(metalness, roughness, 0, 1) }) : mrt({ output, velocity }))
    const drawn = scenePass.getTextureNode('output')
    const motion = scenePass.getTextureNode('velocity')
    const depth = scenePass.getTextureNode('depth')

    // Reflections, from the picture itself: for every polished point the line of sight is bounced off it and
    // followed through the depth of the frame to whatever it meets — the sky in a puddle, a lamp on wet tarmac,
    // the road in a flank. Only what is polished is traced: rain-film, standing water, glass, bright metal.
    let beauty: Node<'vec4'> = drawn
    if (options.reflections) {
      scenePass.getTexture('facing').type = UnsignedByteType
      scenePass.getTexture('finish').type = UnsignedByteType
      const finish = scenePass.getTextureNode('finish')
      const polished = finish.r.max(smoothstep(0.08, 0.3, finish.g).oneMinus())
      const facing = sample((at) => unpackRGBToNormal(scenePass.getTextureNode('facing').sample(at)))
      const mirror = ssr(drawn, depth, facing, { metalnessNode: polished, roughnessNode: finish.g, camera })
      mirror.resolutionScale = 0.5
      mirror.maxDistance.value = 60
      mirror.thickness.value = 0.6
      mirror.quality.value = 0.4
      // No more than a real surface of that finish returns: a puddle seen from above is mostly dark, seen along it a mirror.
      // Kept as a picture of its own: what comes after reads it at more places than the one it is drawing.
      beauty = convertToTexture(vec4(drawn.rgb.add(mirror.rgb.mul(mirror.a).mul(polished).mul(0.55)), drawn.a)) as unknown as Node<'vec4'>
    }

    // Edges, the temporal way: every frame is drawn a fraction of a pixel off the last and laid over what the
    // frames before it showed there, followed by its own motion — so a roof line is resolved finer than the
    // screen's own pixels and a fine grain stops crawling. Costs a little sharpness in fast motion.
    if (options.temporal) beauty = traa(beauty, depth, motion, camera) as unknown as Node<'vec4'>

    // Ambient occlusion, worked out from the depth of the picture itself at half size: where surfaces
    // meet and in every crease, less of the sky gets in. It is what sits a car on the road and a
    // tower on the ground.
    // No normals are handed over: the add-on then works them out from the depth, which saves drawing the
    // scene a second time. Its typings do not say so; its code does.
    const shade = ao(depth, null as never, camera)
    shade.resolutionScale = 0.5
    shade.radius.value = 1.4
    shade.thickness.value = 1.2
    const open = shade.getTextureNode().r
    // A streak is never longer than a small part of the screen: what rushes past close by keeps its
    // shape and is smeared a little, instead of dissolving next to a car that stays sharp.
    const smear = motion.xy.mul(this.blur)
    const longest = float(0.005)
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

    this.pipeline = new RenderPipeline(this.renderer)
    // Edges are smoothed last of all, on the finished picture as the screen will show it: without it
    // every distant roof line and parapet is a staircase that crawls as the car moves. Where the frames
    // are already laid over one another this pass has nothing left to do and is left out.
    this.pipeline.outputColorTransform = false
    const shown = renderOutput(vec4(graded.mul(vignette), 1))
    this.pipeline.outputNode = options.temporal ? shown : fxaa(shown)
    this.glow.strength.value = this.bloomAsked
  }

  apply(ambience: Ambience): void {
    this.tint.value.copy(ambience.tint)
    this.colourfulness.value = ambience.saturation
    this.bloomAsked = ambience.bloom
    this.glow.strength.value = ambience.bloom
  }

  /**
   * Has every shader the scene needs made ready without holding the page up for it: the browser builds them
   * aside and says when each is done. `report` hears how many are done of how many.
   */
  async compile(report: (done: number, of: number) => void): Promise<void> {
    const renderer = this.renderer
    const plain = renderer.compileAsync.bind(renderer)
    renderer.compileAsync = (scene, camera, target = null) => plain(scene, camera, target, (event: ProgressEvent) => report(event.loaded, event.total))
    try {
      await this.drawn.compileAsync(renderer)
    } finally {
      renderer.compileAsync = plain
    }
  }

  render(): void {
    this.pipeline.render()
  }

  dispose(): void {
    this.pipeline.dispose()
  }
}
