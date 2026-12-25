import { expect, it } from 'vitest'
import { Weather, WEATHER_NAMES, WEATHER_PRESETS, WEATHER_TIMES } from './weather'

it('keeps every preset inside its ranges', () => {
  for (const name of WEATHER_NAMES) {
    const p = WEATHER_PRESETS[name]
    for (const key of ['cover', 'dark', 'sun', 'ambient', 'rain', 'dust'] as const) {
      expect(p[key]).toBeGreaterThanOrEqual(0)
      expect(p[key]).toBeLessThanOrEqual(1)
    }
    expect(p.fog).toBeGreaterThan(0)
    expect(p.wind).toBeGreaterThan(0)
    // It never rains from a clear sky, and rain always dims the sun.
    if (p.rain > 0) {
      expect(p.cover).toBeGreaterThan(0.9)
      expect(p.sun).toBeLessThan(0.3)
    }
  }
})

it('turns smoothly from one state to another when chosen by hand, and arrives', () => {
  const w = new Weather(1)
  w.setMode('clear', true)
  w.setMode('storm')
  let last = w.now.rain
  let biggest = 0
  for (let t = 0; t < WEATHER_TIMES.blendManual + 1; t += 0.1) {
    w.update(0.1)
    expect(w.now.rain).toBeGreaterThanOrEqual(last - 1e-9)
    biggest = Math.max(biggest, w.now.rain - last)
    last = w.now.rain
  }
  expect(w.now).toEqual(WEATHER_PRESETS.storm)
  expect(biggest).toBeLessThan(0.05)
  expect(w.state).toBe('storm')
})

it('soaks the ground in rain, fills puddles after, and dries out again far more slowly', () => {
  const w = new Weather(2)
  w.setMode('storm', true)
  let soaked = 0
  for (let t = 0; t < 600; t += 0.5) {
    w.update(0.5)
    if (soaked === 0 && w.wetness >= 0.99) soaked = t
  }
  expect(soaked).toBeGreaterThan(20)
  expect(soaked).toBeLessThan(120)
  expect(w.puddles).toBeGreaterThan(0.9)
  w.setMode('clear', true)
  let dry = 0
  for (let t = 0; t < 3000; t += 0.5) {
    w.update(0.5)
    if (dry === 0 && w.wetness <= 0.01) dry = t
  }
  expect(dry).toBeGreaterThan(soaked * 3)
  expect(w.wetness).toBe(0)
  expect(w.puddles).toBeLessThan(0.05)
})

it('wanders through several states when left to itself, the same way for the same seed', () => {
  const run = (seed: number): string[] => {
    const w = new Weather(seed)
    const seen: string[] = [w.state]
    for (let t = 0; t < 3 * 3600; t += 1) {
      w.update(1)
      if (seen[seen.length - 1] !== w.state) seen.push(w.state)
      for (const key of ['cover', 'sun', 'rain', 'dust'] as const) {
        expect(w.now[key]).toBeGreaterThanOrEqual(-1e-9)
        expect(w.now[key]).toBeLessThanOrEqual(1 + 1e-9)
      }
    }
    return seen
  }
  const a = run(7)
  expect(a.length).toBeGreaterThan(8)
  expect(new Set(a).size).toBeGreaterThan(3)
  expect(run(7)).toEqual(a)
  expect(run(8)).not.toEqual(a)
})

it('holds still once a state is chosen, and goes back to wandering on auto', () => {
  const w = new Weather(3)
  w.setMode('fog', true)
  for (let t = 0; t < 3600; t += 1) w.update(1)
  expect(w.state).toBe('fog')
  expect(w.chosen).toBe('fog')
  w.setMode('auto')
  let changed = false
  for (let t = 0; t < 3600 && !changed; t += 1) {
    w.update(1)
    changed = w.state !== 'fog'
  }
  expect(changed).toBe(true)
})
