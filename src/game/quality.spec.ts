import { expect, it } from 'vitest'
import { DynamicResolution, QUALITIES, QUALITY } from './quality'

it('orders the presets: each step up costs at least as much as the one below', () => {
  for (let i = 1; i < QUALITIES.length; i++) {
    const below = QUALITY[QUALITIES[i - 1]]
    const above = QUALITY[QUALITIES[i]]
    expect(above.shadowMap).toBeGreaterThanOrEqual(below.shadowMap)
    expect(above.renderScale).toBeGreaterThanOrEqual(below.renderScale)
    expect(above.particles).toBeGreaterThanOrEqual(below.particles)
    expect(above.shadowReach).toBeGreaterThanOrEqual(below.shadowReach)
  }
})

/** A machine whose frame time grows with the pixels drawn: `cost` seconds at full scale. */
function run(resolution: DynamicResolution, cost: (t: number) => number, seconds: number): number[] {
  const scales: number[] = []
  let t = 0
  while (t < seconds) {
    const frame = Math.max(1 / 240, cost(t) * resolution.scale * resolution.scale)
    resolution.update(frame)
    scales.push(resolution.scale)
    t += frame
  }
  return scales
}

it('stays at full scale on a machine with time to spare', () => {
  const r = new DynamicResolution({ target: 60, min: 0.6, max: 1 })
  const scales = run(r, () => 1 / 120, 20)
  expect(Math.min(...scales)).toBe(1)
})

it('drops the scale on a slow machine until the target is held, and settles there', () => {
  const r = new DynamicResolution({ target: 60, min: 0.5, max: 1 })
  const scales = run(r, () => 1 / 38, 30)
  const settled = scales.slice(-200)
  const mean = settled.reduce((a, b) => a + b, 0) / settled.length
  // 38 fps at full scale needs about √(38/60) ≈ 0.8 of the pixels' side to reach 60.
  expect(mean).toBeGreaterThan(0.68)
  expect(mean).toBeLessThan(0.86)
  expect(Math.max(...settled) - Math.min(...settled)).toBeLessThan(0.08)
  expect((1 / 38) * mean * mean).toBeLessThan((1 / 60) * 1.12)
})

it('never goes below its floor, and climbs back when the load lifts', () => {
  const r = new DynamicResolution({ target: 60, min: 0.6, max: 1 })
  const scales = run(r, (t) => (t < 15 ? 1 / 12 : 1 / 200), 45)
  expect(Math.min(...scales)).toBeGreaterThanOrEqual(0.6)
  expect(Math.min(...scales)).toBeLessThan(0.62)
  expect(scales[scales.length - 1]).toBe(1)
})

it('ignores stalls and nonsense, and can be reset', () => {
  const r = new DynamicResolution({ target: 60, min: 0.6, max: 1 })
  for (const bad of [0, -1, Number.NaN, 3]) expect(r.update(bad)).toBe(1)
  run(r, () => 1 / 20, 10)
  expect(r.scale).toBeLessThan(1)
  r.reset()
  expect(r.scale).toBe(1)
})
