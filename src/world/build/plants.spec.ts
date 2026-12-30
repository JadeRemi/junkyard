import { expect, it } from 'vitest'
import type { MeshArrays } from './boxes'
import { cactus, cactusStump, creosote, juniper, juniperStump, yucca } from './plants'

const measure = (m: MeshArrays): { triangles: number; top: number; low: number; wide: number; leaves: number; wood: number; sway: number } => {
  let top = -Infinity
  let low = Infinity
  let wide = 0
  let leaves = 0
  let wood = 0
  let sway = 0
  for (let i = 0; i < m.positions.length; i += 3) {
    expect(Number.isFinite(m.positions[i] + m.positions[i + 1] + m.positions[i + 2])).toBe(true)
    expect(Math.hypot(m.normals[i], m.normals[i + 1], m.normals[i + 2])).toBeGreaterThan(0.9)
    for (let c = 0; c < 3; c++) {
      expect(m.colors![i + c]).toBeGreaterThanOrEqual(0)
      expect(m.colors![i + c]).toBeLessThanOrEqual(1)
    }
    top = Math.max(top, m.positions[i + 1])
    low = Math.min(low, m.positions[i + 1])
    wide = Math.max(wide, Math.hypot(m.positions[i], m.positions[i + 2]))
    if (m.colors![i + 1] > 0.01) leaves++
    else wood++
    sway = Math.max(sway, m.colors![i + 2])
  }
  return { triangles: m.indices.length / 3, top, low, wide, leaves, wood, sway }
}

it('makes each plant of the wastes about a unit tall, standing in the ground, with a far-off version of a fraction of the faces', () => {
  const kinds = { juniper, yucca, cactus, creosote }
  const most = { juniper: 6200, yucca: 420, cactus: 2400, creosote: 2600 }
  const mostFar = { juniper: 420, yucca: 40, cactus: 260, creosote: 90 }
  for (const [name, make] of Object.entries(kinds) as Array<[keyof typeof kinds, typeof juniper]>) {
    const fine = measure(make(7))
    const far = measure(make(7, true))
    expect(fine.triangles, name).toBeGreaterThan(120)
    expect(fine.triangles, name).toBeLessThan(most[name])
    expect(far.triangles, name).toBeLessThan(mostFar[name])
    expect(far.triangles, name).toBeLessThan(fine.triangles / 3)
    // Rooted a little below the ground, never floating on it.
    expect(fine.low, name).toBeLessThanOrEqual(0.001)
    expect(fine.low, name).toBeGreaterThan(-0.12)
    expect(far.low, name).toBeLessThanOrEqual(0.03)
    expect(fine.top, name).toBeGreaterThan(0.45)
    expect(fine.top, name).toBeLessThan(1.7)
    // From far off it stands as tall and as wide as it does close to.
    expect(Math.abs(far.top - fine.top), name).toBeLessThan(0.4)
    expect(Math.abs(far.wide - fine.wide), name).toBeLessThan(0.3)
    expect(fine.leaves, name).toBeGreaterThan(0)
    expect(make(7).positions).toEqual(make(7).positions)
    expect(make(8).positions).not.toEqual(make(7).positions)
  }
})

it('gives a juniper wood and foliage, and leaves a cactus unmoved by the wind', () => {
  const tree = measure(juniper(149))
  expect(tree.wood).toBeGreaterThan(200)
  expect(tree.leaves).toBeGreaterThan(tree.wood)
  expect(tree.sway).toBeGreaterThan(0.6)
  expect(measure(cactus(177)).sway).toBe(0)
  expect(measure(cactus(177)).wood).toBe(0)
})

it('leaves a stump of a felled cactus or tree: short, rooted, its break paler than its skin', () => {
  for (const stump of [cactusStump(177), juniperStump(149)]) {
    const m = measure(stump)
    expect(m.top).toBeGreaterThan(0.1)
    expect(m.top).toBeLessThan(0.3)
    expect(m.low).toBeLessThan(0)
    expect(m.wide).toBeLessThan(0.16)
    expect(m.triangles).toBeLessThan(140)
    expect(m.sway).toBe(0)
  }
  // The flesh in the break of a cactus: leaf-coloured points far lighter in tint than its skin.
  const cut = cactusStump(177)
  let flesh = 0
  for (let i = 0; i < cut.colors!.length; i += 3) if (cut.colors![i + 1] > 0.01 && cut.colors![i + 1] < 0.3) flesh++
  expect(flesh).toBeGreaterThan(20)
})
