import { stream, type Random } from '../../core/rng'
import type { District } from '../gen/districts'
import type { Skin } from './building'

export const MEGA = {
  /** One bay of a megastructure along its length, metres: twelve of the building module. */
  bay: 38.4,
  /** How deep the structure is across its length. */
  depth: 22.4,
  /** The height of a storey. */
  storey: 3.2,
  /** Its underside stands this far above the highest ground under it: it is carried on legs, and the city goes on beneath. */
  legs: 19.2,
  /** Storeys between one street in the air and the next, and how far such a deck stands out of the face. */
  deckEvery: 9,
  deckOut: 1.8,
  /** The car deck: how far under the structure's underside it hangs, how wide it is, and the slope of the ramps up to it. */
  carDeck: 12.8,
  carWide: 11,
  ramp: 0.1,
  /** Nothing of a megastructure comes this near a highway, metres from its middle. */
  clearOfRoads: 70,
  /** Fewest and most storeys. */
  storeys: [24, 46] as [number, number],
}

export type Figure = 'line' | 'ring' | 'comb' | 'lattice' | 'terrace'

/** One bay: a length of the structure between two joints. */
export interface Bay {
  /** Its middle, the unit vector along it, and how long and deep it is. */
  x: number
  z: number
  ax: number
  az: number
  length: number
  depth: number
  /** Storeys it has, and how many of them, at the top, are set back as a terrace. */
  storeys: number
  setBack: number
  /** Never finished: floors and columns, no walls. */
  bare: boolean
  /** Whether a stair and lift core stands at its far joint. */
  core: boolean
}

/** A drivable deck or one of the ramps up to it: a strip from one end to the other, its two ends at their own heights. */
export interface Strip {
  x0: number
  y0: number
  z0: number
  x1: number
  y1: number
  z1: number
  wide: number
}

export interface Mega {
  figure: Figure
  /** The height of its underside: one level for the whole of it. */
  base: number
  bays: Bay[]
  /** The car deck, level, in lengths that meet end to end; and the ramps down from its ends to the ground. */
  deck: Strip[]
  ramps: Strip[]
}

interface Site {
  /** Height of the ground at a place. */
  ground(x: number, z: number): number
  /** Whether a place is too near a highway for anything to stand or hang there. */
  byRoad(x: number, z: number): boolean
  /** Whether there is city enough at a place to build in. */
  built(x: number, z: number): boolean
}

/** Bays end to end along a line of points an even bay apart. */
function along(points: Array<[number, number]>, rng: Random, storeysAt: (k: number) => number, closed = false): Bay[] {
  const bays: Bay[] = []
  const last = closed ? points.length : points.length - 1
  for (let k = 0; k < last; k++) {
    const [x0, z0] = points[k]
    const [x1, z1] = points[(k + 1) % points.length]
    const length = Math.hypot(x1 - x0, z1 - z0)
    bays.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, ax: (x1 - x0) / length, az: (z1 - z0) / length, length, depth: MEGA.depth, storeys: storeysAt(k), setBack: rng() < 0.4 ? 3 + Math.floor(rng() * 4) : 0, bare: false, core: k % 3 === 2 })
  }
  return bays
}

/**
 * The plan of one megastructure in a district: a figure on the ground, cut into bays.
 *
 * A *line* is a spine of housing that bends as it goes. A *ring* closes round a court. A *comb* is a
 * spine with teeth off one side. A *lattice* is two families of lines crossing, with courts between.
 * A *terrace* field is rows side by side, each lower than the one behind, a hill of flats. Its height
 * rises and falls along it; here and there the top storeys are set back; a stretch of it was never
 * finished. Several places and headings are tried, and the first figure that keeps clear of every
 * highway and stays in the city is kept; if none does, the district has none.
 */
