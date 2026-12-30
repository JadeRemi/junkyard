import type { Vec3 } from './nav'

/** A load hung under a craft on a chain, in numbers. */
export const SLING = {
  /** Links simulated, and the chain's whole length, metres. */
  links: 7,
  length: 6.5,
  /** How much heavier the load is than a link of the chain. */
  heavy: 40,
  /** What the air takes out of the swing, per second. */
  drag: 0.22,
  /** The share of the craft's own weight the load is: how hard the chain pulls the craft about. */
  share: 0.55,
  /** The load: a crate, its sides in metres, and how far below the chain's end its middle hangs. */
  crate: [1.7, 1.4, 1.7] as [number, number, number],
  gravity: 9.81,
}

export interface Sling {
  /** The chain, the hook first and the load last; and where each was a step ago. */
  points: Vec3[]
  before: Vec3[]
  /** Let go of: the craft that carried it is gone, and chain and load fall. */
  cut: boolean
}

/** A chain hanging straight down from a hook, at rest. */
export function slingAt(hook: Vec3): Sling {
  const points: Vec3[] = []
  for (let i = 0; i <= SLING.links; i++) points.push({ x: hook.x, y: hook.y - (SLING.length * i) / SLING.links, z: hook.z })
  return { points, before: points.map((p) => ({ ...p })), cut: false }
}

/**
 * Moves the chain and its load on by `dt`, the hook having gone to `hook`. Each link is a weight that falls and
 * keeps going as it was going; then every link is pulled back to its length from the next, the load — far the
 * heaviest — giving way least. So the load lags when the craft sets off, runs on when it stops, and swings out in
 * a turn. Gives back the pull of the chain on the craft, as an acceleration along the ground: toward wherever the
 * load has got to.
 */
export function swing(sling: Sling, hook: Vec3, dt: number, ground: (x: number, z: number) => number): { x: number; z: number } {
  const { points, before } = sling
  const n = points.length
  const keep = Math.max(0, 1 - SLING.drag * dt)
  for (let i = sling.cut ? 0 : 1; i < n; i++) {
    const p = points[i]
    const b = before[i]
    const vx = (p.x - b.x) * keep
    const vy = (p.y - b.y) * keep
    const vz = (p.z - b.z) * keep
    b.x = p.x
    b.y = p.y
    b.z = p.z
    p.x += vx
    p.y += vy - SLING.gravity * dt * dt
    p.z += vz
  }
  if (!sling.cut) {
    points[0].x = hook.x
    points[0].y = hook.y
    points[0].z = hook.z
  }
  const link = SLING.length / SLING.links
  for (let pass = 0; pass < 14; pass++) {
    for (let i = 0; i < n - 1; i++) {
      const a = points[i]
      const b = points[i + 1]
      const dx = b.x - a.x
      const dy = b.y - a.y
      const dz = b.z - a.z
      const long = Math.hypot(dx, dy, dz) || 1e-6
      const off = (long - link) / long
      // The hook does not give at all while it is held; the load gives far less than a link.
      const wa = i === 0 && !sling.cut ? 0 : 1
      const wb = i + 1 === n - 1 ? 1 / SLING.heavy : 1
      const total = wa + wb
      a.x += dx * off * (wa / total)
      a.y += dy * off * (wa / total)
      a.z += dz * off * (wa / total)
      b.x -= dx * off * (wb / total)
      b.y -= dy * off * (wb / total)
      b.z -= dz * off * (wb / total)
    }
    // Nothing of it goes into the ground: the load stands on its underside, the chain lies on top.
    for (let i = 1; i < n; i++) {
      const floor = ground(points[i].x, points[i].z) + (i === n - 1 ? SLING.crate[1] / 2 : 0.05)
      if (points[i].y < floor) {
        points[i].y = floor
        // What is on the ground stops sliding.
        before[i].x += (points[i].x - before[i].x) * 0.5
        before[i].z += (points[i].z - before[i].z) * 0.5
      }
    }
  }
  if (sling.cut) return { x: 0, z: 0 }
  // The chain pulls the craft along the line of its first link, as hard as the load weighs on it.
  const dx = points[1].x - points[0].x
  const dy = points[1].y - points[0].y
  const dz = points[1].z - points[0].z
  const long = Math.hypot(dx, dy, dz) || 1
  const pull = SLING.gravity * SLING.share
  return { x: (dx / long) * pull, z: (dz / long) * pull }
}

/** How far out from under the hook the load hangs, as an angle from straight down, radians. */
export function swung(sling: Sling): number {
  const hook = sling.points[0]
  const load = sling.points[sling.points.length - 1]
  return Math.atan2(Math.hypot(load.x - hook.x, load.z - hook.z), Math.max(1e-6, hook.y - load.y))
}
