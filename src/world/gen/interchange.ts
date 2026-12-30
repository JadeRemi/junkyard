import { sampleGrid } from './terrain'
import { crossSlope, type Crossing, type Exit, type Road, type Terrain } from './types'

export const RAMP = {
  width: 8,
  spacing: 4,
  /** How far from the crossing a slip road leaves and joins each highway, metres. */
  out: 280,
  /** Stations over which it merges with a highway: from beside it, deck against deck, to wholly inside its width. */
  lead: 16,
  /** Inside the highway its surface lies this far under the highway's own, metres: one road is seen there, not two fighting for the same place. */
  sink: 0.035,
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

const smooth = (t: number): number => {
  const c = Math.min(1, Math.max(0, t))
  return c * c * (3 - 2 * c)
}

/** A slip road's centre line beside a highway, deck against deck: how far from the highway's own. */
export const beside = (highway: Road): number => highway.width / 2 + 0.9 + RAMP.width / 2
/** The same where it lies wholly inside the highway's width, against its edge. */
export const within = (highway: Road): number => highway.width / 2 - RAMP.width / 2 - 0.5
/** How far from a highway's centre line a slip road's is, `t` of the way from its tip (0) to where it turns away (1). */
export const offset = (highway: Road, t: number): number => within(highway) + (beside(highway) - within(highway)) * smooth(t)

/**
 * A point of a slip road where it merges with a highway: `t` of the way from its tip to where it
 * turns away, on the given side. It lies in the highway's own plane there — at the height the
 * highway's surface has that far across it, tilted as the highway is — and, while any of it is inside
 * the highway's width, a finger's breadth under.
 */
function merged(highway: Road, station: number, side: number, t: number): P & { y: number; slope: number } {
  const f = frame(highway, station)
  const off = offset(highway, t)
  const slope = crossSlope(highway, station)
  const under = RAMP.sink * (1 - smooth((t - 0.8) / 0.2))
  return { x: f.x + f.rx * side * off, z: f.z + f.rz * side * off, y: f.y + slope * side * off - under, slope }
}

/**
 * Slip roads at every place one highway crosses over another: four of them, one in each corner of
 * the crossing, so a car on either highway can leave it and join the other in either direction.
 * Each leaves the lower highway as a lane leaves a road: it begins wholly inside the highway's width,
 * in the highway's own plane, draws out across its edge over sixty metres — the parapets left out
 * where it crosses them — and only then swings away through the corner as one smooth curve while it
 * climbs. It joins the upper highway the same way, the other way round. Neither end is an end to be
 * seen: each lies inside the road it belongs to. They are roads like the highways are — the same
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
        const tilts: number[] = []

        const points: Array<P & { y: number }> = []
        // Alongside the lower highway, toward the crossing.
        for (let k = 0; k <= RAMP.lead; k++) {
          const m = merged(under, leave - su * k, sideU, k / RAMP.lead)
          points.push(m)
          // The slip road runs against the highway's stations when `su` is +1: its right is then the highway's left.
          tilts.push(m.slope * -su)
        }
        const fa = frame(under, leave - su * RAMP.lead)
        const a = points[points.length - 1]
        const fb = frame(over, join)
        const b = merged(over, join, sideO, 1)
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
          // Away from both highways it has no tilt of theirs: eased out of the one and into the other over a few stations.
          tilts.push(tilts[RAMP.lead] * Math.max(0, 1 - (k + 1) / 7) + b.slope * so * Math.max(0, 1 - (curve.length - k) / 7))
        })
        // Alongside the upper highway, away from the crossing.
        for (let k = 0; k <= RAMP.lead; k++) {
          const m = merged(over, join + so * k, sideO, 1 - k / RAMP.lead)
          points.push(m)
          tilts.push(m.slope * so)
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
          tilt: Float32Array.from(tilts),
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
        // How many stations from each tip the slip road's far edge is still inside the highway's parapet line: there it has no parapet of its own.
        const inside = (highway: Road): number => {
          let k = 0
          while (k < RAMP.lead && offset(highway, (k + 1) / RAMP.lead) + RAMP.width / 2 < highway.width / 2 + 0.75) k++
          return k
        }
        const inU = inside(under)
        const inO = inside(over)
        const toU = (sideU * su > 0 ? 1 : -1) as 1 | -1
        const toO = (sideO * so > 0 ? -1 : 1) as 1 | -1
        // The parapets left out: on each highway beside the slip road, and on the slip road beside each highway.
        exits.push(
          { road: crossing.under, station: leave - su * half, side: sideU as 1 | -1, kind: 'ramp', lane: index, end: 0, span: half + 1 },
          { road: crossing.over, station: join + so * half, side: sideO as 1 | -1, kind: 'ramp', lane: index, end: 1, span: half + 1 },
          { road: index, station: half, side: toU, kind: 'ramp', lane: index, end: 0, span: half + 1 },
          { road: index, station: n - 1 - half, side: toO, kind: 'ramp', lane: index, end: 1, span: half + 1 },
          // Its far parapet, where that would stand in the highway's own carriageway.
          { road: index, station: 0, side: -toU as 1 | -1, kind: 'ramp', lane: index, end: 0, span: inU + 1 },
          { road: index, station: n - 1, side: -toO as 1 | -1, kind: 'ramp', lane: index, end: 1, span: inO + 1 },
        )
      }
    }
  }
  return { ramps, exits }
}
