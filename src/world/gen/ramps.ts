import { stream, type Random } from '../../core/rng'
import { BOX, type Container } from './containers'
import { groundAt, isClear, type Clear } from './scatter'
import { sampleGrid } from './terrain'
import type { Road, Site, Terrain, Track } from './types'
import { WATER, waterAt, type Water } from './water'

/** How a ramp is put together: what it is made of and what holds it up. */
export type RampKind = 'boards' | 'plates' | 'frame' | 'slab' | 'flatbed'

/** Everything about ramps that is a number. */
export const RAMPS = {
  gravity: 9.81,
  /** What each kind may be: its length along the ground, the angle it leaves at, its width, and how much it steepens toward its lip (1 is straight). */
  kinds: {
    boards: { length: [6, 9], angle: [10, 14], width: 3.2, steepens: [1, 1] },
    plates: { length: [7, 11], angle: [11, 16], width: 3.6, steepens: [1, 1] },
    frame: { length: [9, 14], angle: [13, 18], width: 3.4, steepens: [1.35, 1.7] },
    slab: { length: [8, 12], angle: [10, 15], width: 4.4, steepens: [1, 1] },
    flatbed: { length: [6.5, 7.5], angle: [12, 16], width: 2.6, steepens: [1, 1] },
  } as Record<RampKind, { length: [number, number]; angle: [number, number]; width: number; steepens: [number, number] }>,
  /** The speed a ramp is meant to be taken at, m/s, slowest and fastest; and how far off that a driver may be and still land well. */
  speed: [19, 33] as [number, number],
  slack: [0.75, 1.2] as [number, number],
  /** Clear, even ground before the foot, metres, and how much it may rise or fall along that. */
  approach: 90,
  uneven: 1.6,
  /** How far the ground under the ramp itself may be off level, metres. */
  seat: 0.3,
  /** The steepest ground a car may come down on, as a grade. */
  landing: 0.22,
  /** No two nearer than this. */
  apart: 160,
  /** Share of sites with one beside them; how many are tried for along old roads; how many pairs; share of lone containers with one up to the roof. */
  /** Across water: the widest river a pair is put over, metres, and the fastest a car is asked to go for it, m/s. */
  widest: 118,
  fastest: 52,
  atSites: 0.6,
  byTracks: 26,
  pairs: 7,
  onBoxes: 0.1,
}

export interface Ramp {
  id: number
  kind: RampKind
  /** The middle of its foot, on the ground, and the height of the ground there. */
  x: number
  y: number
  z: number
  /** The way it is driven, radians: toward (cos, sin) in x and z. */
  heading: number
  /** Along the ground from foot to lip, and how high the lip is above the foot. */
  length: number
  rise: number
  width: number
  /** 1: a straight slope. More: it starts shallower and steepens toward the lip, by this power. */
  steepens: number
  /** The speed it is meant for, m/s, and how far past the lip a car at that speed comes down. */
  speed: number
  lands: number
  /** What it is for: a jump on its own, the far half of a pair that catches what the near one throws, or the way up onto a container. */
  role: 'kicker' | 'launch' | 'catch' | 'climb'
  /** The other of a pair, by id; −1 when alone. */
  mate: number
  /** Whoever built it left a flag at its lip. */
  flag: boolean
  /** Given, it does not stand on the ground but on a road's deck at this height: what holds it up goes down to that, no further. */
  on?: number
  /** Boards on trestles nobody trusted: crossed slowly it gives way; taken fast it holds. */
  flimsy: boolean
  seed: number
}

/** How high the running surface is above the foot, `s` metres along the ground from it. */
export function rampHeight(ramp: Pick<Ramp, 'length' | 'rise' | 'steepens'>, s: number): number {
  const t = Math.min(1, Math.max(0, s / ramp.length))
  return ramp.rise * Math.pow(t, ramp.steepens)
}

