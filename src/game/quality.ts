export type Quality = 'low' | 'medium' | 'high'
export const QUALITIES: Quality[] = ['low', 'medium', 'high']
export const QUALITY_LABELS: Record<Quality, string> = { low: 'Low', medium: 'Medium', high: 'High' }

export interface QualitySettings {
  /** Side of the sun's shadow map, pixels. */
  shadowMap: number
  /** Ceiling on the render scale, before the player's own setting. */
  renderScale: number
  bloom: boolean
  motionBlur: boolean
  /** Share of smoke, dust and rain that is actually emitted. */
  particles: number
  /** How far the sun's shadows reach, as a share of what the place asks for. */
  shadowReach: number
  /** Most pixels drawn per frame, millions, however large or dense the screen. */
  megapixels: number
  /** Share of the distance to which rocks, scrub and grass are drawn. */
  scatter: number
}

export const QUALITY: Record<Quality, QualitySettings> = {
  low: { shadowMap: 1024, renderScale: 0.75, bloom: false, motionBlur: false, particles: 0.4, shadowReach: 0.6, megapixels: 1.2, scatter: 0.55 },
  medium: { shadowMap: 1536, renderScale: 1, bloom: true, motionBlur: true, particles: 0.75, shadowReach: 0.85, megapixels: 2.1, scatter: 0.8 },
  high: { shadowMap: 2048, renderScale: 1, bloom: true, motionBlur: true, particles: 1, shadowReach: 1, megapixels: 3.2, scatter: 1 },
}

export interface DynamicResolutionOptions {
  /** Frames per second to hold. */
  target: number
  /** Lowest and highest scale it may choose. */
  min: number
  max: number
}

/**
 * Trades sharpness for smoothness. It watches the average frame time and, a few times a second,
 * lowers the render scale when frames run long and raises it again — more slowly, and only with
 * room to spare — when they run short, so it settles instead of hunting.
 */
export class DynamicResolution {
  scale: number
  private average: number
  private since = 0

  constructor(private readonly options: DynamicResolutionOptions) {
    this.scale = options.max
    this.average = 1 / options.target
  }

  /** Feed it each frame's length; returns the scale to render at. */
  update(frameSeconds: number): number {
    if (!(frameSeconds > 0) || frameSeconds > 0.5) return this.scale
    this.average += (frameSeconds - this.average) * 0.08
    this.since += frameSeconds
    if (this.since < 0.4) return this.scale
    this.since = 0
    const budget = 1 / this.options.target
    if (this.average > budget * 1.1) {
      // Pixels cost roughly with the square of the scale, so the step follows how far over budget it is.
      const over = Math.min(2, this.average / budget)
      this.scale = Math.max(this.options.min, this.scale * Math.max(0.85, 1 / Math.sqrt(over)))
    } else if (this.average < budget * 0.82) {
      this.scale = Math.min(this.options.max, this.scale + 0.03)
    }
    return this.scale
  }

  reset(): void {
    this.scale = this.options.max
    this.average = 1 / this.options.target
    this.since = 0
  }
}
