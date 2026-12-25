import { sampleGrid } from '../world/gen/terrain'
import type { Road, SiteType, WorldData } from '../world/gen/types'

export const MAP_PIXELS = 1536

export const SITE_COLOURS: Record<SiteType, string> = {
  ruin: '#b8b2a4',
  camp: '#d9a441',
  scrap: '#b9683f',
  yard: '#8f9aa3',
  works: '#7d8a6c',
  wreck: '#a05a5a',
}

export const SITE_LABELS: Record<SiteType, string> = {
  ruin: 'Ruin',
  camp: 'Camp',
  scrap: 'Scrap field',
  yard: 'Concrete yard',
  works: 'Works',
  wreck: 'Wreckage',
}

/** World metres to map pixels; the map is north-up with +x to the right and +z down. */
export function toMap(world: WorldData, metres: number): number {
  return (metres / world.size + 0.5) * MAP_PIXELS
}

/** The ground of the map — relief and the city's mass — drawn once. Lines are drawn over it fresh each time. */
export function drawMap(world: WorldData): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = MAP_PIXELS
  const ctx = canvas.getContext('2d')!

  // Ground: relief lit from the north-west, tinted by waste or city.
  const cells = 512
  const image = ctx.createImageData(cells, cells)
  const step = world.size / cells
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const x = (i + 0.5) * step - world.size / 2
      const z = (j + 0.5) * step - world.size / 2
      const h = sampleGrid(world.terrain, world.terrain.height, x, z)
      const east = sampleGrid(world.terrain, world.terrain.height, x + step, z)
      const south = sampleGrid(world.terrain, world.terrain.height, x, z + step)
      const light = Math.max(0.45, Math.min(1.5, 1 + ((h - east) + (h - south)) / step * 2.2))
      const city = sampleGrid(world.terrain, world.terrain.city, x, z)
      const low = Math.max(0, Math.min(1, (h + 30) / 80))
      const o = (j * cells + i) * 4
      image.data[o] = ((58 + low * 34) * (1 - city) + 44 * city) * light
      image.data[o + 1] = ((50 + low * 30) * (1 - city) + 46 * city) * light
      image.data[o + 2] = ((38 + low * 22) * (1 - city) + 50 * city) * light
      image.data[o + 3] = 255
    }
  }
  const ground = document.createElement('canvas')
  ground.width = ground.height = cells
  ground.getContext('2d')!.putImageData(image, 0, 0)
  ctx.imageSmoothingEnabled = true
  ctx.drawImage(ground, 0, 0, MAP_PIXELS, MAP_PIXELS)

  // City blocks: a stipple of footprints wherever the city is dense, standing in for real lots.
  ctx.fillStyle = 'rgba(150, 156, 162, 0.5)'
  const block = 9
  for (let py = 0; py < MAP_PIXELS; py += block) {
    for (let px = 0; px < MAP_PIXELS; px += block) {
      const x = ((px + block / 2) / MAP_PIXELS - 0.5) * world.size
      const z = ((py + block / 2) / MAP_PIXELS - 0.5) * world.size
      if (sampleGrid(world.terrain, world.terrain.city, x, z) > 0.55) ctx.fillRect(px + 1, py + 1, block - 3, block - 3)
    }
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