export function planMega(seed: number, district: District, index: number, site: Site): Mega | null {
  const rng = stream(seed, 'mega', index)
  const figure: Figure = district.kind === 'towers' ? (rng() < 0.5 ? 'lattice' : 'ring') : district.kind === 'blocks' ? (rng() < 0.5 ? 'line' : 'comb') : district.kind === 'old' ? 'terrace' : 'line'
  const [low, high] = MEGA.storeys
  for (let attempt = 0; attempt < 14; attempt++) {
    const cx = district.x + (rng() - 0.5) * district.radius * 0.9
    const cz = district.z + (rng() - 0.5) * district.radius * 0.9
    const heading = rng() * Math.PI * 2
    const swell = rng() * 6
    const storeysAt = (k: number): number => Math.round(low + (high - low) * (0.5 + 0.5 * Math.sin(k * 0.55 + swell)))
    const step = (x: number, z: number, angle: number): [number, number] => [x + Math.cos(angle) * MEGA.bay, z + Math.sin(angle) * MEGA.bay]
    const line = (x: number, z: number, angle: number, count: number, bend: number): Array<[number, number]> => {
      const points: Array<[number, number]> = [[x, z]]
      let a = angle
      for (let k = 0; k < count; k++) {
        a += (rng() - 0.5) * bend
        points.push(step(points[k][0], points[k][1], a))
      }
      return points
    }
    let bays: Bay[] = []
    let spine: Array<[number, number]> = []
    if (figure === 'line') {
      const count = 14 + Math.floor(rng() * 9)
      spine = line(cx - (Math.cos(heading) * count * MEGA.bay) / 2, cz - (Math.sin(heading) * count * MEGA.bay) / 2, heading, count, 0.3)
      bays = along(spine, rng, storeysAt)
    } else if (figure === 'ring') {
      const count = 16 + Math.floor(rng() * 5)
      const radius = (count * MEGA.bay) / (2 * Math.PI)
      for (let k = 0; k < count; k++) spine.push([cx + Math.cos(heading + (k / count) * Math.PI * 2) * radius, cz + Math.sin(heading + (k / count) * Math.PI * 2) * radius])
      bays = along(spine, rng, storeysAt, true)
      spine.push(spine[0])
    } else if (figure === 'comb') {
      const count = 12 + Math.floor(rng() * 5)
      spine = line(cx - (Math.cos(heading) * count * MEGA.bay) / 2, cz - (Math.sin(heading) * count * MEGA.bay) / 2, heading, count, 0.12)
      bays = along(spine, rng, storeysAt)
      for (let k = 2; k < count; k += 3) {
        const a = Math.atan2(spine[k + 1][1] - spine[k][1], spine[k + 1][0] - spine[k][0]) + Math.PI / 2
        // A tooth starts off the back of the spine, not inside it.
        const from: [number, number] = [spine[k][0] + Math.cos(a) * MEGA.depth * 0.5, spine[k][1] + Math.sin(a) * MEGA.depth * 0.5]
        bays.push(...along(line(from[0], from[1], a, 3 + Math.floor(rng() * 2), 0), rng, (j) => Math.max(low, storeysAt(k) - 4 - j * 3)))
      }
    } else if (figure === 'lattice') {
      const lines = 3
      const reach = 6
      const gap = MEGA.bay * 3
      for (const [turn, family] of [[0, 0], [Math.PI / 2, 1]] as Array<[number, number]>) {
        const a = heading + turn
        for (let l = 0; l < lines; l++) {
          const off = (l - (lines - 1) / 2) * gap
          const sx = cx - Math.sin(a) * off - (Math.cos(a) * reach * MEGA.bay) / 2
          const sz = cz + Math.cos(a) * off - (Math.sin(a) * reach * MEGA.bay) / 2
          const points = line(sx, sz, a, reach, 0)
          if (family === 0 && l === 1) spine = points
          // The second family is lower, and passes through the first where they cross.
          bays.push(...along(points, rng, (k) => storeysAt(k + l * 2) - family * 6))
        }
      }
    } else {
      const rows = 5 + Math.floor(rng() * 3)
      const count = 7 + Math.floor(rng() * 4)
      for (let r = 0; r < rows; r++) {
        const sx = cx - Math.sin(heading) * r * MEGA.depth - (Math.cos(heading) * count * MEGA.bay) / 2
        const sz = cz + Math.cos(heading) * r * MEGA.depth - (Math.sin(heading) * count * MEGA.bay) / 2
        const points = line(sx, sz, heading, count, 0)
        if (r === 0) spine = points
        // Each row a few storeys lower than the one behind it: its roof is the terrace of the row above.
        const rowBays = along(points, rng, () => Math.max(6, high - 8 - r * 6))
        for (const bay of rowBays) bay.setBack = 0
        bays.push(...rowBays)
      }
    }
    // A stretch of it was never finished.
    const from = Math.floor(rng() * bays.length)
    const unfinished = rng() < 0.6 ? 2 + Math.floor(rng() * 3) : 0
    for (let k = 0; k < unfinished; k++) bays[(from + k) % bays.length].bare = true

    let fits = true
    let highest = -Infinity
    for (const bay of bays) {
      for (const [a, b] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5], [0, 0]]) {
        const x = bay.x + bay.ax * a * bay.length - bay.az * b * bay.depth
        const z = bay.z + bay.az * a * bay.length + bay.ax * b * bay.depth
        if (site.byRoad(x, z) || !site.built(x, z)) fits = false
        highest = Math.max(highest, site.ground(x, z))
      }
      if (!fits) break
    }
    if (!fits) continue
    const base = highest + MEGA.legs

    // The car deck hangs under the spine, level from end to end, with a ramp down to the ground beyond each end.
    const deck: Strip[] = []
    const ramps: Strip[] = []
    const level = base - MEGA.carDeck
    for (let k = 0; k + 1 < spine.length; k++) deck.push({ x0: spine[k][0], y0: level, z0: spine[k][1], x1: spine[k + 1][0], y1: level, z1: spine[k + 1][1], wide: MEGA.carWide })
    if (figure !== 'ring') {
      for (const [at, toward] of [[0, 1], [spine.length - 1, spine.length - 2]]) {
        const dx = spine[at][0] - spine[toward][0]
        const dz = spine[at][1] - spine[toward][1]
        const len = Math.hypot(dx, dz)
        // As long as the height it has to lose needs, found by walking out until the ramp meets the ground.
        let run = 20
        for (let tries = 0; tries < 40; tries++) {
          const gx = spine[at][0] + (dx / len) * run
          const gz = spine[at][1] + (dz / len) * run
          const need = (level - site.ground(gx, gz)) / MEGA.ramp
          if (Math.abs(need - run) < 1) break
          run = Math.max(10, need)
        }
        const ex = spine[at][0] + (dx / len) * run
        const ez = spine[at][1] + (dz / len) * run
        if (site.byRoad(ex, ez)) fits = false
        ramps.push({ x0: spine[at][0], y0: level, z0: spine[at][1], x1: ex, y1: site.ground(ex, ez) + 0.05, z1: ez, wide: MEGA.carWide })
      }
    }
    if (!fits) continue
    return { figure, base, bays, deck, ramps }
  }
  return null
}

