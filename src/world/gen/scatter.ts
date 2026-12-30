import { stream } from '../../core/rng'
import { fractal, sampleGrid, valueNoise } from './terrain'
import type { CragSource } from '../volume/crag'
import type { Terrain, WorldData } from './types'
import { WATER, waterAt, waterNear } from './water'

export const SCATTER = {
  /** The land is strewn a square at a time, metres a side. */
  cell: 96,
  /** Side of a square of the grid that says where nothing may stand, metres. */
  clear: 6,
  /** Numbers kept for each rock, shrub and tuft. */
  rock: 7,
  shrub: 6,
  tuft: 5,
  gravel: 5,
  /** Rocks smaller than this are gravel underfoot: drawn, never solid. */
  solid: 0.45,
  /** The largest a rock gets, metres from its middle to its side. */
  largest: 4.2,
}

/** Where nothing grows or lies: on roads, old roads, streets and sites. One byte a square. */
export interface Clear {
  cells: number
  taken: Uint8Array
}

export function clearGrid(world: Pick<WorldData, 'size' | 'roads' | 'tracks' | 'streets' | 'sites'> & { terrain?: Terrain; containers?: WorldData['containers']; ramps?: WorldData['ramps']; spans?: WorldData['spans'] }): Clear {
  const cells = Math.ceil(world.size / SCATTER.clear)
  const taken = new Uint8Array(cells * cells)
  const disc = (x: number, z: number, radius: number): void => {
    const g = SCATTER.clear
    const i0 = Math.max(0, Math.floor((x - radius + world.size / 2) / g))
    const i1 = Math.min(cells - 1, Math.floor((x + radius + world.size / 2) / g))
    const j0 = Math.max(0, Math.floor((z - radius + world.size / 2) / g))
    const j1 = Math.min(cells - 1, Math.floor((z + radius + world.size / 2) / g))
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        // A square is taken if any of it is within reach: measured to its nearest point.
        const nx = Math.min(Math.max(x, i * g - world.size / 2), (i + 1) * g - world.size / 2)
        const nz = Math.min(Math.max(z, j * g - world.size / 2), (j + 1) * g - world.size / 2)
        if (Math.hypot(nx - x, nz - z) <= radius) taken[j * cells + i] = 1
      }
    }
  }
  for (const road of world.roads) for (let i = 0; i < road.count; i++) disc(road.x[i], road.z[i], road.width / 2 + 7)
  for (const lane of world.tracks) for (let i = 0; i < lane.count; i++) disc(lane.x[i], lane.z[i], lane.width / 2 + 2.5)
  for (const lane of world.streets) for (let i = 0; i < lane.count; i++) disc(lane.x[i], lane.z[i], lane.width / 2 + 3.5)
  for (const site of world.sites) disc(site.x, site.z, site.radius + 5)
  // Nor under a steel box: a few discs along each one's length.
  for (const box of world.containers ?? []) {
    const reach = box.long ? 5 : 2.2
    for (let along = -reach; along <= reach + 0.01; along += reach / (box.long ? 2 : 1)) disc(box.x + Math.cos(box.yaw) * along, box.z - Math.sin(box.yaw) * along, 2.3)
  }
  // Nor where a bridge comes ashore.
  for (const span of world.spans ?? []) {
    disc(span.ax, span.az, 9)
    disc(span.bx, span.bz, 9)
  }
  // Nor on a ramp, nor on the last of the way up to it.
  for (const ramp of world.ramps ?? []) {
    for (let along = -8; along <= ramp.length + 1; along += 2.5) disc(ramp.x + Math.cos(ramp.heading) * along, ramp.z + Math.sin(ramp.heading) * along, ramp.width / 2 + 1)
  }
  // Nothing is rooted in a bed or lies under water.
  const water = world.terrain?.water
  if (water && world.terrain) {
    const n = world.terrain.resolution
    const cell = world.size / (n - 1)
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (water[j * n + i] > -1e5) disc(i * cell - world.size / 2, j * cell - world.size / 2, cell)
  }
  return { cells, taken }
}

