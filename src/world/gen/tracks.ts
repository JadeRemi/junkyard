import { stream } from '../../core/rng'
import { sampleGrid } from './terrain'
import { WATER, waterNear } from './water'
import type { Road, Site, Terrain, Track } from './types'
import type { River } from './water'

const CELLS = 128
const SPACING = 6

/** An old road climbs this much without it costing more than its length; a slope steeper than the second no old road goes up at all. Rise over run. */
/** And where a road, having no other way, was routed over ground steeper than `broken` across `over` metres, that stretch of it is left out. */
export const TRACK_GRADE = { easy: 0.12, shut: 0.5, broken: 0.3, over: 30 }

/**
 * Old roads out to the sites. Each site is joined to the nearest highway that is on the ground by the
 * cheapest way over the terrain — short, level, outside the city — and a way already made is cheap to
 * follow, so the roads gather into a network with branches instead of every site getting its own.
 */
export function buildTracks(seed: number, terrain: Terrain, roads: Road[], sites: Site[], rivers: River[] = []): Track[] {
  const size = terrain.size
  const cell = size / CELLS
  const centre = (i: number): number => (i + 0.5) * cell - size / 2
  const index = (x: number, z: number): number => Math.min(CELLS - 1, Math.max(0, Math.floor((z + size / 2) / cell))) * CELLS + Math.min(CELLS - 1, Math.max(0, Math.floor((x + size / 2) / cell)))

  // What it costs to cross each cell, and where a road can be joined.
  const cost = new Float32Array(CELLS * CELLS)
  const height = new Float32Array(CELLS * CELLS)
  for (let j = 0; j < CELLS; j++) {
    for (let i = 0; i < CELLS; i++) {
      const x = centre(i)
      const z = centre(j)
      height[j * CELLS + i] = sampleGrid(terrain, terrain.height, x, z)
      const city = sampleGrid(terrain, terrain.city, x, z)
      const edge = Math.max(Math.abs(x), Math.abs(z)) > size / 2 - 350
      // Water is crossed — bridged, or forded — where going round is much the longer way: a crossing costs as much as some hundreds of metres of road.
      const wet = waterNear(terrain, x, z, cell * 0.6) > WATER.dry
      cost[j * CELLS + i] = city > 0.4 || edge ? Infinity : (1 + city * 6) * (wet ? 2.6 : 1)
    }
  }
  const joins = new Map<number, { x: number; z: number }>()
  for (const road of roads) {
    if (road.kind === 'ramp') continue
    for (let i = 0; i < road.count; i += 3) {
      if (road.carriage[i] === 3 || road.city[i] > 0.3) continue
      const k = index(road.x[i], road.z[i])
      if (!joins.has(k)) joins.set(k, { x: road.x[i], z: road.z[i] })
    }
  }

  const made = new Uint8Array(CELLS * CELLS)
  // Where climbs were put in, and the ground they need cut to them; and what ground a climb may be built on: not
  // the city or the map's edge, not water or near it, not a site, not within reach of a highway's own earthworks.
  const benches: Bench[] = []
  const roaded = new Set<number>()
  for (const road of roads) for (let i = 0; i < road.count; i += 4) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) roaded.add(index(road.x[i] + di * 60, road.z[i] + dj * 60))
  const fit = (x: number, z: number): boolean => {
    if (Math.abs(x) > size / 2 - 400 || Math.abs(z) > size / 2 - 400 || !Number.isFinite(cost[index(x, z)]) || roaded.has(index(x, z))) return false
    if (sampleGrid(terrain, terrain.city, x, z) > 0.05 || waterNear(terrain, x, z, 40) > WATER.dry) return false
    return !sites.some((other) => Math.hypot(other.x - x, other.z - z) < other.radius + 50)
  }
  /** The steepest grade met going from each cell to each of its neighbours; worked out when first asked for. */
  const grade = new Float32Array(CELLS * CELLS * 9).fill(NaN)
  const tracks: Track[] = []
  const rng = stream(seed, 'tracks')
  const jitter = new Float32Array(CELLS * CELLS * 2)
  for (let k = 0; k < jitter.length; k++) jitter[k] = (rng() - 0.5) * cell * 0.55

  // Besides the roads to the sites: old roads over the rivers. Each river is crossed at a few of its narrower places,
  // well apart, by a road laid square across it from a little way back on one bank to a little way back on the other;
  // and from each of those ends a road is found to the rest of the network, as one is from a site. How each gets
  // over the water — a bridge, a causeway, a ford — is settled afterwards (`crossWater`).
  const origins: Array<{ id: number; x: number; z: number; radius: number }> = sites.map((site) => ({ id: site.id, x: site.x, z: site.z, radius: site.radius }))
  const over: Track[] = []
  const pick = stream(seed, 'river crossings')
  for (const river of rivers) {
    let last = -1e9
    let made = 0
    const depths = Array.from(river.depth).sort((a, b) => a - b)
    const shallow = depths[Math.floor(depths.length * 0.45)]
    for (let i = 12; i < river.count - 12 && made < 3; i += 4) {
      const want = pick()
      // Where the river runs shallow, which is where it runs wide: nobody chose a pool to cross at.
      if (river.depth[i] > shallow || river.width[i] > 150 || (i - last) * river.spacing < 950 || want > 0.35) continue
      const fx = river.x[i + 3] - river.x[i - 3]
      const fz = river.z[i + 3] - river.z[i - 3]
      const flow = Math.hypot(fx, fz) || 1
      const nx = -fz / flow
      const nz = fx / flow
      const back = river.width[i] / 2 + 24 + 48
      const ends = [-1, 1].map((side) => ({ x: river.x[i] + nx * side * back, z: river.z[i] + nz * side * back }))
      if (ends.some((e) => !Number.isFinite(cost[index(e.x, e.z)]) || waterNear(terrain, e.x, e.z, 6) > WATER.dry || sites.some((site) => Math.hypot(site.x - e.x, site.z - e.z) < site.radius + 60))) continue
      const xs: number[] = []
      const zs: number[] = []
      const long = back * 2
      // From one end to the other exactly, in even steps: the roads that lead away start at these two points.
      const count = Math.round(long / SPACING)
      for (let k = 0; k <= count; k++) {
        xs.push(ends[0].x + (nx * long * k) / count)
        zs.push(ends[0].z + (nz * long * k) / count)
      }
      over.push({ site: -1, width: 6.5, spacing: SPACING, count: xs.length, x: new Float32Array(xs), y: new Float32Array(xs.map((x, k) => sampleGrid(terrain, terrain.height, x, zs[k]))), z: new Float32Array(zs), piece: 0, last: true })
      for (const e of ends) origins.push({ id: -1, x: e.x, z: e.z, radius: 0 })
      last = i
      made++
    }
  }

  for (const site of origins) {
    const start = index(site.x, site.z)
    if (!Number.isFinite(cost[start])) continue
    // Dijkstra outward from the site until a highway or an earlier track is reached.
    // First with every face shut. Where that finds no way at all — the site stands on a tableland with a face all
    // round — once more with the faces open, and the road will come to one and stop: see below.
    let came = new Int32Array(0)
    let end = -1
    for (const open of [false, true]) {
    const best = new Float32Array(CELLS * CELLS).fill(Infinity)
    came = new Int32Array(CELLS * CELLS).fill(-1)
    const done = new Uint8Array(CELLS * CELLS)
    const heap: Array<[number, number]> = [[0, start]]
    best[start] = 0
    end = -1
    while (heap.length > 0) {
      let least = 0
      for (let h = 1; h < heap.length; h++) if (heap[h][0] < heap[least][0]) least = h
      const [, at] = heap.splice(least, 1)[0]
      if (done[at]) continue
      done[at] = 1
      if (at !== start && (joins.has(at) || made[at])) {
        end = at
        break
      }
      const ai = at % CELLS
      const aj = Math.floor(at / CELLS)
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          if (di === 0 && dj === 0) continue
          const ni = ai + di
          const nj = aj + dj
          if (ni < 0 || nj < 0 || ni >= CELLS || nj >= CELLS) continue
          const next = nj * CELLS + ni
          if (done[next] || !Number.isFinite(cost[next])) continue
          const run = Math.hypot(di, dj) * cell
          // How steep the steepest part of the way across is — not the two ends compared, which hides a cliff between
          // them. Up a face nobody built a road: that way is shut, and what is merely steep costs far more than going
          // round, so a road up onto high ground takes the long way, back and forth across the slope.
          const way = (dj + 1) * 3 + di + 1
          let slope = grade[at * 9 + way]
          if (Number.isNaN(slope)) {
            slope = 0
            const parts = 8
            let before = height[at]
            for (let p = 1; p <= parts; p++) {
              const here = sampleGrid(terrain, terrain.height, centre(ai) + (di * cell * p) / parts, centre(aj) + (dj * cell * p) / parts)
              slope = Math.max(slope, Math.abs(here - before) / (run / parts))
              before = here
            }
            grade[at * 9 + way] = slope
          }
          if (!open && slope > TRACK_GRADE.shut) continue
          const step = run * cost[next] * (1 + slope * 14 + Math.max(0, slope - TRACK_GRADE.easy) ** 2 * 700) * (made[next] ? 0.3 : 1)
          if (best[at] + step < best[next]) {
            best[next] = best[at] + step
            came[next] = at
            heap.push([best[next], next])
          }
        }
      }
    }
    if (end >= 0) break
    }
    if (end < 0) continue

    // From the join back to the site, as points; a little off each cell's centre so no stretch is dead straight.
    const cells: number[] = [end]
    while (cells[0] !== start) cells.unshift(came[cells[0]])
    let points: Array<[number, number]> = cells.map((k) => [centre(k % CELLS) + jitter[k * 2], centre(Math.floor(k / CELLS)) + jitter[k * 2 + 1]])
    const join = joins.get(end)
    if (join) points[points.length - 1] = [join.x, join.z]
    else {
      // It meets an old road laid before it, not a highway: its end is put on that road — on the nearest point of
      // it — so the two are one surface there, and not two ends a few strides apart.
      const [ex, ez] = points[points.length - 1]
      let least = 170
      for (const other of tracks) {
        for (let i = 0; i < other.count; i++) {
          const d = Math.hypot(other.x[i] - ex, other.z[i] - ez)
          if (d >= least) continue
          least = d
          points[points.length - 1] = [other.x[i], other.z[i]]
        }
      }
    }
    points[0] = [site.x, site.z]
    for (const k of cells) made[k] = 1

    // Round the corners (Chaikin, twice), then walk it at an even step.
    for (let pass = 0; pass < 2; pass++) {
      const rounded: Array<[number, number]> = [points[0]]
      for (let i = 0; i < points.length - 1; i++) {
        const [ax, az] = points[i]
        const [bx, bz] = points[i + 1]
        rounded.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75])
      }
      rounded.push(points[points.length - 1])
      points = rounded
    }
    // Walked at an even step from its first point to its last, both included: a road that stops a step short of
    // what it joins has not joined it.
    const xs: number[] = []
    const zs: number[] = []
    let whole = 0
    for (let i = 0; i < points.length - 1; i++) whole += Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1])
    const steps = Math.max(1, Math.round(whole / SPACING))
    let leg = 0
    let before = 0
    for (let k = 0; k <= steps; k++) {
      const d = (whole * k) / steps
      let span = Math.hypot(points[leg + 1][0] - points[leg][0], points[leg + 1][1] - points[leg][1])
      while (leg < points.length - 2 && d > before + span) {
        before += span
        leg++
        span = Math.hypot(points[leg + 1][0] - points[leg][0], points[leg + 1][1] - points[leg][1])
      }
      const t = span > 0 ? Math.min(1, (d - before) / span) : 0
      const x = points[leg][0] + (points[leg + 1][0] - points[leg][0]) * t
      const z = points[leg][1] + (points[leg + 1][1] - points[leg][1]) * t
      // The road stops at the edge of the site, not in the middle of it.
      if (Math.hypot(x - site.x, z - site.z) < site.radius * 0.55) continue
      xs.push(x)
      zs.push(z)
    }
    if (xs.length < 4) continue
    const ys = xs.map((x, i) => sampleGrid(terrain, terrain.height, x, zs[i]))
    // Where it would go straight up or down a face, it goes up it as roads do: back and forth across the slope at a
    // grade a loaded lorry could hold, the hillside cut into a shelf under every leg of it. Where there is no room
    // for that — water, the city, another road, a site in the way — no road was ever laid there, and what led to the
    // edge of the face from above and from below is what is left.
    const reach = Math.round(TRACK_GRADE.over / SPACING)
    let gone = new Uint8Array(xs.length)
    for (let i = 0; i + reach < xs.length; i++) {
      if (Math.abs(ys[i + reach] - ys[i]) / TRACK_GRADE.over <= TRACK_GRADE.broken) continue
      for (let k = Math.max(0, i - 2); k <= Math.min(xs.length - 1, i + reach + 2); k++) gone[k] = 1
    }
    for (let to = xs.length - 1; to >= 0; to--) {
      if (!gone[to]) continue
      let from = to
      while (from > 0 && gone[from - 1]) from--
      const climb = serpentine(xs, zs, ys, from, to, fit, gone)
      if (climb) {
        // The stretch is taken out and the climb put in its place; the ground under it is cut to it afterwards.
        for (const [x, z, y] of climb.points) benches.push({ x, z, y })
        const tail = xs.length - 1 - climb.to
        xs.splice(climb.from, climb.to - climb.from + 1, ...climb.points.map((q) => q[0]))
        zs.splice(climb.from, climb.to - climb.from + 1, ...climb.points.map((q) => q[1]))
        ys.splice(climb.from, climb.to - climb.from + 1, ...climb.points.map((q) => q[2]))
        const kept = new Uint8Array(xs.length)
        kept.set(gone.subarray(0, climb.from), 0)
        kept.set(gone.subarray(gone.length - tail), xs.length - tail)
        // Marked as a climb, which is not the same as gone.
        kept.fill(2, climb.from, climb.from + climb.points.length)
        gone = kept
        to = climb.from
      } else to = from
    }
    let piece = 0
    for (let from = 0; from < xs.length; ) {
      if (gone[from] === 1) {
        from++
        continue
      }
      let to = from
      while (to < xs.length && gone[to] !== 1) to++
      // A scrap between two faces is not a road.
      if (to - from >= 8) {
        tracks.push({ site: site.id, width: 6.5, spacing: SPACING, count: to - from, x: new Float32Array(xs.slice(from, to)), y: new Float32Array(ys.slice(from, to)), z: new Float32Array(zs.slice(from, to)), piece, last: to === xs.length, ...(gone.subarray(from, to).includes(2) ? { shelf: gone.slice(from, to).map((v) => (v === 2 ? 1 : 0)) } : {}) })
        piece++
      }
      from = to
    }
  }
  tracks.push(...over)
  // The hillsides are cut to the climbs, and every road takes its height from the ground as it now is.
  if (benches.length > 0) {
    cutBenches(terrain, benches)
    for (const track of tracks) for (let i = 0; i < track.count; i++) track.y[i] = sampleGrid(terrain, terrain.height, track.x[i], track.z[i])
    // Cutting one hillside can leave a road that passed beside it on a new bank: what of any road now stands too
    // steep is taken out as a face is, and the road is in pieces there.
    const whole = tracks.splice(0, tracks.length)
    const reach = Math.round(TRACK_GRADE.over / SPACING)
    for (const track of whole) {
      const gone = new Uint8Array(track.count)
      for (let i = 0; i + reach < track.count; i++) {
        if (Math.abs(track.y[i + reach] - track.y[i]) / TRACK_GRADE.over <= TRACK_GRADE.broken) continue
        for (let k = Math.max(0, i - 2); k <= Math.min(track.count - 1, i + reach + 2); k++) gone[k] = 1
      }
      if (!gone.includes(1)) {
        tracks.push(track)
        continue
      }
      let piece = track.piece ?? 0
      for (let from = 0; from < track.count; ) {
        if (gone[from]) {
          from++
          continue
        }
        let to = from
        while (to < track.count && !gone[to]) to++
        if (to - from >= 8) {
          const shelf = track.shelf?.slice(from, to)
          tracks.push({ ...track, count: to - from, x: track.x.slice(from, to), y: track.y.slice(from, to), z: track.z.slice(from, to), piece: piece++, last: track.last === true && to === track.count, ...(shelf?.includes(1) ? { shelf } : { shelf: undefined }) })
        }
        from = to
      }
    }
  }
  return tracks
}

