import { GUN } from './ballistics'

export const FIRE = {
  /** Rounds the belt holds, and how many a find's ammunition box adds. */
  belt: 240,
  refill: 80,
  /** Rounds in the box on the gun, and the seconds the mount takes to change an empty one for a full one by itself. */
  box: 60,
  reload: 2.4,
  /** The gun fires by itself: it holds its fire when the barrel is this hot, and takes it up again when cooled to this. */
  holdAt: 0.8,
  resumeAt: 0.45,
  /** It opens fire only when laid within this of where it means to hit, radians, and on nothing further than this, metres. */
  onTarget: 0.035,
  engage: 330,
  /** How much one round heats the barrel, of 1; how fast it cools a second; and where a barrel shut down for heat is let fire again. */
  heat: 0.04,
  cool: 0.2,
  resume: 0.4,
  /** A target is taken if it lies within this angle of where the gunner is looking, radians, and this near, metres. */
  cone: 0.13,
  range: 460,
}

/**
 * What limits the gun: the belt and the barrel. Every round is one fewer on the belt and a little
 * more heat in the barrel; the barrel cools whenever it is not firing; a barrel that reaches its
 * limit shuts the gun down until it has cooled most of the way — so long bursts are paid for and
 * short ones are free. The gun is fed from a box; an empty box is changed for a full one off the belt
 * without anyone asking, which takes a moment in which nothing can be fired.
 */
export class Magazine {
  /** Every round on board, those in the box included. */
  rounds = FIRE.belt
  /** Rounds in the box on the gun now. */
  loaded = FIRE.box
  /** Seconds left of changing the box; 0 when it is not being changed. */
  changing = 0
  /** 0 cold .. 1 at its limit. */
  heat = 0
  /** Shut down for heat: no fire until the barrel has cooled to `FIRE.resume`. */
  overheated = false

  get ready(): boolean {
    return this.loaded > 0 && !this.overheated
  }

  /** How far through changing the box it is, 0..1; 0 when it is not. */
  get reloading(): number {
    return this.changing > 0 ? 1 - this.changing / FIRE.reload : 0
  }

  /** Takes up to `wanted` rounds off the belt and heats the barrel for them; returns how many may leave. */
  fire(wanted: number): number {
    if (!this.ready) return 0
    const shots = Math.min(wanted, this.loaded, Math.ceil((1 - this.heat) / FIRE.heat))
    this.rounds -= shots
    this.loaded -= shots
    if (this.loaded === 0 && this.rounds > 0) this.changing = FIRE.reload
    this.heat = Math.min(1, this.heat + shots * FIRE.heat)
    if (this.heat >= 1) this.overheated = true
    return shots
  }

  /** Time passing: the barrel cools, and a box being changed gets nearer to changed. */
  cool(dt: number): void {
    if (this.changing > 0) {
      this.changing = Math.max(0, this.changing - dt)
      if (this.changing === 0) this.loaded = Math.min(FIRE.box, this.rounds)
    }
    this.heat = Math.max(0, this.heat - FIRE.cool * dt)
    if (this.overheated && this.heat <= FIRE.resume) this.overheated = false
  }

  /** Adds rounds to the belt, no more than it holds; returns how many went on. */
  load(rounds: number): number {
    const added = Math.min(rounds, FIRE.belt - this.rounds)
    this.rounds += added
    // With nothing in the box and nothing being changed, the new rounds are what it is waiting for.
    if (added > 0 && this.loaded === 0 && this.changing === 0) this.changing = FIRE.reload
    return added
  }
}

interface Vec {
  x: number
  y: number
  z: number
}

/** How long a round takes to cover a distance, seconds: it leaves at the muzzle speed and the air slows it all the way. */
export function flightTime(distance: number): number {
  return (Math.exp(GUN.drag * distance) - 1) / (GUN.drag * GUN.muzzle)
}

/**
 * Where to point to hit something that is moving, from a gun that is moving too.
 *
 * The round is slow enough to matter: over three hundred metres it is half a second in the air, in
 * which a drone has gone twenty metres and the round has dropped more than one. So the gun is laid
 * on where the target will be when the round arrives, not where it is — found by guessing the time
 * of flight, moving the target that long, measuring again, a few times over — and then raised by
 * what the round will fall in that time. The gun's own motion is carried by the round and is taken
 * off the target's. Returns a unit direction and the time of flight.
 */
export function solution(from: Vec, carried: Vec, target: Vec, moving: Vec): { x: number; y: number; z: number; time: number } {
  let time = 0
  let ax = target.x - from.x
  let ay = target.y - from.y
  let az = target.z - from.z
  for (let k = 0; k < 5; k++) {
    ax = target.x + (moving.x - carried.x) * time - from.x
    ay = target.y + (moving.y - carried.y) * time - from.y
    az = target.z + (moving.z - carried.z) * time - from.z
    time = flightTime(Math.hypot(ax, ay, az))
  }
  ay += 0.5 * GUN.gravity * time * time
  // That reckoning treats the air as still about the gun, which it is not when the gun is moving. So the shot is
  // flown — the same way a real round is — and the aim moved by however much it would have missed, twice over.
  for (let k = 0; k < 3; k++) {
    const length = Math.hypot(ax, ay, az) || 1
    const flown = fly(from, { x: ax / length, y: ay / length, z: az / length }, carried, time)
    ax += target.x + moving.x * time - flown.x
    ay += target.y + moving.y * time - flown.y
    az += target.z + moving.z * time - flown.z
  }
  const length = Math.hypot(ax, ay, az) || 1
  return { x: ax / length, y: ay / length, z: az / length, time }
}

/** Where a round fired a given way is after a given time: slowed by the air as it goes, and falling. */
function fly(from: Vec, way: Vec, carried: Vec, time: number): Vec {
  let x = from.x
  let y = from.y
  let z = from.z
  let vx = way.x * GUN.muzzle + carried.x
  let vy = way.y * GUN.muzzle + carried.y
  let vz = way.z * GUN.muzzle + carried.z
  const steps = Math.max(1, Math.ceil(time * 120))
  const dt = time / steps
  for (let k = 0; k < steps; k++) {
    const slow = Math.max(0, 1 - GUN.drag * Math.hypot(vx, vy, vz) * dt)
    vx *= slow
    vy = vy * slow - GUN.gravity * dt
    vz *= slow
    x += vx * dt
    y += vy * dt
    z += vz * dt
  }
  return { x, y, z }
}

/**
 * Which of several things the gunner means: the one nearest the line of sight, if any lies within
 * the cone and within range. Things nearer are forgiven a wider angle — a drone at thirty metres
 * fills more of the view than one at three hundred.
 */
export function chooseTarget<T extends { position: Vec; alive: boolean }>(eye: Vec, look: Vec, things: readonly T[]): T | null {
  let best: T | null = null
  let least = Infinity
  for (const thing of things) {
    if (!thing.alive) continue
    const dx = thing.position.x - eye.x
    const dy = thing.position.y - eye.y
    const dz = thing.position.z - eye.z
    const distance = Math.hypot(dx, dy, dz)
    if (distance > FIRE.range || distance < 3) continue
    const off = Math.acos(Math.min(1, Math.max(-1, (dx * look.x + dy * look.y + dz * look.z) / distance)))
    const allowed = FIRE.cone * (1 + 30 / distance)
    if (off > allowed || off / allowed >= least) continue
    least = off / allowed
    best = thing
  }
  return best
}
