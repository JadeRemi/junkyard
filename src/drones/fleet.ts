import { stream, type Random } from '../core/rng'
import type { WorldData } from '../world/gen/types'
import { burn, COMBAT, condition, damage, hullFor, lift, type Hull } from './combat'
import { droneAt, fly, HAULER, SCOUT, type DroneSpec, type DroneState } from './flight'
import { CLEARANCE, NavGraph, type Vec3 } from './nav'

/** Anything a weapon could one day be pointed at. Drones are all `neutral` for now. */
export interface Targetable {
  readonly position: Vec3
  readonly velocity: Vec3
  readonly radius: number
  faction: 'neutral' | 'enemy'
  alive: boolean
}

export type DroneKind = 'scout' | 'hauler'
type Mode = 'patrol' | 'escort' | 'transit' | 'loiter' | 'inspect' | 'attack' | 'flee' | 'yield' | 'landing' | 'landed' | 'takeoff' | 'tumble' | 'down'

/** How high a drone's middle is above the ground when it stands on it, by kind. */
export const STANDS: Record<DroneKind, number> = { scout: 0.3, hauler: 0.95 }

export interface Drone extends Targetable {
  readonly id: number
  readonly kind: DroneKind
  readonly spec: DroneSpec
  readonly state: DroneState
  mode: Mode
  /** Points still to fly through, the next one first. */
  path: Vec3[]
  /** Node it is heading for. */
  goal: number
  /** Seconds left in the present mode, where the mode is timed. */
  timer: number
  /** Seconds until it may take an interest in the car again. */
  bored: number
  /** Which side of the car it flies on while inspecting, and its place around a loiter circle. */
  side: number
  phase: number
  /** How fast its rotors are turning, 0 stopped .. 1 flying. */
  power: number
  /** While it has been knocked out of control: seconds until it has itself in hand again, and how it is turning over, rad/s. */
  tumble: number
  spin: Vec3
  /** What its body has taken. */
  hull: Hull
  /** A raider is an enemy from the start and comes for the car when it sees it; the rest fight only when shot at. */
  readonly raider: boolean
  /** How big it is beside the ordinary one of its kind: 1 unless it flies in a swarm, where they come in sizes. */
  readonly scale: number
  /** Which swarm it flies in, or −1; and its place in it: to the right of the one that leads, above it, and behind. */
  readonly swarm: number
  readonly slot: Vec3
}

/** Several drones that go about together, round and round the same few places. */
export interface Swarm {
  /** Its drones, the one that leads first; when that one is lost the next leads. */
  members: Drone[]
  /** The places it goes round, as nodes of the navigation graph, and which it is making for. */
  round: number[]
  leg: number
  /** Which way it is going, radians, turned slowly so the swarm wheels and does not snap. */
  heading: number
  /** The pace all of it keeps: what its slowest can hold with something in hand. */
  pace: number
}

/** How swarms are made up. */
export const SWARM = {
  /** Fewest and most drones in one. */
  count: [5, 9] as [number, number],
  /** Smallest and largest a small one may be beside an ordinary scout; and the same for the big one each swarm is led by. */
  small: [0.45, 0.95] as [number, number],
  large: [1.2, 1.7] as [number, number],
  /** One swarm in this many is of raiders. */
  hostile: 2,
  /** Seconds a whole swarm stays roused when one of it is shot at. */
  roused: 50,
}

/** What the drones need to know about the car. */
export interface Quarry {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
}

const INTEREST = 150
const LOSE = 280

/**
 * Every drone in the level. Each has somewhere to go and flies there through the navigation graph;
 * over a site it may stop and circle; if the car comes by, a scout may fall in beside it for a while
 * and then lose interest; anything that gets too close is given room. Most mean no harm. A share of the
 * scouts are raiders: seeing the car, one comes and circles it at a distance, shooting, until it is
 * hurt enough to run or the car has left it behind; and any drone shot at does the same for a while.
 */
export class Fleet {
  readonly drones: Drone[] = []
  readonly nav: NavGraph
  readonly swarms: Swarm[] = []
  private readonly rng: Random

  constructor(
    world: WorldData,
    scouts = 26,
    haulers = 10,
    swarms = 0,
  ) {
    this.nav = new NavGraph(world)
    this.rng = stream(world.seed, 'drones')
    for (let i = 0; i < scouts + haulers; i++) this.spawn(i < scouts ? 'scout' : 'hauler')
    // A stream of their own, so that having swarms or not changes nothing about the drones that fly alone.
    const rng = stream(world.seed, 'swarms')
    for (let k = 0; k < swarms; k++) this.gather(rng, k)
  }