interface Bench {
  x: number
  z: number
  y: number
}

/** How a climb is laid out: its grade, the longest a leg of it runs, how far apart two legs must lie, and the widest it may swing. Metres. */
export const CLIMB = { grade: 0.12, leg: 190, apart: 60, widest: 380, shelf: 30, eases: 46 }

/**
 * A road up a face, in place of stations `from`..`to` of a line that went straight up it. The two ends are moved
 * outward along the line until there is room between them for as many legs as the height needs, a shelf's width
 * and a bank apart; then the legs swing to either side of the old line, each as long as the grade asks, joined by
 * hairpins. `fit` says whether ground can be built on. Gives the new points with the height the road has at each —
 * falling evenly from one end to the other — and which stations they replace; or nothing if it cannot be done.
 */
function serpentine(xs: number[], zs: number[], ys: number[], from: number, to: number, fit: (x: number, z: number) => boolean, state: Uint8Array): { from: number; to: number; points: Array<[number, number, number]> } | null {
  for (let grow = 0; grow < 70; grow++) {
    // Its far end is never moved onto another climb, or over a stretch that has been given up: each keeps its own ground.
    let far = to
    while (far < Math.min(xs.length - 2, to + grow) && state[far + 1] === 0) far++
    const a = Math.max(1, from - grow)
    const b = far
    const rise = Math.abs(ys[b] - ys[a])
    const run = Math.hypot(xs[b] - xs[a], zs[b] - zs[a])
    if (run < 1) continue
    const long = rise / CLIMB.grade
    // Not a face after all, once its ends are where they are now: the straight line will do.
    if (long <= run * 1.05) return null
    const legs = Math.max(2, Math.ceil(long / CLIMB.leg))
    if (run < legs * CLIMB.apart) {
      if (a === 1 && (b === xs.length - 2 || b < to + grow)) return null
      continue
    }
    const step = run / legs
    // How wide it must swing for its length to come to what the grade asks: found by halving.
    const length = (wide: number): number => 2 * Math.hypot(step, wide / 2) + (legs - 2) * Math.hypot(step, wide)
    if (length(CLIMB.widest) < long) continue
    let lo = 0
    let hi = CLIMB.widest
    for (let pass = 0; pass < 30; pass++) {
      const mid = (lo + hi) / 2
      if (length(mid) < long) lo = mid
      else hi = mid
    }
    const wide = hi
    const fx = (xs[b] - xs[a]) / run
    const fz = (zs[b] - zs[a]) / run
    for (const side of [1, -1]) {
      let corners: Array<[number, number]> = [[xs[a], zs[a]]]
      for (let k = 1; k < legs; k++) {
        const off = (k % 2 === 1 ? 1 : -1) * side * (wide / 2)
        corners.push([xs[a] + fx * step * k - fz * off, zs[a] + fz * step * k + fx * off])
      }
      // It leaves the old line the way the old line was going, and comes back to it the same: a short straight at each end.
      const lead = (i: number, j: number, at: number): [number, number] => {
        const long = Math.hypot(xs[j] - xs[i], zs[j] - zs[i]) || 1
        return [xs[at] + ((xs[j] - xs[i]) / long) * 30, zs[at] + ((zs[j] - zs[i]) / long) * 30]
      }
      corners.splice(1, 0, lead(a - 1, a, a))
      corners.push(lead(b + 1, b, b), [xs[b], zs[b]])
      // Hairpins, not corners: rounded three times.
      for (let pass = 0; pass < 3; pass++) {
        const rounded: Array<[number, number]> = [corners[0]]
        for (let i = 0; i < corners.length - 1; i++) {
          const [px, pz] = corners[i]
          const [qx, qz] = corners[i + 1]
          rounded.push([px * 0.75 + qx * 0.25, pz * 0.75 + qz * 0.25], [px * 0.25 + qx * 0.75, pz * 0.25 + qz * 0.75])
        }
        rounded.push(corners[corners.length - 1])
        corners = rounded
      }
      let total = 0
      for (let i = 0; i < corners.length - 1; i++) total += Math.hypot(corners[i + 1][0] - corners[i][0], corners[i + 1][1] - corners[i][1])
      const points: Array<[number, number, number]> = []
      let done = 0
      let carry = 0
      let good = true
      for (let i = 0; i < corners.length - 1 && good; i++) {
        const [px, pz] = corners[i]
        const [qx, qz] = corners[i + 1]
        const span = Math.hypot(qx - px, qz - pz)
        for (let d = carry; d < span; d += SPACING) {
          const x = px + ((qx - px) * d) / span
          const z = pz + ((qz - pz) * d) / span
          if (!fit(x, z)) {
            good = false
            break
          }
          points.push([x, z, ys[a] + ((ys[b] - ys[a]) * (done + d)) / total])
        }
        carry = (carry - span) % SPACING
        if (carry < 0) carry += SPACING
        done += span
      }
      // No bend in it tighter than a lorry could take: with the points before and after it, each turns no more than sixty degrees.
      const all: Array<[number, number]> = [[xs[a - 1], zs[a - 1]], ...points.map((q) => [q[0], q[1]] as [number, number]), [xs[b + 1], zs[b + 1]]]
      for (let i = 1; i < all.length - 1 && good; i++) {
        const ux = all[i][0] - all[i - 1][0]
        const uz = all[i][1] - all[i - 1][1]
        const vx = all[i + 1][0] - all[i][0]
        const vz = all[i + 1][1] - all[i][1]
        const lu = Math.hypot(ux, uz)
        const lv = Math.hypot(vx, vz)
        if (lu > 0.5 && lv > 0.5 && (ux * vx + uz * vz) / (lu * lv) < 0.5) good = false
      }
      if (good && points.length > 8) return { from: a, to: b, points }
    }
  }
  return null
}

