import { stream } from '../../core/rng'
import { groundAt, isClear, type Clear } from './scatter'
import { sampleGrid, valueNoise } from './terrain'
import type { Terrain } from './types'
import { WATER, waterAt } from './water'

/** Fences on the high ground, in numbers. */
export const FENCE = {
  /** A section: post to post, metres; how high the mesh stands; numbers kept for each section. */
  section: 3,
  tall: 1.9,
  stride: 8,
  /** How many runs are tried for, and how few and how many sections one has. */
  runs: 70,
  sections: [14, 130] as [number, number],
  /** The steepest ground a fence is carried over, rise over run. */
  steepest: 0.22,
  /** Share of the land's open height above which ground counts as high: fences are for the tablelands. */
  high: 0.6,
  /** Share of sections whose mesh is gone altogether, at the most weathered. */
  gone: 0.3,
}

/**
 * Every section of fence, `FENCE.stride` numbers each: where its first post stands (x, y, z), where its second
 * stands (x, y, z), how weathered it is (0 as put up .. 1 rusted through), and how it stands — 0 upright, between
 * −1 and 1 leaning that far over to one side or the other, 2 its mesh gone and only the posts left.
 */
export type Fences = Float32Array

interface Land {
  seed: number
  size: number
  terrain: Terrain
}

/**
 * Long fences on the tablelands: woven wire on posts, run in sections for a hundred metres or several, mostly
 * straight, bending a little with the ground and now and then turning a square corner, as something does that was
 * put up to keep a piece of land. Each run is as weathered as its years made it — the same along its length, with
 * the worst of it leaning or gone. None crosses a road, a site, water, rock or the city.
 */
export function placeFences(land: Land, taken: Clear): Fences {
  const rng = stream(land.seed, 'fences')
  const t = land.terrain
  const half = land.size / 2 - 200
  const wander = valueNoise((land.seed ^ 0x3f84d5b5) >>> 0)
  // What counts as high: above most of the open ground there is.
  const open: number[] = []
  for (let k = 0; k < 4000; k++) {
    const x = (rng() - 0.5) * 2 * half
    const z = (rng() - 0.5) * 2 * half
    if (sampleGrid(t, t.city, x, z) < 0.02) open.push(groundAt(t, x, z))
  }
  open.sort((a, b) => a - b)
  const high = open[Math.floor(open.length * FENCE.high)] ?? 0
  const ok = (x: number, z: number): boolean =>
    Math.abs(x) < half && Math.abs(z) < half && !isClear(taken, land.size, x, z) && sampleGrid(t, t.city, x, z) < 0.02 && sampleGrid(t, t.rock, x, z) < 0.06 && (t.gate ? sampleGrid(t, t.gate, x, z) < 0.01 : true) && waterAt(t, x, z) <= WATER.dry
  const out: number[] = []
  const starts: Array<[number, number]> = []
  for (let tries = 0, made = 0; tries < FENCE.runs * 30 && made < FENCE.runs; tries++) {
    let x = (rng() - 0.5) * 2 * half
    let z = (rng() - 0.5) * 2 * half
    let heading = rng() * Math.PI * 2
    const wanted = FENCE.sections[0] + Math.floor(rng() * rng() * (FENCE.sections[1] - FENCE.sections[0]))
    const wear = rng()
    const phase = rng() * 100
    if (!ok(x, z) || groundAt(t, x, z) < high || starts.some(([sx, sz]) => Math.hypot(sx - x, sz - z) < 140)) continue
    const run: number[] = []
    let y = groundAt(t, x, z)
    for (let k = 0; k < wanted; k++) {
      // It follows the lie of the land a little, and once in a long while turns a corner.
      heading += (wander(k * 0.07 + phase, phase * 0.37) - 0.5) * 0.07
      if (rng() < 0.012) heading += (rng() < 0.5 ? 1 : -1) * Math.PI * 0.5
      const nx = x + Math.cos(heading) * FENCE.section
      const nz = z + Math.sin(heading) * FENCE.section
      const ny = groundAt(t, nx, nz)
      const draw = rng()
      const lean = rng()
      if (!ok(nx, nz) || !ok((x + nx) / 2, (z + nz) / 2) || Math.abs(ny - y) / FENCE.section > FENCE.steepest || ny < high - 6) break
      // The older, the more of it leans and the more of it is gone.
      const stands = draw < wear * FENCE.gone ? 2 : draw < wear * 0.65 ? (lean - 0.5) * 2 * (0.25 + wear * 0.6) : 0
      run.push(x, y, z, nx, ny, nz, wear, stands)
      x = nx
      y = ny
      z = nz
    }
    if (run.length / FENCE.stride < FENCE.sections[0]) continue
    starts.push([run[0], run[2]])
    out.push(...run)
    made++
  }
  return new Float32Array(out)
}
