import { stream } from '../../core/rng'
import { fractal, valueNoise } from './terrain'
import type { Terrain } from './types'

export const LAND = {
  /** Nothing is raised this near a highway, metres; by the second distance the land is at its full height. */
  clear: [240, 720] as [number, number],
  /** Height of the tablelands, least and most, metres. */
  mesa: [70, 150] as [number, number],
  /** A tilted bed climbs this much over this run before it breaks off in a scarp, metres. */
  cuestaRise: 58,
  cuestaRun: 1500,
  /** Beds of rock are this thick; the hard part of each is this share of it. */
  bed: 14,
  hardShare: 0.45,
  /** The steepest each kind of ground stands, as rise over run: hard rock, soft rock, and what has fallen from them. */
  hard: 2.7,
  soft: 0.7,
  talus: 0.62,
  passes: 80,
  /** Fallen rock deeper than this, metres, is scree; less is a dusting on the rock it lies on. */
  deep: 3,
  /** How many falls of rain run off the land while it is made. */
  rains: 90000,
  /** How deep the wind has scoured the open ground between its ridges, metres. */
  scour: 1.7,
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/**
 * Raises the waste into country with a structure. The land is taken to be bedded rock, hard beds and
 * soft ones in turn, lying at a slight tilt. Two things are built from that. Tablelands: blocks of
 * it left standing, their edges eaten into bays and headlands. And cuestas: belts where the tilted
 * beds come to the surface one after another, each a long even slope up the back of a hard bed that
 * ends in a scarp where the bed breaks off — a hill with a gentle side and a steep one, as the
 * tilt decides. Then it is worn: each kind of ground falls away until it stands no steeper than it
 * can, hard rock in near-vertical faces, soft rock and fallen rock at the slope of a scree. What
 * falls lies below as aprons under the faces. The highways and the city keep their ground: nothing
 * rises near them.
 * Returns, for every sample, what the ground there is: 1 a bare rock face, about 0.5 scree, 0 open ground.
 */
export function raiseLand(seed: number, terrain: Terrain, keep: Array<Array<{ x: number; z: number }>>): Float32Array {
  const n = terrain.resolution
  const size = terrain.size
  const cell = size / (n - 1)
  const h = terrain.height
  const rock = new Float32Array(n * n)

  // How far every part of the map is from a highway, on a coarse grid.
  const coarse = 160
  const far = new Float32Array(coarse * coarse).fill(Infinity)
  const step = size / coarse
  for (const line of keep) {
    for (let p = 0; p < line.length; p += 3) {
      const gx = Math.floor((line[p].x + size / 2) / step)
      const gz = Math.floor((line[p].z + size / 2) / step)
      const reach = Math.ceil(LAND.clear[1] / step) + 1
      for (let dz = -reach; dz <= reach; dz++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const cx = gx + dx
          const cz = gz + dz
          if (cx < 0 || cz < 0 || cx >= coarse || cz >= coarse) continue
          const d = Math.hypot((cx + 0.5) * step - size / 2 - line[p].x, (cz + 0.5) * step - size / 2 - line[p].z)
          if (d < far[cz * coarse + cx]) far[cz * coarse + cx] = d
        }
      }
    }
  }
  const farAt = (x: number, z: number): number => {
    const fx = Math.min(coarse - 1.001, Math.max(0, (x + size / 2) / step - 0.5))
    const fz = Math.min(coarse - 1.001, Math.max(0, (z + size / 2) / step - 0.5))
    const i = Math.floor(fx)
    const j = Math.floor(fz)
    const u = fx - i
    const v = fz - j
    const at = (a: number, b: number): number => Math.min(2000, far[b * coarse + a])
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v
  }

  const rng = stream(seed, 'landform')
  const table = valueNoise(rng() * 2 ** 32)
  const warp = valueNoise(rng() * 2 ** 32)
  const belt = valueNoise(rng() * 2 ** 32)
  const dip = rng() * Math.PI * 2
  const dipX = Math.cos(dip)
  const dipZ = Math.sin(dip)

  const active = new Uint8Array(n * n)
  for (let j = 0; j < n; j++) {
    const z = (j / (n - 1) - 0.5) * size
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1) - 0.5) * size
      const k = j * n + i
      const calm = smooth(LAND.clear[0], LAND.clear[1], farAt(x, z)) * (1 - smooth(0.03, 0.25, terrain.city[k]))
      if (calm <= 0) continue
      // The edge of a tableland is not a smooth line: it is pushed about by a second, finer field.
      const wx = x + fractal(warp, x / 520, z / 520, 3) * 260
      const wz = z + fractal(warp, x / 520 + 31, z / 520 - 17, 3) * 260
      // A tableland ends at once, not in a ramp: its edge is a wall for the wear to work on.
      const stands = smooth(0.128, 0.142, fractal(table, wx / 2500, wz / 2500, 4))
      const tall = LAND.mesa[0] + (LAND.mesa[1] - LAND.mesa[0]) * (fractal(table, x / 6100 + 9, z / 6100 + 4, 2) * 0.5 + 0.5)
      // Cuestas: along the dip, a saw of long rises and sudden drops, in belts.
      const along = (x * dipX + z * dipZ + fractal(warp, x / 900, z / 900, 2) * 180) / LAND.cuestaRun
      const saw = along - Math.floor(along)
      const belts = smooth(0.02, 0.2, fractal(belt, x / 3400, z / 3400, 3)) * (1 - stands)
      const raise = calm * (stands * (tall + saw * 16) + belts * saw * LAND.cuestaRise)
      if (raise < 0.5) continue
      h[k] += raise
      active[k] = 1
    }
  }
  // Wear spreads a little beyond what was raised: the scree runs out onto the plain.
  const reachable = new Uint8Array(n * n)
  for (let j = 3; j < n - 3; j++) {
    for (let i = 3; i < n - 3; i++) {
      if (!active[j * n + i]) continue
      for (let dj = -3; dj <= 3; dj++) for (let di = -3; di <= 3; di++) reachable[(j + dj) * n + i + di] = 1
    }
  }

  // Which bed a point of the surface is cut in: beds are counted up from a tilted floor.
  const hardAt = (k: number, i: number, j: number): boolean => {
    const x = (i / (n - 1) - 0.5) * size
    const z = (j / (n - 1) - 0.5) * size
    const level = (h[k] - (x * dipX + z * dipZ) * 0.035) / LAND.bed
    return level - Math.floor(level) < LAND.hardShare
  }
  const loose = new Float32Array(n * n)
  const near = [1, -1, n, -n]
  const settle = (passes: number): void => {
    for (let pass = 0; pass < passes; pass++) {
      // Alternate the direction of the sweep, so material is not carried one way by the order of the work.
      const forward = pass % 2 === 0
      for (let jj = 1; jj < n - 1; jj++) {
        const j = forward ? jj : n - 1 - jj
        for (let ii = 1; ii < n - 1; ii++) {
          const i = forward ? ii : n - 1 - ii
          const k = j * n + i
          if (!reachable[k]) continue
          // Scree is scree only where it lies deep. A face that a little has slid over is still the rock it is cut in.
          const stands = loose[k] > LAND.deep ? LAND.talus : hardAt(k, i, j) ? LAND.hard : LAND.soft
          for (const o of near) {
            const m = k + o
            const over = h[k] - h[m] - stands * cell
            if (over <= 0) continue
            const moved = over * 0.25
            h[k] -= moved
            h[m] += moved
            loose[m] += moved
            loose[k] = Math.max(0, loose[k] - moved)
          }
        }
      }
    }
  }
  settle(LAND.passes)

  // Water. It hardly ever rains here, and when it does it all runs off at once: each fall of it starts somewhere on
  // the land, runs down the steepest way, picks up what it can carry — more the faster it runs, less from hard
  // rock than from soft or from what has already fallen — and drops it where it slows. Tens of thousands of them
  // cut gullies down the flanks of the tablelands, notch their rims, and spread fans at their feet.
  const water = stream(seed, 'water')
  const heightAt = (x: number, z: number): { h: number; gx: number; gz: number } => {
    const i = Math.floor(x)
    const j = Math.floor(z)
    const u = x - i
    const v = z - j
    const k = j * n + i
    const a = h[k]
    const b = h[k + 1]
    const c = h[k + n]
    const d = h[k + n + 1]
    return { h: a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v, gx: (b - a) * (1 - v) + (d - c) * v, gz: (c - a) * (1 - u) + (d - b) * u }
  }
  for (let drop = 0; drop < LAND.rains; drop++) {
    let x = 2 + water() * (n - 5)
    let z = 2 + water() * (n - 5)
    if (!reachable[Math.floor(z) * n + Math.floor(x)]) continue
    let dx = 0
    let dz = 0
    let speed = 1
    let volume = 1
    let load = 0
    for (let life = 0; life < 64; life++) {
      const i = Math.floor(x)
      const j = Math.floor(z)
      if (i < 2 || j < 2 || i > n - 4 || j > n - 4) break
      const here = heightAt(x, z)
      // It keeps a little of the way it was going, so it does not zigzag down every ripple.
      dx = dx * 0.08 - here.gx * 0.92
      dz = dz * 0.08 - here.gz * 0.92
      const len = Math.hypot(dx, dz)
      if (len < 1e-6) break
      dx /= len
      dz /= len
      const nx = x + dx
      const nz = z + dz
      const k = j * n + i
      if (!reachable[k] || !reachable[Math.floor(nz) * n + Math.floor(nx)]) break
      const fall = heightAt(nx, nz).h - here.h
      const carries = Math.max(-fall, 0.01) * speed * volume * 4.5
      const u = x - i
      const v = z - j
      const share = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v]
      const corners = [k, k + 1, k + n, k + n + 1]
      if (load > carries || fall > 0) {
        // Slowing, or run into a hollow: it drops what it cannot carry — all it needs to fill the hollow, if it is in one.
        const left = fall > 0 ? Math.min(fall, load) : (load - carries) * 0.3
        load -= left
        corners.forEach((c, q) => {
          if (!reachable[c]) return
          h[c] += left * share[q]
          loose[c] += left * share[q]
        })
      } else {
        // Room to carry more: it takes it from under itself, never more than the drop it is running down.
        const firm = loose[k] > 0.4 ? 1.3 : hardAt(k, i, j) ? 0.22 : 1
        const taken = Math.min((carries - load) * 0.3 * firm, -fall)
        corners.forEach((c, q) => {
          if (!reachable[c]) return
          h[c] -= taken * share[q]
          loose[c] = Math.max(0, loose[c] - taken * share[q])
        })
        load += taken
      }
      speed = Math.sqrt(Math.max(0, speed * speed - fall * 9))
      volume *= 0.985
      x = nx
      z = nz
    }
  }

  // What the water undercut falls: the land is let settle again, briefly, so nothing is left standing steeper than it can.
  settle(14)

  // Wind. Over the open floor of the waste it has blown one way for longer than anything else has happened: it has
  // scoured the soft ground into long low ridges lying along it, a car's height or less from crest to trough, in
  // fields — here ridged for a kilometre, there swept flat.
  const windAngle = rng() * Math.PI
  const wx = Math.cos(windAngle)
  const wz = Math.sin(windAngle)
  const ridges = valueNoise((seed ^ 0x77a1) >>> 0)
  const fields = valueNoise((seed ^ 0x3c59) >>> 0)
  for (let j = 2; j < n - 2; j++) {
    for (let i = 2; i < n - 2; i++) {
      const k = j * n + i
      if (terrain.city[k] > 0.1) continue
      const slope = Math.hypot(h[k + 1] - h[k - 1], h[k + n] - h[k - n]) / (2 * cell)
      if (slope > 0.3) continue
      const x = (i / (n - 1) - 0.5) * size
      const z = (j / (n - 1) - 0.5) * size
      const along = x * wx + z * wz
      const across = -x * wz + z * wx
      const field = smooth(0.5, 0.72, fractal(fields, x / 900, z / 900, 3) * 0.5 + 0.5)
      // A ridge is long along the wind and narrow across it; its crest wanders a little.
      const crest = 1 - Math.abs(2 * ridges(along / 620, across / 46 + ridges(along / 300, 3.3) * 0.9) - 1)
      h[k] -= LAND.scour * field * (1 - crest * crest) * (1 - smooth(0.1, 0.3, slope)) * smooth(LAND.clear[0], LAND.clear[1], farAt(x, z))
    }
  }

  for (let j = 1; j < n - 1; j++) {
    for (let i = 1; i < n - 1; i++) {
      const k = j * n + i
      if (!reachable[k]) continue
      let steepest = 0
      for (const o of near) steepest = Math.max(steepest, Math.abs(h[k] - h[k + o]) / cell)
      // The city's ground is the city's, whatever has run out onto its edge.
      rock[k] = terrain.city[k] > 0.25 ? 0 : loose[k] > LAND.deep ? 0.5 * smooth(0.2, 0.5, steepest) : smooth(0.55, 1.1, steepest)
    }
  }
  return rock
}
