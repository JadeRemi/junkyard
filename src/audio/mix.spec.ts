import { expect, it } from 'vitest'
import { random } from '../core/rng'
import { beds, doppler, easeBlocked, layers, loudness, muffle, steal, vary } from './mix'
import { SOUND_NAMES, SOUNDS, type SoundDef } from './sounds'

it('never plays the same recording twice running, and never at the same pitch and loudness', () => {
  const rng = random(3)
  let last = -1
  const rates = new Set<string>()
  for (let k = 0; k < 400; k++) {
    const drawn = vary(4, last, [0.9, 1.1], [0.6, 1], rng)
    expect(drawn.variant).not.toBe(last)
    expect(drawn.variant).toBeGreaterThanOrEqual(0)
    expect(drawn.variant).toBeLessThan(4)
    expect(drawn.rate).toBeGreaterThanOrEqual(0.9)
    expect(drawn.rate).toBeLessThanOrEqual(1.1)
    expect(drawn.gain).toBeGreaterThanOrEqual(0.6)
    expect(drawn.gain).toBeLessThanOrEqual(1)
    rates.add(drawn.rate.toFixed(4))
    last = drawn.variant
  }
  expect(rates.size).toBeGreaterThan(300)
  // With one recording there is nothing else to play: it is still varied.
  expect(vary(1, 0, [1, 1], [1, 1], rng)).toEqual({ variant: 0, rate: 1, gain: 1 })
})

it('is as loud as it is near, and fades to nothing at the end of its reach without a step', () => {
  expect(loudness(0, 5, 200)).toBe(1)
  expect(loudness(5, 5, 200)).toBe(1)
  expect(loudness(10, 5, 200)).toBeCloseTo(0.5, 6)
  expect(loudness(200, 5, 200)).toBe(0)
  expect(loudness(400, 5, 200)).toBe(0)
  let before = 1
  for (let d = 0; d <= 200; d += 0.5) {
    const now = loudness(d, 5, 200)
    expect(now).toBeLessThanOrEqual(before + 1e-9)
    expect(before - now).toBeLessThan(0.1)
    before = now
  }
})

it('raises the pitch of what is coming and lowers that of what is going, within bounds', () => {
  expect(doppler(0, 0)).toBeCloseTo(1, 9)
  expect(doppler(40, 0)).toBeGreaterThan(1.1)
  expect(doppler(-40, 0)).toBeLessThan(0.92)
  expect(doppler(0, 40)).toBeGreaterThan(1.1)
  expect(doppler(40, 0)).toBeCloseTo(343 / (343 - 40), 6)
  expect(doppler(340, 300)).toBeLessThanOrEqual(1.6)
  expect(doppler(-3000, -3000)).toBeGreaterThanOrEqual(0.62)
})

it('takes the top off a sound behind a wall and quietens it, smoothly as the wall comes between', () => {
  expect(muffle(0)).toEqual({ cutoff: 20000, gain: 1 })
  expect(muffle(1).cutoff).toBeCloseTo(550, 6)
  expect(muffle(1).gain).toBeCloseTo(0.45, 6)
  expect(muffle(0.5).cutoff).toBeCloseTo(Math.sqrt(20000 * 550), 3)
  expect(muffle(7)).toEqual(muffle(1))
  let blocked = 0
  const steps: number[] = []
  for (let k = 0; k < 60; k++) {
    blocked = easeBlocked(blocked, true, 1 / 60)
    steps.push(blocked)
  }
  // Most of the way in a quarter of a second, all the way in a second; no jump at any step.
  expect(steps[14]).toBeGreaterThan(0.6)
  expect(steps[59]).toBeGreaterThan(0.97)
  for (let k = 1; k < steps.length; k++) expect(steps[k] - steps[k - 1]).toBeLessThan(0.08)
  for (let k = 0; k < 60; k++) blocked = easeBlocked(blocked, false, 1 / 60)
  expect(blocked).toBeLessThan(0.01)
})