export function isClear(clear: Clear, size: number, x: number, z: number): boolean {
  const i = Math.floor((x + size / 2) / SCATTER.clear)
  const j = Math.floor((z + size / 2) / SCATTER.clear)
  return i < 0 || j < 0 || i >= clear.cells || j >= clear.cells || clear.taken[j * clear.cells + i] === 1
}

/**
 * The height of the ground as it is drawn and driven on near the eye: the terrain taken at every
 * second sample and joined in triangles, which is not quite the smooth surface between all its
 * samples. Things that lie on the ground are put at this height, or they would float or sink.
 */
export function groundAt(terrain: Terrain, x: number, z: number): number {
  const n = terrain.resolution
  const u = Math.min(n - 1.001, Math.max(0, (x / terrain.size + 0.5) * (n - 1)))
  const v = Math.min(n - 1.001, Math.max(0, (z / terrain.size + 0.5) * (n - 1)))
  const i0 = Math.floor(u / 2) * 2
  const j0 = Math.floor(v / 2) * 2
  const i1 = Math.min(n - 1, i0 + 2)
  const j1 = Math.min(n - 1, j0 + 2)
  const fu = (u - i0) / Math.max(1, i1 - i0)
  const fv = (v - j0) / Math.max(1, j1 - j0)
  const a = terrain.height[j0 * n + i0]
  const b = terrain.height[j0 * n + i1]
  const c = terrain.height[j1 * n + i0]
  const d = terrain.height[j1 * n + i1]
  return fu + fv <= 1 ? a + (b - a) * fu + (c - a) * fv : d + (c - d) * (1 - fu) + (b - d) * (1 - fv)
}

export interface Strewer {
  /**
   * The rocks of one square of the land, seven numbers each: x, the height of its middle, z, size,
   * turn about the vertical, lean, and which of its shapes. The same for the same square, whatever
   * was asked for before.
   */
  rocks(cx: number, cz: number): Float32Array
  /**
   * What grows in one square. Six numbers a shrub: x, y, z, size, turn, kind (0 sage, 1 thorn,
   * 2 dead). Five a tuft of grass: x, y, z, size, turn. And the small stuff of the ground, too small and too
   * much of it to hold for more than the squares round the eye — five numbers a stone, as a tuft.
   */
  growth(cx: number, cz: number): { shrubs: Float32Array; tufts: Float32Array; gravel: Float32Array }
  /**
   * The larger plants of one square, each where its kind grows, six numbers each as a shrub: x, y, z,
   * size, turn, kind — `PLANT` says which is which. And the brush that has rooted on the ledges of the
   * rock, as shrubs of the first kinds.
   */
  plants(cx: number, cz: number): Float32Array
}

/** The kinds of plant, as the number kept for each: the first three are the scrub. */
export const PLANT = { sage: 0, thorn: 1, dead: 2, creosote: 3, juniper: 4, yucca: 5, cactus: 6, reed: 7 }

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/**
 * Strews the wastes with what lies and grows there, a square at a time, on demand.
 *
 * Rock lies where rock falls: thick on the scree under every face, as blocks on the ledges of the
 * faces themselves, and out on the open ground in fields — here a slope of boulders, there a
 * kilometre with hardly one — with a large one seldom alone: what broke off it lies round it. Sizes
 * run as broken rock's do, many small for every large.
 *
 * Scrub grows where there is soil and it is let alone: in loose stands with bare ground between,
 * thinner up a slope, never on rock; a share of it dead. Dry grass fills in between, in drifts.
 *
 * Nothing stands on a road, an old road, a street or a site, and nothing in the city.
 */
