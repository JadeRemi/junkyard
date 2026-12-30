import { LOT } from '../world/build/city'
import { sampleGrid } from '../world/gen/terrain'
import type { Road, SiteType, WorldData } from '../world/gen/types'
import { WATER, waterAt } from '../world/gen/water'

export const MAP_PIXELS = 1536

export const SITE_COLOURS: Record<SiteType, string> = {
  ruin: '#b8b2a4',
  camp: '#d9a441',
  scrap: '#b9683f',
  yard: '#8f9aa3',
  works: '#7d8a6c',
  wreck: '#a05a5a',
  depot: '#5f8fa8',
}

export const SITE_LABELS: Record<SiteType, string> = {
  ruin: 'Ruin',
  camp: 'Camp',
  scrap: 'Scrap field',
  yard: 'Concrete yard',
  works: 'Works',
  wreck: 'Wreckage',
  depot: 'Container yard',
}

/** World metres to map pixels; the map is north-up with +x to the right and +z down. */
export function toMap(world: WorldData, metres: number): number {
  return (metres / world.size + 0.5) * MAP_PIXELS
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Metres between one height line and the next, and how many of them to a heavier one. */
const CONTOUR = { every: 25, heavy: 4 }

/**
 * The ground of a stretch of the map as a picture, drawn as a map is and not as a photograph: a
 * flat tone for the height of the land, a soft light across it from the north-west, rock faces in a
 * warmer tone, and height lines — each drawn at its true place to a fraction of a pixel, so it is a
 * clean line at any size and never a row of squares. `x0`, `z0` is the corner, in metres; `step`
 * the metres to a pixel.
 */
export function shadeGround(world: WorldData, x0: number, z0: number, step: number, width: number, height: number): ImageData {
  const t = world.terrain
  const land = (x: number, z: number): number => sampleGrid(t, t.height, x, z) + (t.crag ? sampleGrid(t, t.crag, x, z) : 0)
  const image = new ImageData(width, height)
  // The slope is measured over a stretch a few pixels wide: over less, every bump of the ground is a speck of light or dark.
  const e = Math.max(9, step * 1.5)
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const x = x0 + (i + 0.5) * step
      const z = z0 + (j + 0.5) * step
      const h = land(x, z)
      const gx = (land(x + e, z) - land(x - e, z)) / (2 * e)
      const gz = (land(x, z + e) - land(x, z - e)) / (2 * e)
      const slope = Math.hypot(gx, gz)
      // Lit from the north-west, gently: the light says which way the land leans and no more than that.
      const light = 1 + 0.26 * Math.tanh((gx + gz) * -1.6)
      const face = smooth(0.45, 0.8, sampleGrid(t, t.rock, x, z)) * smooth(0.5, 1.1, slope)
      const city = sampleGrid(t, t.city, x, z)
      const low = Math.max(0, Math.min(1, (h + 30) / 80))
      // A face is a quiet, paler stone tone: it marks where the cliff is and leaves its shape to the light.
      let r = (((60 + low * 34) * (1 - city) + 46 * city) * (1 - face * 0.6) + 118 * face * 0.6) * light
      let g = (((52 + low * 30) * (1 - city) + 48 * city) * (1 - face * 0.6) + 98 * face * 0.6) * light
      let b = (((40 + low * 22) * (1 - city) + 52 * city) * (1 - face * 0.6) + 78 * face * 0.6) * light
      // Water: a flat cool tone, darker with depth, its edge where the ground comes up through it.
      const level = waterAt(t, x, z)
      const wet = level > WATER.dry ? smooth(-0.04, 0.22, level - sampleGrid(t, t.height, x, z)) : 0
      if (wet > 0) {
        const deep = smooth(0.2, 2.6, level - sampleGrid(t, t.height, x, z))
        r += (58 - deep * 22 - r) * wet
        g += (104 - deep * 30 - g) * wet
        b += (116 - deep * 26 - b) * wet
      }
      // Height lines. How far this pixel is from the nearest one, in pixels, from how fast the height changes here.
      if (slope > 1e-4) {
        const c = h / CONTOUR.every
        const nearest = Math.round(c)
        const away = (Math.abs(c - nearest) * CONTOUR.every) / slope / step
        // Where they would run together — on a face — they are left out: the face has its own tone.
        const apart = CONTOUR.every / slope / step
        const heavy = nearest % CONTOUR.heavy === 0
        const ink = Math.max(0, 1 - away / (heavy ? 0.95 : 0.7)) * smooth(2.5, 6, apart) * (heavy ? 0.34 : 0.2) * (1 - city * 0.7) * (1 - wet)
        r += (24 - r) * ink
        g += (20 - g) * ink
        b += (14 - b) * ink
      }
      const o = (j * width + i) * 4
      image.data[o] = r
      image.data[o + 1] = g
      image.data[o + 2] = b
      image.data[o + 3] = 255
    }
  }
  return image
}