/** The angle the surface leaves at, radians. */
export function lipAngle(ramp: Pick<Ramp, 'length' | 'rise' | 'steepens'>): number {
  return Math.atan((ramp.steepens * ramp.rise) / ramp.length)
}

/**
 * Where something leaving a lip comes down: thrown at `speed` up the angle the ramp leaves at, from the lip's height,
 * it falls as anything falls. Climbing the ramp has cost it a little speed first. `ground` is the height of what is
 * under it, `along` metres past the lip. Gives how far past the lip it meets that, how steeply it is coming down
 * then (radians below level), and the most it was above the ground.
 */
export function flight(ramp: Pick<Ramp, 'length' | 'rise' | 'steepens'>, speed: number, ground: (along: number) => number, base = 0): { reach: number; descent: number; clear: number } {
  const angle = lipAngle(ramp)
  const left = Math.sqrt(Math.max(1, speed * speed - 2 * RAMPS.gravity * ramp.rise))
  const vx = left * Math.cos(angle)
  let vy = left * Math.sin(angle)
  let x = 0
  let y = base + ramp.rise
  let clear = 0
  const dt = 1 / 120
  for (let step = 0; step < 120 * 12; step++) {
    x += vx * dt
    vy -= RAMPS.gravity * dt
    y += vy * dt
    const under = ground(x)
    clear = Math.max(clear, y - under)
    if (y <= under) return { reach: x, descent: Math.atan2(-vy, vx), clear }
  }
  return { reach: x, descent: Math.PI / 2, clear }
}

interface Land {
  seed: number
  size: number
  terrain: Terrain
  sites: Site[]
  tracks: Track[]
  containers: Container[]
  roads?: Road[]
  water?: Water
}

const between = (rng: Random, [a, b]: [number, number]): number => a + rng() * (b - a)

/**
 * Ramps about the world, each where a car can come at it straight and fast and come down again on ground it can
 * drive on: beside sites, along the old roads, in pairs that throw and catch, and up onto the roof of a container
 * lying alone. Each is tried in the numbers — at the speed it is meant for, and somewhat slower and faster — and
 * kept only if every one of those lands somewhere fit to land. `taken` is ground something else already has;
 * `paved` the roads alone, which a ramp must never stand on or throw a car across.
 */
