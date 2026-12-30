import { beforeAll, expect, it } from 'vitest'
import { buildSpans } from '../build/span'
import { groundAt } from './scatter'
import { SPAN, spanHeight } from './spans'
import type { WorldData } from './types'
import { WATER, waterAt } from './water'
import { generateWorld } from './world'

const worlds: WorldData[] = []

beforeAll(() => {
  for (const seed of [2026, 3, 42]) worlds.push(generateWorld(seed))
})

it('takes old roads over water on bridges and causeways, and leaves a ruin by a ford', () => {
  const kinds = { arch: 0, causeway: 0, ruin: 0 }
  for (const world of worlds) {
    const t = world.terrain
    const wet = (x: number, z: number): boolean => waterAt(t, x, z) > WATER.dry && waterAt(t, x, z) > groundAt(t, x, z) + 0.05
    for (const span of world.spans) {
      kinds[span.kind]++
      const long = Math.hypot(span.bx - span.ax, span.bz - span.az)
      expect(long).toBeGreaterThan(30)
      expect(long).toBeLessThanOrEqual(SPAN.longest + 2 * SPAN.aside)
      // Both ends on dry ground, at the ground's own height; water between them.
      expect(wet(span.ax, span.az)).toBe(false)
      expect(wet(span.bx, span.bz)).toBe(false)
      expect(span.ay).toBeCloseTo(groundAt(t, span.ax, span.az), 3)
      expect(span.by).toBeCloseTo(groundAt(t, span.bx, span.bz), 3)
      expect(wet((span.ax + span.bx) / 2, (span.az + span.bz) / 2)).toBe(true)
      // The road over it starts and ends at the banks' height and is never under water between; it is gentle to drive.
      expect(spanHeight(span, 0)).toBeCloseTo(span.ay, 5)
      expect(spanHeight(span, 1)).toBeCloseTo(span.by, 5)
      for (let k = 1; k < 40; k++) {
        expect(spanHeight(span, k / 40)).toBeGreaterThan(span.level + 0.25)
        expect(Math.abs(spanHeight(span, k / 40) - spanHeight(span, (k - 1) / 40)) / (long / 40)).toBeLessThan(0.16)
      }
      if (span.kind === 'ruin') continue
      // No old road still runs through the water there: it stops at each bank, where the crossing begins.
      let nearA = Infinity
      let nearB = Infinity
      for (const track of world.tracks) {
        for (const i of [0, track.count - 1]) {
          nearA = Math.min(nearA, Math.hypot(track.x[i] - span.ax, track.z[i] - span.az))
          nearB = Math.min(nearB, Math.hypot(track.x[i] - span.bx, track.z[i] - span.bz))
        }
        for (let i = 0; i < track.count; i += 2) {
          const along = ((track.x[i] - span.ax) * (span.bx - span.ax) + (track.z[i] - span.az) * (span.bz - span.az)) / (long * long)
          if (along > 0.15 && along < 0.85) expect(Math.hypot(track.x[i] - (span.ax + (span.bx - span.ax) * along), track.z[i] - (span.az + (span.bz - span.az) * along))).toBeGreaterThan(8)
        }
      }
      expect(nearA).toBeLessThan(0.01)
      expect(nearB).toBeLessThan(0.01)
    }
  }
  expect(kinds.arch).toBeGreaterThan(0)
  expect(kinds.causeway).toBeGreaterThan(0)
  expect(kinds.ruin).toBeGreaterThan(0)
})

it('builds each with its feet in the bed and its ends in the banks, and a sheet to drive on', () => {
  const world = worlds[0]
  const built = buildSpans(world)
  expect(built.surfaces.length).toBeGreaterThanOrEqual(world.spans.length)
  const t = world.terrain
  for (const span of world.spans) {
    const long = Math.hypot(span.bx - span.ax, span.bz - span.az)
    const ux = (span.bx - span.ax) / long
    const uz = (span.bz - span.az) / long
    // Something solid stands in the water under it, reaching down past the bed.
    const feet = built.solids.filter((b) => {
      const along = (b.x - span.ax) * ux + (b.z - span.az) * uz
      const across = Math.abs(-(b.x - span.ax) * uz + (b.z - span.az) * ux)
      return along > 4 && along < long - 4 && across < 2 && b.y - b.sy / 2 < groundAt(t, b.x, b.z) - 0.5
    })
    expect(feet.length, `${span.kind} at ${span.ax.toFixed(0)}, ${(-span.az).toFixed(0)}`).toBeGreaterThan(0)
  }
  // A sheet's ends that are on a bank are in the ground, not above it: no step up onto a bridge.
  for (const s of built.surfaces) {
    for (const k of [0, s.positions.length - 6]) {
      const x = (s.positions[k] + s.positions[k + 3]) / 2
      const z = (s.positions[k + 2] + s.positions[k + 5]) / 2
      const onBank = !(waterAt(t, x, z) > groundAt(t, x, z) + 0.05)
      if (onBank && Math.abs(s.positions[k + 1] - groundAt(t, x, z)) < 1.5) expect(s.positions[k + 1]).toBeLessThanOrEqual(groundAt(t, x, z) + 0.05)
    }
  }
  const drawn = built.chunks.reduce((n, c) => n + Object.values(c.parts).reduce((m, p) => m + p.arrays().indices.length / 3, 0), 0)
  expect(drawn).toBeGreaterThan(world.spans.length * 300)
})