  /**
   * Makes one swarm: a big craft to lead, and smaller ones of several sizes about and behind it, each with a place
   * of its own; and a round of a few places for it to fly, over and over.
   */
  private gather(rng: Random, index: number): void {
    const nodes = this.nav.nodes
    const round: number[] = []
    for (let tries = 0; tries < 60 && round.length < 4; tries++) {
      const i = Math.floor(rng() * nodes.length)
      if (nodes[i].links.length === 0 || round.includes(i)) continue
      if (round.length > 0) {
        const last = nodes[round[round.length - 1]]
        const apart = Math.hypot(nodes[i].x - last.x, nodes[i].z - last.z)
        if (apart < 500 || apart > 2600 || this.nav.route(round[round.length - 1], i).length < 2) continue
      }
      round.push(i)
    }
    if (round.length < 2) return
    const hostile = index % SWARM.hostile === SWARM.hostile - 1
    const count = SWARM.count[0] + Math.floor(rng() * (SWARM.count[1] - SWARM.count[0] + 1))
    const home = nodes[round[0]]
    const members: Drone[] = []
    for (let i = 0; i < count; i++) {
      const lead = i === 0
      // The one that leads is a heavy craft or a big scout; now and then a second heavy one flies in the middle of the rest.
      const kind: DroneKind = (lead && rng() < 0.5) || (i === 1 && rng() < 0.3) ? 'hauler' : 'scout'
      const scale = kind === 'hauler' ? 0.8 + rng() * 0.6 : lead ? SWARM.large[0] + rng() * (SWARM.large[1] - SWARM.large[0]) : SWARM.small[0] + rng() * rng() * (SWARM.small[1] - SWARM.small[0]) * 1.6
      const base = kind === 'scout' ? SCOUT : HAULER
      // The bigger, the slower to answer and the slower to turn; the smaller, the quicker.
      const spec: DroneSpec = { size: base.size * scale, maxSpeed: base.maxSpeed / Math.sqrt(scale), maxAccel: base.maxAccel / scale, maxClimb: base.maxClimb / Math.sqrt(scale), response: base.response * scale, yawRate: base.yawRate / scale }
      const row = Math.floor((i + 1) / 2)
      const slot: Vec3 = lead ? { x: 0, y: 0, z: 0 } : { x: (i % 2 === 0 ? 1 : -1) * (5 + row * 5.5 + rng() * 3), y: (rng() - 0.4) * 7, z: 4 + row * 5 + rng() * 4 }
      const state = droneAt(home.x + slot.x, home.y + slot.y + 4, home.z + slot.z, 0)
      const full = COMBAT.hull[kind] * scale * scale
      const drone: Drone = {
        id: this.drones.length,
        kind,
        spec,
        state,
        position: { x: state.x, y: state.y, z: state.z },
        velocity: { x: 0, y: 0, z: 0 },
        radius: spec.size / 2,
        faction: hostile ? 'enemy' : 'neutral',
        alive: true,
        hull: { ...hullFor(kind), points: full, full },
        raider: hostile,
        scale,
        swarm: this.swarms.length,
        slot,
        mode: lead ? 'patrol' : 'escort',
        path: [],
        goal: round[0],
        timer: 0,
        bored: 0,
        side: rng() < 0.5 ? -1 : 1,
        phase: rng() * Math.PI * 2,
        power: 1,
        tumble: 0,
        spin: { x: 0, y: 0, z: 0 },
      }
      members.push(drone)
      this.drones.push(drone)
    }
    // Scouts are far quicker than a heavy craft: the swarm goes at what its slowest can keep up without straining.
    const pace = Math.min(...members.map((d) => d.spec.maxSpeed)) * 0.55
    this.swarms.push({ members, round, leg: 0, heading: 0, pace })
  }

  /** The one a swarm follows: the first of it still flying under its own control. */
  private lead(swarm: Swarm): Drone | null {
    return swarm.members.find((d) => d.alive && d.mode !== 'down' && d.mode !== 'tumble' && d.mode !== 'flee') ?? null
  }

