import { beforeAll, expect, it } from 'vitest'
import { boulder, shrub, shrubMound, tuft } from '../build/rock'
import { clearGrid, groundAt, isClear, PLANT, SCATTER, strewer, type Clear, type Strewer } from './scatter'
import { sampleGrid } from './terrain'
import { cragSource, type CragSource } from '../volume/crag'
import type { WorldData } from './types'
import { generateWorld } from './world'

let world: WorldData
let clear: Clear
let strewn: Strewer
let crags: CragSource
/** Squares of the land sampled across the whole map, and what each holds. */
const squares: Array<{ cx: number; cz: number; rocks: Float32Array; face: number; city: number }> = []

beforeAll(() => {
  world = generateWorld(2026)
  clear = clearGrid(world)
  crags = cragSource(world.seed, world.terrain)
  strewn = strewer(world.seed, world.terrain, clear, crags)
  const span = Math.floor(world.size / 2 / SCATTER.cell) - 1
  for (let cz = -span; cz < span; cz += 3) {
    for (let cx = -span; cx < span; cx += 3) {
      const x = (cx + 0.5) * SCATTER.cell
      const z = (cz + 0.5) * SCATTER.cell
      squares.push({ cx, cz, rocks: strewn.rocks(cx, cz), face: sampleGrid(world.terrain, world.terrain.rock, x, z), city: sampleGrid(world.terrain, world.terrain.city, x, z) })
    }
  }
})

it('keeps roads, old roads, streets and sites clear, and leaves the open land free', () => {
  for (const road of world.roads) for (let i = 0; i < road.count; i += 7) expect(isClear(clear, world.size, road.x[i], road.z[i])).toBe(true)
  for (const lane of [...world.tracks, ...world.streets]) for (let i = 0; i < lane.count; i += 5) expect(isClear(clear, world.size, lane.x[i], lane.z[i])).toBe(true)
  for (const site of world.sites) expect(isClear(clear, world.size, site.x + site.radius * 0.7, site.z)).toBe(true)
  let free = 0
  for (const taken of clear.taken) if (taken === 0) free++
  expect(free / clear.taken.length).toBeGreaterThan(0.8)
  // Off the map counts as taken: nothing is put there.
  expect(isClear(clear, world.size, world.size, 0)).toBe(true)
})

it('reads the ground as it is drawn: exact at every second sample, flat across each triangle between', () => {
  const t = world.terrain
  const cell = t.size / (t.resolution - 1)
  const at = (i: number, j: number): number => t.height[j * t.resolution + i]
  const x = (i: number): number => i * cell - t.size / 2
  for (const [i, j] of [[100, 200], [512, 512], [300, 640]]) {
    expect(groundAt(t, x(i), x(j))).toBeCloseTo(at(i, j), 3)
    // The middle of the square's diagonal, and a point inside each of its two triangles.
    expect(groundAt(t, x(i + 1), x(j + 1))).toBeCloseTo((at(i + 2, j) + at(i, j + 2)) / 2, 3)
    expect(groundAt(t, x(i + 0.5), x(j + 0.5))).toBeCloseTo(at(i, j) + (at(i + 2, j) - at(i, j)) * 0.25 + (at(i, j + 2) - at(i, j)) * 0.25, 3)
    expect(groundAt(t, x(i + 1.5), x(j + 1.5))).toBeCloseTo(at(i + 2, j + 2) + (at(i, j + 2) - at(i + 2, j + 2)) * 0.25 + (at(i + 2, j) - at(i + 2, j + 2)) * 0.25, 3)
  }
})

