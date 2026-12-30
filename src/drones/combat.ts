import { GUN } from '../vehicle/ballistics'

export type Craft = 'scout' | 'hauler'

/** Everything about fighting that is a number: what a drone can take, what a round does, when one breaks off, what it is worth. */
export const COMBAT = {
  /** What its hull can take, by kind; and the share of every hit its plating turns. */
  hull: { scout: 60, hauler: 190 } as Record<Craft, number>,
  armour: { scout: 0, hauler: 0.3 } as Record<Craft, number>,
  /** What one of the car's rounds does at the speed it leaves the muzzle; it does less the slower it arrives, as its energy falls. */
  round: 24,
  /** A rotor is the soft part: a hit there counts this many times over, and plating does not cover it. */
  rotorHit: 1.7,
  /** Rotors it has, how many it can lose and still fly, and how much a rotor takes before it is gone. */
  rotors: { scout: 4, hauler: 6 } as Record<Craft, number>,
  spare: { scout: 1, hauler: 2 } as Record<Craft, number>,
  rotorHull: 34,
  /** Share of its hull left below which it trails smoke, and below which it is on fire; on fire it loses this much a second. */
  smoking: 0.6,
  burning: 0.3,
  burn: 3,
  /** Share of its hull left below which it breaks off and runs. */
  breaks: 0.38,
  /** What goes up when one is finished, as kilograms of TNT; and how much hull a blast takes for each kilopascal it arrives with. */
  charge: { scout: 0.35, hauler: 1.6 } as Record<Craft, number>,
  blast: 0.6,
  /** Seconds a wreck goes on burning where it fell. */
  wreckBurns: 26,
  /** Share of the scouts that are raiders: enemies from the start, that come for the car when they see it. */
  raiders: 0.3,
  /** How far a raider sees the car, metres; how far any enemy shoots from; and the ring it circles the car on, nearest and furthest. */
  sight: 230,
  range: 170,
  standOff: [38, 62] as [number, number],
  /**
   * What is left in the wreck of one brought down, to be picked up where it fell: scrap, the least and how much
   * more it may be, and rounds for the belt. Less than a find holds.
   */
  loot: { scout: { scrap: [6, 8], rounds: 20 }, hauler: { scrap: [18, 16], rounds: 40 } } as Record<Craft, { scrap: [number, number]; rounds: number }>,
}

/** The state of one drone's body. */
export interface Hull {
  points: number
  readonly full: number
  /** Rotors gone, and how much the next one to go has taken already. */
  lost: number
  wear: number
  /** Seconds since it was last hit: what is shown about it fades when this is long. */
  since: number
}

export const hullFor = (kind: Craft): Hull => ({ points: COMBAT.hull[kind], full: COMBAT.hull[kind], lost: 0, wear: 0, since: Infinity })

export type Condition = 'sound' | 'smoking' | 'burning' | 'destroyed'

/** How it is, to look at: whole, trailing smoke, on fire, or finished. */
export function condition(kind: Craft, hull: Hull): Condition {
  if (hull.points <= 0 || hull.lost > COMBAT.spare[kind]) return 'destroyed'
  const share = hull.points / hull.full
  return share < COMBAT.burning ? 'burning' : share < COMBAT.smoking ? 'smoking' : 'sound'
}

/** Share of its lift it still has: each rotor gone is that much less. */
export const lift = (kind: Craft, hull: Hull): number => Math.max(0, 1 - hull.lost / COMBAT.rotors[kind])

/**
 * Whether a hit at a point, given from the drone's middle, is on a rotor: they stand out at the rim,
 * level with the body or above it. A hit near the middle or underneath is on the hull.
 */
export function onRotor(dx: number, dy: number, dz: number, radius: number): boolean {
  return Math.hypot(dx, dz) > radius * 0.55 && dy > -radius * 0.25
}

/**
 * One round arriving. It does what its energy allows — a round that has flown four hundred metres
 * has lost a third of its speed and more than half of that. Plating turns a share of a hull hit. A
 * rotor hit counts for more, wears that rotor, and enough of them takes it off; a drone that has
 * lost more rotors than it can spare, or all of its hull, is finished.
 */
export function damage(kind: Craft, hull: Hull, speed: number, rotor: boolean): { dealt: number; lostRotor: boolean; destroyed: boolean } {
  if (condition(kind, hull) === 'destroyed') return { dealt: 0, lostRotor: false, destroyed: true }
  const energy = Math.min(1.2, (speed / GUN.muzzle) ** 2)
  const dealt = COMBAT.round * energy * (rotor ? COMBAT.rotorHit : 1 - COMBAT.armour[kind])
  hull.points = Math.max(0, hull.points - dealt)
  hull.since = 0
  let lostRotor = false
  if (rotor) {
    hull.wear += dealt
    if (hull.wear >= COMBAT.rotorHull) {
      hull.wear -= COMBAT.rotorHull
      hull.lost++
      lostRotor = true
    }
  }
  return { dealt, lostRotor, destroyed: condition(kind, hull) === 'destroyed' }
}

/** Time passing for a damaged drone: one on fire goes on losing hull. Says whether that finished it. */
export function burn(kind: Craft, hull: Hull, dt: number): boolean {
  hull.since += dt
  if (condition(kind, hull) !== 'burning') return false
  hull.points = Math.max(0, hull.points - COMBAT.burn * dt)
  return hull.points <= 0
}
