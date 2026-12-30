import { alignRoads, cityAlong, DISTRICT_VIADUCT, SQUARE_ENOUGH } from './roads'
import { expect, it } from 'vitest'
import { bankFor, RULES } from './types'
import { generateWorld } from './world'

const SEEDS = [1, 2, 3, 7, 42, 2026]
const worlds = new Map<number, ReturnType<typeof generateWorld>>()
const world = (seed: number) => {
  if (!worlds.has(seed)) worlds.set(seed, generateWorld(seed))
  return worlds.get(seed)!
}

it('builds a world in well under ten seconds', () => {
  const start = performance.now()
  world(SEEDS[0])
  // Ten seconds on a machine that is doing nothing else. The pipeline's runner is shared and runs every spec file at
  // once: the same world has taken it 6.8, 9.6 and 12.9 s on three runs of the same code. There it is given three
  // times as long — enough to tell a world that takes a minute from one that does not, which is all it can tell.
  expect(performance.now() - start).toBeLessThan(process.env.CI ? 30_000 : 10_000)
})

it.each(SEEDS)('seed %i: the loop closes, has a sane length and stays inside the map', (seed) => {
  const loop = world(seed).roads[0]
  expect(loop.kind).toBe('loop')
  expect(loop.closed).toBe(true)
  const total = loop.count * loop.spacing
  expect(total).toBeGreaterThan(RULES.loopLength.min)
  expect(total).toBeLessThan(RULES.loopLength.max)
  const gap = Math.hypot(loop.x[0] - loop.x[loop.count - 1], loop.z[0] - loop.z[loop.count - 1])
  expect(gap).toBeLessThan(loop.spacing * 1.2)
  const limit = RULES.size / 2 - RULES.border * 0.5
  for (let i = 0; i < loop.count; i++) {
    expect(Math.abs(loop.x[i])).toBeLessThan(limit)
    expect(Math.abs(loop.z[i])).toBeLessThan(limit)
  }
})

it.each(SEEDS)('seed %i: no bend is tighter than allowed and curvature never steps', (seed) => {
  // The highways' rules; slip roads have their own, in the interchange spec.
  for (const road of world(seed).roads.filter((r) => r.kind !== 'ramp')) {
    const tightest = road.kind === 'loop' ? RULES.loopRadius.min : RULES.loopRadius.secondaryMin
    let most = 0
    let jump = 0
    for (let i = 0; i < road.count; i++) {
      most = Math.max(most, Math.abs(road.curvature[i]))
      const next = road.closed ? (i + 1) % road.count : Math.min(road.count - 1, i + 1)
      jump = Math.max(jump, Math.abs(road.curvature[next] - road.curvature[i]))
    }
    expect(1 / most).toBeGreaterThan(tightest)
    // From straight to the tightest bend takes at least 60 m of road.
    expect(jump).toBeLessThan(1 / tightest / 15)
  }
})

it.each(SEEDS)('seed %i: grades and crests stay within what the car can take at speed', (seed) => {
  // The highways' rules; slip roads have their own, in the interchange spec.
  for (const road of world(seed).roads.filter((r) => r.kind !== 'ramp')) {
    for (let i = 0; i < road.count; i++) {
      const next = road.closed ? (i + 1) % road.count : Math.min(road.count - 1, i + 1)
      const prev = road.closed ? (i - 1 + road.count) % road.count : Math.max(0, i - 1)
      expect(Math.abs(road.y[next] - road.y[i]) / road.spacing).toBeLessThanOrEqual(RULES.grade)
      const bend = Math.abs(road.y[next] - 2 * road.y[i] + road.y[prev]) / (road.spacing * road.spacing)
      if (next !== i && prev !== i) expect(bend).toBeLessThanOrEqual(1 / RULES.verticalRadius)
    }
  }
})

it.each(SEEDS)('seed %i: banking follows the bend and never exceeds the cap', (seed) => {
  const loop = world(seed).roads[0]
  for (let i = 0; i < loop.count; i += 7) {
    expect(loop.bank[i]).toBeCloseTo(bankFor(loop.curvature[i]), 6)
    expect(Math.abs(loop.bank[i])).toBeLessThanOrEqual(RULES.maxBank + 1e-6)
    if (loop.curvature[i] !== 0) expect(Math.sign(loop.bank[i])).toBe(Math.sign(loop.curvature[i]))
  }
})