export function placeRamps(land: Land, taken: Clear, paved: Clear): Ramp[] {
  const rng = stream(land.seed, 'ramps')
  const out: Ramp[] = []
  const t = land.terrain
  const half = land.size / 2 - 120
  const ground = (x: number, z: number): number => groundAt(t, x, z)
  const wet = (x: number, z: number): boolean => waterAt(t, x, z) > WATER.dry && waterAt(t, x, z) > ground(x, z) - 0.2
  const bad = (x: number, z: number): boolean =>
    Math.abs(x) > half || Math.abs(z) > half || wet(x, z) || sampleGrid(t, t.city, x, z) > 0.04 || sampleGrid(t, t.rock, x, z) > 0.08 || (t.crag ? sampleGrid(t, t.crag, x, z) > 0.02 : false)

  /** Whether a ramp may stand here, be come at, and be landed from; fills in where it lands. */
  const fits = (r: Ramp, options: { catches?: boolean; skipSeat?: boolean; bank?: boolean } = {}): boolean => {
    // On a river's bank the ground falls toward the water: what holds a ramp up there is built down to it.
    const give = options.bank ? 5 : 1
    const cos = Math.cos(r.heading)
    const sin = Math.sin(r.heading)
    const at = (along: number, across = 0): [number, number] => [r.x + cos * along - sin * across, r.z + sin * along + cos * across]
    for (const other of out) if (other.id !== r.mate && Math.hypot(other.x - r.x, other.z - r.z) < RAMPS.apart) return false
    // Where it stands: level enough to be built on, and nobody else's ground.
    if (!options.skipSeat) {
      for (let along = -2; along <= r.length + 1; along += 2) {
        for (const across of [-r.width / 2, 0, r.width / 2]) {
          const [x, z] = at(along, across)
          // (By a river everything is 'taken' for a way back from the water: there only what is built counts.)
          if (bad(x, z) || isClear(options.bank ? paved : taken, land.size, x, z)) return false
          if (Math.abs(ground(x, z) - r.y) > RAMPS.seat * give + along * 0.02 * give) return false
        }
      }
    }
    // The way in: long, straight, even, and not across a road.
    for (let along = -RAMPS.approach; along < -2; along += 6) {
      const [x, z] = at(along)
      if (bad(x, z) || isClear(paved, land.size, x, z)) return false
      if (Math.abs(ground(x, z) - r.y) > RAMPS.uneven * Math.min(2.5, give) * (0.35 + -along / RAMPS.approach)) return false
    }
    if (options.catches) return true
    // The way out, at the speed it is meant for and at the least and most a driver is likely to bring.
    const under = (along: number): number => {
      const [x, z] = at(r.length + along)
      return ground(x, z)
    }
    let furthest = 0
    for (const share of [RAMPS.slack[0], 1, RAMPS.slack[1]]) {
      const f = flight(r, r.speed * share, under, r.y)
      if (share === 1) r.lands = f.reach
      furthest = Math.max(furthest, f.reach)
      // Where it comes down, and the length it needs to gather itself after: fit to drive on, and not falling away.
      for (let along = f.reach - 4; along <= f.reach + 26; along += 5) {
        const [x, z] = at(r.length + along)
        if (bad(x, z) || isClear(paved, land.size, x, z)) return false
        for (const across of [-2.5, 2.5]) {
          const [sx, sz] = at(r.length + along, across)
          if (bad(sx, sz)) return false
        }
        const [bx, bz] = at(r.length + along + 5)
        if (Math.abs(ground(bx, bz) - ground(x, z)) / 5 > RAMPS.landing) return false
      }
      // A ramp that only drops the car off a cliff, or into a hillside, is not one.
      if (under(f.reach) < r.y - 6 || f.descent > 0.75) return false
    }
    // Nothing in the way through the air.
    for (let along = 2; along < furthest; along += 5) {
      const [x, z] = at(r.length + along)
      if (isClear(taken, land.size, x, z) && along > 6) return false
      if (isClear(paved, land.size, x, z)) return false
    }
    return true
  }

  const make = (kind: RampKind, x: number, z: number, heading: number, role: Ramp['role']): Ramp => {
    const k = RAMPS.kinds[kind]
    const length = between(rng, k.length)
    const steepens = between(rng, k.steepens)
    const angle = (between(rng, k.angle) * Math.PI) / 180
    // The lip's angle is what was asked for: a ramp that steepens is lower for its length than a straight one.
    const rise = (Math.tan(angle) * length) / steepens
    // Longer and steeper is meant for more speed.
    const speed = RAMPS.speed[0] + (RAMPS.speed[1] - RAMPS.speed[0]) * Math.min(1, Math.max(0, (length - 6) / 8)) * (0.6 + rng() * 0.4)
    const seeded = Math.floor(rng() * 1e9)
    return { id: out.length, kind, x, y: ground(x, z), z, heading, length, rise, width: k.width, steepens, speed, lands: 0, role, mate: -1, flag: rng() < 0.45, flimsy: kind === 'boards' && seeded % 2 === 0, seed: seeded }
  }
  const KINDS: RampKind[] = ['boards', 'plates', 'frame', 'slab', 'flatbed']
  const any = (): RampKind => KINDS[Math.floor(rng() * KINDS.length)]

  /** The speed at which something leaving a ramp comes down `far` metres past its lip, over what `under` says is there; 0 if none in reach will do it. */
  const speedFor = (r: Pick<Ramp, 'length' | 'rise' | 'steepens' | 'y'>, far: number, under: (along: number) => number): number => {
    let lo = 14
    let hi = RAMPS.fastest
    if (flight(r, hi, under, r.y).reach < far) return 0
    for (let pass = 0; pass < 18; pass++) {
      const mid = (lo + hi) / 2
      if (flight(r, mid, under, r.y).reach < far) lo = mid
      else hi = mid
    }
    return hi
  }

  // Where a span of a highway has come down: plates on the deck at the broken edge, to clear the gap and come down
  // on the deck the other side of it. The fallen span itself is the way down for whoever is coming the other way.
  const spans = stream(land.seed, 'ramps-spans')
  for (const road of land.roads ?? []) {
    for (const [a, b] of road.fallen ?? []) {
      const reach = Math.ceil(11 / road.spacing)
      if (b + reach + 2 >= road.count || a < 12) continue
      const foot = b + reach
      const dx = road.x[b] - road.x[foot]
      const dz = road.z[b] - road.z[foot]
      const length = Math.hypot(dx, dz)
      const heading = Math.atan2(dz, dx)
      // Straight there, and the deck level along it: a ramp is not put on a bend or a hill.
      if (Math.abs(road.curvature[b]) > 0.0015 || Math.abs(road.y[b] - road.y[foot]) > 0.35 || Math.abs(road.y[a] - road.y[b]) > 2.5) continue
      // On the right-hand half of the road as it is driven toward the gap.
      const off = road.width * 0.22
      const x = road.x[foot] + Math.sin(heading) * off
      const z = road.z[foot] - Math.cos(heading) * off
      const angle = ((12 + spans() * 3) * Math.PI) / 180
      const r: Ramp = { id: out.length, kind: 'plates', x, y: road.y[foot], z, heading, length, rise: Math.tan(angle) * length, width: 3.6, steepens: 1, speed: 0, lands: 0, role: 'kicker', mate: -1, flag: true, on: road.y[foot], flimsy: false, seed: Math.floor(spans() * 1e9) }
      const gap = Math.hypot(road.x[a] - road.x[b], road.z[a] - road.z[b])
      // Past the lip there is nothing until the far edge; then the deck, as high as it is there.
      const under = (along: number): number => (along < gap ? -1e6 : road.y[Math.max(0, a - Math.round((along - gap) / road.spacing))])
      r.speed = speedFor(r, gap + 14, under)
      if (r.speed === 0) continue
      r.lands = flight(r, r.speed, under, r.y).reach
      out.push(r)
    }
  }

  // Across a river where it runs narrow: a long frame on one bank to throw the car over the water, and a slope on the
  // other to take it. Fast: there is no other way over a hundred metres of water than a great deal of speed.
  const banks = stream(land.seed, 'ramps-rivers')
  for (const river of land.water?.rivers ?? []) {
    let last = -1000
    for (let i = 8; i < river.count - 8; i += 3) {
      if (river.width[i] > RAMPS.widest || i - last < 60 || banks() > 0.5) continue
      const fx = river.x[i + 2] - river.x[i - 2]
      const fz = river.z[i + 2] - river.z[i - 2]
      const side = banks() < 0.5 ? 1 : -1
      // Square across the stream, from one bank to the other.
      const heading = Math.atan2(fz, fx) + (side * Math.PI) / 2
      const cos = Math.cos(heading)
      const sin = Math.sin(heading)
      const length = 13 + banks() * 2
      const angle = ((16 + banks() * 2) * Math.PI) / 180
      const steepens = 1.5
      const back = river.width[i] / 2 + 16 + length
      const x = river.x[i] - cos * back
      const z = river.z[i] - sin * back
      if (bad(x, z)) continue
      const launch: Ramp = { id: out.length, kind: 'frame', x, y: ground(x, z), z, heading, length, rise: (Math.tan(angle) * length) / steepens, width: RAMPS.kinds.frame.width, steepens, speed: 0, lands: 0, role: 'launch', mate: out.length + 1, flag: true, flimsy: false, seed: Math.floor(banks() * 1e9) }
      const mate: Ramp = { id: out.length + 1, kind: 'slab', x: 0, y: 0, z: 0, heading: heading + Math.PI, length: 11, rise: 2.4, width: RAMPS.kinds.slab.width + 1.5, steepens: 1, speed: 0, lands: 0, role: 'catch', mate: launch.id, flag: false, flimsy: false, seed: Math.floor(banks() * 1e9) }
      // It must come down past the far bank with room in hand; and the far ramp stands where it passes over with half a metre to spare.
      const far = river.width[i] + 30
      launch.speed = speedFor(launch, far, (along) => ground(x + cos * (length + along), z + sin * (length + along)))
      if (launch.speed === 0) continue
      const over = flight(launch, launch.speed, (along) => ground(x + cos * (length + along), z + sin * (length + along)) + mate.rise + 0.55, launch.y)
      const seat = length + over.reach + mate.length
      mate.x = x + cos * seat
      mate.z = z + sin * seat
      mate.y = ground(mate.x, mate.z)
      // Both stand on dry ground with a way in; what is between them is the river, and nothing is asked of that.
      if (Math.abs(mate.y - launch.y) > 4 || wet(x + cos * (length + over.reach), z + sin * (length + over.reach))) continue
      if (!fits(launch, { catches: true, bank: true }) || !fits(mate, { catches: true, bank: true })) continue
      launch.lands = flight(launch, launch.speed, (along) => ground(x + cos * (length + along), z + sin * (length + along)), launch.y).reach
      out.push(launch, mate)
      last = i
    }
  }

  // Up onto a container lying alone on level ground: plates to its roof, run its length, off the far end.
  for (const box of land.containers) {
    if (box.tier !== 0 || box.loose || box.open || Math.abs(box.pitch) > 0.02 || Math.abs(box.roll) > 0.02 || rng() > RAMPS.onBoxes) continue
    if (land.containers.some((o) => o !== box && Math.hypot(o.x - box.x, o.z - box.z) < 16)) continue
    const long = BOX.long[box.long]
    const side = rng() < 0.5 ? 1 : -1
    // A container's length lies along (cos, −sin) of its turn.
    const heading = Math.atan2(-Math.sin(box.yaw) * side, Math.cos(box.yaw) * side)
    const rise = BOX.high[box.high]
    const length = rise / Math.tan((13.5 * Math.PI) / 180)
    const fx = box.x - Math.cos(heading) * (long / 2 + length)
    const fz = box.z - Math.sin(heading) * (long / 2 + length)
    const r: Ramp = { id: out.length, kind: 'plates', x: fx, y: ground(fx, fz), z: fz, heading, length, rise: box.y + rise / 2 - ground(fx, fz), width: BOX.wide, steepens: 1, speed: 20, lands: 0, role: 'climb', mate: -1, flag: false, flimsy: false, seed: Math.floor(rng() * 1e9) }
    if (Math.abs(r.rise - rise) > 0.5) continue
    // Tried as if the roof were part of the ramp: the car leaves from the far end of the box, level.
    const whole: Ramp = { ...r, length: length + long, steepens: 1 }
    const level = { length: whole.length, rise: r.rise, steepens: 1e-6 }
    const cos = Math.cos(heading)
    const sin = Math.sin(heading)
    let good = true
    for (let along = -RAMPS.approach; along < length - 0.5; along += 5) {
      const x = fx + cos * along
      const z = fz + sin * along
      if (bad(x, z) || isClear(paved, land.size, x, z) || (along > -2 && Math.abs(ground(x, z) - r.y) > 0.4) || Math.abs(ground(x, z) - r.y) > RAMPS.uneven) good = false
    }
    const f = flight(level, r.speed, (along) => ground(fx + cos * (whole.length + along), fz + sin * (whole.length + along)), r.y)
    for (let along = 2; along < f.reach + 24; along += 4) {
      const x = fx + cos * (whole.length + along)
      const z = fz + sin * (whole.length + along)
      if (bad(x, z) || isClear(paved, land.size, x, z) || (along > 4 && isClear(taken, land.size, x, z))) good = false
    }
    if (!good || out.some((o) => Math.hypot(o.x - r.x, o.z - r.z) < RAMPS.apart)) continue
    r.lands = long + f.reach
    out.push(r)
  }

  // Pairs: one throws, the other — facing it across the gap — catches.
  for (let tries = 0, made = 0; tries < RAMPS.pairs * 60 && made < RAMPS.pairs; tries++) {
    const x = (rng() - 0.5) * 2 * half
    const z = (rng() - 0.5) * 2 * half
    const heading = rng() * Math.PI * 2
    if (bad(x, z)) continue
    const launch = make(rng() < 0.5 ? 'frame' : 'plates', x, z, heading, 'launch')
    launch.speed = Math.max(launch.speed, 25)
    if (!fits(launch)) continue
    // The catcher stands so that a car at the meant speed passes over its lip with half a metre to spare and comes
    // down on the slope beyond it, which falls away the way the car is falling.
    const mate = make(rng() < 0.5 ? 'plates' : 'slab', 0, 0, heading + Math.PI, 'catch')
    mate.id = launch.id + 1
    mate.mate = launch.id
    const over = flight(launch, launch.speed, (along) => ground(x + Math.cos(heading) * (launch.length + along), z + Math.sin(heading) * (launch.length + along)) + mate.rise + 0.55, launch.y)
    if (over.reach < 8) continue
    const far = launch.length + over.reach + mate.length
    mate.x = x + Math.cos(heading) * far
    mate.z = z + Math.sin(heading) * far
    mate.y = ground(mate.x, mate.z)
    if (Math.abs(mate.y - launch.y) > 1.2) continue
    // It is seated like any other, and beyond it — the way the car is going — there is room to run out.
    const seated = fits({ ...mate, heading: mate.heading }, { catches: true })
    if (!seated) continue
    launch.mate = mate.id
    out.push(launch, mate)
    made++
  }

  // Beside the sites: whoever was there built one.
  for (const site of land.sites) {
    if (rng() > RAMPS.atSites) continue
    for (let tries = 0; tries < 14; tries++) {
      const a = rng() * Math.PI * 2
      const away = site.radius + 24 + rng() * 90
      const x = site.x + Math.cos(a) * away
      const z = site.z + Math.sin(a) * away
      // Across the line out from the site, either way, or straight away from it.
      const heading = rng() < 0.7 ? a + (rng() < 0.5 ? 1 : -1) * Math.PI * 0.5 : a
      const r = make(any(), x, z, heading, 'kicker')
      if (!fits(r)) continue
      out.push(r)
      break
    }
  }

  // Along the old roads: off to one side, pointing the way the road goes.
  for (let tries = 0, made = 0; tries < RAMPS.byTracks * 14 && made < RAMPS.byTracks && land.tracks.length > 0; tries++) {
    const track = land.tracks[Math.floor(rng() * land.tracks.length)]
    if (track.count < 30) continue
    const i = 12 + Math.floor(rng() * (track.count - 24))
    const tx = track.x[i + 1] - track.x[i - 1]
    const tz = track.z[i + 1] - track.z[i - 1]
    const run = Math.hypot(tx, tz) || 1
    const side = rng() < 0.5 ? 1 : -1
    const off = track.width / 2 + 9 + rng() * 22
    const x = track.x[i] + (-tz / run) * side * off
    const z = track.z[i] + (tx / run) * side * off
    const heading = Math.atan2(tz, tx) + (rng() < 0.5 ? 0 : Math.PI) + (rng() - 0.5) * 0.3
    const r = make(any(), x, z, heading, 'kicker')
    if (!fits(r)) continue
    out.push(r)
    made++
  }
  return out
}
