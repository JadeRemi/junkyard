import { sampleGrid } from './terrain'
import type { Crossing, Exit, Road, Terrain } from './types'

export const RAMP = {
  width: 8,
  spacing: 4,
  /** How far from the crossing a slip road leaves and joins each highway, metres. */
  out: 280,
  /** Stations it runs alongside a highway, deck to deck, before it turns away: the length of the gap to drive through. */
  lead: 8,
  /** Steepest it may climb. */
  grade: 0.06,
}

interface P {
  x: number
  z: number
}

/** A highway's own frame at a station: where it is, which way it runs, which way is to its right. */
function frame(road: Road, i: number): { x: number; z: number; y: number; tx: number; tz: number; rx: number; rz: number } {
  const a = Math.max(0, i - 1)
  const b = Math.min(road.count - 1, i + 1)
  const tx = road.x[b] - road.x[a]
  const tz = road.z[b] - road.z[a]
  const len = Math.hypot(tx, tz) || 1
  return { x: road.x[i], z: road.z[i], y: road.y[i], tx: tx / len, tz: tz / len, rx: -tz / len, rz: tx / len }
}

/**
 * Slip roads at every place one highway crosses over another: four of them, one in each corner of
 * the crossing, so a car on either highway can leave it and join the other in either direction.
 * Each runs alongside the lower highway for a stretch, deck against deck with the parapets left
 * out between them, swings away through the corner as one smooth curve while it climbs, and comes
 * in alongside the upper highway the same way. They are roads like the highways are — the same
 * record, so they get the same deck, parapets, piers, collision and place on the map.
 */