it.each(SEEDS)('seed %i: wherever two roads cross, one clears the other', (seed) => {
  const w = world(seed)
  // Three highways across a loop meet often: each crosses the loop on its way in and on its way out, and they cross one another.
  expect(w.crossings.length).toBeGreaterThanOrEqual(6)
  let flat = 0
  for (const c of w.crossings) {
    const over = w.roads[c.over]
    const under = w.roads[c.under]
    // And squarely: the angle between the two where they meet.
    const along = (road: typeof over, i: number): [number, number] => {
      const a = Math.max(0, i - 4)
      const b = Math.min(road.count - 1, i + 4)
      const len = Math.hypot(road.x[b] - road.x[a], road.z[b] - road.z[a]) || 1
      return [(road.x[b] - road.x[a]) / len, (road.z[b] - road.z[a]) / len]
    }
    const [ax, az] = along(over, c.overStation)
    const [bx, bz] = along(under, c.underStation)
    if (Math.acos(Math.min(1, Math.abs(ax * bx + az * bz))) < SQUARE_ENOUGH - 0.05) flat++
    expect(over.y[c.overStation] - under.y[c.underStation]).toBeGreaterThanOrEqual(RULES.clearance)
    expect(Math.hypot(over.x[c.overStation] - under.x[c.underStation], over.z[c.overStation] - under.z[c.underStation])).toBeLessThan(40)
  }
  // A flat crossing is allowed where no better way could be found, but it is the exception.
  expect(flat).toBeLessThanOrEqual(1)
})

it.each(SEEDS)('seed %i: the loop runs through both city and waste, and sites keep out of both city and roads', (seed) => {
  const w = world(seed)
  const loop = w.roads[0]
  let urban = 0
  let raised = 0
  for (let i = 0; i < loop.count; i++) {
    if (loop.city[i] > 0.5) urban++
    if (loop.carriage[i] === 3) raised++
  }
  expect(urban / loop.count).toBeGreaterThan(0.3)
  expect(urban / loop.count).toBeLessThan(0.7)
  expect(raised).toBeGreaterThan(0)
  expect(w.sites.length).toBeGreaterThan(40)
  for (const site of w.sites) {
    for (const road of w.roads) {
      for (let i = 0; i < road.count; i += 10) expect(Math.hypot(site.x - road.x[i], site.z - road.z[i])).toBeGreaterThan(site.radius + road.width / 2)
    }
  }
})

it('gives the same world for the same seed and a different one for another', () => {
  const a = generateWorld(5)
  const b = generateWorld(5)
  const c = generateWorld(6)
  expect(Array.from(a.roads[0].x.slice(0, 50))).toEqual(Array.from(b.roads[0].x.slice(0, 50)))
  expect(Array.from(a.terrain.height.slice(5000, 5050))).toEqual(Array.from(b.terrain.height.slice(5000, 5050)))
  expect(a.sites).toEqual(b.sites)
  expect(Array.from(a.roads[0].x.slice(0, 50))).not.toEqual(Array.from(c.roads[0].x.slice(0, 50)))
})

it.each(SEEDS)('seed %i: every district of the city has a highway carried through it in the air', (seed) => {
  const w = world(seed)
  // The districts are the lobes the city was built from, strung along the loop.
  const districts = cityAlong(seed, alignRoads(seed).loop)
  expect(districts.length).toBeGreaterThan(2)
  for (const district of districts) {
    // The longest unbroken run of viaduct, of any highway, inside it.
    let longest = 0
    for (const road of w.roads) {
      if (road.kind === 'ramp') continue
      let run = 0
      for (let i = 0; i < road.count; i++) {
        const inside = Math.hypot(road.x[i] - district.x, road.z[i] - district.z) < district.radius
        run = inside && road.carriage[i] === 3 ? run + 1 : 0
        longest = Math.max(longest, run * road.spacing)
      }
    }
    expect(longest).toBeGreaterThanOrEqual(DISTRICT_VIADUCT)
  }
})

