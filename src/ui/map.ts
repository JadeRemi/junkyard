import { SITE_TYPES, type WorldData } from '../world/gen/types'
import { drawLines, MAP_PIXELS, SITE_COLOURS, SITE_LABELS, toMap } from './mapdraw'

/** The whole level on one screen: drag to move, wheel to zoom. */
export class MapScreen {
  finds: ReadonlyArray<{ x: number; z: number }> = []
  /** The travel points, and of each whether it may be used. */
  travel: ReadonlyArray<{ id: number; x: number; z: number; label: string; known: boolean }> = []
  /** Called when the player has chosen a point and asked to go. */
  onTravel: (id: number) => void = () => {}
  private chosen = -1
  private readonly go = document.createElement('div')
  private readonly goName = document.createElement('span')
  lots: ArrayLike<number> = []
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
    // A way out that can be seen: the map covers everything else, so it must say how to leave it.
    const close = document.createElement('button')
    close.type = 'button'
    close.className = 'button mapscreen-close'
    close.textContent = 'Close map'
    close.addEventListener('click', () => this.onClose())
    const hint = document.createElement('span')
    hint.className = 'mapscreen-hint'
    hint.textContent = 'Scroll to zoom  ·  Esc or the map key closes'
    row('#8fd0ff', 'Travel point')
    this.go.className = 'mapscreen-go'
    this.go.hidden = true
    const leave = document.createElement('button')
    leave.type = 'button'
    leave.className = 'button'
    leave.textContent = 'Travel here'
    leave.addEventListener('click', () => {
      if (this.chosen >= 0) this.onTravel(this.chosen)
    })
    // For a gamepad or the keyboard, which cannot point at the map: step through the points that may be used.
    const next = document.createElement('button')
    next.type = 'button'
    next.className = 'button mapscreen-next'
    next.textContent = 'Next travel point'
    next.addEventListener('click', () => {
      const usable = this.travel.filter((p) => p.known)
      if (usable.length === 0) return
      const at = usable.findIndex((p) => p.id === this.chosen)
      const point = usable[(at + 1) % usable.length]
      this.centreX = toMap(this.world, point.x)
      this.centreY = toMap(this.world, point.z)
      this.choose(point.id)
    })
    this.go.append(this.goName, leave)
    this.root.append(next)
    hint.textContent = 'Scroll to zoom  ·  Click a travel point to go there  ·  Esc or the map key closes'
    this.root.append(this.canvas, legend, close, this.go, hint)
    host.append(this.root)

    let dragging = false
    let moved = 0
    this.canvas.addEventListener('pointerdown', (e) => {
      dragging = true
      moved = 0
      this.canvas.setPointerCapture(e.pointerId)
    })
    this.canvas.addEventListener('pointerup', (e) => {
      dragging = false
      // A press that did not drag the map is a choice: of the travel point under it, or of none.
      if (moved > 5) return
      const box = this.canvas.getBoundingClientRect()
      const per = (MAP_PIXELS / this.world.size) * this.scale()
      const x = (this.centreX / MAP_PIXELS - 0.5) * this.world.size + (e.clientX - box.left - box.width / 2) / per
      const z = (this.centreY / MAP_PIXELS - 0.5) * this.world.size + (e.clientY - box.top - box.height / 2) / per
      let best = -1
      let least = 16 / per
      for (const point of this.travel) {
        const d = Math.hypot(point.x - x, point.z - z)
        if (point.known && d < least) {
          least = d
          best = point.id
        }
      }
      this.choose(best)
    })
    this.canvas.addEventListener('pointermove', (e) => {
      if (!dragging) return
      moved += Math.abs(e.movementX) + Math.abs(e.movementY)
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

  /** Marks a travel point as the one to go to, or none with −1. */
  choose(id: number): void {
    this.chosen = id
    const point = this.travel.find((p) => p.id === id)
    this.go.hidden = !point
    if (point) this.goName.textContent = point.label
    this.draw()
  }

  /** Called when the player asks to leave the map with its own button. */
  onClose: () => void = () => this.hide()

  /** The screen itself, for whatever moves the focus about on it. */
  get element(): HTMLElement {
    return this.root
  }

  get open(): boolean {
    return !this.root.hidden
  }

  show(x: number, z: number, heading: number): void {
    this.car = { x, z, heading }
    this.root.hidden = false
    this.choose(-1)
    this.root.querySelector('button')?.focus()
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
    drawLines(ctx, this.world, { scale: perMetre * k, x: centreX, z: centreZ, reach: Math.max(w, h) / (perMetre * k), finds: this.finds, lots: this.lots })
    // Travel points: a diamond each — pale blue if it may be used, a grey outline if it has yet to be found, ringed if chosen.
    for (const point of this.travel) {
      const px = (point.x - centreX) * perMetre * k
      const py = (point.z - centreZ) * perMetre * k
      ctx.beginPath()
      ctx.moveTo(px, py - 8)
      ctx.lineTo(px + 6.5, py)
      ctx.lineTo(px, py + 8)
      ctx.lineTo(px - 6.5, py)
      ctx.closePath()
      ctx.lineWidth = 2
      ctx.strokeStyle = '#14130f'
      ctx.fillStyle = point.known ? '#8fd0ff' : 'rgba(120, 124, 128, 0.35)'
      ctx.fill()
      ctx.stroke()
      if (point.id === this.chosen) {
        ctx.beginPath()
        ctx.arc(px, py, 14, 0, Math.PI * 2)
        ctx.strokeStyle = '#e6f4ff'
        ctx.stroke()
      }
    }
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
