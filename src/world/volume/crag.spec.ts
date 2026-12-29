import { beforeAll, expect, it } from 'vitest'
import { clearGrid, groundAt, isClear } from '../gen/scatter'
import { sampleGrid } from '../gen/terrain'
import type { WorldData } from '../gen/types'
import { generateWorld } from '../gen/world'
import { CRAG, cragSource, STACKS, type CragMesh, type CragSource } from './crag'

let world: WorldData
let source: CragSource
const span = CRAG.cells * CRAG.cell
/** Pieces of the map that hold rock, and the meshes of the first few. */
const held: Array<[number, number]> = []
const made: Array<{ cx: number; cz: number; mesh: CragMesh }> = []

beforeAll(() => {
  world = generateWorld(2026)
  source = cragSource(world.seed, world.terrain)
  const reach = Math.floor(world.size / 2 / span) - 1
  for (let cz = -reach; cz < reach; cz++) for (let cx = -reach; cx < reach; cx++) if (source.has(cx, cz)) held.push([cx, cz])
  // Two that touch, and a few more from across the map.
  const pair = held.find(([cx, cz]) => held.some(([ox, oz]) => ox === cx + 1 && oz === cz))!
  const wanted: Array<[number, number]> = [pair, [pair[0] + 1, pair[1]], ...held.filter((_, i) => i % Math.ceil(held.length / 6) === 0)]
  for (const [cx, cz] of wanted) {
    const mesh = source.piece(cx, cz)
    if (mesh) made.push({ cx, cz, mesh })
  }
})

it('makes rock of the steep faces only, away from everything built, and lowers the ground under it', () => {
  const t = world.terrain
  const n = t.resolution
  const clear = clearGrid(world)
  let faces = 0
  for (let k = 0; k < n * n; k++) {
    expect(t.crag![k]).toBeGreaterThanOrEqual(0)
    if (t.gate![k] === 0) expect(t.crag![k]).toBe(0)
    else faces++
    if (t.crag![k] > 0) {
      const x = ((k % n) / (n - 1) - 0.5) * t.size
      const z = (Math.floor(k / n) / (n - 1) - 0.5) * t.size
      expect(isClear(clear, t.size, x, z)).toBe(false)
    }
  }
  // Some of the land, never most of it.
  expect(faces).toBeGreaterThan(500)
  expect(faces).toBeLessThan(n * n * 0.2)
  expect(held.length).toBeGreaterThan(20)
})

it('is the plain ground away from a face, to the millimetre', () => {
  const t = world.terrain
  const n = t.resolution
  let checked = 0
  for (let k = n * 40 + 40; k < n * (n - 40) && checked < 200; k += 7919) {
    if (t.gate![k] !== 0 || t.gate![k + 1] !== 0 || t.gate![k + n] !== 0 || t.gate![k + n + 1] !== 0) continue
    const x = ((k % n) / (n - 1) - 0.5) * t.size + 3
    const z = (Math.floor(k / n) / (n - 1) - 0.5) * t.size + 3
    // Zero where the ground is: a metre up is a metre of air, a metre down a metre of rock.
    const surface = source.density(x, 0, z)
    expect(source.density(x, surface + 1, z)).toBeCloseTo(-1, 3)
    expect(source.density(x, surface - 1, z)).toBeCloseTo(1, 3)
    checked++
  }
  expect(checked).toBeGreaterThan(100)
})

it('stands over itself: on a face there are places with air under rock', () => {
  const t = world.terrain
  const n = t.resolution
  let columns = 0
  let over = 0
  for (let k = 0; k < n * n && columns < 1500; k += 13) {
    if (t.gate![k] < 0.6) continue
    columns++
    const x = ((k % n) / (n - 1) - 0.5) * t.size
    const z = (Math.floor(k / n) / (n - 1) - 0.5) * t.size
    const top = t.height[k] + t.crag![k]
    // Going up through the band: rock, then air — and then rock again means an overhang, a ledge or a hollow.
    let changes = 0
    let wasRock = true
    for (let y = top - CRAG.outer; y <= top + CRAG.outer; y += 1) {
      const rock = source.density(x, y, z) > 0
      if (rock !== wasRock) changes++
      wasRock = rock
    }
    expect(wasRock).toBe(false)
    if (changes >= 3) over++
  }
  expect(columns).toBeGreaterThan(300)
  expect(over).toBeGreaterThan(columns * 0.08)
})

