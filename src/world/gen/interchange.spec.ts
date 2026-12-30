import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeAll, expect, it } from 'vitest'
import { buildRoad, openingsFor } from '../build/road'
import { beside, offset, RAMP } from './interchange'
import { crossSlope, type Road, type WorldData } from './types'
import { generateWorld } from './world'

let world: WorldData
let ramps: Array<{ road: Road; index: number }>

beforeAll(() => {
  world = generateWorld(2026)
  ramps = world.roads.map((road, index) => ({ road, index })).filter((r) => r.road.kind === 'ramp')
})

const right = (road: Road, i: number): { rx: number; rz: number } => {
  const a = Math.max(0, i - 1)
  const b = Math.min(road.count - 1, i + 1)
  const tx = road.x[b] - road.x[a]
  const tz = road.z[b] - road.z[a]
  const len = Math.hypot(tx, tz) || 1
  return { rx: -tz / len, rz: tx / len }
}

it('joins the highways with slip roads wherever one crosses over another', () => {
  expect(world.crossings.length).toBeGreaterThan(0)
  expect(ramps.length).toBeGreaterThanOrEqual(2)
  expect(ramps.length).toBeLessThanOrEqual(world.crossings.length * 4)
  // The highways themselves come first and are untouched by it.
  expect(world.roads[0].kind).toBe('loop')
})

it('records where the slip roads are', () => {
  const lines = ramps.map(({ road, index }) => {
    const k = Math.floor(road.count / 2)
    let least = Infinity
    let which = -1
    world.roads.forEach((highway, h) => {
      if (highway.kind === 'ramp') return
      for (let i = 0; i < highway.count; i++) {
        const d = Math.hypot(highway.x[i] - road.x[k], highway.z[i] - road.z[k])
        if (d < least) {
          least = d
          which = h
        }
      }
    })
    const rise = road.y[road.count - 1] - road.y[0]
    return `road ${index}: ${road.count} stations, ${(road.count * RAMP.spacing).toFixed(0)} m, climbs ${rise.toFixed(1)} m, middle at (${road.x[k].toFixed(0)}, ${road.z[k].toFixed(0)}) is ${least.toFixed(0)} m from highway ${which} (width ${world.roads[which].width})`
  })
  const crossings = world.crossings.map((c) => `crossing at (${c.x.toFixed(0)}, ${c.z.toFixed(0)}): road ${c.over} over road ${c.under}`)
  mkdirSync(resolve(import.meta.dirname, '../../../docs/figures'), { recursive: true })
  writeFileSync(resolve(import.meta.dirname, '../../../docs/figures/interchange.txt'), `${[...crossings, ...lines].join('\n')}\n`)
})

it('lays each slip road as a drivable road: gentle in grade, wide in its bends, even in its stations', () => {
  for (const { road } of ramps) {
    expect(road.count).toBeGreaterThan(40)
    let steepest = 0
    let tightest = 0
    for (let i = 1; i < road.count; i++) {
      const run = Math.hypot(road.x[i] - road.x[i - 1], road.z[i] - road.z[i - 1])
      expect(run).toBeGreaterThan(RAMP.spacing * 0.6)
      expect(run).toBeLessThan(RAMP.spacing * 1.8)
      steepest = Math.max(steepest, Math.abs(road.y[i] - road.y[i - 1]) / run)
      if (i > RAMP.lead + 2 && i < road.count - RAMP.lead - 3) tightest = Math.max(tightest, Math.abs(road.curvature[i]))
    }
    expect(steepest).toBeLessThan(RAMP.grade)
    // No bend tighter than a 35 m radius.
    expect(tightest).toBeLessThan(1 / 35)
  }
})