  /**
   * What a drone of a swarm does when nothing else has hold of it: the one that leads flies the round, the rest
   * keep their places on it. One that has been off fighting, or thrown about, comes back to this.
   */
  private flock(d: Drone): void {
    const swarm = this.swarms[d.swarm]
    const lead = this.lead(swarm)
    if (lead !== d) {
      d.mode = 'escort'
      return
    }
    if (d.mode !== 'patrol') {
      d.mode = 'patrol'
      d.path = []
    }
    const s = d.state
    while (d.path.length > 0) {
      const next = d.path[0]
      if (Math.hypot(next.x - s.x, next.y - s.y, next.z - s.z) > 14 + swarm.pace * 0.45) break
      d.path.shift()
    }
    if (d.path.length === 0) {
      swarm.leg = (swarm.leg + 1) % swarm.round.length
      d.goal = swarm.round[swarm.leg]
      const route = this.nav.route(this.nav.nearest(d.position), d.goal)
      d.path = route.length > 0 ? this.nav.flight(route) : []
      if (d.path.length === 0) {
        const n = this.nav.nodes[d.goal]
        d.path = [{ x: n.x, y: n.y, z: n.z }]
      }
    }
    const speed = Math.hypot(s.vx, s.vz)
    if (speed > 2) {
      const want = Math.atan2(s.vx, -s.vz)
      const off = Math.atan2(Math.sin(want - swarm.heading), Math.cos(want - swarm.heading))
      swarm.heading += off * 0.03
    }
  }

  /** Moves every drone on by `dt` seconds. */
  update(dt: number, car: Quarry | null): void {
    for (const d of this.drones) {
      d.bored = Math.max(0, d.bored - dt)
      if (d.mode === 'down') continue
      // On fire, it goes on burning whatever else it does, and that alone can finish it.
      if (burn(d.kind, d.hull, dt)) this.finish(d, { x: 0, y: 0, z: 0 })
      // Run into by the car: thrown the way the car was going, and up, and it loses itself for a moment.
      if (car && d.mode !== 'tumble') {
        const gap = Math.hypot(car.x - d.state.x, car.y + 0.5 - d.state.y, car.z - d.state.z)
        const closing = Math.hypot(car.vx - d.state.vx, car.vy - d.state.vy, car.vz - d.state.vz)
        if (gap < d.spec.size * 0.5 + 1.5 && closing > 5) this.strike(d, { x: (car.vx - d.state.vx) * 0.7, y: 3 + closing * 0.12, z: (car.vz - d.state.vz) * 0.7 }, Math.min(1.2, closing / 28))
      }
      if (d.mode === 'tumble') {
        this.fall(d, dt)
      } else {
        this.think(d, dt, car)
        const standing = d.mode === 'landed'
        d.power += ((standing ? 0 : 1) - d.power) * Math.min(1, dt / (standing ? 2.2 : 1.1))
        if (standing) {
          d.state.vx = d.state.vy = d.state.vz = 0
          d.state.ax = d.state.ay = d.state.az = 0
          d.state.pitch *= 1 - Math.min(1, dt * 4)
          d.state.roll *= 1 - Math.min(1, dt * 4)
        } else {
          const want = this.steer(d, car)
          this.keepApart(d, want)
          if (d.mode !== 'landing') this.keepUp(d, want)
          // Rotors still coming up to speed lift less.
          // With a rotor gone it has less to fly on: slower, and it cannot hold its height as it did.
          const left = lift(d.kind, d.hull)
          fly(d.state, d.spec, want.x * d.power * left, (d.mode === 'takeoff' ? want.y * d.power : want.y) * left - (1 - left) * 2.5, want.z * d.power * left, dt)
        }
      }
      d.position.x = d.state.x
      d.position.y = d.state.y
      d.position.z = d.state.z
      d.velocity.x = d.state.vx
      d.velocity.y = d.state.vy
      d.velocity.z = d.state.vz
    }
  }