/** The ground of the whole map — relief and the city's mass — drawn once. Lines are drawn over it fresh each time. */
export function drawMap(world: WorldData, lots: ArrayLike<number> = []): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = MAP_PIXELS
  const ctx = canvas.getContext('2d')!
  ctx.putImageData(shadeGround(world, -world.size / 2, -world.size / 2, world.size / MAP_PIXELS, MAP_PIXELS, MAP_PIXELS), 0, 0)

  // The city as it was built: every building's own footprint, turned the way it stands.
  ctx.fillStyle = 'rgba(160, 166, 172, 0.62)'
  const perMetre = MAP_PIXELS / world.size
  for (let k = 0; k + LOT - 1 < lots.length; k += LOT) {
    ctx.save()
    ctx.translate(toMap(world, lots[k]), toMap(world, lots[k + 1]))
    ctx.rotate(-lots[k + 4])
    ctx.fillRect(-lots[k + 2] * perMetre, -lots[k + 3] * perMetre, lots[k + 2] * 2 * perMetre, lots[k + 3] * 2 * perMetre)
    ctx.restore()
  }

  return canvas
}

/** Maps world metres to canvas pixels for one view of the map. */
export interface MapView {
  /** Pixels per metre. */
  scale: number
  /** World position drawn at the canvas origin of the current transform. */
  x: number
  z: number
  /** Only what lies within this many metres of (x, z) needs drawing. */
  reach: number
  /** Building footprints, five numbers each, drawn sharp once the view is close enough to tell them apart. */
  lots?: ArrayLike<number>
  /** Finds the scanner has located, drawn as rings. */
  finds?: ReadonlyArray<{ x: number; z: number }>
}

/**
 * The lines of the map — highways, old roads, sites — drawn as shapes at whatever size they are
 * asked for, so they are sharp at any zoom. The picture made by `drawMap` is only ever the ground
 * underneath them.
 */
