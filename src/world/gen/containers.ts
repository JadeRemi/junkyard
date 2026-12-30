import { stream, type Random } from '../../core/rng'
import { groundAt, isClear, type Clear } from './scatter'
import { sampleGrid } from './terrain'
import type { Site, WorldData } from './types'

/** The standard box, metres: twenty and forty feet long, standard and high-cube. */
export const BOX = {
  long: [6.058, 12.192] as [number, number],
  wide: 2.438,
  high: [2.591, 2.896] as [number, number],
  /** Empty weight, kilograms. */
  mass: [2300, 3800] as [number, number],
  /** Between two boxes end to end in a row, and the lane a car is driven down between rows. */
  gap: 0.36,
  lane: 6.4,
  /** The colours such boxes are, as linear paint. */
  paints: [
    [0.34, 0.075, 0.045],
    [0.05, 0.13, 0.26],
    [0.06, 0.19, 0.12],
    [0.27, 0.28, 0.28],
    [0.47, 0.2, 0.05],
    [0.56, 0.52, 0.42],
    [0.5, 0.36, 0.05],
    [0.2, 0.055, 0.04],
    [0.09, 0.2, 0.24],
  ] as Array<[number, number, number]>,
}

export interface Container {
  /** Its middle. */
  x: number
  y: number
  z: number
  /** Turn about the vertical; then nose up or down along its length; then leaning to one side. Radians. */
  yaw: number
  pitch: number
  roll: number
  /** 0 a twenty-foot box, 1 a forty. */
  long: 0 | 1
  /** 0 standard height, 1 a high-cube. */
  high: 0 | 1
  paint: number
  /** 0 as shipped .. 1 rusted through its paint. */
  wear: number
  seed: number
  burnt: boolean
  /** Its doors stand open and it can be driven into. */
  open: boolean
  /** Lying free on the ground: a car at speed will shove it. */
  loose: boolean
  /** 0 on the ground, 1 on one box, and so on. */
  tier: number
}

/** The four corners of a container's footprint on the ground, as x, z pairs. */
export function footprint(c: Pick<Container, 'x' | 'z' | 'yaw' | 'long'>, grow = 0): Array<[number, number]> {
  const hl = BOX.long[c.long] / 2 + grow
  const hw = BOX.wide / 2 + grow
  const cos = Math.cos(c.yaw)
  const sin = Math.sin(c.yaw)
  return [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([a, b]) => [c.x + a * cos + b * sin, c.z - a * sin + b * cos] as [number, number])
}

/** Whether two footprints overlap: tried along each side of each. */
export function overlap(a: Array<[number, number]>, b: Array<[number, number]>): boolean {
  for (const shape of [a, b]) {
    for (let i = 0; i < 4; i++) {
      const [x0, z0] = shape[i]
      const [x1, z1] = shape[(i + 1) % 4]
      const nx = z1 - z0
      const nz = x0 - x1
      let a0 = Infinity
      let a1 = -Infinity
      let b0 = Infinity
      let b1 = -Infinity
      for (const [x, z] of a) {
        const d = x * nx + z * nz
        a0 = Math.min(a0, d)
        a1 = Math.max(a1, d)
      }
      for (const [x, z] of b) {
        const d = x * nx + z * nz
        b0 = Math.min(b0, d)
        b1 = Math.max(b1, d)
      }
      if (a1 <= b0 || b1 <= a0) return false
    }
  }
  return true
}

type Land = Pick<WorldData, 'seed' | 'size' | 'terrain' | 'sites' | 'roads' | 'tracks'>

const between = (rng: Random, a: number, b: number): number => a + rng() * (b - a)

function dress(rng: Random, yard: number): Pick<Container, 'paint' | 'wear' | 'seed' | 'burnt'> {
  // A yard was mostly one line's boxes: two colours in three, the rest whatever came in.
  const paint = rng() < 0.6 ? (yard + Math.floor(rng() * 2) * 3) % BOX.paints.length : Math.floor(rng() * BOX.paints.length)
  return { paint, wear: Math.min(1, rng() * rng() * 1.5 + 0.08), seed: rng() * 1000, burnt: rng() < 0.035 }
}