it('strews rock the same way every time, on the ground, off everything built', () => {
  const some = squares.find((s) => s.rocks.length > SCATTER.rock * 4)!
  expect(strewer(world.seed, world.terrain, clear, crags).rocks(some.cx, some.cz)).toEqual(some.rocks)
  let count = 0
  for (const { cx, cz, rocks } of squares) {
    expect(rocks.length % SCATTER.rock).toBe(0)
    for (let k = 0; k < rocks.length; k += SCATTER.rock) {
      count++
      const [x, y, z, size, , lean, shape] = rocks.subarray(k, k + SCATTER.rock)
      expect(isClear(clear, world.size, x, z)).toBe(false)
      expect(sampleGrid(world.terrain, world.terrain.city, x, z)).toBeLessThan(0.25)
      expect(size).toBeGreaterThan(0.02)
      expect(size).toBeLessThanOrEqual(SCATTER.largest)
      expect(Math.abs(lean)).toBeLessThanOrEqual(0.25)
      expect([0, 1, 2]).toContain(shape)
      // Its middle is at or under the surface, never by more than most of itself.
      // On the rock's own top where rock stands, on the ground elsewhere.
      const ground = crags.top(x, z) ?? groundAt(world.terrain, x, z)
      // To a couple of centimetres: the place is kept in fewer digits than it was worked out in.
      expect(y).toBeLessThanOrEqual(ground + 0.02)
      expect(y).toBeGreaterThanOrEqual(ground - size * 0.6 - 0.02)
      // A large one's fragments may lie in the next square; nothing lies further off than that.
      expect(Math.abs(x - (cx + 0.5) * SCATTER.cell)).toBeLessThan(SCATTER.cell / 2 + SCATTER.largest * 3)
      expect(Math.abs(z - (cz + 0.5) * SCATTER.cell)).toBeLessThan(SCATTER.cell / 2 + SCATTER.largest * 3)
    }
  }
  expect(count).toBeGreaterThan(2000)
})

it('lays rock thick under the faces and thin on the open ground, many small for every large', () => {
  const per = (pick: (s: (typeof squares)[number]) => boolean): number => {
    const chosen = squares.filter(pick)
    expect(chosen.length).toBeGreaterThan(3)
    return chosen.reduce((n, s) => n + s.rocks.length / SCATTER.rock, 0) / chosen.length
  }
  const scree = per((s) => s.face > 0.3 && s.face < 0.8)
  const open = per((s) => s.face < 0.02 && s.city < 0.05)
  const built = per((s) => s.city > 0.5)
  expect(scree).toBeGreaterThan(open * 3)
  expect(scree).toBeGreaterThan(40)
  expect(open).toBeGreaterThan(0.3)
  expect(built).toBe(0)
  const sizes: number[] = []
  for (const s of squares) for (let k = 0; k < s.rocks.length; k += SCATTER.rock) sizes.push(s.rocks[k + 3])
  sizes.sort((a, b) => a - b)
  expect(sizes[Math.floor(sizes.length / 2)]).toBeLessThan(0.6)
  expect(sizes.filter((s) => s >= SCATTER.solid).length).toBeGreaterThan(sizes.length * 0.15)
  expect(sizes.filter((s) => s >= 1.5).length).toBeGreaterThan(20)
  expect(sizes.filter((s) => s >= 1.5).length).toBeLessThan(sizes.length * 0.12)
})

it('grows scrub and grass in stands on open soil, never on rock, a road or in the city', () => {
  const kinds = [0, 0, 0]
  let shrubs = 0
  let tufts = 0
  let bare = 0
  let stones = 0
  let fallen = 0
  const sampled = squares.filter((_, i) => i % 2 === 0)
  for (const { cx, cz } of sampled) {
    const grown = strewn.growth(cx, cz)
    if (grown.shrubs.length === 0) bare++
    for (let k = 0; k < grown.shrubs.length; k += SCATTER.shrub) {
      shrubs++
      const [x, y, z, size, , kind] = grown.shrubs.subarray(k, k + SCATTER.shrub)
      kinds[kind]++
      expect(isClear(clear, world.size, x, z)).toBe(false)
      expect(sampleGrid(world.terrain, world.terrain.rock, x, z)).toBeLessThanOrEqual(0.16)
      expect(sampleGrid(world.terrain, world.terrain.city, x, z)).toBeLessThanOrEqual(0.3)
      expect(Math.abs(y - groundAt(world.terrain, x, z))).toBeLessThan(0.05)
      expect(sampleGrid(world.terrain, world.terrain.gate!, x, z)).toBeLessThanOrEqual(0.01)
      expect(size).toBeGreaterThan(0.8)
      expect(size).toBeLessThan(2.9)
    }
    for (let k = 0; k < grown.gravel.length; k += SCATTER.gravel) {
      stones++
      expect(isClear(clear, world.size, grown.gravel[k], grown.gravel[k + 2])).toBe(false)
      expect(grown.gravel[k + 3]).toBeLessThan(0.45)
      if (sampleGrid(world.terrain, world.terrain.rock, grown.gravel[k], grown.gravel[k + 2]) > 0.18) fallen++
    }
    for (let k = 0; k < grown.tufts.length; k += SCATTER.tuft) {
      tufts++
      expect(isClear(clear, world.size, grown.tufts[k], grown.tufts[k + 2])).toBe(false)
    }
  }
  expect(strewn.growth(sampled[5].cx, sampled[5].cz)).toEqual(strewn.growth(sampled[5].cx, sampled[5].cz))
  expect(shrubs).toBeGreaterThan(sampled.length * 2)
  expect(tufts).toBeGreaterThan(shrubs * 2)
  // Small stones lie everywhere a little, and most of them where rock has come down.
  expect(stones).toBeGreaterThan(sampled.length * 8)
  expect(fallen).toBeGreaterThan(stones * 0.3)
  // Stands with bare ground between: some squares hold none at all.
  expect(bare).toBeGreaterThan(sampled.length * 0.1)
  for (const n of kinds) expect(n).toBeGreaterThan(shrubs * 0.08)
})