export function buildRamps(roads: Road[], crossings: Crossing[], terrain: Terrain): { ramps: Road[]; exits: Exit[] } {
  const ramps: Road[] = []
  const exits: Exit[] = []
  for (const crossing of crossings) {
    const under = roads[crossing.under]
    const over = roads[crossing.over]
    const reach = Math.round(RAMP.out / RAMP.spacing)
    for (const su of [-1, 1] as const) {
      for (const so of [-1, 1] as const) {
        // Where it leaves the lower highway and where it joins the upper, counted away from the crossing.
        const leave = crossing.underStation + su * (reach + RAMP.lead)
        const join = crossing.overStation + so * reach
        const last = join + so * RAMP.lead
        if (leave < 2 || leave > under.count - 3 || last < 2 || last > over.count - 3 || join < 2 || join > over.count - 3) continue
        // Both ends must be on the ground or on fill: a slip road does not hang off a viaduct.
        let grounded = true
        for (let k = 0; k <= RAMP.lead; k++) if (under.carriage[leave - su * k] === 3) grounded = false
        if (!grounded) continue
        const fu = frame(under, crossing.underStation)
        const fo = frame(over, crossing.overStation)
        // The corner this slip road lies in: on the lower highway's side toward the upper one's branch, and the other way about.
        const sideU = Math.sign(so * (fo.tx * fu.rx + fo.tz * fu.rz)) || 1
        const sideO = Math.sign(su * (fu.tx * fo.rx + fu.tz * fo.rz)) || 1
        const offU = under.width / 2 + 0.9 + RAMP.width / 2
        const offO = over.width / 2 + 0.9 + RAMP.width / 2

        const points: Array<P & { y: number }> = []
        // Alongside the lower highway, toward the crossing.
        for (let k = 0; k <= RAMP.lead; k++) {
          const f = frame(under, leave - su * k)
          points.push({ x: f.x + f.rx * sideU * offU, z: f.z + f.rz * sideU * offU, y: f.y })
        }
        const fa = frame(under, leave - su * RAMP.lead)
        const a = points[points.length - 1]
        const fb = frame(over, join)
        const b = { x: fb.x + fb.rx * sideO * offO, z: fb.z + fb.rz * sideO * offO, y: fb.y }
        // One curve through the corner: leaving along the lower highway toward the crossing, arriving along the upper one away from it.
        const span = Math.hypot(b.x - a.x, b.z - a.z)
        const pull = span * 0.42
        const c1 = { x: a.x - su * fa.tx * pull, z: a.z - su * fa.tz * pull }
        const c2 = { x: b.x - so * fb.tx * pull, z: b.z - so * fb.tz * pull }
        const fine: P[] = []
        for (let s = 1; s <= 200; s++) {
          const t = s / 200
          const m = 1 - t
          fine.push({ x: m * m * m * a.x + 3 * m * m * t * c1.x + 3 * m * t * t * c2.x + t * t * t * b.x, z: m * m * m * a.z + 3 * m * m * t * c1.z + 3 * m * t * t * c2.z + t * t * t * b.z })
        }
        let from: P = a
        let carry = RAMP.spacing
        const curve: P[] = []
        for (const p of fine) {
          const d = Math.hypot(p.x - from.x, p.z - from.z)
          let walked = carry
          for (; walked <= d; walked += RAMP.spacing) curve.push({ x: from.x + ((p.x - from.x) * walked) / d, z: from.z + ((p.z - from.z) * walked) / d })
          carry = walked - d
          from = p
        }
        // The last step of the walk must not land almost on top of where the upper highway takes over.
        while (curve.length > 0 && Math.hypot(curve[curve.length - 1].x - b.x, curve[curve.length - 1].z - b.z) < RAMP.spacing * 0.7) curve.pop()
        // The climb is spread over the curve, level where it leaves and where it arrives.
        const rise = b.y - a.y
        if (Math.abs(rise) / Math.max(1, curve.length * RAMP.spacing) > RAMP.grade / 1.5) continue
        curve.forEach((p, k) => {
          const t = (k + 1) / (curve.length + 1)
          points.push({ x: p.x, z: p.z, y: a.y + rise * t * t * (3 - 2 * t) })
        })
        // Alongside the upper highway, away from the crossing.
        for (let k = 0; k <= RAMP.lead; k++) {
          const f = frame(over, join + so * k)
          points.push({ x: f.x + f.rx * sideO * offO, z: f.z + f.rz * sideO * offO, y: f.y })
        }

        const n = points.length
        const road: Road = {
          kind: 'ramp',
          closed: false,
          spacing: RAMP.spacing,
          count: n,
          width: RAMP.width,
          x: new Float32Array(n),
          z: new Float32Array(n),
          y: new Float32Array(n),
          curvature: new Float32Array(n),
          bank: new Float32Array(n),
          carriage: new Uint8Array(n),
          city: new Float32Array(n),
          wear: new Float32Array(n),
          sand: new Float32Array(n),
        }
        points.forEach((p, k) => {
          road.x[k] = p.x
          road.z[k] = p.z
          road.y[k] = p.y
          const above = p.y - sampleGrid(terrain, terrain.height, p.x, p.z)
          road.carriage[k] = above > 7 ? 3 : above > 1.2 ? 1 : above < -1.2 ? 2 : 0
          road.city[k] = sampleGrid(terrain, terrain.city, p.x, p.z)
          road.wear[k] = 0.25
        })
        for (let k = 1; k < n - 1; k++) {
          const h1 = Math.atan2(road.x[k] - road.x[k - 1], road.z[k] - road.z[k - 1])
          const h2 = Math.atan2(road.x[k + 1] - road.x[k], road.z[k + 1] - road.z[k])
          road.curvature[k] = Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1)) / RAMP.spacing
        }
        // Sand lies on a slip road as it lies on the highway it leaves and the one it joins: as deep as theirs where it
        // runs beside each, thinning away from them. Clean tarmac beside a drifted highway would end at a line.
        const sandAt = (of: Road, station: number): number => of.sand[((Math.round(station) % of.count) + of.count) % of.count]
        const sandFrom = sandAt(under, leave)
        const sandTo = sandAt(over, join)
        const fade = RAMP.lead * 2 + 14
        for (let k = 0; k < n; k++) road.sand[k] = Math.max(sandFrom * Math.max(0, 1 - k / fade), sandTo * Math.max(0, 1 - (n - 1 - k) / fade))
        const index = roads.length + ramps.length
        ramps.push(road)
        const half = RAMP.lead / 2
        // The parapets left out: on each highway beside the slip road, and on the slip road beside each highway.
        exits.push(
          { road: crossing.under, station: leave - su * half, side: sideU as 1 | -1, kind: 'ramp', lane: index, end: 0, span: half },
          { road: crossing.over, station: join + so * half, side: sideO as 1 | -1, kind: 'ramp', lane: index, end: 1, span: half },
          { road: index, station: half, side: (sideU * su > 0 ? 1 : -1) as 1 | -1, kind: 'ramp', lane: index, end: 0, span: half },
          { road: index, station: n - 1 - half, side: (sideO * so > 0 ? -1 : 1) as 1 | -1, kind: 'ramp', lane: index, end: 1, span: half },
        )
      }
    }
  }
  return { ramps, exits }
}
