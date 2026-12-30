import { expect, it } from 'vitest'
import { SOUND_NAMES, SOUNDS } from './sounds'
import { synthesize } from './synth'

const RATE = 48000

it('makes every sound the game asks for: heard, never clipped, as long as it should be, and the same each time', () => {
  let files = 0
  for (const name of SOUND_NAMES) {
    const def = SOUNDS[name] as { files: string[]; loop?: boolean }
    for (const file of def.files) {
      files++
      const made = synthesize(file, RATE)
      expect(made, file).not.toBeNull()
      let peak = 0
      let power = 0
      for (let i = 0; i < made!.length; i++) {
        expect(Number.isFinite(made![i]), file).toBe(true)
        peak = Math.max(peak, Math.abs(made![i]))
        power += made![i] * made![i]
      }
      expect(peak, file).toBeLessThanOrEqual(0.95)
      expect(peak, file).toBeGreaterThan(0.5)
      // Not a click in a stretch of silence: there is sound in it.
      expect(Math.sqrt(power / made!.length), file).toBeGreaterThan(def.loop ? 0.05 : 0.004)
      const seconds = made!.length / RATE
      expect(seconds, file).toBeGreaterThan(def.loop ? 1 : 0.15)
      expect(seconds, file).toBeLessThan(def.loop ? 9 : 5.5)
    }
  }
  expect(files).toBeGreaterThan(55)
  expect(synthesize('gun/shot-2.ogg', RATE)).toEqual(synthesize('gun/shot-2.ogg', RATE))
  expect(synthesize('gun/shot-2.ogg', RATE)).not.toEqual(synthesize('gun/shot-3.ogg', RATE))
  expect(synthesize('nothing/of-the-kind.ogg', RATE)).toBeNull()
})

it('makes loops that join their own start with no step', () => {
  for (const name of SOUND_NAMES) {
    const def = SOUNDS[name] as { files: string[]; loop?: boolean }
    if (!def.loop) continue
    for (const file of def.files) {
      const made = synthesize(file, RATE)!
      // The jump from the last sample to the first is no bigger than the largest jump anywhere inside it.
      let most = 0
      for (let i = 1; i < made.length; i++) most = Math.max(most, Math.abs(made[i] - made[i - 1]))
      expect(Math.abs(made[0] - made[made.length - 1]), file).toBeLessThanOrEqual(most * 1.05)
    }
  }
})

it('gives an engine the beat of its own speed: what it does in one cycle it does again in the next', () => {
  // How like itself the sound is when laid over itself a given stretch later, −1..1.
  const alike = (made: Float32Array, lag: number): number => {
    let both = 0
    let power = 0
    for (let i = 0; i + lag < made.length; i++) {
      both += made[i] * made[i + lag]
      power += made[i] * made[i]
    }
    return both / power
  }
  for (const rpm of [1200, 2600, 4200, 6200]) {
    const made = synthesize(`car/engine-${rpm}.ogg`, RATE)!
    const cycle = RATE / (rpm / 120)
    // A whole cycle later it is the same eight firings again; part-way through one it is not.
    expect(alike(made, Math.round(cycle)), String(rpm)).toBeGreaterThan(0.35)
    expect(alike(made, Math.round(cycle)), String(rpm)).toBeGreaterThan(alike(made, Math.round(cycle * 0.43)) + 0.15)
    // And the loop is a whole number of cycles long.
    expect(Math.abs(made.length / cycle - Math.round(made.length / cycle)), String(rpm)).toBeLessThan(0.02)
  }
})