it('makes a boulder with flat broken faces and a flat underside, the same rock at any fineness', () => {
  const faces = [20, 80, 320, 1280]
  const made = [1, 2, 3].map((detail) => boulder(23, detail, 2))
  made.forEach((rock, k) => {
    const { positions, normals, uvs, colors, indices } = rock.arrays
    const triangles = indices.length / 3
    expect(triangles).toBeLessThanOrEqual(faces[k + 1])
    // Only its underside is left out.
    expect(triangles).toBeGreaterThan(faces[k + 1] * 0.6)
    expect(colors!.length).toBe(positions.length)
    for (let i = 0; i < positions.length; i += 3) {
      expect(positions[i + 1]).toBeGreaterThanOrEqual(-rock.base - 1e-6)
      expect(Math.hypot(positions[i], positions[i + 1], positions[i + 2])).toBeLessThan(1.6)
      expect(Math.hypot(normals[i], normals[i + 1], normals[i + 2])).toBeCloseTo(1, 4)
      expect(colors![i]).toBeGreaterThanOrEqual(0)
      expect(colors![i]).toBeLessThanOrEqual(1)
    }
    // UVs are metres: no face is stretched to more than its own size in the material.
    for (let i = 0; i < uvs.length; i += 2) expect(Math.hypot(uvs[i], uvs[i + 1])).toBeLessThan(1.6 * 2 * Math.SQRT2)
    expect(rock.hull.length).toBe(42 * 3)
    expect(rock.reach).toBeGreaterThan(0.6)
    expect(rock.top).toBeGreaterThan(0.25)
  })
  expect(made[0].hull).toEqual(made[2].hull)
  // Every shape the game draws, at every fineness: nothing of it reaches out of itself.
  for (const seed of [11, 23, 37]) {
    for (const detail of [1, 2, 3]) {
      const { positions } = boulder(seed, detail, 1).arrays
      let far = 0
      for (let i = 0; i < positions.length; i += 3) far = Math.max(far, Math.hypot(positions[i], positions[i + 1], positions[i + 2]))
      expect(Number.isFinite(far)).toBe(true)
      expect(far).toBeLessThan(1.6)
    }
  }
  expect(Math.abs(made[0].reach - made[2].reach)).toBeLessThan(0.2)
  expect(Math.abs(made[0].top - made[2].top)).toBeLessThan(0.15)
  // Broken along planes: many of its faces lie in a few common directions.
  const { normals } = boulder(23, 3, 2).arrays
  const seen = new Map<string, number>()
  for (let i = 0; i < normals.length; i += 9) {
    const key = `${normals[i].toFixed(1)},${normals[i + 1].toFixed(1)},${normals[i + 2].toFixed(1)}`
    seen.set(key, (seen.get(key) ?? 0) + 1)
  }
  expect(Math.max(...seen.values())).toBeGreaterThan(25)
  expect(boulder(23, 2, 2).arrays.positions).toEqual(made[1].arrays.positions)
  expect(boulder(37, 2, 2).arrays.positions).not.toEqual(made[1].arrays.positions)
})