/**
 * How a box lies on the ground: at the height of the ground under its middle, tipped to the
 * ground's own slope along its length and across it, and bedded in a little — a hand's depth, more on its low side.
 */
function bedded(land: Land, x: number, z: number, yaw: number, long: 0 | 1, high: 0 | 1): { y: number; pitch: number; roll: number; uneven: number } {
  const [a, b, c, d] = footprint({ x, z, yaw, long }).map(([px, pz]) => groundAt(land.terrain, px, pz))
  const along = ((b + c) / 2 - (a + d) / 2) / BOX.long[long]
  const across = ((c + d) / 2 - (a + b) / 2) / BOX.wide
  const mean = (a + b + c + d) / 4
  // How far the ground is from a plane under it: a box set on a hump or over a hollow would show daylight.
  const uneven = Math.abs(a + c - b - d) / 2
  return { y: mean + BOX.high[high] / 2 - 0.06, pitch: Math.atan(along), roll: Math.atan(across), uneven }
}

/** A yard: rows of stacks two boxes deep with lanes between, laid out square to the site, four or five high in the middle. */
function depot(land: Land, site: Site, rng: Random, out: Container[], paved: Clear): void {
  const turn = rng() * Math.PI
  const cos = Math.cos(turn)
  const sin = Math.sin(turn)
  // Only the levelled middle of the site is stacked on: a stack wants flat ground.
  const reach = site.radius * 0.66
  const slot = BOX.long[1] + BOX.gap
  const pair = BOX.wide * 2 + 0.3
  const pitch = pair + BOX.lane
  const pairs = Math.max(1, Math.floor((reach * 2 + BOX.lane) / pitch))
  const z0 = (-(pairs - 1) * pitch) / 2
  for (let p = 0; p < pairs; p++) {
    for (const half of [-1, 1]) {
      const lz = z0 + p * pitch + (half * (BOX.wide + 0.3)) / 2
      const chord = Math.sqrt(Math.max(0, reach * reach - (Math.abs(lz) + BOX.wide / 2) ** 2))
      const slots = Math.floor((chord * 2) / slot)
      for (let s = 0; s < slots; s++) {
        const lx = (s - (slots - 1) / 2) * slot
        const mx = site.x + lx * cos + lz * sin
        const mz = site.z - lx * sin + lz * cos
        // Nothing is stacked across the old road in.
        if (rng() < 0.16 || [...footprint({ x: mx, z: mz, yaw: turn, long: 1 }, 0.9), ...footprint({ x: mx, z: mz, yaw: turn, long: 1 }), ...footprint({ x: mx, z: mz, yaw: turn, long: 0 }, 0.4), [mx, mz] as [number, number]].some(([px, pz]) => isClear(paved, land.size, px, pz))) continue
        const base = bedded(land, mx, mz, turn, 1, 0)
        if (base.uneven > 0.1 || Math.abs(base.pitch) > 0.025 || Math.abs(base.roll) > 0.025) continue
        // Highest in the middle of the yard, falling away to its edges.
        const inward = 1 - Math.hypot(lx, lz) / reach
        const tall = Math.max(1, Math.min(5, Math.round(1 + inward * 3.4 + (rng() - 0.5) * 2.2)))
        const high: 0 | 1 = rng() < 0.22 ? 1 : 0
        const end = s === 0 || s === slots - 1
        let twos = rng() < 0.4
        const place = (ox: number, long: 0 | 1, tier: number, top: boolean): void => {
          const slipped = top && tier > 0 && rng() < 0.14
          // A forty may have slid along its stack; two twenties end to end have no room to.
          const ax = lx + ox + (slipped && long === 1 ? between(rng, -0.14, 0.14) : 0)
          const az = lz + (slipped ? between(rng, -0.05, 0.05) : 0)
          const x = site.x + ax * cos + az * sin
          const z = site.z - ax * sin + az * cos
          // Doors face out of the row at its ends; a box on the ground at an end may stand open.
          const facing = s === slots - 1 ? 0 : s === 0 ? Math.PI : rng() < 0.5 ? 0 : Math.PI
          out.push({ x, y: base.y + (BOX.high[high] - BOX.high[0]) / 2 + tier * BOX.high[high] + ox * Math.tan(base.pitch), z, yaw: turn + facing + (slipped ? between(rng, -0.012, 0.012) : 0), pitch: facing ? -base.pitch : base.pitch, roll: facing ? -base.roll : base.roll, long, high, ...dress(rng, site.id), open: tier === 0 && end && long === 0 && rng() < 0.45, loose: false, tier })
        }
        for (let tier = 0; tier < tall; tier++) {
          const top = tier === tall - 1
          // The same length above as below, or a forty laid over two twenties.
          if (twos && tier > 0 && rng() < 0.45) twos = false
          if (twos) {
            place(-(BOX.long[0] + BOX.gap * 0.2) / 2, 0, tier, top)
            place((BOX.long[0] + BOX.gap * 0.2) / 2, 0, tier, top)
          } else place(0, 1, tier, top)
        }
      }
    }
  }
}