it('makes each piece a sound mesh with undersides, on top of the lowered ground', () => {
  expect(made.length).toBeGreaterThan(3)
  let undersides = 0
  let tops = 0
  let buried = 0
  for (const { cx, cz, mesh } of made) {
    const { positions, normals, indices } = mesh
    expect(indices.length % 3).toBe(0)
    expect(indices.length).toBeGreaterThan(0)
    expect(positions.length).toBe(normals.length)
    for (const i of indices) expect(i).toBeLessThan(positions.length / 3)
    for (let v = 0; v < positions.length; v += 3) {
      expect(Number.isFinite(positions[v] + positions[v + 1] + positions[v + 2])).toBe(true)
      expect(positions[v]).toBeGreaterThanOrEqual(cx * span - 1e-3)
      expect(positions[v]).toBeLessThanOrEqual((cx + 1) * span + 1e-3)
      expect(positions[v + 2]).toBeGreaterThanOrEqual(cz * span - 1e-3)
      expect(positions[v + 2]).toBeLessThanOrEqual((cz + 1) * span + 1e-3)
      expect(Math.hypot(normals[v], normals[v + 1], normals[v + 2])).toBeCloseTo(1, 3)
      if (normals[v + 1] < -0.35) undersides++
      if (normals[v + 1] > 0.6) {
        // Counted where the rock stands at its own height: out at its edge it is sunk under the ground on purpose.
        if (sampleGrid(world.terrain, world.terrain.crag!, positions[v], positions[v + 2]) < CRAG.rise + 1) continue
        tops++
        if (groundAt(world.terrain, positions[v], positions[v + 2]) > positions[v + 1] + 0.5) buried++
      }
    }
  }
  // Rock that faces down: the roofs of overhangs and hollows. A height for every place has none.
  expect(undersides).toBeGreaterThan(200)
  // The lowered ground lies under the rock, not through it.
  expect(tops).toBeGreaterThan(300)
  expect(buried).toBeLessThan(tops * 0.04)
})

it('joins neighbouring pieces without a crack: the same points along the side they share', () => {
  const [a, b] = made
  expect(b.cx).toBe(a.cx + 1)
  const edge = (a.cx + 1) * span
  const along = (mesh: CragMesh): string[] => {
    const out: string[] = []
    for (let v = 0; v < mesh.positions.length; v += 3) if (Math.abs(mesh.positions[v] - edge) < 1e-4) out.push(`${mesh.positions[v + 1].toFixed(3)},${mesh.positions[v + 2].toFixed(3)}`)
    return out.sort()
  }
  const left = along(a.mesh)
  const right = along(b.mesh)
  expect(left.length).toBeGreaterThan(5)
  expect(right).toEqual(left)
  expect(source.piece(a.cx, a.cz)!.positions).toEqual(a.mesh.positions)
})

it('leaves stacks standing by the faces, some joined by an arch, each made as rock that reaches its height', () => {
  const stacks = source.stacks(-world.size / 2, -world.size / 2, world.size / 2, world.size / 2)
  expect(stacks.length).toBeGreaterThan(10)
  expect(stacks.some((st) => st.arch)).toBe(true)
  for (const st of stacks) {
    // By a face, never on one and never out on the plain.
    const gate = sampleGrid(world.terrain, world.terrain.gate!, st.x, st.z)
    expect(gate).toBeGreaterThanOrEqual(STACKS.by[0] - 1e-6)
    expect(gate).toBeLessThanOrEqual(STACKS.by[1] + 1e-6)
    expect(st.tall).toBeGreaterThanOrEqual(STACKS.tall[0])
    expect(st.tall).toBeLessThanOrEqual(STACKS.tall[1])
  }
  let checked = 0
  for (const st of stacks.slice(0, 6)) {
    const mesh = source.piece(Math.floor(st.x / span), Math.floor(st.z / span))
    expect(mesh).not.toBeNull()
    // Rock of its own stands where it is, most of the way to its top, and no wider than a stack is.
    let highest = -Infinity
    for (let v = 0; v < mesh!.positions.length; v += 3) {
      if (Math.hypot(mesh!.positions[v] - st.x, mesh!.positions[v + 2] - st.z) < STACKS.radius[1] * 1.5) highest = Math.max(highest, mesh!.positions[v + 1])
    }
    expect(highest).toBeGreaterThan(st.foot + st.tall * 0.8)
    expect(highest).toBeLessThan(st.foot + st.tall + 6)
    checked++
  }
  expect(checked).toBeGreaterThan(0)
})

it('makes a piece coarsely for distance: the same rock in a fraction of the triangles', () => {
  const { cx, cz, mesh } = made[0]
  const coarse = source.piece(cx, cz, true)!
  expect(coarse.indices.length).toBeLessThan(mesh.indices.length * 0.45)
  expect(coarse.indices.length).toBeGreaterThan(mesh.indices.length * 0.08)
  const box = (m: CragMesh): number[] => {
    const out = [Infinity, -Infinity, Infinity, -Infinity]
    for (let v = 0; v < m.positions.length; v += 3) {
      out[0] = Math.min(out[0], m.positions[v + 1])
      out[1] = Math.max(out[1], m.positions[v + 1])
      out[2] = Math.min(out[2], m.positions[v])
      out[3] = Math.max(out[3], m.positions[v])
    }
    return out
  }
  const a = box(mesh)
  const b = box(coarse)
  for (let k = 0; k < 4; k++) expect(Math.abs(a[k] - b[k])).toBeLessThan(CRAG.cell * 4 + 0.01)
})