  private spawn(kind: DroneKind): void {
    const spec = kind === 'scout' ? SCOUT : HAULER
    const start = this.pickNode(kind)
    const n = this.nav.nodes[start]
    const state = droneAt(n.x + (this.rng() - 0.5) * 20, n.y + this.rng() * 6, n.z + (this.rng() - 0.5) * 20, this.rng() * Math.PI * 2)
    const id = this.drones.length
    // Every so-manyth scout, by its number: the same ones in the same world, and nothing else drawn by chance moves.
    const raider = kind === 'scout' && Math.floor(id * COMBAT.raiders) !== Math.floor((id + 1) * COMBAT.raiders)
    const drone: Drone = {
      id,
      kind,
      spec,
      state,
      position: { x: state.x, y: state.y, z: state.z },
      velocity: { x: 0, y: 0, z: 0 },
      radius: spec.size / 2,
      faction: raider ? 'enemy' : 'neutral',
      alive: true,
      hull: hullFor(kind),
      raider,
      scale: 1,
      swarm: -1,
      slot: { x: 0, y: 0, z: 0 },
      mode: 'transit',
      path: [],
      goal: start,
      timer: 0,
      bored: this.rng() * 30,
      side: this.rng() < 0.5 ? -1 : 1,
      phase: this.rng() * Math.PI * 2,
      power: 1,
      tumble: 0,
      spin: { x: 0, y: 0, z: 0 },
    }
    this.drones.push(drone)
    this.travel(drone)
  }

  /** Haulers keep to the lanes and the sites; scouts go anywhere. */
  private pickNode(kind: DroneKind): number {
    const nodes = this.nav.nodes
    for (let tries = 0; tries < 40; tries++) {
      const i = Math.floor(this.rng() * nodes.length)
      const k = nodes[i].kind
      if (nodes[i].links.length === 0) continue
      if (kind === 'hauler' ? k !== 'open' : true) return i
    }
    return 0
  }

  /** Chooses somewhere new and plans the way there. */
  private travel(d: Drone): void {
    const from = this.nav.nearest(d.position)
    for (let tries = 0; tries < 6; tries++) {
      const goal = this.pickNode(d.kind)
      const route = this.nav.route(from, goal)
      if (route.length < 2) continue
      d.goal = goal
      d.path = this.nav.flight(route)
      d.mode = 'transit'
      return
    }
    // Nowhere reachable from here: hang where it is and try again shortly.
    d.mode = 'loiter'
    d.timer = 4
    d.goal = from
    d.path = []
  }

  private think(d: Drone, dt: number, car: Quarry | null): void {
    const s = d.state
    const toCar = car ? Math.hypot(car.x - s.x, car.y - s.y, car.z - s.z) : Infinity

    if ((d.faction === 'enemy' || d.raider) && this.fight(d, dt, car, toCar)) return
    if (d.swarm >= 0) {
      this.flock(d)
      return
    }

    const ground = this.nav.ground(s.x, s.z) + STANDS[d.kind]
    if (d.mode === 'landing') {
      // Another has had the same idea, or is already sitting here: this one goes up again and thinks of something else.
      if (this.drones.some((o) => o !== d && (o.mode === 'landing' || o.mode === 'landed' || o.mode === 'down') && Math.hypot(o.state.x - s.x, o.state.z - s.z) < 6 && (o.mode !== 'landing' || o.id < d.id))) {
        d.mode = 'takeoff'
        return
      }
      // Down and still: it is on the ground.
      if (s.y <= ground + 0.12) {
        s.y = ground
        d.mode = 'landed'
        d.timer = 18 + this.rng() * 45
      }
      return
    }
    if (d.mode === 'landed') {
      d.timer -= dt
      // It sits until it has sat long enough, or until something comes close enough to startle it.
      if (d.timer <= 0 || (car && toCar < 14 && Math.hypot(car.vx, car.vz) > 3)) d.mode = 'takeoff'
      return
    }
    if (d.mode === 'takeoff') {
      if (s.y > ground + CLEARANCE * 0.8) this.travel(d)
      return
    }

    // Anything about to be run into is given room, whatever else was going on.
    if (car && toCar < 9 + d.spec.size && d.mode !== 'yield') {
      d.mode = 'yield'
      d.timer = 2.5
      return
    }
    if (d.mode === 'yield') {
      d.timer -= dt
      if (d.timer <= 0) this.travel(d)
      return
    }

    if (d.mode === 'inspect') {
      d.timer -= dt
      const carSpeed = car ? Math.hypot(car.vx, car.vz) : 0
      // An enemy does not lose interest and is not left behind by a little speed: it gives up only when its time is out.
      if (!car || d.timer <= 0 || (d.faction !== 'enemy' && (toCar > LOSE || carSpeed > d.spec.maxSpeed + 8))) {
        d.faction = 'neutral'
        d.bored = 40 + this.rng() * 50
        this.travel(d)
      }
      return
    }

    // A scout with nothing better to do takes an interest in a passing car.
    if (car && d.kind === 'scout' && d.bored === 0 && toCar < INTEREST && this.nav.city(car.x, car.z) < 0.9) {
      d.mode = 'inspect'
      d.timer = 12 + this.rng() * 16
      d.side = this.rng() < 0.5 ? -1 : 1
      return
    }

    if (d.mode === 'transit') {
      while (d.path.length > 0) {
        const next = d.path[0]
        const reach = 10 + Math.hypot(s.vx, s.vz) * 0.45
        if (Math.hypot(next.x - s.x, next.y - s.y, next.z - s.z) > reach) break
        d.path.shift()
      }
      if (d.path.length === 0) {
        if (this.nav.nodes[d.goal].kind === 'perch' || this.rng() < 0.2) {
          // Arrived somewhere worth stopping at: circle it for a while, or come down and sit.
          // Only where there is room: nothing else on the ground, or on its way down, within a dozen metres.
          const room = !this.drones.some((o) => o !== d && (o.mode === 'landing' || o.mode === 'landed' || o.mode === 'takeoff' || o.mode === 'down') && Math.hypot(o.state.x - s.x, o.state.z - s.z) < 12)
          if (room && this.rng() < 0.4) d.mode = 'landing'
          else {
            d.mode = 'loiter'
            d.timer = 14 + this.rng() * 30
          }
        } else this.travel(d)
      }
      return
    }

    d.timer -= dt
    d.phase += dt * (d.kind === 'scout' ? 0.5 : 0.2)
    if (d.timer <= 0) this.travel(d)
  }

