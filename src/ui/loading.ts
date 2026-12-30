/** The screen shown from the first paint until the level is ready. Its markup is in index.html. */
export class Loading {
  private readonly root = document.getElementById('loading') as HTMLElement
  private readonly stage = this.root.querySelector('.loading-stage') as HTMLElement
  private readonly fill = this.root.querySelector('.loading-fill') as HTMLElement
  private readonly seed = this.root.querySelector('.loading-seed') as HTMLElement
  private readonly slow = this.root.querySelector('.loading-slow') as HTMLElement
  private share = 0
  private name = ''
  private since = performance.now()
  /** Told every stage as it begins. */
  onStage: (stage: string) => void = () => {}

  constructor(seed: number) {
    this.seed.textContent = `Seed ${seed}`
  }

  /** What is being built, and how far along the whole job is, 0..1. The bar never goes backwards. */
  set(stage: string, share: number): void {
    this.share = Math.max(this.share, Math.min(1, share))
    this.stage.textContent = stage
    this.onStage(stage)
    // A stage that is taking long says so: on a first visit the graphics card's shaders are built, and never again after.
    const name = stage.split(' — ')[0]
    if (name !== this.name) {
      this.name = name
      this.since = performance.now()
      this.slow.textContent = ''
    } else if (performance.now() - this.since > 12_000 && this.slow.textContent === '') {
      this.slow.textContent = 'Still working. The first visit is the slow one: what is built now is kept by the browser for next time.'
    }
    this.fill.style.transform = `scaleX(${this.share.toFixed(3)})`
  }

  fail(message: string): void {
    this.root.classList.add('failed')
    this.stage.textContent = message
  }

  done(): void {
    this.set('Ready', 1)
    this.root.classList.add('gone')
    window.setTimeout(() => (this.root.hidden = true), 700)
  }
}

/** Lets the browser draw before the next piece of work. */
export function breathe(): Promise<void> {
  return new Promise((resolve) => {
    let settled = false
    const go = (): void => {
      if (settled) return
      settled = true
      resolve()
    }
    requestAnimationFrame(() => go())
    window.setTimeout(go, 60)
  })
}
