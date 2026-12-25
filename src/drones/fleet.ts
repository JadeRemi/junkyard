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
type Mode = 'transit' | 'loiter' | 'inspect' | 'yield'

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
      this.think(d, dt, car)
      const want = this.steer(d, car)
      this.keepApart(d, want)
      this.keepUp(d, want)
      fly(d.state, d.spec, want.x, want.y, want.z, dt)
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
      if (!car || d.timer <= 0 || toCar > LOSE || carSpeed > d.spec.maxSpeed + 8) {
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
          d.mode = 'loiter'
          d.timer = 14 + this.rng() * 30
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

  /** Pushes two drones apart before they meet. */
  private keepApart(d: Drone, want: Vec3): void {
    const s = d.state
    for (const other of this.drones) {
      if (other === d) continue
      const dx = s.x - other.state.x
      const dy = s.y - other.state.y
      const dz = s.z - other.state.z
      const room = (d.spec.size + other.spec.size) * 2.2 + 3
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
