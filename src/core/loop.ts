export interface LoopOptions {
  /** Simulation steps per second. */
  rate: number
  /** Most steps taken for one frame; beyond that, simulated time falls behind real time instead of spiralling. */
  maxSteps: number
}

export interface Advance {
  /** Whole simulation steps to run now. */
  steps: number
  /** How far the present lies between the last two steps, 0..1: what to draw with. */
  alpha: number
}

/**
 * Turns uneven frame times into even simulation steps.
 * Feed it each frame's length; it says how many fixed steps are due and where between steps the frame falls.
 */
export class FixedLoop {
  readonly step: number
  /** Simulated seconds so far. */
  time = 0
  /** Multiplies real time; 0 pauses. */
  scale = 1

  private owed = 0

  constructor(private readonly options: LoopOptions) {
    this.step = 1 / options.rate
  }

  advance(frameSeconds: number): Advance {
    if (!(frameSeconds > 0) || this.scale <= 0) return { steps: 0, alpha: this.owed / this.step }
    this.owed += frameSeconds * this.scale
    let steps = Math.floor(this.owed / this.step + 1e-9)
    if (steps > this.options.maxSteps) {
      steps = this.options.maxSteps
      this.owed = steps * this.step
    }
    this.owed = Math.max(0, this.owed - steps * this.step)
    this.time += steps * this.step
    return { steps, alpha: Math.min(1, this.owed / this.step) }
  }
}
