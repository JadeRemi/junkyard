export interface FrameFigures {
  frameMs: number
  drawCalls: number
  triangles: number
  note?: string
}

/** The numbers behind the picture, shown on F3. Averages over half a second so they can be read. */
export class Overlay {
  private readonly element: HTMLElement
  private frames = 0
  private spent = 0
  private worst = 0
  private since = 0

  constructor(host: HTMLElement) {
    this.element = document.createElement('pre')
    this.element.className = 'overlay'
    this.element.hidden = true
    host.append(this.element)
  }

  toggle(): void {
    this.element.hidden = !this.element.hidden
  }

  frame(seconds: number, figures: () => FrameFigures): void {
    if (this.element.hidden) return
    this.frames++
    this.spent += seconds
    this.worst = Math.max(this.worst, seconds)
    this.since += seconds
    if (this.since < 0.5) return
    const f = figures()
    const lines = [
      `${(this.frames / this.spent).toFixed(0)} fps   ${((this.spent / this.frames) * 1000).toFixed(1)} ms   worst ${(this.worst * 1000).toFixed(1)} ms`,
      `${f.drawCalls} draws   ${(f.triangles / 1e6).toFixed(2)} M triangles`,
    ]
    if (f.note) lines.push(f.note)
    this.element.textContent = lines.join('\n')
    this.frames = 0
    this.spent = 0
    this.worst = 0
    this.since = 0
  }
}