  /** The velocity the drone wants, from what it is doing. */
  /**
   * What an enemy does about the car. Attacking, it keeps to a ring round the car and goes round it; hurt past
   * what it will stand, it breaks off and runs; left behind, or its anger spent, it goes back to its rounds. Says
   * whether it is busy with the car.
   */
  private fight(d: Drone, dt: number, car: Quarry | null, toCar: number): boolean {
    const share = d.hull.points / d.hull.full
    if (d.mode === 'flee') {
      d.timer -= dt
      if (!car || toCar > 420 || d.timer <= 0) {
        if (!d.raider) d.faction = 'neutral'
        d.bored = 60
        this.travel(d)
      }
      return true
    }
    if (d.mode === 'attack') {
      d.timer -= dt
      d.phase += dt * 0.32 * d.side
      if (share < COMBAT.breaks) {
        d.mode = 'flee'
        d.timer = 30
      } else if (!car || toCar > 340 || (!d.raider && d.timer <= 0)) {
        if (!d.raider) d.faction = 'neutral'
        d.bored = 30 + this.rng() * 30
        this.travel(d)
      }
      return true
    }
    if (d.raider && car && d.bored === 0 && share >= COMBAT.breaks && toCar < COMBAT.sight && (d.mode === 'transit' || d.mode === 'loiter' || d.mode === 'patrol' || d.mode === 'escort')) {
      d.mode = 'attack'
      d.timer = 60
      return true
    }
    return false
  }