it('grows each larger plant where its kind grows, and brush on the ledges of the rock, never on a road or in the city', () => {
  const kinds = [0, 0, 0, 0, 0, 0, 0]
  let ledge = 0
  for (const { cx, cz } of squares) {
    const plants = strewn.plants(cx, cz)
    for (let k = 0; k < plants.length; k += SCATTER.shrub) {
      const [x, y, z, size, , kind] = plants.subarray(k, k + SCATTER.shrub)
      kinds[kind]++
      expect(sampleGrid(world.terrain, world.terrain.city, x, z)).toBeLessThanOrEqual(0.3)
      expect(size).toBeGreaterThan(0.75)
      expect(size).toBeLessThan(5.1)
      if (kind < PLANT.creosote) {
        // Scrub among the plants is the brush of the ledges: on the rock, at the height of its top.
        ledge++
        expect(sampleGrid(world.terrain, world.terrain.gate!, x, z)).toBeGreaterThanOrEqual(0.6)
        expect(Math.abs(y - crags.top(x, z)!)).toBeLessThan(0.1)
        continue
      }
      expect(isClear(clear, world.size, x, z)).toBe(false)
      expect(sampleGrid(world.terrain, world.terrain.gate!, x, z)).toBeLessThanOrEqual(0.01)
      expect(Math.abs(y - groundAt(world.terrain, x, z))).toBeLessThan(0.06)
      if (kind === PLANT.cactus) expect(sampleGrid(world.terrain, world.terrain.rock, x, z)).toBeLessThan(0.05)
    }
  }
  for (const kind of [PLANT.creosote, PLANT.juniper, PLANT.yucca, PLANT.cactus]) expect(kinds[kind], String(kind)).toBeGreaterThan(8)
  expect(ledge).toBeGreaterThan(8)
  // The tree is the rare one; the bush of the flats the common one.
  expect(kinds[PLANT.creosote]).toBeGreaterThan(kinds[PLANT.juniper])
  expect(strewn.plants(squares[5].cx, squares[5].cz)).toEqual(strewn.plants(squares[5].cx, squares[5].cz))
})

it('makes scrub of real stems and leaves, a dead one of stems alone, and a mound to stand for each far off', () => {
  const leaves = (colors: Float32Array): number => {
    let n = 0
    for (let i = 1; i < colors.length; i += 3) if (colors[i] > 0.01) n++
    return n
  }
  for (const kind of ['sage', 'thorn', 'dead'] as const) {
    const fine = shrub(101, kind)
    const coarse = shrubMound(101, kind)
    const triangles = fine.indices.length / 3
    expect(triangles).toBeGreaterThan(150)
    expect(triangles).toBeLessThan(3200)
    expect(coarse.indices.length / 3).toBeLessThanOrEqual(80)
    let top = 0
    let wide = 0
    for (let i = 0; i < fine.positions.length; i += 3) {
      // A stem's thickness at most below the root, which is itself set a little into the ground.
      expect(fine.positions[i + 1]).toBeGreaterThanOrEqual(-0.02)
      top = Math.max(top, fine.positions[i + 1])
      wide = Math.max(wide, Math.hypot(fine.positions[i], fine.positions[i + 2]))
      // The wind moves nothing at the root.
      if (fine.positions[i + 1] < 0.03) expect(fine.colors![i + 2]).toBeLessThan(0.1)
    }
    expect(top).toBeGreaterThan(0.3)
    expect(top).toBeLessThan(1.3)
    expect(wide).toBeLessThan(1.4)
    let moundTop = 0
    for (let i = 0; i < coarse.positions.length; i += 3) moundTop = Math.max(moundTop, coarse.positions[i + 1])
    expect(Math.abs(moundTop - top)).toBeLessThan(0.45)
    if (kind === 'dead') {
      expect(leaves(fine.colors!)).toBe(0)
      expect(leaves(coarse.colors!)).toBe(0)
    } else {
      expect(leaves(fine.colors!)).toBeGreaterThan(fine.colors!.length / 3 / 4)
      expect(leaves(coarse.colors!)).toBe(coarse.colors!.length / 3)
    }
  }
  const grass = tuft(5)
  expect(grass.indices.length / 3).toBeLessThanOrEqual(72)
  expect(grass.indices.length / 3).toBeGreaterThanOrEqual(48)
})