/** Where the parts of a megastructure go: each call adds one box to the city. */
export interface MegaSink {
  /** A box of a finish: centre, size (along, up, across), turn about the vertical. */
  box(skin: Skin, x: number, y: number, z: number, long: number, tall: number, deep: number, yaw: number): void
  /** The same for what is drawn from far off. */
  far(x: number, y: number, z: number, long: number, tall: number, deep: number, yaw: number): void
  /** Something that can be run into or driven on. */
  solid(x: number, y: number, z: number, long: number, tall: number, deep: number, yaw: number): void
  /** A footprint for the map and for what hides what: centre, half sizes, turn, height of its top. */
  lot(x: number, z: number, halfLong: number, halfDeep: number, yaw: number, top: number): void
  /** Whether a leg may stand at a place: not on a street or a road. */
  free(x: number, z: number): boolean
  ground(x: number, z: number): number
}

/**
 * Builds a planned megastructure, bay by bay.
 *
 * Each bay is carried on a pair of legs at each joint, clear over whatever passes beneath. Above them
 * its storeys go up in blocks of nine with a street in the air between each block and the next: a
 * slab standing out of both faces with a parapet, at the same height in every bay, so one line runs
 * the length of the structure. Its top storeys may be set back to leave a terrace with a parapet and
 * what was built on it later. At every third joint a core of stairs and lifts stands out of the
 * face and above the roof. A bay that was never finished is its floors and columns and nothing more.
 * Under it all hangs the car deck, level, with a kerb either side, and a ramp to the ground at each end.
 */
