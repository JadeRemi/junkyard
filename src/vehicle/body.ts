import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshStandardNodeMaterial,
  BackSide,
  TorusGeometry,
  Vector2,
  type Material,
  type Object3D,
} from 'three/webgpu'
import type { MaterialSet } from '../render/materials/procedural/bake'
import type { CarSpec } from './car'
import { buildGreebles, hullAt, type Hull } from './greebles'
import { buildInterior, type Interior } from './interior'
import { mergeStatic } from '../render/merge'
import { surfaceMaterial } from '../render/materials/surface'
import { carPaint, glassMaterial, worn } from './paint'

type Ring = Array<[number, number]>

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

/**
 * A skin stretched over a row of cross-sections. Each section is a closed ring of the same number of
 * points; both ends are closed with a fan. Normals are smooth along and around, so the shape reads
 * as pressed panels rather than facets.
 */
function loft(sections: Array<{ z: number; ring: Ring }>): BufferGeometry {
  const around = sections[0].ring.length
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  sections.forEach((section, s) => {
    section.ring.forEach(([x, y], k) => {
      positions.push(x, y, section.z)
      uvs.push(k / around, s / (sections.length - 1))
    })
  })
  for (let s = 0; s < sections.length - 1; s++) {
    for (let k = 0; k < around; k++) {
      const a = s * around + k
      const b = s * around + ((k + 1) % around)
      const c = a + around
      const d = b + around
      indices.push(a, b, c, b, d, c)
    }
  }
  for (const [s, flip] of [
    [0, false],
    [sections.length - 1, true],
  ] as Array<[number, boolean]>) {
    const ring = sections[s].ring
    const centre = positions.length / 3
    const cx = ring.reduce((sum, p) => sum + p[0], 0) / around
    const cy = ring.reduce((sum, p) => sum + p[1], 0) / around
    positions.push(cx, cy, sections[s].z)
    uvs.push(0.5, s === 0 ? 0 : 1)
    for (let k = 0; k < around; k++) {
      const a = s * around + k
      const b = s * around + ((k + 1) % around)
      if (flip) indices.push(centre, a, b)
      else indices.push(centre, b, a)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

/** A full ring from half of one (the +x side, bottom centre up to top centre), mirrored across the car. */
function mirrored(half: Ring): Ring {
  const other = half
    .slice(1, -1)
    .reverse()
    .map(([x, y]): [number, number] => [-x, y])
  return [...half, ...other]
}

type Shape = Hull

/**
 * The lower body: nose, flanks, tail and the flat decks ahead of and behind the cabin.
 *
 * A pressed body, not a box with its corners knocked off. Its sill rolls under; its flank swells
 * out over each wheel and draws in between them; a crease runs its length a little above the middle,
 * sharp, with the panel falling away under it; its shoulder is a quarter-round up to the deck; and
 * the deck is crowned. `stations` is how many slices it is cut into along its length: sixty close
 * to, a dozen for the car seen from far off, which is the same shape more coarsely made.
 */
function shell(shape: Shape, axles: number[], stations = 60, tub?: { inner: number; y: number; radius: number }): BufferGeometry {
  const sections: Array<{ z: number; ring: Ring }> = []
  for (let s = 0; s <= stations; s++) {
    const t = s / stations
    const z = -shape.length / 2 + t * shape.length
    const { w, floor, belt } = hullAt(shape, z)
    const crown = 0.035
    const round = 0.13
    const tuck = 0.07
    // Over a wheel the flank stands out; between and beyond them it is drawn in a little.
    let flare = -0.012
    for (const axle of axles) flare += 0.047 * Math.exp(-(((z - axle) / 0.42) ** 2))
    const low = floor + 0.2
    const high = belt - round
    const crease = lerp(low, high, 0.6)
    const half: Ring = [
      [0, floor],
      [w * 0.55, floor],
      // The sill, rolled under.
      [w - tuck - 0.04, floor + 0.008],
      [w - tuck * 0.55, floor + 0.035],
      [w - 0.022, floor + 0.09],
      [w - 0.004 + flare * 0.4, floor + 0.15],
      [w + flare * 0.7, low],
      // The flank: fullest just under the crease, the crease itself a hard line.
      [w + flare, lerp(low, crease, 0.55)],
      [w + flare + 0.012, crease - 0.012],
      [w + flare + 0.004, crease + 0.006],
      [w + flare * 0.6 - 0.004, high],
      // The shoulder, a quarter-round.
      [w - round * 0.076 + flare * 0.3, belt - round * 0.62],
      [w - round * 0.29, belt - round * 0.29],
      [w - round * 0.62, belt - round * 0.076],
      [w - round, belt],
      [w * 0.5, belt + crown * 0.7],
      [0, belt + crown],
    ]
    // Where a wheel is, the flank is drawn in behind it up to an arch over the axle: the tyre runs in an opening in
    // the body, not through the body's side.
    if (tub) {
      for (const axle of axles) {
        const reach = tub.radius * tub.radius - (z - axle) * (z - axle)
        if (reach <= 0) continue
        const top = tub.y + Math.sqrt(reach)
        for (const p of half) if (p[1] < top && p[0] > tub.inner) p[0] = tub.inner
      }
    }
    sections.push({ z, ring: mirrored(half) })
  }
  return loft(sections)
}

/** The glasshouse: windscreen raked back, sides leaning in, and a long fastback slope to the tail. */
function cabin(shape: Shape, inset: number, lift: number): BufferGeometry {
  const front = -0.62
  const rear = 1.62
  const sections: Array<{ z: number; ring: Ring }> = []
  const stations = 22
  for (let s = 0; s <= stations; s++) {
    const t = s / stations
    const z = lerp(front, rear, t)
    const rise = smooth(0, 0.3, t) * (1 - smooth(0.52, 1, t) * 0.97)
    const base = shape.belt + 0.03 + lift
    const top = base + (shape.roof - shape.belt) * rise
    const wb = shape.half - 0.15 - inset
    const wt = Math.max(0.2, shape.half - 0.36 - inset - (1 - rise) * 0.1)
    const half: Ring = [
      [0, base - 0.02],
      [wb * 0.6, base - 0.02],
      [wb, base],
      [lerp(wb, wt, 0.55), lerp(base, top, 0.6)],
      [wt, top - 0.04 * rise],
      [wt - 0.09, top],
      [wt * 0.5, top + 0.012 * rise],
      [0, top + 0.016 * rise],
    ]
    sections.push({ z, ring: mirrored(half) })
  }
  return loft(sections)
}

/** A tyre turned on a lathe: flat tread, rounded shoulders, a sidewall that tucks back to the rim. */
function tyre(radius: number, width: number): BufferGeometry {
  const w = width / 2
  const rim = radius * 0.64
  const profile = [
    new Vector2(rim, -w * 0.82),
    new Vector2(rim * 1.04, -w * 0.9),
    new Vector2(radius * 0.8, -w * 0.98),
    new Vector2(radius * 0.9, -w),
    new Vector2(radius * 0.955, -w * 0.94),
    new Vector2(radius * 0.975, -w * 0.8),
    new Vector2(radius * 0.975, w * 0.8),
    new Vector2(radius * 0.955, w * 0.94),
    new Vector2(radius * 0.9, w),
    new Vector2(radius * 0.8, w * 0.98),
    new Vector2(rim * 1.04, w * 0.9),
    new Vector2(rim, w * 0.82),
  ]
  const carcass = new LatheGeometry(profile, 48)
  // UVs in metres, round the tyre and across it, for a material laid in metres.
  const laid = carcass.getAttribute('uv')
  for (let k = 0; k < laid.count; k++) laid.setXY(k, laid.getX(k) * Math.PI * 2 * radius, laid.getY(k) * (width + radius * 0.7))
  carcass.rotateZ(Math.PI / 2)
  const parts: BufferGeometry[] = [carcass]
  // The tread of a tyre meant for bad ground: blocks in three rows, the outer rows staggered against the middle
  // one and wrapping a little way down the shoulder, with open channels between for mud to leave by.
  const blocks = 30
  for (let k = 0; k < blocks; k++) {
    for (const row of [-1, 0, 1]) {
      const angle = ((k + (row === 0 ? 0.5 : 0)) / blocks) * Math.PI * 2
      const wide = row === 0 ? width * 0.3 : width * 0.27
      const block = new BoxGeometry(wide, 0.03, ((Math.PI * 2 * radius) / blocks) * 0.62)
      scaleUv(block, 0.07)
      // Not square to the wheel: each row is set a little askew, as cut tread is.
      block.rotateY(row * 0.3)
      block.translate(row * width * 0.33, radius * 0.985, 0)
      block.rotateX(angle)
      parts.push(block)
      if (row === 0) continue
      const lug = new BoxGeometry(0.018, 0.05, ((Math.PI * 2 * radius) / blocks) * 0.5)
      scaleUv(lug, 0.05)
      lug.translate(row * (w + 0.002), radius * 0.925, 0)
      lug.rotateX(angle)
      parts.push(lug)
    }
  }
  // A raised band round each wall, where the maker's name would be.
  for (const side of [-1, 1]) {
    const band = new LatheGeometry([new Vector2(radius * 0.74, 0), new Vector2(radius * 0.75, 0.006), new Vector2(radius * 0.83, 0.006), new Vector2(radius * 0.84, 0)], 48)
    band.rotateZ(Math.PI / 2)
    band.scale(side, 1, 1)
    band.translate(side * w * 0.985, 0, 0)
    parts.push(band)
  }
  return joinGeometries(parts)
}

/** Makes a part's UVs span this many metres, not the whole of a tile. */
function scaleUv(geometry: BufferGeometry, metres: number): void {
  const uv = geometry.getAttribute('uv')
  for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * metres, uv.getY(k) * metres)
}

/** Several geometries as one, positions and normals only: all that a plain finish needs. */
function joinGeometries(parts: BufferGeometry[]): BufferGeometry {
  const flat = parts.map((g) => (g.index ? g.toNonIndexed() : g))
  let count = 0
  for (const g of flat) count += g.getAttribute('position').count
  const positions = new Float32Array(count * 3)
  const normals = new Float32Array(count * 3)
  const uvs = new Float32Array(count * 2)
  let at = 0
  for (const g of flat) {
    positions.set(g.getAttribute('position').array as Float32Array, at * 3)
    normals.set(g.getAttribute('normal').array as Float32Array, at * 3)
    const uv = g.getAttribute('uv')
    if (uv) uvs.set(uv.array as Float32Array, at * 2)
    at += g.getAttribute('position').count
  }
  const out = new BufferGeometry()
  out.setAttribute('position', new BufferAttribute(positions, 3))
  out.setAttribute('normal', new BufferAttribute(normals, 3))
  out.setAttribute('uv', new BufferAttribute(uvs, 2))
  return out
}

/**
 * The wheel inside the tyre. A steel wheel for a working car: a deep barrel with a rolled lip at each
 * edge, a dished centre pierced by eight slots and held on by six nuts round a hub cap, a valve stem,
 * and behind it the brake — a disc with its vanes showing at the rim and a hat bolted to the hub.
 */
function rim(radius: number, width: number, metal: Material, dark: Material, side: number): Group {
  const group = new Group()
  const r = radius * 0.64
  const w = width / 2
  const lathe = (points: Array<[number, number]>, material: Material, segments = 40): Mesh => {
    const g = new LatheGeometry(points.map(([rad, x]) => new Vector2(rad, x)), segments)
    g.rotateZ(Math.PI / 2)
    // Turned, the profile's own x runs toward −x: mirrored for the wheels of the other side, and then every
    // triangle is turned over, since a mirror turns them inside out.
    if (side > 0) {
      g.scale(-1, 1, 1)
      const index = g.index!.array
      for (let t = 0; t < index.length; t += 3) {
        const keep = index[t + 1]
        index[t + 1] = index[t + 2]
        index[t + 2] = keep
      }
    }
    const mesh = new Mesh(g, material)
    group.add(mesh)
    return mesh
  }
  // In the wheel's own terms: x runs from the inner edge (−w) to the face the world sees (+w).
  lathe([[r * 1.03, -w * 0.84], [r, -w * 0.78], [r * 0.9, -w * 0.5], [r * 0.9, w * 0.42], [r, w * 0.7], [r * 1.04, w * 0.8], [r * 1.04, w * 0.86], [r * 0.97, w * 0.86], [r * 0.93, w * 0.74]], metal)
  // The dished centre: from the barrel in to the hub, set back from the lip.
  lathe([[r * 0.93, w * 0.74], [r * 0.82, w * 0.52], [r * 0.5, w * 0.36], [r * 0.3, w * 0.44], [r * 0.3, w * 0.5], [0.001, w * 0.5]], metal)
  const face = side * w * 0.44
  for (let k = 0; k < 8; k++) {
    // A slot: a dark lozenge standing a hair proud of the dish, so it reads as a hole through it.
    const slot = new Mesh(new BoxGeometry(0.012, r * 0.2, r * 0.11), dark)
    const holder = new Group()
    holder.rotation.x = ((k + 0.5) / 8) * Math.PI * 2
    slot.position.set(side * w * 0.47, r * 0.66, 0)
    slot.rotation.z = side * 0.42
    holder.add(slot)
    group.add(holder)
  }
  for (let k = 0; k < 6; k++) {
    const nut = new CylinderGeometry(r * 0.045, r * 0.05, 0.03, 6)
    nut.rotateZ(Math.PI / 2)
    const mesh = new Mesh(nut, dark)
    const angle = (k / 6) * Math.PI * 2
    mesh.position.set(face + side * 0.025, Math.cos(angle) * r * 0.21, Math.sin(angle) * r * 0.21)
    group.add(mesh)
  }
  const cap = new CylinderGeometry(r * 0.1, r * 0.13, 0.05, 14)
  cap.rotateZ(Math.PI / 2)
  const hub = new Mesh(cap, metal)
  hub.position.x = face + side * 0.04
  const stem = new CylinderGeometry(0.006, 0.006, 0.045, 6)
  stem.rotateZ(Math.PI / 2)
  const valve = new Mesh(stem, dark)
  valve.position.set(side * w * 0.66, r * 0.86, 0)
  group.add(hub, valve)
  // The brake, inboard of the dish: disc, the gap between its two faces, and its hat.
  const inboard = -side * w * 0.05
  for (const [at, thick] of [[-0.011, 0.008], [0.011, 0.008]] as Array<[number, number]>) {
    const plate = new CylinderGeometry(r * 0.82, r * 0.82, thick, 36)
    plate.rotateZ(Math.PI / 2)
    const mesh = new Mesh(plate, metal)
    mesh.position.x = inboard + at
    group.add(mesh)
  }
  for (let k = 0; k < 24; k++) {
    const vane = new Mesh(new BoxGeometry(0.014, r * 0.3, 0.008), dark)
    const holder = new Group()
    holder.rotation.x = (k / 24) * Math.PI * 2
    vane.position.set(inboard, r * 0.66, 0)
    holder.add(vane)
    group.add(holder)
  }
  const hat = new CylinderGeometry(r * 0.42, r * 0.46, 0.06, 20)
  hat.rotateZ(Math.PI / 2)
  const bell = new Mesh(hat, dark)
  bell.position.x = inboard + side * 0.03
  group.add(bell)
  return group
}

/**
 * Room left over a tyre at rest, metres: close enough that the arch sits on the wheel and does not stand off it.
 * The suspension can go further than this on a hard landing; the wheel that is drawn stops just short of the
 * arch — see `axle` on the body — so the tyre never comes up through it.
 */
export const WELL = 0.068

/**
 * An arch over a wheel: one rolled lip following the top of the tyre from just above the sill on one side to
 * just above it on the other, pressed out of the flank and painted with it — part of the body, not a part on it.
 */
function arch(radius: number, material: Material): Group {
  const group = new Group()
  const r = radius + WELL + 0.015
  const lip = new TorusGeometry(r, 0.02, 8, 32, Math.PI)
  // The torus lies in the plane across the car; turned, it stands along it, open downward.
  lip.rotateY(Math.PI / 2)
  group.add(new Mesh(wearable(lip), material))
  return group
}

/** Gives a geometry the per-point record of how battered it is that the paint reads; all zero to begin with. */
function wearable<T extends BufferGeometry>(geometry: T): T {
  geometry.setAttribute('wear', new BufferAttribute(new Float32Array(geometry.getAttribute('position').count), 1))
  return geometry
}

export interface CarBody {
  group: Group
  /** One group per wheel, in the car's wheel order; the caller moves, steers and spins them. */
  wheels: Group[]
  headlamps: MeshStandardNodeMaterial
  tails: MeshStandardNodeMaterial
  /** Where the beams leave the nose, either side, in the car's frame. */
  beams: Array<[number, number, number]>
  /**
   * The whole car again as it need be from far off: body, glasshouse and four plain wheels, some six hundred
   * triangles in three finishes. Not in `group`; whoever draws the car shows one or the other.
   */
  far: Group
  /** Where the exhausts end, in the car's frame. */
  exhausts: Array<[number, number, number]>
  interior: Interior
  /** The two skins that dent. */
  shell: Mesh
  cabin: Mesh
  /** Parts that a hard enough blow nearby knocks off, with the strength it takes. */
  loose: Array<{ mesh: Mesh; strength: number }>
  /** Heights of the shoulder line and the underside in the car's frame. */
  belt: number
  floor: number
  /** Where the roof mount sits, in the car's frame. */
  mount: [number, number, number]
  /** How high a wheel's middle may be drawn in the car's frame before its tyre would meet the arch. */
  axle: number
}

/**
 * The car's bodywork, built from its physical dimensions: a low, wide four-door fastback with a
 * long sloping tail, a flat armoured roof with a hatch, thin light strips front and rear, exposed
 * arches and plates. An original shape; it stands until a restyled model replaces it.
 */
export function buildBody(spec: CarSpec, grime: MaterialSet, tyreRubber?: MaterialSet, pane?: MaterialSet): CarBody {
  const [hx, hy, hz] = spec.hull
  const bottom = spec.hullRise - hy
  const shape: Shape = { length: hz * 2 + 0.16, half: hx + 0.04, floor: bottom - 0.02, belt: bottom + 0.56, roof: bottom + 1.02 }
  const group = new Group()

  // Every finish carries its years: dust on what faces the sky, road film low down, chips and scratches.
  const axles = [-spec.front.ahead, -spec.rear.ahead]
  const paint = carPaint(0x7b8a88, grime, shape.floor, shape.belt, axles, -shape.length / 2)
  // Trim is a dusty mid-dark grey, not black: against pale paint black reads as a hole, grey as a part.
  const composite = worn(0x43484b, grime, 0.86, 0.05, 0.95)
  const glass = glassMaterial(grime, pane)
  const metal = worn(0x8b9096, grime, 0.36, 0.9, 0.6)
  const rubber = worn(0x0b0b0c, grime, 0.9, 0, 0.95)
  const accent = worn(0xd9a441, grime, 0.5, 0.3, 0.6)
  const headlamps = worn(0x202224, grime, 0.3, 0.1, 0.25, { hex: 0xfff3dc, intensity: 0 })
  const tails = worn(0x240505, grime, 0.3, 0.1, 0.25, { hex: 0xff1a0a, intensity: 0 })

  const add = (mesh: Mesh): Mesh => {
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
    return mesh
  }
  const box = (material: Material, w: number, h: number, d: number, x: number, y: number, z: number, tiltX = 0): Mesh => {
    const mesh = add(new Mesh(wearable(new BoxGeometry(w, h, d)), material))
    mesh.position.set(x, y, z)
    mesh.rotation.x = tiltX
    return mesh
  }

  const shellMesh = add(new Mesh(wearable(shell(shape, axles, 60, { inner: spec.front.halfTrack - 0.285 / 2 - 0.04, y: bottom + spec.wheelRadius, radius: spec.wheelRadius + WELL + 0.02 })), paint))
  const loose: CarBody['loose'] = []
  // Glass first, then a painted frame just inside it showing as pillars and roof where panels are laid over.
  const cabinMesh = add(new Mesh(wearable(cabin(shape, 0, 0)), glass))
  const top = shape.roof + 0.03
  box(paint, (shape.half - 0.4) * 2, 0.035, 1.02, 0, top + 0.012, 0.34)
  box(paint, (shape.half - 0.52) * 2, 0.03, 0.46, 0, top + 0.04, 0.2)
  box(paint, (shape.half - 0.52) * 2, 0.03, 0.46, 0, top + 0.04, 0.7)
  box(accent, 0.05, 0.034, 0.95, 0, top + 0.041, 0.45)
  for (const side of [-1, 1]) {
    // Pillars: windscreen, centre and rear-quarter, each leaning with the glass.
    box(paint, 0.07, 0.6, 0.075, side * (shape.half - 0.27), shape.belt + 0.26, -0.36, 0.62)
    box(paint, 0.06, 0.5, 0.09, side * (shape.half - 0.26), shape.belt + 0.25, 0.42)
    box(paint, 0.07, 0.72, 0.085, side * (shape.half - 0.3), shape.belt + 0.2, 1.18, -0.98)
    // Sill plate and mirror.
    // The sill plate runs from behind the front tyre to ahead of the rear one, clear of both.
    box(composite, 0.06, 0.13, Math.max(0.3, axles[1] - axles[0] - 2 * (spec.wheelRadius + 0.1)), side * (shape.half - 0.01), shape.floor + 0.14, (axles[0] + axles[1]) / 2)
    loose.push({ mesh: box(composite, 0.16, 0.09, 0.07, side * (shape.half + 0.07), shape.belt + 0.1, -0.5), strength: 0.18 })
    // Door and panel cuts, as thin dark lines standing a hair proud.
    for (const z of [-0.42, 0.44, 1.26]) box(composite, 0.012, 0.42, 0.014, side * (shape.half + 0.002), shape.belt - 0.26, z)
    box(composite, 0.012, 0.014, 1.7, side * (shape.half + 0.002), shape.belt - 0.06, 0.42)
  }

  // Nose: light strip, intake, splitter. Tail: full-width strip, diffuser, twin outlets.
  const noseZ = -shape.length / 2
  const tailZ = shape.length / 2
  box(composite, shape.half * 1.25, 0.16, 0.06, 0, shape.floor + 0.3, noseZ + 0.01)
  loose.push({ mesh: box(composite, shape.half * 1.45, 0.035, 0.3, 0, shape.floor + 0.2, noseZ + 0.06), strength: 0.45 })
  box(composite, shape.half * 1.6, 0.2, 0.07, 0, shape.floor + 0.42, tailZ - 0.01)
  box(composite, shape.half * 1.5, 0.04, 0.32, 0, shape.floor + 0.3, tailZ - 0.1)
  const beams: Array<[number, number, number]> = []
  for (const side of [-1, 1]) {
    // A headlamp unit: a dark housing let into the nose, two round lamps in it each behind a bright ring, a thin
    // running light along its top edge, a marker at its outer end, and two bars across the lot to keep stones off.
    const lampX = side * shape.half * 0.5
    const lampY = shape.belt - 0.25
    box(composite, 0.46, 0.15, 0.05, lampX, lampY, noseZ + 0.03)
    for (const dx of [-0.105, 0.105]) {
      const lens = new CylinderGeometry(0.052, 0.058, 0.035, 20)
      lens.rotateX(Math.PI / 2)
      const lamp = new Mesh(lens, headlamps)
      lamp.position.set(lampX + dx, lampY - 0.008, noseZ - 0.005)
      const ring = new Mesh(new TorusGeometry(0.058, 0.007, 6, 22), metal)
      ring.position.set(lampX + dx, lampY - 0.008, noseZ - 0.022)
      // The bowl behind the glass: a darker disc, so the lamp has depth when it is off.
      const bowl = new CylinderGeometry(0.03, 0.03, 0.01, 12)
      bowl.rotateX(Math.PI / 2)
      const back = new Mesh(bowl, metal)
      back.position.set(lampX + dx, lampY - 0.008, noseZ - 0.024)
      group.add(lamp, ring, back)
    }
    box(headlamps, 0.4, 0.014, 0.02, lampX, lampY + 0.062, noseZ - 0.002)
    box(headlamps, 0.04, 0.1, 0.04, side * shape.half * 0.8, lampY - 0.01, noseZ + 0.05)
    for (const dy of [-0.03, 0.022]) box(metal, 0.47, 0.009, 0.012, lampX, lampY + dy, noseZ - 0.034)
    beams.push([side * shape.half * 0.47, shape.belt - 0.22, noseZ])
    box(metal, 0.11, 0.07, 0.1, side * 0.34, shape.floor + 0.32, tailZ - 0.02)
  }
  // Tail: the strip right across, and at each end a cluster in a dark surround — three lamps side by side,
  // divided by thin ribs, with a small round reversing lamp below.
  box(tails, shape.half * 1.5, 0.022, 0.05, 0, shape.belt - 0.03, tailZ - 0.02)
  for (const side of [-1, 1]) {
    const x = side * shape.half * 0.66
    box(composite, 0.3, 0.14, 0.04, x, shape.belt - 0.12, tailZ - 0.012)
    for (const dx of [-0.092, 0, 0.092]) box(tails, 0.078, 0.1, 0.03, x + dx, shape.belt - 0.12, tailZ + 0.004)
    for (const dx of [-0.046, 0.046]) box(composite, 0.008, 0.12, 0.036, x + dx, shape.belt - 0.12, tailZ + 0.006)
    const lens = new CylinderGeometry(0.026, 0.026, 0.02, 14)
    lens.rotateX(Math.PI / 2)
    const reverse = new Mesh(lens, metal)
    reverse.position.set(x, shape.belt - 0.225, tailZ + 0.004)
    group.add(reverse)
  }

  // Roof gear: a sensor pod and a whip aerial.
  loose.push({ mesh: box(composite, 0.26, 0.07, 0.34, shape.half - 0.62, top + 0.07, 0.95), strength: 0.55 })
  loose.push({ mesh: box(metal, 0.012, 0.75, 0.012, -(shape.half - 0.5), top + 0.4, 1.05, -0.2), strength: 0.3 })
  // The small fixed parts, merged by finish.
  const lens = worn(0x0a0c0e, grime, 0.1, 0.3, 0.3, { hex: 0xd9a441, intensity: 0.35 })
  const dark = worn(0x1b1d20, grime, 0.5, 0.7, 0.6)
  group.add(...buildGreebles(shape, { composite, metal, dark, accent, rubber, lens }, axles, spec.front.halfTrack, spec.wheelRadius))
  // Underbody tray.
  // The undertray stops short of the tyres' inner faces.
  box(composite, shape.half * 1.14, 0.03, shape.length * 0.8, 0, shape.floor + 0.02, 0)

  // Wheels and arches.
  const wellDark = worn(0x101113, grime, 0.95, 0, 0.6)
  const wellInside = worn(0x101113, grime, 0.95, 0, 0.6)
  wellInside.side = BackSide
  const wheels: Group[] = []
  const width = 0.285
  const rubberMesh = tyre(spec.wheelRadius, width)
  for (const axle of [spec.front, spec.rear]) {
    for (const side of [-1, 1]) {
      const wheel = new Group()
      const tread = new Mesh(rubberMesh, tyreRubber ? surfaceMaterial(tyreRubber, { porosity: 0.3, depth: 0.012 }) : rubber)
      tread.castShadow = true
      wheel.add(tread, rim(spec.wheelRadius, width, metal, composite, side))
      mergeStatic(wheel, { deep: true })
      wheel.traverse((o) => (o.castShadow = true))
      wheels.push(wheel)
      group.add(wheel)
      const over = arch(spec.wheelRadius, paint)
      over.position.set(side * (shape.half + 0.075), bottom + spec.wheelRadius, -axle.ahead)
      over.traverse((o) => (o.castShadow = true))
      mergeStatic(over)
      group.add(over)
      // The wheel well: a dark box set into the flank so no paint shows behind the tyre.
      // The body is lower than the top of its tyres, so over each wheel it has a guard of its own: a half-round of
      // the body's own painted metal from inside the flank out over the tread, dark on its underside where the tyre
      // runs. Without it the tyre stood up through the bonnet line in a black box.
      const guard = new CylinderGeometry(spec.wheelRadius + WELL + 0.015, spec.wheelRadius + WELL + 0.015, 0.36, 32, 1, true, 0, Math.PI)
      guard.rotateZ(Math.PI / 2)
      const over2 = add(new Mesh(wearable(guard), paint))
      over2.position.set(side * (shape.half - 0.1), bottom + spec.wheelRadius, -axle.ahead)
      const hollow = new CylinderGeometry(spec.wheelRadius + WELL, spec.wheelRadius + WELL, 0.36, 32, 1, true, 0, Math.PI)
      hollow.rotateZ(Math.PI / 2)
      const well = add(new Mesh(wearable(hollow), wellInside))
      well.position.copy(over2.position)
      // The back of the well: a thin dark plate against the body's own wall, inboard of the tyre and clear of it.
      // (It was a block the width of the tyre, standing where the tyre is.)
      const tall = bottom + spec.wheelRadius * 2 + WELL - shape.floor
      const panel = add(new Mesh(wearable(new BoxGeometry(0.012, tall, (spec.wheelRadius + WELL) * 2)), wellDark))
      panel.position.set(side * (spec.front.halfTrack - width / 2 - 0.04 + 0.008), shape.floor + tall / 2, -axle.ahead)
    }
  }
  // The cabin, for the driver's view and for anyone looking in through the glass.
  const interior = buildInterior(grime, shape.floor, shape.belt, shape.roof, shape.half)
  // Everything fixed becomes one mesh per finish; what dents, falls off, turns or swings stays its own.
  mergeStatic(group, { keep: new Set<Object3D>([shellMesh, cabinMesh, ...loose.map((part) => part.mesh)]) })
  group.add(interior.group)

  const tailFloor = hullAt(shape, tailZ - 0.02).floor
  const exhausts: Array<[number, number, number]> = [
    [0.34, tailFloor + 0.08, tailZ + 0.12],
    [-0.34, tailFloor + 0.08, tailZ + 0.12],
  ]
  // From far off nothing smaller than a wheel can be seen: the same body cut into a dozen slices, the same
  // glasshouse, and a plain drum for each wheel where it sits at rest.
  const far = new Group()
  far.add(new Mesh(wearable(shell(shape, axles, 12)), paint), new Mesh(wearable(cabin(shape, 0, 0)), glass))
  for (const axle of [spec.front, spec.rear]) {
    for (const side of [-1, 1]) {
      const drum = new CylinderGeometry(spec.wheelRadius, spec.wheelRadius, width, 12)
      drum.rotateZ(Math.PI / 2)
      const wheel = new Mesh(drum, rubber)
      wheel.position.set(side * axle.halfTrack, spec.mountRise - (spec.freeLength - 0.1), -axle.ahead)
      far.add(wheel)
    }
  }
  far.traverse((o) => (o.castShadow = true))
  far.visible = false
  return { group, far, wheels, headlamps, tails, beams, exhausts, interior, shell: shellMesh, cabin: cabinMesh, loose, belt: shape.belt, floor: shape.floor, mount: [0, top + 0.055, 0.45], axle: bottom + spec.wheelRadius + WELL - 0.012 }
}