export function strewer(seed: number, terrain: Terrain, clear: Clear, crags?: Pick<CragSource, 'top'>, built?: Clear): Strewer {
  const size = terrain.size
  const fields = valueNoise((seed ^ 0x51f15e) >>> 0)
  const stands = valueNoise((seed ^ 0x2c9277b5) >>> 0)
  const drifts = valueNoise((seed ^ 0x6b43a9b5) >>> 0)
  const slopeAt = (x: number, z: number): number => {
    const e = 5
    return Math.hypot(sampleGrid(terrain, terrain.height, x + e, z) - sampleGrid(terrain, terrain.height, x - e, z), sampleGrid(terrain, terrain.height, x, z + e) - sampleGrid(terrain, terrain.height, x, z - e)) / (2 * e)
  }
  const inside = (x: number, z: number): boolean => Math.abs(x) < size / 2 - 4 && Math.abs(z) < size / 2 - 4
  // Where rock stands as a solid the ground under it is not the surface: a rock lies on the rock's own top, found
  // from the solid itself; what grows, and the small stones, keep off it.
  const onRock = (x: number, z: number): boolean => terrain.gate !== undefined && sampleGrid(terrain, terrain.gate, x, z) > 0.01
  const lie = (x: number, z: number): number => crags?.top(x, z) ?? groundAt(terrain, x, z)
  const free = (x: number, z: number, radius: number): boolean => {
    if (isClear(clear, size, x, z)) return false
    for (let k = 0; k < 4; k++) if (isClear(clear, size, x + (k === 0 ? radius : k === 1 ? -radius : 0), z + (k === 2 ? radius : k === 3 ? -radius : 0))) return false
    return true
  }

  return {
    rocks(cx, cz) {
      const rng = stream(seed, 'rocks', cx, cz)
      const out: number[] = []
      const put = (x: number, z: number, radius: number, slope: number): void => {
        // Deeper in the ground the steeper it lies, so its downhill side does not hang in the air.
        const sink = radius * Math.min(0.6, 0.05 + slope * 0.4 + rng() * 0.12)
        out.push(x, lie(x, z) - sink, z, radius, rng() * Math.PI * 2, (rng() - 0.5) * 0.5, Math.floor(rng() * 3))
      }
      // Everywhere gets its chances; under a face there are four times as many, taken only where rock has fallen.
      const tries = 200
      for (let k = 0; k < tries; k++) {
        const x = (cx + rng()) * SCATTER.cell
        const z = (cz + rng()) * SCATTER.cell
        const chance = rng()
        const sized = rng()
        const broken = rng()
        if (!inside(x, z) || sampleGrid(terrain, terrain.city, x, z) > 0.2) continue
        const face = sampleGrid(terrain, terrain.rock, x, z)
        if (k >= 48 && (face < 0.18 || face > 0.8)) continue
        const slope = slopeAt(x, z)
        const field = smooth(0.6, 0.8, fractal(fields, x / 420, z / 420, 3) * 0.5 + 0.5)
        const share = face > 0.8 ? (slope < 1.1 ? 0.16 : 0) : face > 0.18 ? 0.5 + face * 0.5 : 0.022 + field * 0.3
        if (chance > share || slope > 1.7) continue
        // Many small for every large; the largest only where rock has come down a face.
        const most = face > 0.18 ? SCATTER.largest : SCATTER.largest * (0.45 + field * 0.4)
        const radius = Math.min(most, 0.22 * Math.pow(1 - sized * 0.992, -0.62))
        if (!free(x, z, radius * 1.3 + 1)) continue
        put(x, z, radius, slope)
        if (radius < 1.2) continue
        // What broke off it when it landed.
        const pieces = 2 + Math.floor(broken * 6)
        for (let p = 0; p < pieces; p++) {
          const angle = rng() * Math.PI * 2
          const away = radius * (1.05 + rng() * 1.6)
          const px = x + Math.cos(angle) * away
          const pz = z + Math.sin(angle) * away
          const pr = radius * (0.1 + rng() * rng() * 0.32)
          if (!inside(px, pz) || !free(px, pz, pr + 0.5)) continue
          put(px, pz, pr, slope)
        }
      }
      return new Float32Array(out)
    },

    growth(cx, cz) {
      const rng = stream(seed, 'growth', cx, cz)
      const shrubs: number[] = []
      for (let k = 0; k < 64; k++) {
        const x = (cx + rng()) * SCATTER.cell
        const z = (cz + rng()) * SCATTER.cell
        const chance = rng()
        const kind = rng()
        const sized = rng()
        const turn = rng() * Math.PI * 2
        if (!inside(x, z) || onRock(x, z) || sampleGrid(terrain, terrain.city, x, z) > 0.3 || sampleGrid(terrain, terrain.rock, x, z) > 0.16) continue
        const slope = slopeAt(x, z)
        const stand = smooth(0.42, 0.72, fractal(stands, x / 130, z / 130, 3) * 0.5 + 0.5)
        if (chance > (0.05 + stand * 0.75) * (1 - smooth(0.25, 0.7, slope)) || !free(x, z, 1)) continue
        const which = kind < 0.2 ? 2 : kind < 0.42 ? 1 : 0
        shrubs.push(x, groundAt(terrain, x, z) - 0.03, z, which === 2 ? 0.9 + sized * 0.9 : 1.1 + sized * sized * 1.7, turn, which)
      }
      const tufts: number[] = []
      for (let k = 0; k < 230; k++) {
        const x = (cx + rng()) * SCATTER.cell
        const z = (cz + rng()) * SCATTER.cell
        const chance = rng()
        const sized = rng()
        const turn = rng() * Math.PI * 2
        if (!inside(x, z) || onRock(x, z) || sampleGrid(terrain, terrain.city, x, z) > 0.35 || sampleGrid(terrain, terrain.rock, x, z) > 0.3) continue
        const drift = smooth(0.35, 0.75, fractal(drifts, x / 60, z / 60, 3) * 0.5 + 0.5)
        if (chance > 0.08 + drift * 0.8 || slopeAt(x, z) > 0.8 || isClear(clear, size, x, z)) continue
        tufts.push(x, groundAt(terrain, x, z) - 0.02, z, 0.22 + sized * 0.3, turn)
      }
      // Scree is mostly this: stones from a fist to a head in size, one to every stride; on open ground, one here and there.
      const gravel: number[] = []
      for (let k = 0; k < 5200; k++) {
        const x = (cx + rng()) * SCATTER.cell
        const z = (cz + rng()) * SCATTER.cell
        const chance = rng()
        const sized = rng()
        const turn = rng() * Math.PI * 2
        const face = sampleGrid(terrain, terrain.rock, x, z)
        if (chance > (face > 0.85 ? 0.2 : face > 0.18 ? 0.3 + face * 0.7 : 0.005)) continue
        if (!inside(x, z) || onRock(x, z) || sampleGrid(terrain, terrain.city, x, z) > 0.2 || isClear(clear, size, x, z)) continue
        const radius = 0.07 + sized * sized * 0.36
        gravel.push(x, groundAt(terrain, x, z) - radius * 0.12, z, radius, turn)
      }
      return { shrubs: new Float32Array(shrubs), tufts: new Float32Array(tufts), gravel: new Float32Array(gravel) }
    },

    plants(cx, cz) {
      const rng = stream(seed, 'plants', cx, cz)
      const out: number[] = []
      const h = (x: number, z: number): number => sampleGrid(terrain, terrain.height, x, z)
      for (let k = 0; k < 46; k++) {
        const x = (cx + rng()) * SCATTER.cell
        const z = (cz + rng()) * SCATTER.cell
        const which = rng()
        const chance = rng()
        const sized = rng()
        const turn = rng() * Math.PI * 2
        if (!inside(x, z) || onRock(x, z) || sampleGrid(terrain, terrain.city, x, z) > 0.3) continue
        const face = sampleGrid(terrain, terrain.rock, x, z)
        if (face > 0.5) continue
        const slope = slopeAt(x, z)
        const here = h(x, z)
        // How far the ground round about stands above this spot: in a gully water gathers, and what needs it grows there.
        const hollow = (h(x + 14, z) + h(x - 14, z) + h(x, z + 14) + h(x, z - 14)) / 4 - here
        // Rising toward the south: a slope that faces north, and keeps its damp.
        const north = (h(x, z + 5) - h(x, z - 5)) / 10
        const stand = smooth(0.42, 0.72, fractal(stands, x / 130, z / 130, 3) * 0.5 + 0.5)
        let kind = -1
        let size = 0
        if (which < 0.3) {
          // Juniper: the one tree of the wastes, in gullies and on the shaded side of a slope.
          if ((hollow > 0.45 || north > 0.14) && slope < 0.75 && chance < 0.5) {
            kind = PLANT.juniper
            size = 2.4 + sized * 2.6
          }
        } else if (which < 0.52) {
          // Yucca: among the stones at the foot of a face, and now and then anywhere.
          if (slope < 0.6 && chance < (face > 0.04 && face < 0.35 ? 0.5 : 0.035)) {
            kind = PLANT.yucca
            size = 1.1 + sized * 1.1
          }
        } else if (which < 0.72) {
          // Cactus: on the open flat in full sun, where little else stands.
          if (slope < 0.16 && face < 0.05 && north < 0.03 && stand < 0.4 && chance < 0.2) {
            kind = PLANT.cactus
            size = 1.5 + sized * sized * 2.8
          }
        } else if (slope < 0.3 && face < 0.1 && chance < 0.08 + (1 - stand) * 0.3) {
          // Creosote: over the flats, each keeping its distance from the next.
          kind = PLANT.creosote
          size = 1.2 + sized
        }
        if (kind < 0 || !free(x, z, kind === PLANT.juniper ? 2.5 : 1.2)) continue
        out.push(x, groundAt(terrain, x, z) - 0.04, z, size, turn, kind)
      }
      // Brush on the rock itself: wherever a ledge is level enough to have kept a little soil.
      if (crags && terrain.gate) {
        for (let k = 0; k < 26; k++) {
          const x = (cx + rng()) * SCATTER.cell
          const z = (cz + rng()) * SCATTER.cell
          const which = rng()
          const sized = rng()
          const turn = rng() * Math.PI * 2
          if (!inside(x, z) || sampleGrid(terrain, terrain.gate, x, z) < 0.6) continue
          const y = crags.top(x, z)
          if (y === null) continue
          const a = crags.top(x + 0.9, z)
          const b = crags.top(x, z + 0.9)
          if (a === null || b === null || Math.abs(a - y) > 0.3 || Math.abs(b - y) > 0.3) continue
          out.push(x, y - 0.05, z, 0.8 + sized * 0.8, turn, which < 0.3 ? PLANT.dead : which < 0.55 ? PLANT.thorn : PLANT.sage)
        }
      }
      // By water the land is green: reeds standing at the very edge of it, in the wet; and back from the edge for a
      // stone's throw, brush thicker and taller than anywhere in the waste, with a tree where one found root. `built`
      // is what was made by hands — roads, sites — without the water, which the ordinary rule keeps everything out of.
      if (terrain.water && built) {
        for (let k = 0; k < 150; k++) {
          const x = (cx + rng()) * SCATTER.cell
          const z = (cz + rng()) * SCATTER.cell
          const chance = rng()
          const sized = rng()
          const which = rng()
          const turn = rng() * Math.PI * 2
          if (!inside(x, z) || isClear(built, size, x, z)) continue
          const ground = groundAt(terrain, x, z)
          const level = waterAt(terrain, x, z)
          // Standing in more than a hand of water, nothing; in less, or on the bank within a few strides, reeds.
          if (level > ground + 0.12) continue
          const edge = waterNear(terrain, x, z, 9)
          if (edge > WATER.dry && ground < edge + 0.9) {
            if (chance < 0.8) out.push(x, ground - 0.05, z, 1.2 + sized * 1.3, turn, PLANT.reed)
            continue
          }
          const near = waterNear(terrain, x, z, 34)
          if (near <= WATER.dry || ground > near + 5 || slopeAt(x, z) > 0.6 || onRock(x, z)) continue
          if (chance < 0.5) out.push(x, ground - 0.04, z, which < 0.12 ? 2.6 + sized * 2.4 : 1.5 + sized * 1.6, turn, which < 0.12 ? PLANT.juniper : which < 0.7 ? PLANT.sage : PLANT.thorn)
        }
      }
      return new Float32Array(out)
    },
  }
}
