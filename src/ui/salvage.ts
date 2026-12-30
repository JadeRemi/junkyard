/** The count of finds taken, a pointer to the nearest one known, and the bar that fills while one is being taken. */
export class SalvageReadout {
  private readonly root = document.createElement('div')
  private readonly count = document.createElement('span')
  private readonly pointer = document.createElement('span')
  private readonly arrow = document.createElement('span')
  private readonly range = document.createElement('span')
  private readonly bar = document.createElement('span')
  private readonly fill = document.createElement('span')
  private readonly note = document.createElement('div')
  private noteFor = 0
  private shown = ''

  constructor(host: HTMLElement) {
    this.root.className = 'salvage'
    this.root.hidden = true
    this.count.className = 'salvage-count'
    this.pointer.className = 'salvage-pointer'
    this.arrow.className = 'salvage-arrow'
    this.arrow.textContent = '▲'
    this.pointer.append(this.arrow, this.range)
    this.bar.className = 'salvage-bar'
    this.fill.className = 'salvage-fill'
    this.bar.append(this.fill)
    this.root.append(this.count, this.pointer, this.bar)
    this.note.className = 'salvage-note'
    this.note.hidden = true
    host.append(this.root, this.note)
  }

  set visible(visible: boolean) {
    this.root.hidden = !visible
    if (!visible) {
      this.note.hidden = true
      this.noteFor = 0
    }
  }

  /** A line shown for a few seconds. */
  say(text: string): void {
    this.note.textContent = text
    this.note.hidden = false
    // Started again from nothing each time, so a second line arrives as the first did.
    this.note.classList.remove('leaving')
    this.note.style.animation = 'none'
    void this.note.offsetWidth
    this.note.style.animation = ''
    this.noteFor = 3.4
  }

  /**
   * `bearing` is the direction to the nearest known find relative to the car's nose, radians,
   * clockwise; `distance` in metres; both null when nothing is known. `progress` 0..1 while taking.
   */
  update(dt: number, taken: number, total: number, bearing: number | null, distance: number | null, progress: number): void {
    if (this.noteFor > 0) {
      this.noteFor -= dt
      // It leaves as it came: sliding, over the last of its time.
      if (this.noteFor <= 0.5) this.note.classList.add('leaving')
      if (this.noteFor <= 0) this.note.hidden = true
    }
    if (this.root.hidden) return
    const far = distance === null ? '' : distance >= 1000 ? `${(distance / 1000).toFixed(1)} km` : `${Math.round(distance / 10) * 10} m`
    const turn = bearing === null ? 0 : Math.round((bearing * 180) / Math.PI / 5) * 5
    const key = `${taken}|${total}|${far}|${turn}|${Math.round(progress * 50)}`
    if (key === this.shown) return
    this.shown = key
    this.count.textContent = `${taken} / ${total}`
    this.pointer.hidden = bearing === null
    this.range.textContent = far
    this.arrow.style.transform = `rotate(${turn}deg)`
    this.bar.hidden = progress <= 0
    this.fill.style.transform = `scaleX(${progress.toFixed(2)})`
  }
}