it('merges each end into a highway: inside its width at the tip, in its plane, the parapets between them left out on both', () => {
  const openings = openingsFor(world.roads, world.exits)
  for (const { road, index } of ramps) {
    const mine = world.exits.filter((e) => e.kind === 'ramp' && e.lane === index)
    expect(mine).toHaveLength(6)
    for (const end of [0, 1] as const) {
      const onHighway = mine.find((e) => e.end === end && e.road !== index)!
      const onRamp = mine.find((e) => e.end === end && e.road === index)!
      const highway = world.roads[onHighway.road]
      const k = end === 0 ? 2 : road.count - 3
      // The nearest highway station to this end of the slip road.
      let best = 0
      let least = Infinity
      for (let i = 0; i < highway.count; i++) {
        const d = Math.hypot(highway.x[i] - road.x[k], highway.z[i] - road.z[k])
        if (d < least) {
          least = d
          best = i
        }
      }
      // Two stations from its tip it is inside the highway's width, where the merge puts it…
      expect(Math.abs(least - offset(highway, 2 / RAMP.lead))).toBeLessThan(0.6)
      expect(least + RAMP.width / 2).toBeLessThan(highway.width / 2 + 0.6)
      // …and its tip is wholly inside: no end of it stands beside the road to be seen.
      const tip = end === 0 ? 0 : road.count - 1
      let tipOff = Infinity
      for (let i = Math.max(0, best - 6); i < Math.min(highway.count, best + 7); i++) tipOff = Math.min(tipOff, Math.hypot(highway.x[i] - road.x[tip], highway.z[i] - road.z[tip]))
      expect(tipOff + RAMP.width / 2).toBeLessThan(highway.width / 2)
      // Where it turns away it is beside the highway, deck against deck.
      const turn = end === 0 ? RAMP.lead : road.count - 1 - RAMP.lead
      let turnOff = Infinity
      for (let i = 0; i < highway.count; i++) turnOff = Math.min(turnOff, Math.hypot(highway.x[i] - road.x[turn], highway.z[i] - road.z[turn]))
      expect(Math.abs(turnOff - beside(highway))).toBeLessThan(0.6)
      // The slip road lies on the side of the highway whose parapet is left out…
      const h = right(highway, best)
      const side = Math.sign((road.x[k] - highway.x[best]) * h.rx + (road.z[k] - highway.z[best]) * h.rz)
      expect(side).toBe(onHighway.side)
      // In the highway's own plane: at the height its surface has that far across, a finger's breadth under, and tilted as it is.
      const surface = highway.y[best] + crossSlope(highway, best) * side * least
      expect(surface - road.y[k]).toBeGreaterThan(0)
      expect(surface - road.y[k]).toBeLessThan(0.12)
      expect(Math.abs(Math.abs(crossSlope(road, k)) - Math.abs(crossSlope(highway, best)))).toBeLessThan(0.01)
      expect((onHighway.side > 0 ? openings[onHighway.road].right : openings[onHighway.road].left).has(best)).toBe(true)
      // …and the highway on the side of the slip road whose parapet is left out.
      const r = right(road, k)
      const back = Math.sign((highway.x[best] - road.x[k]) * r.rx + (highway.z[best] - road.z[k]) * r.rz)
      expect(back).toBe(onRamp.side)
      expect((onRamp.side > 0 ? openings[index].right : openings[index].left).has(k)).toBe(true)
    }
  }
})

it('keeps a slip road clear of both highways between its ends', () => {
  for (const { road } of ramps) {
    for (let k = RAMP.lead + 6; k < road.count - RAMP.lead - 6; k += 2) {
      for (const highway of world.roads) {
        if (highway.kind === 'ramp') continue
        for (let i = 0; i < highway.count; i += 2) {
          const d = Math.hypot(highway.x[i] - road.x[k], highway.z[i] - road.z[k])
          if (d < highway.width / 2 + RAMP.width / 2 + 0.5) throw new Error(`slip road ${d.toFixed(1)} m from a highway's centre line mid-way`)
        }
      }
    }
  }
})

it('builds a slip road and a bridge with everything a bridge has', () => {
  const { road, index } = ramps[0]
  const built = buildRoad(road, world.terrain, openingsFor(world.roads, world.exits)[index])
  expect(built.surface.indices.length).toBe((road.count - 1) * 6)
  expect(built.collision.indices.length).toBeGreaterThan(0)
  // A highway with a viaduct in it: piers, caps, footings, joints, rails and abutments all come as boxes.
  const high = world.roads.find((r) => r.kind !== 'ramp' && Array.from(r.carriage).includes(3))
  if (!high) return
  const stations = Array.from(high.carriage).filter((c) => c === 3).length
  const boxes = buildRoad(high, world.terrain).piers.arrays().indices.length / 36
  // Two rails a station at the least, before anything else is counted.
  expect(boxes).toBeGreaterThan(stations * 2)
})