  private steer(d: Drone, car: Quarry | null): Vec3 {
    const s = d.state
    const cruise = d.spec.maxSpeed * 0.62
    if (d.mode === 'flee' && car) {
      const away = Math.hypot(s.x - car.x, s.z - car.z) || 1
      return { x: ((s.x - car.x) / away) * d.spec.maxSpeed, y: d.spec.maxClimb * 0.4, z: ((s.z - car.z) / away) * d.spec.maxSpeed }
    }
    if (d.mode === 'attack' && car) {
      // Its own place on a ring round the car, a little ahead of where the car is, above it; and round the ring it goes.
      const ring = COMBAT.standOff[0] + ((d.id * 7) % 10) / 10 * (COMBAT.standOff[1] - COMBAT.standOff[0])
      const tx = car.x + car.vx * 0.8 + Math.cos(d.phase) * ring
      const tz = car.z + car.vz * 0.8 + Math.sin(d.phase) * ring
      const ty = Math.max(car.y + 9 + (d.id % 5) * 2, this.nav.ground(tx, tz) + CLEARANCE)
      return { x: (tx - s.x) * 0.9 + car.vx, y: (ty - s.y) * 1.2 + car.vy, z: (tz - s.z) * 0.9 + car.vz }
    }
    if (d.mode === 'yield' && car) {
      const away = Math.hypot(s.x - car.x, s.z - car.z) || 1
      return { x: ((s.x - car.x) / away) * d.spec.maxSpeed * 0.5 + car.vx * 0.3, y: d.spec.maxClimb, z: ((s.z - car.z) / away) * d.spec.maxSpeed * 0.5 + car.vz * 0.3 }
    }
    if (d.mode === 'inspect' && car) {
      // Off the car's shoulder, a little ahead and above, moving with it.
      const speed = Math.hypot(car.vx, car.vz)
      const fx = speed > 1 ? car.vx / speed : 0
      const fz = speed > 1 ? car.vz / speed : -1
      const tx = car.x + -fz * d.side * 13 + fx * 6
      const tz = car.z + fx * d.side * 13 + fz * 6
      const ty = Math.max(car.y + 8, this.nav.ground(tx, tz) + CLEARANCE)
      return { x: (tx - s.x) * 1.1 + car.vx, y: (ty - s.y) * 1.2 + car.vy, z: (tz - s.z) * 1.1 + car.vz }
    }
    if (d.mode === 'landing') {
      // Straight down over where it is, slower the nearer the ground, killing whatever drift it has.
      const above = s.y - this.nav.ground(s.x, s.z) - STANDS[d.kind]
      return { x: -s.vx * 0.8, y: -Math.min(d.spec.maxClimb * 0.6, above * 0.7 + 0.35), z: -s.vz * 0.8 }
    }
    if (d.mode === 'takeoff') return { x: 0, y: d.spec.maxClimb * 0.8, z: 0 }
    if (d.mode === 'patrol' && d.path.length > 0) {
      const pace = this.swarms[d.swarm].pace
      const next = d.path[0]
      const far = Math.hypot(next.x - s.x, next.y - s.y, next.z - s.z) || 1
      return { x: ((next.x - s.x) / far) * pace, y: ((next.y - s.y) / far) * pace, z: ((next.z - s.z) / far) * pace }
    }
    if (d.mode === 'escort') {
      const swarm = this.swarms[d.swarm]
      const lead = this.lead(swarm)
      if (lead && lead !== d) {
        // Its own place beside, above and behind the one that leads, in the frame of the way the swarm is going; it
        // drifts about that place a little, as nothing that flies holds perfectly still on another.
        const cos = Math.cos(swarm.heading)
        const sin = Math.sin(swarm.heading)
        const wander = Math.sin(d.phase + lead.state.x * 0.013 + lead.state.z * 0.011) * 1.6
        const tx = lead.state.x + cos * (d.slot.x + wander) - sin * d.slot.z
        const tz = lead.state.z + sin * (d.slot.x + wander) + cos * d.slot.z
        const ty = Math.max(lead.state.y + d.slot.y, this.nav.ground(tx, tz) + CLEARANCE * 0.8)
        return { x: (tx - s.x) * 0.8 + lead.state.vx, y: (ty - s.y) * 1 + lead.state.vy, z: (tz - s.z) * 0.8 + lead.state.vz }
      }
      return { x: 0, y: 0, z: 0 }
    }
    if (d.mode === 'transit' && d.path.length > 0) {
      const next = d.path[0]
      const dx = next.x - s.x
      const dy = next.y - s.y
      const dz = next.z - s.z
      const far = Math.hypot(dx, dy, dz) || 1
      // Slow for the last point of the journey; carry speed through the ones before it.
      const pace = d.path.length === 1 ? Math.min(cruise, far * 0.6 + 2) : cruise
      return { x: (dx / far) * pace, y: (dy / far) * pace, z: (dz / far) * pace }
    }
    // Loiter: a slow circle round the goal, bobbing a little.
    const goal = this.nav.nodes[d.goal]
    const radius = d.kind === 'scout' ? 16 : 9
    const tx = goal.x + Math.cos(d.phase) * radius
    const tz = goal.z + Math.sin(d.phase) * radius
    const ty = goal.y + Math.sin(d.phase * 1.7) * 1.2
    return { x: (tx - s.x) * 0.9, y: (ty - s.y) * 0.9, z: (tz - s.z) * 0.9 }
  }

