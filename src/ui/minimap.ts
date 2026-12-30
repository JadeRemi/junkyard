import type { WorldData } from '../world/gen/types'
import { drawLines, MAP_PIXELS, toMap } from './mapdraw'

const SIZE = 176
/** The ground is drawn on a sheet this many times the window's width, so that laid back it still fills the window. */
const SHEET = 2.3
/** How far below the middle of the window the car sits, pixels: more of the map is ahead of it than behind. */
const DROP = 10

/**
 * A round window on the map around the car: turns with the car or stays north-up, and widens with
 * speed. The map in it is not looked straight down on: it lies back, running away ahead of the car,
 * while the window itself stays a circle and the car's mark stays upright in it.
 */
export class Minimap {
  turns = true
  /** Whether the car's place is written under the window. */
  coords = true
  finds: ReadonlyArray<{ x: number; z: number }> = []
  /** Travel points that may be used: drawn as pale-blue diamonds. */
  travel: ReadonlyArray<{ x: number; z: number; known: boolean }> = []
  /** The fog of war as a picture of the whole map, or null when there is none. */
  fog: HTMLCanvasElement | null = null
  lots: ArrayLike<number> = []
  private readonly root = document.createElement('div')
  private readonly ground = document.createElement('canvas')
  private readonly top = document.createElement('canvas')
  private readonly place = document.createElement('div')
  /** A faint N on the rim, where north is: it goes round as the map turns, moved every frame and eased, so it glides. */
  private readonly north = document.createElement('span')
  private northAt = 0
  private readonly ctx: CanvasRenderingContext2D
  private readonly over: CanvasRenderingContext2D
  private reach = 320
  private since = 1
  private written = ''

  constructor(
    host: HTMLElement,
    private readonly world: WorldData,
    private readonly map: HTMLCanvasElement,
  ) {
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    this.root.className = 'minimap-box'
    this.root.hidden = true
    const window_ = document.createElement('div')
    window_.className = 'minimap'
    this.ground.className = 'minimap-ground'
    this.ground.width = this.ground.height = Math.round(SIZE * SHEET * ratio)
    this.ground.style.width = this.ground.style.height = `${SIZE * SHEET}px`
    this.ground.style.left = `${(SIZE - SIZE * SHEET) / 2}px`
    this.ground.style.top = `${(SIZE - SIZE * SHEET) / 2 + DROP}px`
    this.top.className = 'minimap-top'
    this.top.width = this.top.height = SIZE * ratio
    this.ctx = this.ground.getContext('2d')!
    this.ctx.scale(ratio, ratio)
    this.over = this.top.getContext('2d')!
    this.over.scale(ratio, ratio)
    this.place.className = 'minimap-place'
    this.north.className = 'minimap-north'
    this.north.textContent = 'N'
    window_.append(this.ground, this.top, this.north)
    this.root.append(window_, this.place)
    host.append(this.root)
  }

  set visible(visible: boolean) {
    this.root.hidden = !visible
  }

  /** `heading` is the direction of travel in radians, 0 pointing north (−z), clockwise positive. */
  update(x: number, z: number, heading: number, speed: number, dt: number, others: ReadonlyArray<{ x: number; z: number; hostile?: boolean }> = []): void {
    if (this.root.hidden) return
    // North, on the rim: straight up when the map does not turn; otherwise turned against the heading. Eased toward
    // where it should be the short way round, every frame — not at the map's own slower pace — so it never steps.
    const wanted = this.turns ? -heading : 0
    const off = Math.atan2(Math.sin(wanted - this.northAt), Math.cos(wanted - this.northAt))
    this.northAt += off * Math.min(1, dt * 12)
    const rim = SIZE / 2 - 10
    this.north.style.transform = `translate(${(Math.sin(this.northAt) * rim).toFixed(2)}px, ${(-Math.cos(this.northAt) * rim).toFixed(2)}px)`
    // A map this small does not need redrawing more than twenty times a second.
    this.since += dt
    if (this.since < 0.05) return
    dt = this.since
    this.since = 0
    // East and north, in metres: north is up the map, so it is the one that counts upward.
    const written = this.coords ? `${Math.round(x)}, ${Math.round(-z)}` : ''
    if (written !== this.written) {
      this.written = written
      this.place.textContent = written
      this.place.hidden = written === ''
    }
    const want = 300 + Math.min(1, Math.abs(speed) / 70) * 600
    this.reach += (want - this.reach) * Math.min(1, dt * 1.5)
    const ctx = this.ctx
    const half = SIZE / 2
    const sheet = SIZE * SHEET
    const perMetre = half / this.reach
    const scale = perMetre / (MAP_PIXELS / this.world.size)
    ctx.save()
    ctx.fillStyle = '#14130f'
    ctx.fillRect(0, 0, sheet, sheet)
    ctx.translate(sheet / 2, sheet / 2)
    if (this.turns) ctx.rotate(-heading)
    ctx.save()
    ctx.scale(scale, scale)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(this.map, -toMap(this.world, x), -toMap(this.world, z))
    ctx.restore()
    // The ground underneath is a soft picture on purpose; every line over it is drawn sharp, at this size.
    drawLines(ctx, this.world, { scale: perMetre, x, z, reach: this.reach * SHEET * 0.8, finds: this.finds, lots: this.lots })
    if (this.fog) {
      ctx.save()
      ctx.scale(scale, scale)
      ctx.imageSmoothingEnabled = true
      ctx.drawImage(this.fog, -toMap(this.world, x), -toMap(this.world, z), MAP_PIXELS, MAP_PIXELS)
      ctx.restore()
    }
    const diamond = (px: number, py: number, r: number): void => {
      ctx.beginPath()
      ctx.moveTo(px, py - r * 1.2)
      ctx.lineTo(px + r, py)
      ctx.lineTo(px, py + r * 1.2)
      ctx.lineTo(px - r, py)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
    }
    ctx.strokeStyle = '#14130f'
    ctx.lineWidth = 1.5
    ctx.fillStyle = '#8fd0ff'
    for (const point of this.travel) {
      if (!point.known) continue
      const px = (point.x - x) * perMetre
      const py = (point.z - z) * perMetre
      if (Math.hypot(px, py) < sheet * 0.75) diamond(px, py, 5)
    }
    // Whatever else is flying nearby, as small diamonds.
    ctx.lineWidth = 1
    for (const o of others) {
      const dx = (o.x - x) * perMetre
      const dz = (o.z - z) * perMetre
      // An enemy is the one colour on the map that means harm.
      ctx.fillStyle = o.hostile ? '#ec6a45' : '#e6e1d6'
      if (Math.hypot(dx, dz) < sheet * 0.75) diamond(dx, dz, o.hostile ? 4.5 : 3.5)
    }
    ctx.restore()

    const over = this.over
    over.clearRect(0, 0, SIZE, SIZE)
    over.save()
    over.translate(half, half + DROP)
    if (!this.turns) over.rotate(heading)
    over.fillStyle = '#d9a441'
    over.strokeStyle = '#14130f'
    over.lineWidth = 1.5
    over.beginPath()
    over.moveTo(0, -8)
    over.lineTo(5.5, 6)
    over.lineTo(0, 3)
    over.lineTo(-5.5, 6)
    over.closePath()
    over.fill()
    over.stroke()
    over.restore()
  }
}
