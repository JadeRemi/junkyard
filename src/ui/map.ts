import { SITE_TYPES, type WorldData } from '../world/gen/types'
import { drawLines, MAP_PIXELS, SITE_COLOURS, SITE_LABELS, toMap } from './mapdraw'

/** The whole level on one screen: drag to move, wheel to zoom. */
export class MapScreen {
  finds: ReadonlyArray<{ x: number; z: number }> = []
  private readonly root = document.createElement('div')
  private readonly canvas = document.createElement('canvas')
  private readonly ctx: CanvasRenderingContext2D
  private zoom = 1
  private centreX = MAP_PIXELS / 2
  private centreY = MAP_PIXELS / 2
  private car = { x: 0, z: 0, heading: 0 }

  constructor(
    host: HTMLElement,
    private readonly world: WorldData,
    private readonly map: HTMLCanvasElement,
  ) {
    this.root.className = 'mapscreen'
    this.root.hidden = true
    this.ctx = this.canvas.getContext('2d')!

    const legend = document.createElement('div')
    legend.className = 'mapscreen-legend'
    const row = (swatch: string, text: string, line = false): void => {
      const item = document.createElement('span')
      const mark = document.createElement('i')
      mark.style.background = swatch
      if (line) mark.className = 'line'
      item.append(mark, text)
      legend.append(item)
    }
    row('#e6e1d6', 'Loop', true)
    row('#9a958a', 'Highway', true)
    row('#beaf96', 'Old road', true)
    for (const type of SITE_TYPES) row(SITE_COLOURS[type], SITE_LABELS[type])
    const seed = document.createElement('span')
    seed.className = 'mapscreen-seed'
    seed.textContent = `Seed ${world.seed}`
    legend.append(seed)
    this.root.append(this.canvas, legend)
    host.append(this.root)

    let dragging = false
    this.canvas.addEventListener('pointerdown', (e) => {
      dragging = true
      this.canvas.setPointerCapture(e.pointerId)
    })
    this.canvas.addEventListener('pointerup', () => (dragging = false))
    this.canvas.addEventListener('pointermove', (e) => {
      if (!dragging) return
      const k = this.scale()
      this.centreX -= e.movementX / k
      this.centreY -= e.movementY / k
      this.draw()
    })
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        this.zoom = Math.min(8, Math.max(1, this.zoom * Math.exp(-e.deltaY * 0.0015)))
        this.draw()
      },
      { passive: true },
    )
    window.addEventListener('resize', () => this.draw())
  }

  get open(): boolean {
    return !this.root.hidden
  }

  show(x: number, z: number, heading: number): void {
    this.car = { x, z, heading }
    this.root.hidden = false
    this.draw()
  }

  hide(): void {
    this.root.hidden = true
  }

  private scale(): number {
    return (Math.min(this.canvas.clientWidth, this.canvas.clientHeight) / MAP_PIXELS) * this.zoom
  }

  private draw(): void {
    if (this.root.hidden) return
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    const w = this.canvas.clientWidth
    const h = this.canvas.clientHeight
    if (this.canvas.width !== Math.round(w * ratio) || this.canvas.height !== Math.round(h * ratio)) {
      this.canvas.width = Math.round(w * ratio)
      this.canvas.height = Math.round(h * ratio)
    }
    const k = this.scale()
    const margin = MAP_PIXELS / 2 / this.zoom
    this.centreX = Math.min(MAP_PIXELS - margin, Math.max(margin, this.centreX))
    this.centreY = Math.min(MAP_PIXELS - margin, Math.max(margin, this.centreY))
    const ctx = this.ctx
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.fillStyle = '#14130f'
    ctx.fillRect(0, 0, w, h)
    ctx.translate(w / 2, h / 2)
    ctx.scale(k, k)
    ctx.translate(-this.centreX, -this.centreY)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(this.map, 0, 0)
    // Lines are drawn fresh in screen pixels, so they stay sharp however far the map is zoomed.
    ctx.save()
    const perMetre = MAP_PIXELS / this.world.size
    ctx.scale(1 / k, 1 / k)
    const centreX = (this.centreX / MAP_PIXELS - 0.5) * this.world.size
    const centreZ = (this.centreY / MAP_PIXELS - 0.5) * this.world.size
    ctx.translate(this.centreX * k, this.centreY * k)
    drawLines(ctx, this.world, { scale: perMetre * k, x: centreX, z: centreZ, reach: Math.max(w, h) / (perMetre * k), finds: this.finds })
    ctx.restore()
    ctx.translate(toMap(this.world, this.car.x), toMap(this.world, this.car.z))
    ctx.rotate(this.car.heading)
    ctx.scale(1 / k, 1 / k)
    ctx.fillStyle = '#d9a441'
    ctx.strokeStyle = '#14130f'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(0, -11)
    ctx.lineTo(7.5, 8)
    ctx.lineTo(0, 4)
    ctx.lineTo(-7.5, 8)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  }
}
