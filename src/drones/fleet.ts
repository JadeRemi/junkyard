import { stream, type Random } from '../core/rng'
import type { WorldData } from '../world/gen/types'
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
type Mode = 'transit' | 'loiter' | 'inspect' | 'yield' | 'landing' | 'landed' | 'takeoff' | 'tumble' | 'down'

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
 * and then lose interest; anything that gets too close is given room. None of them attack.
 */
export class Fleet {
  readonly drones: Drone[] = []
  readonly nav: NavGraph
  private readonly rng: Random

  constructor(
    world: WorldData,
    scouts = 26,
    haulers = 10,
  ) {
    this.nav = new NavGraph(world)
    this.rng = stream(world.seed, 'drones')
    for (let i = 0; i < scouts + haulers; i++) this.spawn(i < scouts ? 'scout' : 'hauler')
  }

  /** Moves every drone on by `dt` seconds. */
  update(dt: number, car: Quarry | null): void {
    for (const d of this.drones) {
      d.bored = Math.max(0, d.bored - dt)
      if (d.mode === 'down') continue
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
          fly(d.state, d.spec, want.x * d.power, d.mode === 'takeoff' ? want.y * d.power : want.y, want.z * d.power, dt)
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
    const drone: Drone = {
      id: this.drones.length,
      kind,
      spec,
      state,
      position: { x: state.x, y: state.y, z: state.z },
      velocity: { x: 0, y: 0, z: 0 },
      radius: spec.size / 2,
      faction: 'neutral',
      alive: true,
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
  private steer(d: Drone, car: Quarry | null): Vec3 {
    const s = d.state
    const cruise = d.spec.maxSpeed * 0.62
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
      d.faction = 'enemy'
      d.mode = 'inspect'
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
