import { beforeAll, expect, it } from 'vitest'
import { SITE_TYPES, type WorldData } from '../gen/types'
import { generateWorld } from '../gen/world'
import { BoxSoup } from './boxes'
import { buildSites, PROP_SKINS } from './sites'

let world: WorldData
let built: ReturnType<typeof buildSites>

beforeAll(() => {
  world = generateWorld(2026)
  // What lies on the roads themselves has its own spec; here, only what stands in the wastes.
  built = buildSites({ ...world, obstacles: [], exits: world.exits.filter((e) => e.kind !== 'break'), roads: world.roads.map((r) => ({ ...r, fallen: undefined, gaps: undefined })) })
})

it('turns a box without changing its size', () => {
  const soup = new BoxSoup()
  soup.addTurned(10, 5, -3, 4, 2, 6, 0.7, 0.3)
  const { positions, normals, indices } = soup.arrays()
  expect(positions.length).toBe(24 * 3)
  expect(indices.length).toBe(36)
  let cx = 0
  let cy = 0
  let cz = 0
  for (let i = 0; i < positions.length; i += 3) {
    cx += positions[i]
    cy += positions[i + 1]
    cz += positions[i + 2]
    expect(Math.hypot(normals[i], normals[i + 1], normals[i + 2])).toBeCloseTo(1, 5)
    expect(Math.hypot(positions[i] - 10, positions[i + 1] - 5, positions[i + 2] + 3)).toBeCloseTo(Math.hypot(2, 1, 3), 4)
  }
  expect(cx / 24).toBeCloseTo(10, 4)
  expect(cy / 24).toBeCloseTo(5, 4)
  expect(cz / 24).toBeCloseTo(-3, 4)
})

it('builds every kind of site into sound meshes', () => {
  for (const type of SITE_TYPES) expect(world.sites.some((s) => s.type === type)).toBe(true)
  expect(built.chunks.length).toBeGreaterThan(10)
  let triangles = 0
  for (const chunk of built.chunks) {
    for (const skin of PROP_SKINS) {
      const a = chunk.parts[skin].arrays()
      triangles += a.indices.length / 3
      for (const v of a.positions) expect(Number.isFinite(v)).toBe(true)
    }
  }
  expect(triangles).toBeGreaterThan(40_000)
  expect(triangles).toBeLessThan(900_000)
})

it('stands its props on the ground, inside the map, and makes the big ones solid', () => {
  expect(built.solids.length).toBeGreaterThan(300)
  expect(built.solids.length).toBeLessThan(12_000)
  const half = world.size / 2
  for (const s of built.solids) {
    expect(Math.abs(s.x)).toBeLessThan(half)
    expect(Math.abs(s.z)).toBeLessThan(half)
    expect(Math.min(s.sx, s.sy, s.sz)).toBeGreaterThan(0)
    expect(Number.isFinite(s.y + s.yaw)).toBe(true)
  }
})

it('keeps solid things off the driven surface of every road', () => {
  for (const s of built.solids) {
    const reach = Math.hypot(s.sx, s.sz) / 2
    for (const road of world.roads) {
      for (let i = 0; i < road.count; i += 3) {
        const d = Math.hypot(s.x - road.x[i], s.z - road.z[i])
        if (d < road.width / 2 + reach) expect(s.y + s.sy / 2).toBeLessThan(road.y[i] - 0.2)
      }
    }
  }
})

it('builds the same wastes twice', () => {
  const again = buildSites({ ...world, obstacles: [], exits: world.exits.filter((e) => e.kind !== 'break'), roads: world.roads.map((r) => ({ ...r, fallen: undefined, gaps: undefined })) })
  expect(again.solids).toEqual(built.solids)
})
