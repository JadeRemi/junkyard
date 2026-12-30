import type { Random } from '../core/rng'

/** The speed of sound, m/s. */
export const SOUND_SPEED = 343

/**
 * Which of a sound's recordings to play this time, and how: never the one played last if there is
 * another, at a pitch and loudness drawn afresh, and — for a long recording — from a place in it
 * drawn afresh too. The same gunshot twice in a row is the surest sign of a machine; no two plays
 * of anything are alike.
 */
export function vary(variants: number, last: number, pitch: [number, number], gain: [number, number], rng: Random): { variant: number; rate: number; gain: number } {
  let variant = Math.floor(rng() * variants)
  if (variants > 1 && variant === last) variant = (variant + 1 + Math.floor(rng() * (variants - 1))) % variants
  // Pitch is drawn evenly in octaves, so a step up is as likely as the same step down.
  const rate = pitch[0] * Math.pow(pitch[1] / pitch[0], rng())
  return { variant, rate, gain: gain[0] + (gain[1] - gain[0]) * rng() }
}

/** How loud something is for its distance: full within `near` metres, falling as the inverse of distance, silent by `far`. */
export function loudness(distance: number, near: number, far: number): number {
  if (distance >= far) return 0
  const inverse = near / Math.max(near, distance)
  // Eased to nothing over the last fifth of its reach, so nothing is heard to cut off.
  const edge = Math.min(1, (far - distance) / (far * 0.2))
  return inverse * edge
}

/**
 * The change of pitch from motion: something coming is heard higher, something going lower. From the
 * speed of the source and of the listener along the line between them, m/s, positive when each is
 * moving toward the other. Held within what an ear takes for the same sound.
 */
export function doppler(sourceToward: number, listenerToward: number): number {
  const rate = (SOUND_SPEED + listenerToward) / Math.max(60, SOUND_SPEED - sourceToward)
  return Math.min(1.6, Math.max(0.62, rate))
}

/**
 * How a sound is heard through something solid. `blocked` is 0 in the open .. 1 with a wall between:
 * the high part of the sound goes first — at full it is heard as through a wall, a low rumble with
 * its edges gone — and it is quieter, but never gone: sound comes round things.
 */
export function muffle(blocked: number): { cutoff: number; gain: number } {
  const b = Math.min(1, Math.max(0, blocked))
  // Even steps in pitch, not in hertz: from all of it down to 550 Hz.
  return { cutoff: 20000 * Math.pow(550 / 20000, b), gain: 1 - 0.55 * b }
}

/** Follows whether a sound is blocked, without a click when a wall comes between: a quarter of a second to close, less to open. */
export function easeBlocked(now: number, blocked: boolean, dt: number): number {
  const goal = blocked ? 1 : 0
  const pace = blocked ? 4 : 7
  return now + (goal - now) * Math.min(1, dt * pace)
}

/**
 * How loud each of several recordings of a running thing is, for where it is in its range — an
 * engine recorded at four speeds, say, for a speed between two of them. The two either side are
 * mixed so that the power stays the same across the join, and each is played off its own pitch by
 * however far the speed is from the one it was recorded at.
 */
export function layers(value: number, recordedAt: readonly number[]): Array<{ gain: number; rate: number }> {
  // Every layer is kept at the pitch it would have if it were heard, silent or not: a layer whose pitch is only
  // set as it fades in is heard sliding to it, a note struck each time the value crosses from one pair to the next.
  const out = recordedAt.map((at) => ({ gain: 0, rate: value / at }))
  if (recordedAt.length === 0) return out
  if (value <= recordedAt[0]) {
    out[0] = { gain: 1, rate: value / recordedAt[0] }
    return out
  }
  const last = recordedAt.length - 1
  if (value >= recordedAt[last]) {
    out[last] = { gain: 1, rate: value / recordedAt[last] }
    return out
  }
  let k = 0
  while (value > recordedAt[k + 1]) k++
  const t = (value - recordedAt[k]) / (recordedAt[k + 1] - recordedAt[k])
  out[k] = { gain: Math.cos((t * Math.PI) / 2), rate: value / recordedAt[k] }
  out[k + 1] = { gain: Math.sin((t * Math.PI) / 2), rate: value / recordedAt[k + 1] }
  return out
}

export interface Claim {
  /** Higher is kept in preference to lower. */
  priority: number
  /** How loud it is where the listener is, 0..1. */
  heard: number
  /** Seconds it has been playing. */
  age: number
}

/**
 * Which voice to give up when one more sound wants to play than there are voices: the least
 * important, and among those the one least heard, and among those the oldest. Returns −1 if the
 * newcomer is itself the least worth playing.
 */
export function steal(playing: readonly Claim[], wanting: Claim): number {
  let worst = -1
  const worse = (a: Claim, b: Claim): boolean => a.priority < b.priority || (a.priority === b.priority && (a.heard < b.heard - 0.02 || (Math.abs(a.heard - b.heard) <= 0.02 && a.age > b.age)))
  playing.forEach((voice, k) => {
    if (worst < 0 ? worse(voice, wanting) : worse(voice, playing[worst])) worst = k
  })
  return worst
}

/** How much of each of the standing sounds of a place is heard, from what the place is. Each 0..1. */
export function beds(place: { city: number; wind: number; rain: number; sheltered: number; night: number }): { waste: number; city: number; wind: number; rain: number; rainUnderCover: number; night: number } {
  const open = 1 - place.sheltered
  return {
    waste: (1 - place.city) * 0.8,
    city: place.city,
    wind: Math.min(1, place.wind) * (0.35 + 0.65 * open),
    rain: place.rain * open,
    // Under a roof the rain is still heard: on the roof, and falling beyond the edge.
    rainUnderCover: place.rain * place.sheltered,
    night: place.night * (1 - place.rain) * 0.7,
  }
}