/**
 * Shipping containers: where each one is, how it lies and what it looks like. Yards of them at the
 * sites that are depots; single ones lying about the plain, some half sunk in it; a line of them
 * beside an old road; a few thrown down beside a highway where its parapet is broken. None stands on
 * a road, in water or on a rock face, and no two share any ground.
 */
export function placeContainers(land: Land, clear: Clear, paved: Clear, exits: WorldData['exits'] = []): Container[] {
  const out: Container[] = []
  for (const site of land.sites) if (site.type === 'depot') depot(land, site, stream(land.seed, 'depot', site.id), out, paved)

  // Everything after the yards has to find room: kept in squares so that each new box is tried only against its neighbours.
  const SQUARE = 32
  const held = new Map<string, Container[]>()
  const note = (c: Container): void => {
    const key = `${Math.floor(c.x / SQUARE)},${Math.floor(c.z / SQUARE)}`
    const list = held.get(key)
    if (list) list.push(c)
    else held.set(key, [c])
  }
  for (const c of out) note(c)
  const free = (c: Container): boolean => {
    const shape = footprint(c, 0.35)
    const tight = footprint(c)
    const sides = tight.map(([x, z], i) => [(x + tight[(i + 1) % 4][0]) / 2, (z + tight[(i + 1) % 4][1]) / 2] as [number, number])
    for (const [x, z] of [...shape, ...tight, ...sides, [c.x, c.z] as [number, number]]) {
      if (isClear(clear, land.size, x, z)) return false
      if (sampleGrid(land.terrain, land.terrain.city, x, z) > 0.04 || sampleGrid(land.terrain, land.terrain.rock, x, z) > 0.06) return false
      if (land.terrain.crag && sampleGrid(land.terrain, land.terrain.crag, x, z) > 0.02) return false
    }
    for (const site of land.sites) if (Math.hypot(site.x - c.x, site.z - c.z) < site.radius + 16) return false
    const gx = Math.floor(c.x / SQUARE)
    const gz = Math.floor(c.z / SQUARE)
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const other of held.get(`${gx + dx},${gz + dz}`) ?? []) if (overlap(shape, footprint(other, 0.35))) return false
      }
    }
    return true
  }
  const lay = (rng: Random, x: number, z: number, yaw: number, long: 0 | 1, how: 'flat' | 'sunk' | 'side', tint: number): boolean => {
    const high: 0 | 1 = rng() < 0.2 ? 1 : 0
    const bed = bedded(land, x, z, yaw, long, high)
    if (bed.uneven > 0.25 || Math.abs(bed.pitch) > 0.16 || Math.abs(bed.roll) > 0.16) return false
    const box: Container = { x, y: bed.y, z, yaw, pitch: bed.pitch, roll: bed.roll, long, high, ...dress(rng, tint), open: false, loose: false, tier: 0 }
    if (how === 'flat') {
      box.loose = Math.abs(bed.pitch) < 0.05 && Math.abs(bed.roll) < 0.05
      box.open = !box.loose && long === 0 && rng() < 0.3
    } else if (how === 'sunk') {
      // One end gone into the ground: the sand has had years to take it.
      const nose = between(rng, 0.05, 0.2) * (rng() < 0.5 ? -1 : 1)
      box.pitch += nose
      box.roll += between(rng, -0.07, 0.07)
      box.y -= between(rng, 0.25, 0.5) + (Math.abs(nose) * BOX.long[long]) / 2 - 0.2
    } else {
      // On its side, as it came to rest.
      box.roll += Math.PI / 2
      box.y = bed.y - BOX.high[high] / 2 + BOX.wide / 2
    }
    if (!free(box)) return false
    out.push(box)
    note(box)
    return true
  }

  const rng = stream(land.seed, 'containers')
  const half = land.size / 2 - 850
  // Singles and twos and threes about the plain.
  for (let attempt = 0, placed = 0; attempt < 900 && placed < 85; attempt++) {
    const x = (rng() * 2 - 1) * half
    const z = (rng() * 2 - 1) * half
    const yaw = rng() * Math.PI * 2
    const kind = rng()
    const long: 0 | 1 = rng() < 0.55 ? 1 : 0
    if (kind < 0.5) placed += lay(rng, x, z, yaw, long, 'flat', attempt) ? 1 : 0
    else if (kind < 0.76) placed += lay(rng, x, z, yaw, long, 'sunk', attempt) ? 1 : 0
    else {
      const count = 2 + Math.floor(rng() * 2)
      for (let k = 0; k < count; k++) {
        const off = k * (BOX.wide + between(rng, 0.5, 1.6))
        placed += lay(rng, x + Math.sin(yaw) * off + Math.cos(yaw) * between(rng, -1.5, 1.5), z + Math.cos(yaw) * off - Math.sin(yaw) * between(rng, -1.5, 1.5), yaw + between(rng, -0.08, 0.08), long, 'flat', attempt) ? 1 : 0
      }
    }
  }
  // A line of them set down beside an old road.
  for (let k = 0; k < Math.min(5, land.tracks.length); k++) {
    const track = land.tracks[Math.floor(rng() * land.tracks.length)]
    if (track.count < 40) continue
    let i = 8 + Math.floor(rng() * (track.count - 34))
    const side = rng() < 0.5 ? -1 : 1
    const count = 4 + Math.floor(rng() * 4)
    for (let b = 0; b < count && i + 2 < track.count; b++) {
      const tx = track.x[i + 1] - track.x[i]
      const tz = track.z[i + 1] - track.z[i]
      const len = Math.hypot(tx, tz) || 1
      const long: 0 | 1 = rng() < 0.6 ? 1 : 0
      lay(rng, track.x[i] + (-tz / len) * side * 9.2, track.z[i] + (tx / len) * side * 9.2, Math.atan2(-tz, tx) + between(rng, -0.03, 0.03), long, 'flat', 1000 + k)
      i += Math.ceil((BOX.long[long] + between(rng, 0.8, 3)) / track.spacing)
    }
  }
  // Where a highway's parapet is broken, a load that went over it.
  let spills = 0
  for (const exit of exits) {
    if (exit.kind !== 'break' || spills >= 4 || rng() < 0.6) continue
    const road = land.roads[exit.road]
    const i = exit.station
    if (road.carriage[i] === 3 || i + 1 >= road.count) continue
    const tx = road.x[i + 1] - road.x[i]
    const tz = road.z[i + 1] - road.z[i]
    const len = Math.hypot(tx, tz) || 1
    let any = false
    for (let b = 0; b < 4; b++) {
      const out2 = road.width / 2 + between(rng, 12, 30)
      const along = between(rng, -22, 22)
      any = lay(rng, road.x[i] + (tx / len) * along + (tz / len) * exit.side * out2, road.z[i] + (tz / len) * along - (tx / len) * exit.side * out2, rng() * Math.PI * 2, rng() < 0.5 ? 1 : 0, rng() < 0.4 ? 'side' : 'sunk', 2000 + spills) || any
    }
    if (any) spills++
  }
  return out
}