/**
 * Cuts the land to the climbs: within a shelf's width of a climb's line the ground is at the road's own height;
 * beyond that it eases back to what it was. Each point of the land answers to the nearest point of a climb, so two
 * legs one above the other each keep their shelf and the bank between them is whatever joins the two.
 */
function cutBenches(terrain: Terrain, benches: Bench[]): void {
  const n = terrain.resolution
  const cell = terrain.size / (n - 1)
  const near = new Float32Array(n * n).fill(Infinity)
  const want = new Float32Array(n * n)
  const span = Math.ceil(CLIMB.eases / cell)
  for (const p of benches) {
    const ci = Math.round((p.x / terrain.size + 0.5) * (n - 1))
    const cj = Math.round((p.z / terrain.size + 0.5) * (n - 1))
    for (let j = Math.max(0, cj - span); j <= Math.min(n - 1, cj + span); j++) {
      for (let i = Math.max(0, ci - span); i <= Math.min(n - 1, ci + span); i++) {
        const d = Math.hypot(i * cell - terrain.size / 2 - p.x, j * cell - terrain.size / 2 - p.z)
        if (d >= near[j * n + i]) continue
        near[j * n + i] = d
        want[j * n + i] = p.y
      }
    }
  }
  for (let k = 0; k < n * n; k++) {
    if (near[k] >= CLIMB.eases) continue
    const t = Math.min(1, Math.max(0, (near[k] - CLIMB.shelf) / (CLIMB.eases - CLIMB.shelf)))
    const keep = t * t * (3 - 2 * t)
    terrain.height[k] = want[k] * (1 - keep) + terrain.height[k] * keep
  }
}
