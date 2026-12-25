import type { Telemetry } from '../vehicle/car'

/** What the driver reads at a glance: speed, gear, revs, and the lamps of the aids at work. */
export class Hud {
  private readonly root = document.createElement('div')
  private readonly speed = document.createElement('span')
  private readonly gear = document.createElement('span')
  private readonly revs = document.createElement('span')
  private readonly abs = document.createElement('span')
  private readonly traction = document.createElement('span')
  private readonly clock = document.createElement('span')
  private shown = ''
  private readonly unit = document.createElement('span')
  /** Show miles per hour instead of kilometres. */
  mph = false

  constructor(
    host: HTMLElement,
    private readonly redline: number,
  ) {
    this.root.className = 'hud'
    this.root.hidden = true
    this.speed.className = 'hud-speed'
    const unit = this.unit
    unit.className = 'hud-unit'
    unit.textContent = 'km/h'
    this.gear.className = 'hud-gear'
    const bar = document.createElement('span')
    bar.className = 'hud-revs'
    this.revs.className = 'hud-revs-fill'
    bar.append(this.revs)
    const lamps = document.createElement('span')
    lamps.className = 'hud-lamps'
    this.abs.textContent = 'ABS'
    this.traction.textContent = 'TC'
    this.clock.className = 'hud-clock'
    lamps.append(this.abs, this.traction, this.clock)
    this.root.append(this.gear, this.speed, unit, bar, lamps)
    host.append(this.root)
  }

  set visible(visible: boolean) {
    this.root.hidden = !visible
  }

  update(t: Telemetry, clock: string): void {
    if (this.root.hidden) return
    if (this.clock.textContent !== clock) this.clock.textContent = clock
    const speed = Math.round(Math.abs(t.speed) * (this.mph ? 2.23694 : 3.6))
    const gear = t.gear < 0 ? 'R' : String(t.gear)
    const key = `${speed}|${gear}|${t.absActive}|${t.tractionActive}|${this.mph}`
    if (key !== this.shown) {
      this.shown = key
      this.unit.textContent = this.mph ? 'mph' : 'km/h'
      this.speed.textContent = String(speed)
      this.gear.textContent = gear
      this.abs.classList.toggle('lit', t.absActive)
      this.traction.classList.toggle('lit', t.tractionActive)
    }
    const share = Math.min(1, t.rpm / this.redline)
    this.revs.style.transform = `scaleX(${share.toFixed(3)})`
    this.revs.classList.toggle('high', share > 0.9)
  }
}