export function drawLines(ctx: CanvasRenderingContext2D, world: WorldData, view: MapView): void {
  const px = (x: number): number => (x - view.x) * view.scale
  const pz = (z: number): number => (z - view.z) * view.scale
  const near = (x: number, z: number, margin: number): boolean => Math.abs(x - view.x) < view.reach + margin && Math.abs(z - view.z) < view.reach + margin
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'

  // Close in, the buildings are redrawn at this size: the picture underneath is too coarse to show their edges.
  if (view.lots && view.scale > 0.22) {
    ctx.fillStyle = 'rgb(128, 134, 140)'
    const lots = view.lots
    for (let k = 0; k + LOT - 1 < lots.length; k += LOT) {
      if (!near(lots[k], lots[k + 1], 60)) continue
      ctx.save()
      ctx.translate(px(lots[k]), pz(lots[k + 1]))
      ctx.rotate(-lots[k + 4])
      ctx.fillRect(-lots[k + 2] * view.scale, -lots[k + 3] * view.scale, lots[k + 2] * 2 * view.scale, lots[k + 3] * 2 * view.scale)
      ctx.restore()
    }
  }

  ctx.strokeStyle = 'rgba(205, 190, 160, 0.9)'
  ctx.lineWidth = Math.max(1, 6.5 * view.scale)
  ctx.setLineDash([Math.max(3, 14 * view.scale), Math.max(2, 9 * view.scale)])
  for (const track of world.tracks) {
    let drawing = false
    ctx.beginPath()
    for (let i = 0; i < track.count; i++) {
      if (!near(track.x[i], track.z[i], 40)) {
        drawing = false
        continue
      }
      if (drawing) ctx.lineTo(px(track.x[i]), pz(track.z[i]))
      else ctx.moveTo(px(track.x[i]), pz(track.z[i]))
      drawing = true
    }
    ctx.stroke()
  }
  ctx.setLineDash([])

  // City streets: solid, paler and thinner than the highways.
  ctx.setLineDash([])
  ctx.strokeStyle = 'rgba(190, 186, 176, 0.85)'
  ctx.lineWidth = Math.max(1, 9 * view.scale)
  for (const track of world.streets) {
    let drawing = false
    ctx.beginPath()
    for (let i = 0; i < track.count; i++) {
      if (!near(track.x[i], track.z[i], 40)) {
        drawing = false
        continue
      }
      if (drawing) ctx.lineTo(px(track.x[i]), pz(track.z[i]))
      else ctx.moveTo(px(track.x[i]), pz(track.z[i]))
      drawing = true
    }
    ctx.stroke()
  }
  ctx.setLineDash([])

  const stroke = (road: Road, width: number, colour: string, only?: (i: number) => boolean): void => {
    ctx.strokeStyle = colour
    ctx.lineWidth = width
    let drawing = false
    ctx.beginPath()
    const last = road.closed ? road.count : road.count - 1
    for (let i = 0; i <= last; i++) {
      const k = i % road.count
      if (!near(road.x[k], road.z[k], 80) || (only && !only(k))) {
        drawing = false
        continue
      }
      if (drawing) ctx.lineTo(px(road.x[k]), pz(road.z[k]))
      else ctx.moveTo(px(road.x[k]), pz(road.z[k]))
      drawing = true
    }
    ctx.stroke()
  }
  for (const road of [...world.roads].reverse()) {
    const loop = road.kind === 'loop'
    const body = Math.max(loop ? 3 : 2.2, road.width * view.scale)
    stroke(road, body + 2.5, '#14130f')
    stroke(road, body, loop ? '#ece7dc' : '#a39e92')
    // A dark centre line where the road is carried in the air; a pale one where sand lies on it.
    stroke(road, Math.max(1, body * 0.3), 'rgba(20, 19, 15, 0.6)', (i) => road.carriage[i] === 3)
    stroke(road, Math.max(1, body * 0.45), 'rgba(196, 160, 104, 0.85)', (i) => road.sand[i] > 0.45)
  }

  ctx.setLineDash([])
  ctx.strokeStyle = '#ffc45e'
  ctx.fillStyle = '#ffc45e'
  ctx.lineWidth = 1.5
  for (const find of view.finds ?? []) {
    if (!near(find.x, find.z, 20)) continue
    ctx.beginPath()
    ctx.arc(px(find.x), pz(find.z), 4.5, 0, Math.PI * 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(px(find.x), pz(find.z), 1.5, 0, Math.PI * 2)
    ctx.fill()
  }

  // What is lying on the roads, as small warning marks.
  ctx.fillStyle = '#c8553d'
  for (const o of world.obstacles) {
    const road = world.roads[o.road]
    const x = road.x[o.station]
    const z = road.z[o.station]
    if (!near(x, z, 20) || view.scale < 0.04) continue
    const r = Math.max(2, Math.min(4, 5 * view.scale))
    ctx.beginPath()
    ctx.moveTo(px(x), pz(z) - r)
    ctx.lineTo(px(x) + r, pz(z) + r)
    ctx.lineTo(px(x) - r, pz(z) + r)
    ctx.closePath()
    ctx.fill()
  }

  for (const site of world.sites) {
    if (!near(site.x, site.z, 60)) continue
    const half = Math.max(3.5, Math.min(9, site.radius * view.scale * 0.6))
    ctx.fillStyle = '#14130f'
    ctx.fillRect(px(site.x) - half - 1.5, pz(site.z) - half - 1.5, half * 2 + 3, half * 2 + 3)
    ctx.fillStyle = SITE_COLOURS[site.type]
    ctx.fillRect(px(site.x) - half, pz(site.z) - half, half * 2, half * 2)
  }
}
