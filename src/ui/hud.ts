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
  private readonly jetBar = document.createElement('span')
  private readonly jet = document.createElement('span')
  private readonly gunRow = document.createElement('span')
  private readonly gunRounds = document.createElement('span')
  private readonly gunHeat = document.createElement('i')
  private readonly gunLock = document.createElement('span')
  /** Whether the jet is fitted: its gauge is shown only then. */
  jetFitted = false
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
    this.jetBar.className = 'hud-jet'
    this.jetBar.hidden = true
    this.jet.className = 'hud-jet-fill'
    this.jetBar.append(this.jet)
    this.gunRow.className = 'hud-gun'
    this.gunRow.hidden = true
    const heat = document.createElement('span')
    heat.className = 'bar'
    heat.append(this.gunHeat)
    this.gunLock.className = 'lock'
    this.gunRow.append(this.gunRounds, heat, this.gunLock)
    this.root.append(this.gear, this.speed, unit, bar, this.jetBar, this.gunRow, lamps)
    host.append(this.root)
  }

  set visible(visible: boolean) {
    this.root.hidden = !visible
  }

  update(t: Telemetry, clock: string, gun?: { rounds: number; heat: number; hot: boolean; locked: boolean; raised: boolean }): void {
    if (this.root.hidden) return
    // The gun, while its mount is up: rounds on the belt, how hot the barrel is, and whether it is laid on something.
    const shown = gun?.raised ?? false
    if (this.gunRow.hidden === shown) this.gunRow.hidden = !shown
    if (gun && shown) {
      const rounds = String(gun.rounds)
      if (this.gunRounds.textContent !== rounds) this.gunRounds.textContent = rounds
      this.gunHeat.style.transform = `scaleX(${gun.heat.toFixed(3)})`
      this.gunRow.classList.toggle('hot', gun.hot)
      const lock = gun.hot ? 'HOT' : gun.locked ? 'LOCK' : ''
      if (this.gunLock.textContent !== lock) this.gunLock.textContent = lock
    }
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
    // The jet: how much burn is left; bright while it is lit, dim while there is too little to light.
    if (this.jetBar.hidden === this.jetFitted) this.jetBar.hidden = !this.jetFitted
    if (this.jetFitted) {
      this.jet.style.transform = `scaleX(${t.boost.toFixed(3)})`
      this.jet.classList.toggle('lit', t.burning)
      this.jet.classList.toggle('low', !t.burning && t.boost < 0.2)
    }
  }
}
