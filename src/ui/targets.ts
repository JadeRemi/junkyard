export interface TargetMark {
  id: number
  /** Where it is on the screen, pixels; `ahead` is false when it is behind the eye. */
  x: number
  y: number
  ahead: boolean
  distance: number
  /** Share of its hull left, 0..1. */
  share: number
  state: string
  locked: boolean
  hostile: boolean
  kind: string
}

interface Shown {
  root: HTMLElement
  bar: HTMLElement
  ghost: HTMLElement
  label: HTMLElement
  id: number
  text: string
}

/**
 * What the gunner is shown of what there is to shoot at: a bracket round each drone that matters,
 * closing on the one the gun is laid on; under it, how much of its hull is left — the bar falls at
 * once, and a paler bar behind it follows, so a hit is seen as what it took — and how far off it is.
 * One that is out of view is a marker at the edge of the screen on the side it is on. And at the
 * middle of the screen, a tick when a round has found something, heavier when that finished it.
 */
export class TargetMarks {
  private readonly root = document.createElement('div')
  private readonly hit = document.createElement('div')
  private readonly pool: Shown[] = []
  private wasHit = false

  constructor(host: HTMLElement) {
    this.root.className = 'targets'
    this.hit.className = 'hitmark'
    this.root.append(this.hit)
    host.append(this.root)
  }

  private make(): Shown {
    const root = document.createElement('div')
    root.className = 'target'
    const frame = document.createElement('i')
    const hull = document.createElement('span')
    hull.className = 'target-hull'
    const ghost = document.createElement('b')
    ghost.className = 'ghost'
    const bar = document.createElement('b')
    hull.append(ghost, bar)
    const label = document.createElement('span')
    label.className = 'target-label'
    root.append(frame, hull, label)
    this.root.append(root)
    return { root, bar, ghost, label, id: -1, text: '' }
  }

  update(marks: readonly TargetMark[], hitAgo: number, killed: boolean): void {
    const width = window.innerWidth
    const height = window.innerHeight
    while (this.pool.length < marks.length) this.pool.push(this.make())
    this.pool.forEach((shown, k) => {
      const mark = marks[k]
      if (!mark) {
        if (!shown.root.hidden) shown.root.hidden = true
        shown.id = -1
        return
      }
      // Behind the eye, its place on the screen is the mirror of where it would be drawn.
      let x = mark.ahead ? mark.x : width - mark.x
      let y = mark.ahead ? mark.y : height - mark.y
      const off = !mark.ahead || x < 24 || y < 24 || x > width - 24 || y > height - 24
      if (off) {
        const dx = x - width / 2
        const dy = y - height / 2
        const k2 = Math.min((width / 2 - 34) / Math.max(1, Math.abs(dx)), (height / 2 - 34) / Math.max(1, Math.abs(dy)))
        x = width / 2 + dx * (mark.ahead ? Math.min(1, k2) : k2)
        y = height / 2 + dy * (mark.ahead ? Math.min(1, k2) : k2)
      }
      if (shown.root.hidden) shown.root.hidden = false
      // A slot that is given another drone starts again: its bracket closes in afresh, its bars do not slide.
      if (shown.id !== mark.id) {
        shown.id = mark.id
        shown.root.classList.add('fresh')
        void shown.root.offsetWidth
        shown.root.classList.remove('fresh')
      }
      shown.root.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
      // Nearer, it is larger on the screen, and so is what is drawn round it.
      shown.root.style.setProperty('--size', `${Math.round(Math.max(30, Math.min(84, 2600 / Math.max(20, mark.distance))))}px`)
      shown.root.classList.toggle('locked', mark.locked)
      shown.root.classList.toggle('hostile', mark.hostile)
      shown.root.classList.toggle('off', off)
      shown.root.classList.toggle('low', mark.share < 0.3)
      const share = `scaleX(${Math.max(0, mark.share).toFixed(3)})`
      if (shown.bar.style.transform !== share) {
        shown.bar.style.transform = share
        shown.ghost.style.transform = share
      }
      const text = `${mark.kind}  ${Math.round(mark.distance / 5) * 5} m${mark.state === 'burning' ? '  burning' : mark.state === 'smoking' ? '  hit' : ''}`
      if (text !== shown.text) {
        shown.text = text
        shown.label.textContent = text
      }
    })
    const lit = hitAgo < 0.22
    if (lit && !this.wasHit) {
      this.hit.classList.remove('lit', 'kill')
      void this.hit.offsetWidth
      this.hit.classList.add('lit')
      this.hit.classList.toggle('kill', killed)
    }
    this.wasHit = lit
  }
}
