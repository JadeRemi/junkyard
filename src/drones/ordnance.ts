import type { Vec3 } from './nav'

/** What the armed craft throw at the car, in numbers. */
export const ORDNANCE = {
  rocket: {
    /** Speed off the rail, the most its motor brings it to, and how quickly, m/s and m/s². */
    off: 28,
    top: 76,
    push: 55,
    /** Seconds the motor burns, and seconds before it destroys itself whatever happens. */
    burn: 4.5,
    life: 9,
    /** How fast it can turn, rad/s; and how far off its nose the heat it follows may be before it loses it for good. */
    turn: 0.95,
    cone: 0.85,
    /** It goes off this near the car, metres; and what it carries, kilograms of TNT. */
    fuse: 3,
    kg: 0.8,
  },
  grenade: {
    /** How hard one is thrown, m/s; how many go in a burst. */
    thrown: 15,
    burst: 4,
    /** Seconds from its first touch of anything to going off, and its longest life. */
    fuse: 0.55,
    life: 5,
    bounce: 0.28,
    kg: 0.4,
  },
  gravity: 9.81,
}

export interface Shell {
  kind: 'rocket' | 'grenade'
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  age: number
  /** A rocket: still following the car's heat. Once lost it is never found again. */
  locked: boolean
  /** A grenade: seconds left once it has touched down; −1 before. */
  fuse: number
}

/** Where something went off, and with how much. */
export interface Burst {
  x: number
  y: number
  z: number
  kg: number
  kind: Shell['kind']
}

/** What a rocket follows. */
export interface Heat {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
}

/**
 * Rockets and grenades in flight. A rocket leaves slowly, is driven up to speed by its motor and turns toward the
 * heat of the car — toward where the car will be — as fast as it can turn, which is not very: a car that is quicker
 * than it leaves it behind, and one that turns hard enough close in puts itself outside what the rocket can see,
 * and then it flies on straight. A grenade is thrown and falls; it goes off a moment after it first lands.
 */
export class Ordnance {
  readonly shells: Shell[] = []

  rocket(from: Vec3, toward: Vec3, carried: Vec3): void {
    const long = Math.hypot(toward.x, toward.y, toward.z) || 1
    const r = ORDNANCE.rocket
    this.shells.push({ kind: 'rocket', x: from.x, y: from.y, z: from.z, vx: carried.x + (toward.x / long) * r.off, vy: carried.y + (toward.y / long) * r.off, vz: carried.z + (toward.z / long) * r.off, age: 0, locked: true, fuse: -1 })
  }

  grenade(from: Vec3, velocity: Vec3): void {
    this.shells.push({ kind: 'grenade', x: from.x, y: from.y, z: from.z, vx: velocity.x, vy: velocity.y, vz: velocity.z, age: 0, locked: false, fuse: -1 })
  }

  /** Moves everything on by `dt`; gives back what went off. */
  step(dt: number, heat: Heat | null, ground: (x: number, z: number) => number): Burst[] {
    const bursts: Burst[] = []
    for (let k = this.shells.length - 1; k >= 0; k--) {
      const s = this.shells[k]
      s.age += dt
      const done = s.kind === 'rocket' ? this.fly(s, dt, heat, ground) : this.fall(s, dt, ground)
      if (!done) continue
      bursts.push({ x: s.x, y: s.y, z: s.z, kg: ORDNANCE[s.kind].kg, kind: s.kind })
      this.shells.splice(k, 1)
    }
    return bursts
  }

  private fly(s: Shell, dt: number, heat: Heat | null, ground: (x: number, z: number) => number): boolean {
    const r = ORDNANCE.rocket
    let speed = Math.hypot(s.vx, s.vy, s.vz) || 1
    let dx = s.vx / speed
    let dy = s.vy / speed
    let dz = s.vz / speed
    if (heat && s.locked) {
      const away = Math.hypot(heat.x - s.x, heat.y - s.y, heat.z - s.z) || 1
      // Toward where the car will be when it gets there, not where it is.
      const lead = Math.min(2.5, away / speed)
      let tx = heat.x + heat.vx * lead - s.x
      let ty = heat.y + 0.6 + heat.vy * lead - s.y
      let tz = heat.z + heat.vz * lead - s.z
      const far = Math.hypot(tx, ty, tz) || 1
      tx /= far
      ty /= far
      tz /= far
      const off = Math.acos(Math.max(-1, Math.min(1, dx * tx + dy * ty + dz * tz)))
      if (off > r.cone && s.age > 0.6) s.locked = false
      else if (off > 1e-4) {
        // Turned toward it by as much as it can turn in the time, and no more.
        const share = Math.min(1, (r.turn * dt) / off)
        dx += (tx - dx) * share
        dy += (ty - dy) * share
        dz += (tz - dz) * share
        const long = Math.hypot(dx, dy, dz) || 1
        dx /= long
        dy /= long
        dz /= long
      }
    }
    if (s.age < r.burn) speed = Math.min(r.top, speed + r.push * dt)
    else speed = Math.max(0, speed - speed * 0.25 * dt)
    s.vx = dx * speed
    s.vy = dy * speed - (s.age < r.burn ? 0 : ORDNANCE.gravity * dt)
    s.vz = dz * speed
    const px = s.x
    const py = s.y
    const pz = s.z
    s.x += s.vx * dt
    s.y += s.vy * dt
    s.z += s.vz * dt
    if (heat) {
      // Nearest it came to the car on the way: it goes off as it passes, not only if it happens to stop there.
      const sx = s.x - px
      const sy = s.y - py
      const sz = s.z - pz
      const along = Math.max(0, Math.min(1, ((heat.x - px) * sx + (heat.y + 0.6 - py) * sy + (heat.z - pz) * sz) / (sx * sx + sy * sy + sz * sz || 1)))
      if (Math.hypot(px + sx * along - heat.x, py + sy * along - heat.y - 0.6, pz + sz * along - heat.z) < r.fuse) {
        s.x = px + sx * along
        s.y = py + sy * along
        s.z = pz + sz * along
        return true
      }
    }
    const floor = ground(s.x, s.z)
    if (s.y <= floor) {
      s.y = floor + 0.1
      return true
    }
    return s.age > r.life
  }

  private fall(s: Shell, dt: number, ground: (x: number, z: number) => number): boolean {
    const g = ORDNANCE.grenade
    s.vy -= ORDNANCE.gravity * dt
    s.x += s.vx * dt
    s.y += s.vy * dt
    s.z += s.vz * dt
    const floor = ground(s.x, s.z) + 0.06
    if (s.y <= floor) {
      s.y = floor
      if (s.fuse < 0) s.fuse = g.fuse
      s.vy = Math.abs(s.vy) * g.bounce
      s.vx *= 0.55
      s.vz *= 0.55
      if (s.vy < 0.6) s.vy = 0
    }
    if (s.fuse >= 0) {
      s.fuse -= dt
      if (s.fuse <= 0) return true
    }
    return s.age > g.life
  }
}