export function buildMega(mega: Mega, seed: number, index: number, sink: MegaSink): void {
  const rng = stream(seed, 'mega-build', index)
  // What grows on it draws its chances from a stream of its own, so the structure is the same with or without it.
  const green = stream(seed, 'mega-green', index)
  const s = MEGA.storey
  /** Growth hanging over an edge that runs the length of a bay: strands side by side along a part of it, each to its own length. */
  const hang = (bay: Mega['bays'][number], yaw: number, side: number, out: number, y: number, longest: number): void => {
    let t = -bay.length / 2 + green() * 3
    const end = Math.min(bay.length / 2 - 0.6, t + 4 + green() * (bay.length - 6))
    while (t < end) {
      const wide = 0.5 + green()
      const fall = 1.5 + green() * green() * longest
      const deep = 0.45 + green() * 0.3
      sink.box('growth', bay.x + bay.ax * (t + wide / 2) - bay.az * side * (out + deep / 2 - 0.1), y - fall / 2, bay.z + bay.az * (t + wide / 2) + bay.ax * side * (out + deep / 2 - 0.1), wide, fall, deep, yaw)
      t += wide
    }
  }
  mega.bays.forEach((bay) => {
    const yaw = Math.atan2(-bay.az, bay.ax)
    const top = mega.base + bay.storeys * s
    const skin: Skin = rng() < 0.6 ? 'facade' : 'panel'
    // Legs at the near joint: a pair, set in from the faces; a leg that would stand in a street is left out.
    for (const side of [-1, 1]) {
      const lx = bay.x - bay.ax * (bay.length / 2) - bay.az * side * (bay.depth / 2 - 2.6)
      const lz = bay.z - bay.az * (bay.length / 2) + bay.ax * side * (bay.depth / 2 - 2.6)
      if (!sink.free(lx, lz)) continue
      const foot = sink.ground(lx, lz) - 1.5
      sink.box('board', lx, (foot + mega.base) / 2, lz, 3.2, mega.base - foot, 3.2, yaw)
      sink.box('cast', lx, mega.base - 1.1, lz, 5.4, 2.2, 5.4, yaw)
      sink.solid(lx, (foot + mega.base) / 2, lz, 3.2, mega.base - foot, 3.2, yaw)
    }
    // The transfer slab everything above stands on.
    sink.box('cast', bay.x, mega.base + 0.6, bay.z, bay.length + 0.1, 1.2, bay.depth + 1.2, yaw)
    if (bay.bare) {
      // Never finished: every floor a slab, a row of columns down each face, the sky through it.
      for (let f = 1; f <= bay.storeys; f++) sink.box('cast', bay.x, mega.base + f * s - 0.13, bay.z, bay.length, 0.26, bay.depth - 0.6, yaw)
      for (let c = 0; c <= 4; c++) {
        for (const side of [-1, 1]) {
          const along = (c / 4 - 0.5) * (bay.length - 1)
          sink.box('cast', bay.x + bay.ax * along - bay.az * side * (bay.depth / 2 - 0.7), mega.base + (bay.storeys * s) / 2, bay.z + bay.az * along + bay.ax * side * (bay.depth / 2 - 0.7), 0.7, bay.storeys * s, 0.7, yaw)
        }
      }
    } else {
      // Blocks of storeys with a deck between each and the next.
      const full = bay.storeys - bay.setBack
      for (let f = 0; f < full; f += MEGA.deckEvery) {
        const floors = Math.min(MEGA.deckEvery - 1, full - f)
        const y0 = mega.base + 1.2 + f * s
        sink.box(skin, bay.x, y0 + (floors * s) / 2, bay.z, bay.length + 0.02, floors * s, bay.depth, yaw)
        // Each bay's wall starts its windows afresh, and bays are as long as the figure needs, not a whole number of
        // windows: so at every end of every bay a cross-wall of concrete stands through it, a little proud of both
        // faces, and it is the wall that ends the row of windows, not the middle of one.
        for (const end of [-1, 1]) sink.box('cast', bay.x + bay.ax * end * (bay.length / 2 - 0.5), y0 + (floors * s) / 2, bay.z + bay.az * end * (bay.length / 2 - 0.5), 1.1, floors * s, bay.depth + 0.6, yaw)
        const deckY = y0 + floors * s
        if (f + MEGA.deckEvery >= full) continue
        // The street in the air: a slab out of both faces, a parapet on each edge, a dark storey behind.
        sink.box('cast', bay.x, deckY + 0.2, bay.z, bay.length + 0.1, 0.4, bay.depth + MEGA.deckOut * 2, yaw)
        sink.box('hollow', bay.x, deckY + 0.4 + (s - 0.4) / 2, bay.z, bay.length, s - 0.4, bay.depth - 3.2, yaw)
        for (const side of [-1, 1]) {
          const ox = -bay.az * side * (bay.depth / 2 + MEGA.deckOut - 0.1)
          const oz = bay.ax * side * (bay.depth / 2 + MEGA.deckOut - 0.1)
          sink.box('cast', bay.x + ox, deckY + 0.95, bay.z + oz, bay.length + 0.1, 1.1, 0.2, yaw)
          // A street in the air gathers soil like any other: on one in three, what grew there hangs over the parapet.
          if (green() < 0.34) hang(bay, yaw, side, bay.depth / 2 + MEGA.deckOut, deckY + 1.6, 10)
        }
        for (const along of [-0.5, -0.17, 0.17, 0.5]) {
          for (const side of [-1, 1]) sink.box('cast', bay.x + bay.ax * along * (bay.length - 1.2) - bay.az * side * (bay.depth / 2 - 0.5), deckY + 0.4 + (s - 0.4) / 2, bay.z + bay.az * along * (bay.length - 1.2) + bay.ax * side * (bay.depth / 2 - 0.5), 1, s - 0.4, 1, yaw)
        }
      }
      if (bay.setBack > 0) {
        // The top storeys stand back from one face, and the roof they leave is a terrace.
        const back = 5.6
        const y0 = mega.base + 1.2 + full * s
        sink.box(skin, bay.x - (-bay.az * back) / 2, y0 + (bay.setBack * s) / 2, bay.z - (bay.ax * back) / 2, bay.length + 0.02, bay.setBack * s, bay.depth - back, yaw)
        sink.box('cast', bay.x - bay.az * (bay.depth / 2 - 0.15), y0 + 0.55, bay.z + bay.ax * (bay.depth / 2 - 0.15), bay.length, 1.1, 0.3, yaw)
        // A terrace left to itself: matted green on its floor, and some of it over the edge and down the face.
        if (green() < 0.6) {
          const mats = 2 + Math.floor(green() * 3)
          for (let k = 0; k < mats; k++) {
            const a = (green() - 0.5) * (bay.length - 7)
            const inn = 1.2 + green() * 2.2
            sink.box('growth', bay.x + bay.ax * a - bay.az * (bay.depth / 2 - inn - 1), y0 + 0.2, bay.z + bay.az * a + bay.ax * (bay.depth / 2 - inn - 1), 3 + green() * 4, 0.5 + green() * 0.9, 1.6 + green() * 1.6, yaw)
          }
          hang(bay, yaw, 1, bay.depth / 2, y0 + 1.25, 14)
        }
        for (let k = 0; k < 3; k++) {
          if (rng() < 0.4) continue
          const a = (rng() - 0.5) * (bay.length - 6)
          sink.box(rng() < 0.5 ? 'board' : 'ribbed', bay.x + bay.ax * a - bay.az * (bay.depth / 2 - 2.6), y0 + 1.2, bay.z + bay.az * a + bay.ax * (bay.depth / 2 - 2.6), 3 + rng() * 3, 2.4, 2.6, yaw)
        }
      }
      // The roof's edge.
      sink.box('cast', bay.x, top + 1.2 + 0.35, bay.z, bay.length + 0.1, 0.7, bay.depth + 0.5, yaw)
    }
    if (bay.core) {
      const jx = bay.x + bay.ax * (bay.length / 2) - bay.az * (bay.depth / 2 + 2.2)
      const jz = bay.z + bay.az * (bay.length / 2) + bay.ax * (bay.depth / 2 + 2.2)
      // A core comes down to the ground: where that ground is a street, this joint has none.
      let clear = sink.free(jx, jz)
      for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) if (!sink.free(jx + bay.ax * a * 4 - bay.az * b * 3.7, jz + bay.az * a * 4 + bay.ax * b * 3.7)) clear = false
      if (clear) {
        const foot = sink.ground(jx, jz) - 1.5
        const tall = top + 8 - foot
        sink.box('ribbed', jx, foot + tall / 2, jz, 8, tall, 7.4, yaw)
        sink.box('cast', jx, foot + tall + 0.4, jz, 8.8, 0.8, 8.2, yaw)
        sink.solid(jx, foot + tall / 2, jz, 8, tall, 7.4, yaw)
        sink.far(jx, foot + tall / 2, jz, 8, tall, 7.4, yaw)
      }
    }
    // From far off: the bay as it stands above its legs, one box.
    sink.far(bay.x, mega.base + (bay.storeys * s) / 2, bay.z, bay.length, bay.storeys * s, bay.depth, yaw)
    sink.lot(bay.x, bay.z, bay.length / 2, bay.depth / 2, yaw, top)
  })
  // The car deck: a slab with a kerb either side, hung under the spine; solid, to be driven on.
  for (const d of mega.deck) {
    const dx = d.x1 - d.x0
    const dz = d.z1 - d.z0
    const length = Math.hypot(dx, dz)
    const yaw = Math.atan2(-dz, dx)
    const mx = (d.x0 + d.x1) / 2
    const mz = (d.z0 + d.z1) / 2
    sink.box('cast', mx, d.y0 - 0.4, mz, length + d.wide * 0.5, 0.8, d.wide, yaw)
    sink.solid(mx, d.y0 - 0.4, mz, length + d.wide * 0.5, 0.8, d.wide, yaw)
    for (const side of [-1, 1]) {
      const kx = mx - (dz / length) * side * (d.wide / 2 - 0.2)
      const kz = mz + (dx / length) * side * (d.wide / 2 - 0.2)
      sink.box('cast', kx, d.y0 + 0.45, kz, length, 0.9, 0.4, yaw)
      sink.solid(kx, d.y0 + 0.45, kz, length, 0.9, 0.4, yaw)
    }
  }
}
