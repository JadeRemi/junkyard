import { SITE_TYPES, type WorldData } from '../world/gen/types'
import { drawLines, MAP_PIXELS, shadeGround, SITE_COLOURS, SITE_LABELS, toMap } from './mapdraw'

/** The whole level on one screen: drag to move, wheel to zoom. */
export class MapScreen {
  finds: ReadonlyArray<{ x: number; z: number }> = []
  /** The travel points, and of each whether it may be used. */
  travel: ReadonlyArray<{ id: number; x: number; z: number; label: string; known: boolean }> = []
  /** The fog of war as a picture of the whole map, or null when there is none. */
  fog: HTMLCanvasElement | null = null
  /** Ground where a car is likely to be set upon: shown as the faintest of stains, over the fog as well, since it is hearsay and not something seen. */
  hostile: Array<{ x: number; z: number; radius: number }> = []
  /** Called when the player has chosen a point and asked to go. Answers with why not, if it cannot be done now. */
  onTravel: (id: number) => string | null = () => null
  private chosen = -1
  private readonly go = document.createElement('div')
  private readonly goName = document.createElement('span')
  private readonly goCard = document.createElement('div')
  private readonly goNote = document.createElement('em')
  lots: ArrayLike<number> = []
  private readonly root = document.createElement('div')
  private readonly canvas = document.createElement('canvas')
  private readonly ctx: CanvasRenderingContext2D
  /** Travel points and the car, drawn over the map many times a second so they can move. */
  private readonly marks = document.createElement('canvas')
  private readonly over: CanvasRenderingContext2D
  private hover = -1
  private ticking = 0
  /** The ground of the stretch in view, drawn again at the size it is seen at once the view has stopped moving. */
  private sharp: { canvas: HTMLCanvasElement; x: number; z: number; step: number } | null = null
  private sharpen = 0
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
    this.marks.className = 'mapscreen-marks'
    this.over = this.marks.getContext('2d')!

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
      if (this.chosen < 0) return
      const why = this.onTravel(this.chosen)
      // Refused: the card says why, and shakes its head.
      this.goNote.textContent = why ?? ''
      this.goNote.hidden = !why
      if (!why) return
      this.goCard.classList.remove('refused')
      void this.goCard.offsetWidth
      this.goCard.classList.add('refused')
    })
    // A small card standing over the chosen point: its outline is drawn round it from one corner as it appears.
    this.goCard.className = 'mapscreen-go-card'
    const outline = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    outline.setAttribute('preserveAspectRatio', 'none')
    const edge = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    edge.setAttribute('x', '0.75')
    edge.setAttribute('y', '0.75')
    edge.setAttribute('width', '100%')
    edge.setAttribute('height', '100%')
    edge.setAttribute('pathLength', '1')
    outline.append(edge)
    this.goNote.hidden = true
    this.goCard.append(outline, this.goName, leave, this.goNote)
    this.go.append(this.goCard)
    hint.textContent = 'Scroll to zoom  ·  Click a travel point to go there  ·  Esc or the map key closes'
    // The hint is a line of the legend, under its marks: nothing is written over anything else.
    legend.append(hint)
    this.root.append(this.canvas, this.marks, legend, close, this.go)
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
      this.choose(this.pointAt(e))
    })
    this.canvas.addEventListener('pointerleave', () => this.point(-1))
    this.canvas.addEventListener('pointermove', (e) => {
      if (!dragging) {
        this.point(this.pointAt(e))
        return
      }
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

  /** The travel point that may be used under the pointer, or −1. */
  private pointAt(e: PointerEvent): number {
    const box = this.canvas.getBoundingClientRect()
    const per = (MAP_PIXELS / this.world.size) * this.scale()
    const x = (this.centreX / MAP_PIXELS - 0.5) * this.world.size + (e.clientX - box.left - box.width / 2) / per
    const z = (this.centreY / MAP_PIXELS - 0.5) * this.world.size + (e.clientY - box.top - box.height / 2) / per
    let best = -1
    let least = 18 / per
    for (const point of this.travel) {
      const d = Math.hypot(point.x - x, point.z - z)
      if (point.known && d < least) {
        least = d
        best = point.id
      }
    }
    return best
  }

  private point(id: number): void {
    this.hover = id
    this.canvas.classList.toggle('pointing', id >= 0)
  }

  /** Marks a travel point as the one to go to, or none with −1. */
  choose(id: number): void {
    this.chosen = id
    const point = this.travel.find((p) => p.id === id)
    this.go.hidden = !point
    this.goNote.hidden = true
    if (point) {
      // A point chosen while it is out of view, or under the edge of the screen, is brought to the middle: its card must be reachable.
      const per = (MAP_PIXELS / this.world.size) * this.scale()
      const px = (toMap(this.world, point.x) - this.centreX) * this.scale()
      const py = (toMap(this.world, point.z) - this.centreY) * this.scale()
      if (per > 0 && (Math.abs(px) > this.canvas.clientWidth / 2 - 140 || py > this.canvas.clientHeight / 2 - 30 || py < -this.canvas.clientHeight / 2 + 130)) {
        this.centreX = toMap(this.world, point.x)
        this.centreY = toMap(this.world, point.z)
      }
      this.goName.textContent = point.label
      // Drawn afresh for each point chosen.
      this.goCard.classList.remove('shown', 'refused')
      void this.goCard.offsetWidth
      this.goCard.classList.add('shown')
    }
    this.draw(false)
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
    this.point(-1)
    this.choose(-1)
    this.root.querySelector('button')?.focus()
    cancelAnimationFrame(this.ticking)
    const tick = (): void => {
      if (this.root.hidden) return
      this.drawMarks()
      this.ticking = requestAnimationFrame(tick)
    }
    this.ticking = requestAnimationFrame(tick)
  }

  hide(): void {
    this.root.hidden = true
    cancelAnimationFrame(this.ticking)
    window.clearTimeout(this.sharpen)
  }

  /**
   * Draws the ground in view again at the size it is seen at. The picture of the whole map has a
   * pixel to every several metres: zoomed in, it is a blur; this is the same drawing made for the
   * stretch on screen. Costly, so only once the view has stopped moving.
   */
  private refine(): void {
    if (this.root.hidden || this.zoom < 1.25) return
    const k = this.scale()
    const perMetre = (MAP_PIXELS / this.world.size) * k
    const w = this.canvas.clientWidth
    const h = this.canvas.clientHeight
    // A pixel of it to every two on screen, at most: it is soft tones and thin lines, and this is a quarter of the work.
    const step = 2 / perMetre
    const x = (this.centreX / MAP_PIXELS - 0.5) * this.world.size - w / 2 / perMetre
    const z = (this.centreY / MAP_PIXELS - 0.5) * this.world.size - h / 2 / perMetre
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(w / 2)
    canvas.height = Math.ceil(h / 2)
    canvas.getContext('2d')!.putImageData(shadeGround(this.world, x, z, step, canvas.width, canvas.height), 0, 0)
    this.sharp = { canvas, x, z, step }
    this.draw(false)
  }

  /** Travel points and the car. A point that may be used breathes; the one under the pointer swells and is named. */
  private drawMarks(): void {
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    const w = this.canvas.clientWidth
    const h = this.canvas.clientHeight
    if (this.marks.width !== Math.round(w * ratio) || this.marks.height !== Math.round(h * ratio)) {
      this.marks.width = Math.round(w * ratio)
      this.marks.height = Math.round(h * ratio)
      this.marks.style.width = `${w}px`
      this.marks.style.height = `${h}px`
    }
    const ctx = this.over
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, w, h)
    const per = (MAP_PIXELS / this.world.size) * this.scale()
    const centreX = (this.centreX / MAP_PIXELS - 0.5) * this.world.size
    const centreZ = (this.centreY / MAP_PIXELS - 0.5) * this.world.size
    const now = performance.now() / 1000
    ctx.lineJoin = 'round'
    for (const point of this.travel) {
      const px = w / 2 + (point.x - centreX) * per
      const py = h / 2 + (point.z - centreZ) * per
      if (px < -40 || py < -40 || px > w + 40 || py > h + 40) continue
      const hovered = point.id === this.hover
      const chosen = point.id === this.chosen
      // The card goes with its point as the map is moved under it.
      if (chosen) {
        this.go.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`
        // Near the top of the map the card hangs below its point, and near a side it is moved in: it is never off the map.
        this.goCard.classList.toggle('below', py < 150)
        const halfCard = this.goCard.offsetWidth / 2 + 8
        this.goCard.style.setProperty('--shift', `${(Math.min(w - halfCard, Math.max(halfCard, px)) - px).toFixed(1)}px`)
      }
      if (point.known) {
        // Two rings leave it one after the other and fade as they widen; no two points keep the same time.
        for (const lag of [0, 0.5]) {
          const beat = (now * (hovered ? 0.9 : 0.42) + point.id * 0.37 + lag) % 1
          ctx.beginPath()
          ctx.arc(px, py, 8 + beat * (hovered ? 26 : 17), 0, Math.PI * 2)
          ctx.strokeStyle = `rgba(160, 218, 255, ${((1 - beat) * (1 - beat) * (hovered ? 0.85 : 0.5)).toFixed(3)})`
          ctx.lineWidth = hovered ? 2 : 1.4
          ctx.stroke()
        }
        const glow = ctx.createRadialGradient(px, py, 0, px, py, hovered ? 30 : 20)
        glow.addColorStop(0, `rgba(143, 208, 255, ${hovered ? 0.5 : 0.24 + 0.1 * Math.sin(now * 2.6 + point.id)})`)
        glow.addColorStop(1, 'rgba(143, 208, 255, 0)')
        ctx.fillStyle = glow
        ctx.fillRect(px - 32, py - 32, 64, 64)
      }
      const r = hovered ? 9.5 : chosen ? 8.5 : 7
      ctx.beginPath()
      ctx.moveTo(px, py - r * 1.25)
      ctx.lineTo(px + r, py)
      ctx.lineTo(px, py + r * 1.25)
      ctx.lineTo(px - r, py)
      ctx.closePath()
      ctx.lineWidth = 2
      ctx.strokeStyle = '#14130f'
      ctx.fillStyle = !point.known ? 'rgba(120, 124, 128, 0.35)' : hovered ? '#e6f4ff' : '#8fd0ff'
      ctx.fill()
      ctx.stroke()
      if (chosen) {
        ctx.beginPath()
        ctx.arc(px, py, 15, 0, Math.PI * 2)
        ctx.strokeStyle = '#e6f4ff'
        ctx.stroke()
      }
      if (hovered) {
        ctx.font = "600 15px 'Big Shoulders', 'Arial Narrow', sans-serif"
        const text = point.label.toUpperCase()
        const wide = ctx.measureText(text).width
        // To the right of it, or to the left where the right would run off the map.
        const left = px + 22 + wide + 14 > w ? px - 22 - wide - 14 : px + 22
        ctx.fillStyle = 'rgba(18, 17, 14, 0.92)'
        ctx.fillRect(left, py - 13, wide + 14, 26)
        ctx.fillStyle = '#e6f4ff'
        ctx.textBaseline = 'middle'
        ctx.fillText(text, left + 7, py + 1)
      }
    }
    ctx.translate(w / 2 + (this.car.x - centreX) * per, h / 2 + (this.car.z - centreZ) * per)
    ctx.rotate(this.car.heading)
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

  private scale(): number {
    return (Math.min(this.canvas.clientWidth, this.canvas.clientHeight) / MAP_PIXELS) * this.zoom
  }

  private draw(moved = true): void {
    if (this.root.hidden) return
    if (moved) {
      window.clearTimeout(this.sharpen)
      this.sharpen = window.setTimeout(() => this.refine(), 160)
    }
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
    if (this.sharp && this.zoom >= 1.25) {
      const s = this.sharp
      const perMetre = MAP_PIXELS / this.world.size
      ctx.drawImage(s.canvas, toMap(this.world, s.x), toMap(this.world, s.z), s.canvas.width * s.step * perMetre, s.canvas.height * s.step * perMetre)
    }
    // Lines are drawn fresh in screen pixels, so they stay sharp however far the map is zoomed.
    ctx.save()
    const perMetre = MAP_PIXELS / this.world.size
    ctx.scale(1 / k, 1 / k)
    const centreX = (this.centreX / MAP_PIXELS - 0.5) * this.world.size
    const centreZ = (this.centreY / MAP_PIXELS - 0.5) * this.world.size
    ctx.translate(this.centreX * k, this.centreY * k)
    drawLines(ctx, this.world, { scale: perMetre * k, x: centreX, z: centreZ, reach: Math.max(w, h) / (perMetre * k), finds: this.finds, lots: this.lots })
    ctx.restore()
    // What has not been seen is covered: laid over ground and lines alike, its edge soft.
    if (this.fog) {
      ctx.imageSmoothingEnabled = true
      ctx.drawImage(this.fog, 0, 0, MAP_PIXELS, MAP_PIXELS)
    }
    for (const zone of this.hostile) {
      const px = toMap(this.world, zone.x)
      const py = toMap(this.world, zone.z)
      const r = (zone.radius / this.world.size) * MAP_PIXELS
      const stain = ctx.createRadialGradient(px, py, r * 0.2, px, py, r)
      stain.addColorStop(0, 'rgba(236, 106, 69, 0.13)')
      stain.addColorStop(0.75, 'rgba(236, 106, 69, 0.09)')
      stain.addColorStop(1, 'rgba(236, 106, 69, 0)')
      ctx.fillStyle = stain
      ctx.beginPath()
      ctx.arc(px, py, r, 0, Math.PI * 2)
      ctx.fill()
    }
  }
}
