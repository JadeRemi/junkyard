import type { WorldData } from '../world/gen/types'
import { drawLines, MAP_PIXELS, toMap } from './mapdraw'

const SIZE = 176

/** A round window on the map around the car: turns with the car or stays north-up, and widens with speed. */
export class Minimap {
  turns = true
  finds: ReadonlyArray<{ x: number; z: number }> = []
  /** Travel points that may be used: drawn as pale-blue diamonds. */
  travel: ReadonlyArray<{ x: number; z: number; known: boolean }> = []
  lots: ArrayLike<number> = []
  private readonly canvas = document.createElement('canvas')
  private readonly ctx: CanvasRenderingContext2D
  private reach = 320
  private since = 1

  constructor(
    host: HTMLElement,
    private readonly world: WorldData,
    private readonly map: HTMLCanvasElement,
  ) {
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    this.canvas.className = 'minimap'
    this.canvas.width = this.canvas.height = SIZE * ratio
    this.canvas.hidden = true
    this.ctx = this.canvas.getContext('2d')!
    this.ctx.scale(ratio, ratio)
    host.append(this.canvas)
  }

  set visible(visible: boolean) {
    this.canvas.hidden = !visible
  }

  /** `heading` is the direction of travel in radians, 0 pointing north (−z), clockwise positive. */
  update(x: number, z: number, heading: number, speed: number, dt: number, others: ReadonlyArray<{ x: number; z: number }> = []): void {
    if (this.canvas.hidden) return
    // A map this small does not need redrawing more than twenty times a second.
    this.since += dt
    if (this.since < 0.05) return
    dt = this.since
    this.since = 0
    const want = 300 + Math.min(1, Math.abs(speed) / 70) * 600
    this.reach += (want - this.reach) * Math.min(1, dt * 1.5)
    const ctx = this.ctx
    const half = SIZE / 2
    const scale = half / this.reach / (MAP_PIXELS / this.world.size)
    ctx.save()
    ctx.clearRect(0, 0, SIZE, SIZE)
    ctx.beginPath()
    ctx.arc(half, half, half - 1, 0, Math.PI * 2)
    ctx.clip()
    ctx.fillStyle = '#14130f'
    ctx.fillRect(0, 0, SIZE, SIZE)
    ctx.translate(half, half)
    if (this.turns) ctx.rotate(-heading)
    ctx.save()
    ctx.scale(scale, scale)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(this.map, -toMap(this.world, x), -toMap(this.world, z))
    ctx.restore()
    // The ground underneath is a soft picture on purpose; every line over it is drawn sharp, at this size.
    drawLines(ctx, this.world, { scale: half / this.reach, x, z, reach: this.reach * 1.45, finds: this.finds, lots: this.lots })
    for (const point of this.travel) {
      if (!point.known) continue
      const px = (point.x - x) * (half / this.reach)
      const py = (point.z - z) * (half / this.reach)
      if (Math.hypot(px, py) > half * 1.45) continue
      ctx.beginPath()
      ctx.moveTo(px, py - 6)
      ctx.lineTo(px + 5, py)
      ctx.lineTo(px, py + 6)
      ctx.lineTo(px - 5, py)
      ctx.closePath()
      ctx.fillStyle = '#8fd0ff'
      ctx.strokeStyle = '#14130f'
      ctx.lineWidth = 1.5
      ctx.fill()
      ctx.stroke()
    }
    ctx.restore()

    // Whatever else is flying nearby, as small diamonds.
    ctx.save()
    ctx.translate(half, half)
    if (this.turns) ctx.rotate(-heading)
    ctx.fillStyle = '#e6e1d6'
    ctx.strokeStyle = '#14130f'
    ctx.lineWidth = 1
    const perMetre = half / this.reach
    for (const o of others) {
      const dx = (o.x - x) * perMetre
      const dz = (o.z - z) * perMetre
      if (dx * dx + dz * dz > (half - 6) * (half - 6)) continue
      ctx.beginPath()
      ctx.moveTo(dx, dz - 3.5)
      ctx.lineTo(dx + 3.5, dz)
      ctx.lineTo(dx, dz + 3.5)
      ctx.lineTo(dx - 3.5, dz)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
    }
    ctx.restore()

    ctx.save()
    ctx.translate(half, half)
    if (!this.turns) ctx.rotate(heading)
    ctx.fillStyle = '#d9a441'
    ctx.strokeStyle = '#14130f'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(0, -8)
    ctx.lineTo(5.5, 6)
    ctx.lineTo(0, 3)
    ctx.lineTo(-5.5, 6)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    ctx.restore()

    ctx.strokeStyle = 'rgba(230, 225, 214, 0.35)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.arc(half, half, half - 1, 0, Math.PI * 2)
    ctx.stroke()
  }
}