it('mixes the recordings either side of a speed at constant power, each played off its own pitch', () => {
  const at = [1200, 2600, 4200, 6200]
  for (let rpm = 700; rpm <= 7200; rpm += 50) {
    const mix = layers(rpm, at)
    const power = mix.reduce((sum, m) => sum + m.gain * m.gain, 0)
    expect(power).toBeCloseTo(1, 6)
    expect(mix.filter((m) => m.gain > 0).length).toBeLessThanOrEqual(2)
    mix.forEach((m, k) => {
      if (m.gain > 0) expect(m.rate).toBeCloseTo(rpm / at[k], 9)
    })
  }
  expect(layers(2600, at)[1]).toEqual({ gain: 1, rate: 1 })
  // A layer that is not heard is still at its own pitch: nothing slides when it comes in.
  for (const rpm of [900, 3000, 6100, 6300, 7000]) layers(rpm, at).forEach((m, k) => expect(m.rate).toBeCloseTo(rpm / at[k], 9))
  expect(Math.abs(layers(6199, at)[2].rate - layers(6201, at)[2].rate)).toBeLessThan(0.001)
  expect(layers(3400, at)[1].gain).toBeCloseTo(layers(3400, at)[2].gain, 6)
  expect(layers(500, [])).toEqual([])
})

it('gives up the least worth hearing when there are no voices left, and not the newcomer if it is worth more', () => {
  const playing = [
    { priority: 5, heard: 0.9, age: 1 },
    { priority: 2, heard: 0.9, age: 0.2 },
    { priority: 2, heard: 0.1, age: 0.1 },
    { priority: 2, heard: 0.1, age: 3 },
  ]
  // Least important first; among those the least heard; among those the oldest.
  expect(steal(playing, { priority: 4, heard: 0.5, age: 0 })).toBe(3)
  expect(steal(playing.slice(0, 3), { priority: 4, heard: 0.5, age: 0 })).toBe(2)
  // A newcomer worth less than everything playing is the one not played.
  expect(steal(playing, { priority: 1, heard: 1, age: 0 })).toBe(-1)
  expect(steal([], { priority: 1, heard: 1, age: 0 })).toBe(-1)
})

it('sets the standing sounds of a place from what the place is', () => {
  const open = beds({ city: 0, wind: 0.5, rain: 1, sheltered: 0, night: 0 })
  expect(open.rain).toBe(1)
  expect(open.rainUnderCover).toBe(0)
  expect(open.city).toBe(0)
  expect(open.waste).toBeGreaterThan(0.5)
  const under = beds({ city: 1, wind: 0.5, rain: 1, sheltered: 1, night: 1 })
  expect(under.rain).toBe(0)
  expect(under.rainUnderCover).toBe(1)
  expect(under.wind).toBeLessThan(open.wind)
  expect(under.waste).toBe(0)
  // No night chorus in the rain.
  expect(under.night).toBe(0)
  expect(beds({ city: 0, wind: 0, rain: 0, sheltered: 0, night: 1 }).night).toBeGreaterThan(0.5)
})

it('lists sounds that make sense: files to play, loudness in range, a reach that falls off', () => {
  expect(SOUND_NAMES.length).toBeGreaterThan(25)
  for (const name of SOUND_NAMES) {
    const def: SoundDef = SOUNDS[name]
    expect(def.files.length).toBeGreaterThan(0)
    for (const file of def.files) expect(file).toMatch(/^(car|gun|world|ambient)\/[a-z0-9-]+\.(ogg|opus|flac)$/)
    expect(def.gain).toBeGreaterThan(0)
    expect(def.gain).toBeLessThanOrEqual(1)
    if (def.reach) expect(def.reach[1]).toBeGreaterThan(def.reach[0] * 4)
    if (def.pitch) expect(def.pitch[0]).toBeLessThanOrEqual(def.pitch[1])
    if (def.recordedAt) {
      expect(def.recordedAt.length).toBe(def.files.length)
      expect(def.loop).toBe(true)
      for (let k = 1; k < def.recordedAt.length; k++) expect(def.recordedAt[k]).toBeGreaterThan(def.recordedAt[k - 1])
    }
    // One-off sounds with a single take would repeat exactly: every one has takes, or is rare enough to have one.
    if (!def.loop && def.files.length === 1) expect(['barrelHot', 'find']).toContain(name)
  }
})