  /**
   * Knocks a drone: `kick` is the change to its velocity, `severity` how badly it was hit — past 1 it
   * has lost its rotors and will not recover. It tumbles, falling, until it has itself in hand again
   * or meets the ground; met hard, the ground is where it stays.
   */
  /**
   * A round has found a drone, arriving at `speed`, on a rotor or on the hull. It is hurt by what the round can do;
   * a rotor shot off throws it out of control for a moment; finished, it falls. Says what was done.
   */
  hurt(d: Drone, speed: number, rotor: boolean, kick: Vec3): { dealt: number; lostRotor: boolean; destroyed: boolean } {
    if (d.mode === 'down' || !d.alive) return { dealt: 0, lostRotor: false, destroyed: false }
    const done = damage(d.kind, d.hull, speed, rotor)
    // Shoot at one of a swarm and all of it turns on the car.
    if (d.swarm >= 0) {
      for (const other of this.swarms[d.swarm].members) {
        if (other === d || !other.alive || other.mode === 'down' || other.mode === 'tumble' || other.mode === 'flee') continue
        other.faction = 'enemy'
        other.mode = 'attack'
        other.timer = Math.max(other.timer, SWARM.roused)
        other.bored = 0
      }
    }
    if (done.destroyed) this.finish(d, kick)
    else if (done.lostRotor) this.strike(d, kick, 0.45)
    else {
      // Shaken, not thrown: it keeps flying.
      d.state.vx += kick.x * 0.3
      d.state.vy += kick.y * 0.3
      d.state.vz += kick.z * 0.3
    }
    return done
  }

  /** Caught by a blast: it loses that much hull outright and is thrown; says whether that finished it. */
  scorch(d: Drone, points: number, kick: Vec3): boolean {
    if (d.mode === 'down' || !d.alive) return false
    d.hull.points = Math.max(0, d.hull.points - points)
    d.hull.since = 0
    if (d.hull.points <= 0) {
      this.finish(d, kick)
      return true
    }
    if (points > 12) this.strike(d, kick, 0.3)
    return false
  }

  /** Finished: its rotors stop and it comes down where it is. */
  private finish(d: Drone, kick: Vec3): void {
    d.hull.points = 0
    d.alive = false
    this.strike(d, kick, 1)
  }

  /** How one is, to look at. */
  condition(d: Drone): ReturnType<typeof condition> {
    return condition(d.kind, d.hull)
  }

  strike(d: Drone, kick: Vec3, severity: number): void {
    if (d.mode === 'down') return
    d.state.vx += kick.x
    d.state.vy += kick.y
    d.state.vz += kick.z
    d.mode = 'tumble'
    d.tumble = severity >= 1 ? Infinity : Math.max(d.tumble, 0.5 + severity * 1.8)
    const turn = 3 + severity * 9
    d.spin = { x: (this.rng() - 0.5) * turn, y: (this.rng() - 0.5) * turn * 0.6, z: (this.rng() - 0.5) * turn }
    if (severity >= 1) d.power = 0
  }

  /**
   * Turns every drone within reach of a place against the car for a time: it comes to the car and stays
   * with it, as a curious one does, but it is an enemy for as long as that lasts. Those on the ground,
   * down, or out of control are left as they are.
   */
  provoke(x: number, z: number, reach: number, seconds: number): number {
    let roused = 0
    for (const d of this.drones) {
      if (d.mode === 'down' || d.mode === 'landed' || d.mode === 'tumble' || Math.hypot(d.state.x - x, d.state.z - z) > reach) continue
      if (d.mode === 'flee') continue
      d.faction = 'enemy'
      d.mode = 'attack'
      d.timer = Math.max(d.timer, seconds)
      d.bored = 0
      if (d.side === 0) d.side = this.rng() < 0.5 ? -1 : 1
      roused++
    }
    return roused
  }

  /** The first drone a line from a point would meet within `max` metres, and how far along. */
  cast(x: number, y: number, z: number, dx: number, dy: number, dz: number, max: number): { drone: Drone; distance: number } | null {
    let best: { drone: Drone; distance: number } | null = null
    for (const d of this.drones) {
      const ox = d.state.x - x
      const oy = d.state.y - y
      const oz = d.state.z - z
      const along = ox * dx + oy * dy + oz * dz
      if (along < 0 || along > max + d.spec.size) continue
      const off = Math.hypot(ox - dx * along, oy - dy * along, oz - dz * along)
      const radius = d.spec.size * 0.5
      if (off > radius) continue
      const distance = along - Math.sqrt(radius * radius - off * off)
      if (distance >= 0 && distance <= max && (!best || distance < best.distance)) best = { drone: d, distance }
    }
    return best
  }

  /** Out of control: a body falling and turning over, with a little of its lift left if its rotors still turn. */
  private fall(d: Drone, dt: number): void {
    const s = d.state
    const drag = Math.max(0, 1 - dt * 0.5)
    s.vx *= drag
    s.vz *= drag
    s.vy = s.vy * drag - 9.81 * (1 - 0.35 * d.power) * dt
    s.x += s.vx * dt
    s.y += s.vy * dt
    s.z += s.vz * dt
    s.pitch += d.spin.x * dt
    s.yaw += d.spin.y * dt
    s.roll += d.spin.z * dt
    d.tumble -= dt
    const ground = this.nav.ground(s.x, s.z) + STANDS[d.kind] * 0.6
    if (s.y <= ground) {
      s.y = ground
      const hard = Math.abs(s.vy) + Math.hypot(s.vx, s.vz) * 0.35
      if (hard > 6.5 || d.power === 0) {
        // It stays where it came down, lying as it fell.
        d.mode = 'down'
        d.power = 0
        s.vx = s.vy = s.vz = 0
        s.pitch = Math.max(-1.2, Math.min(1.2, Math.atan2(Math.sin(s.pitch), Math.cos(s.pitch))))
        s.roll = Math.max(-1.4, Math.min(1.4, Math.atan2(Math.sin(s.roll), Math.cos(s.roll))))
        return
      }
      s.vy = Math.abs(s.vy) * 0.35
      s.vx *= 0.6
      s.vz *= 0.6
    }
    // In hand again, with room under it: back to where it was going.
    if (d.tumble <= 0 && s.y > ground + 2.5) {
      s.pitch = Math.atan2(Math.sin(s.pitch), Math.cos(s.pitch))
      s.roll = Math.atan2(Math.sin(s.roll), Math.cos(s.roll))
      this.travel(d)
    } else if (d.tumble <= 0) d.tumble = 0.4
  }

  /** Pushes two drones apart before they meet. */
  private keepApart(d: Drone, want: Vec3): void {
    const s = d.state
    for (const other of this.drones) {
      if (other === d) continue
      const dx = s.x - other.state.x
      const dy = s.y - other.state.y
      const dz = s.z - other.state.z
      const room = (d.spec.size + other.spec.size) * 2.2 + 3
      // Ahead of time: two craft closing fast are past each other's reach before either can turn. Where their
      // courses would bring them too near within the next few seconds, each already bends away — out from where
      // the other will pass, and one over, one under.
      if (other.mode !== 'landed' && other.mode !== 'down' && Math.abs(dx) < 160 && Math.abs(dz) < 160 && Math.abs(dy) < 60) {
        const rvx = s.vx - other.state.vx
        const rvy = s.vy - other.state.vy
        const rvz = s.vz - other.state.vz
        const closing = rvx * rvx + rvy * rvy + rvz * rvz
        const when = closing > 1 ? -(dx * rvx + dy * rvy + dz * rvz) / closing : -1
        if (when > 0 && when < 3.5) {
          const mx = dx + rvx * when
          const my = dy + rvy * when
          const mz = dz + rvz * when
          const miss = Math.hypot(mx, my, mz)
          if (miss < room) {
            const urge = (1 - miss / room) * (1 - when / 3.5) * d.spec.maxSpeed
            const level = Math.hypot(mx, mz)
            // Courses that would meet dead on give no side to turn to: then it is right-hand traffic.
            const sx = level > 0.5 ? mx / level : -rvz / Math.sqrt(closing)
            const sz = level > 0.5 ? mz / level : rvx / Math.sqrt(closing)
            want.x += sx * urge * 0.7
            want.z += sz * urge * 0.7
            want.y += (Math.abs(my) > 1 ? Math.sign(my) : d.id < other.id ? 1 : -1) * urge * 0.5
          }
        }
      }
      if (Math.abs(dx) > room || Math.abs(dy) > room || Math.abs(dz) > room) continue
      const gap = Math.hypot(dx, dy, dz)
      if (gap >= room || gap < 1e-6) continue
      const push = ((room - gap) / room) * d.spec.maxSpeed * 0.9
      want.x += (dx / gap) * push
      want.y += (dy / gap) * push * 0.6
      want.z += (dz / gap) * push
    }
  }

  /** Whatever else it wants, a drone climbs when the ground, or where it will be in a second, is too near. */
  private keepUp(d: Drone, want: Vec3): void {
    const s = d.state
    const here = this.nav.ground(s.x, s.z)
    const ahead = this.nav.ground(s.x + s.vx * 1.2, s.z + s.vz * 1.2)
    const floor = Math.max(here, ahead) + CLEARANCE * 0.75
    if (s.y < floor) want.y = Math.max(want.y, (floor - s.y) * 2.5 + 1)
  }
}
