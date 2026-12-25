import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshStandardNodeMaterial,
  Vector2,
  type Material,
} from 'three/webgpu'
import type { MaterialSet } from '../render/materials/procedural/bake'
import type { CarSpec } from './car'
import { buildGreebles, hullAt, type Hull } from './greebles'
import { buildInterior, type Interior } from './interior'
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

/** The lower body: nose, flanks, tail and the flat decks ahead of and behind the cabin. */
function shell(shape: Shape): BufferGeometry {
  const sections: Array<{ z: number; ring: Ring }> = []
  const stations = 30
  for (let s = 0; s <= stations; s++) {
    const t = s / stations
    const z = -shape.length / 2 + t * shape.length
    const { w, floor, belt } = hullAt(shape, z)
    const crown = 0.035
    const chamfer = 0.13
    const tuck = 0.07
    const half: Ring = [
      [0, floor],
      [w * 0.55, floor],
      [w - tuck - 0.04, floor + 0.01],
      [w - 0.02, floor + 0.09],
      [w, floor + 0.2],
      [w, lerp(floor + 0.2, belt - chamfer, 0.5)],
      [w - 0.005, belt - chamfer],
      [w - 0.05, belt - chamfer * 0.35],
      [w - chamfer, belt],
      [w * 0.5, belt + crown * 0.7],
      [0, belt + crown],
    ]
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
    new Vector2(radius * 0.8, -w * 0.98),
    new Vector2(radius * 0.94, -w),
    new Vector2(radius * 0.99, -w * 0.82),
    new Vector2(radius, -w * 0.6),
    new Vector2(radius, w * 0.6),
    new Vector2(radius * 0.99, w * 0.82),
    new Vector2(radius * 0.94, w),
    new Vector2(radius * 0.8, w * 0.98),
    new Vector2(rim, w * 0.82),
  ]
  const geometry = new LatheGeometry(profile, 40)
  geometry.rotateZ(Math.PI / 2)
  return geometry
}

/** The wheel inside the tyre: a dished barrel, five spokes, a hub, and the brake disc behind them. */
function rim(radius: number, width: number, metal: Material, dark: Material, side: number): Group {
  const group = new Group()
  const r = radius * 0.64
  const w = width / 2
  const barrel = new LatheGeometry([new Vector2(r, -w * 0.8), new Vector2(r * 0.93, -w * 0.5), new Vector2(r * 0.93, w * 0.5), new Vector2(r, w * 0.8)], 32)
  barrel.rotateZ(Math.PI / 2)
  group.add(new Mesh(barrel, metal))
  const face = side * w * 0.55
  for (let i = 0; i < 5; i++) {
    const spoke = new Mesh(new BoxGeometry(0.035, r * 0.92, 0.07), metal)
    spoke.position.set(face, 0, 0)
    const holder = new Group()
    holder.rotation.x = (i / 5) * Math.PI * 2
    spoke.position.y = r * 0.48
    holder.add(spoke)
    group.add(holder)
  }
  const hub = new CylinderGeometry(r * 0.24, r * 0.28, 0.06, 16)
  hub.rotateZ(Math.PI / 2)
  const cap = new Mesh(hub, metal)
  cap.position.x = face
  const disc = new CylinderGeometry(r * 0.8, r * 0.8, 0.025, 28)
  disc.rotateZ(Math.PI / 2)
  const brake = new Mesh(disc, dark)
  brake.position.x = side * w * 0.1
  group.add(cap, brake)
  return group
}

/** An arch over a wheel: a band of short blocks following the top of the tyre, standing proud of the flank. */
function arch(radius: number, material: Material): Group {
  const group = new Group()
  const r = radius + 0.07
  const pieces = 11
  for (let i = 0; i < pieces; i++) {
    const a = Math.PI * (0.06 + (i / (pieces - 1)) * 0.88)
    const block = new Mesh(new BoxGeometry(0.09, 0.07, (Math.PI * r * 0.88) / (pieces - 1) + 0.02), material)
    block.position.set(0, Math.sin(a) * r, Math.cos(a) * r)
    block.rotation.x = -(a - Math.PI / 2)
    group.add(block)
  }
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
}

/**
 * The car's bodywork, built from its physical dimensions: a low, wide four-door fastback with a
 * long sloping tail, a flat armoured roof with a hatch, thin light strips front and rear, exposed
 * arches and plates. An original shape; it stands until a restyled model replaces it.
 */
export function buildBody(spec: CarSpec, grime: MaterialSet): CarBody {
  const [hx, hy, hz] = spec.hull
  const bottom = spec.hullRise - hy
  const shape: Shape = { length: hz * 2 + 0.16, half: hx + 0.04, floor: bottom - 0.02, belt: bottom + 0.56, roof: bottom + 1.02 }
  const group = new Group()

  // Every finish carries its years: dust on what faces the sky, road film low down, chips and scratches.
  const axles = [-spec.front.ahead, -spec.rear.ahead]
  const paint = carPaint(0x39434a, grime, shape.floor, shape.belt, axles, -shape.length / 2)
  const composite = worn(0x121416, grime, 0.8, 0.1, 0.8)
  const glass = glassMaterial(grime)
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

  const shellMesh = add(new Mesh(wearable(shell(shape)), paint))
  const loose: CarBody['loose'] = []
  // Glass first, then a painted frame just inside it showing as pillars and roof where panels are laid over.
  const cabinMesh = add(new Mesh(wearable(cabin(shape, 0, 0)), glass))
  const top = shape.roof + 0.03
  box(paint, (shape.half - 0.4) * 2, 0.035, 1.02, 0, top + 0.012, 0.34)
  box(composite, (shape.half - 0.52) * 2, 0.03, 0.46, 0, top + 0.04, 0.2)
  box(composite, (shape.half - 0.52) * 2, 0.03, 0.46, 0, top + 0.04, 0.7)
  box(accent, 0.05, 0.034, 0.95, 0, top + 0.041, 0.45)
  for (const side of [-1, 1]) {
    // Pillars: windscreen, centre and rear-quarter, each leaning with the glass.
    box(paint, 0.07, 0.6, 0.075, side * (shape.half - 0.27), shape.belt + 0.26, -0.36, 0.62)
    box(paint, 0.06, 0.5, 0.09, side * (shape.half - 0.26), shape.belt + 0.25, 0.42)
    box(paint, 0.07, 0.72, 0.085, side * (shape.half - 0.3), shape.belt + 0.2, 1.18, -0.98)
    // Sill plate and mirror.
    box(composite, 0.06, 0.13, shape.length * 0.5, side * (shape.half - 0.01), shape.floor + 0.14, 0.05)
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
    box(headlamps, 0.36, 0.035, 0.05, side * shape.half * 0.47, shape.belt - 0.22, noseZ + 0.035)
    box(headlamps, 0.05, 0.12, 0.05, side * shape.half * 0.66, shape.belt - 0.26, noseZ + 0.06)
    beams.push([side * shape.half * 0.47, shape.belt - 0.22, noseZ])
    box(metal, 0.11, 0.07, 0.1, side * 0.34, shape.floor + 0.32, tailZ - 0.02)
  }
  box(tails, shape.half * 1.5, 0.03, 0.05, 0, shape.belt - 0.03, tailZ - 0.02)
  for (const side of [-1, 1]) box(tails, 0.05, 0.13, 0.05, side * shape.half * 0.72, shape.belt - 0.09, tailZ - 0.03)

  // Roof gear: a sensor pod and a whip aerial.
  loose.push({ mesh: box(composite, 0.26, 0.07, 0.34, shape.half - 0.62, top + 0.07, 0.95), strength: 0.55 })
  loose.push({ mesh: box(metal, 0.012, 0.75, 0.012, -(shape.half - 0.5), top + 0.4, 1.05, -0.2), strength: 0.3 })
  // The small fixed parts, merged by finish.
  const lens = worn(0x0a0c0e, grime, 0.1, 0.3, 0.3, { hex: 0xd9a441, intensity: 0.35 })
  const dark = worn(0x1b1d20, grime, 0.5, 0.7, 0.6)
  group.add(...buildGreebles(shape, { composite, metal, dark, accent, rubber, lens }, axles, spec.front.halfTrack, spec.wheelRadius))
  // Underbody tray.
  box(composite, shape.half * 1.5, 0.03, shape.length * 0.8, 0, shape.floor + 0.02, 0)

  // Wheels and arches.
  const wheels: Group[] = []
  const width = 0.285
  const rubberMesh = tyre(spec.wheelRadius, width)
  for (const axle of [spec.front, spec.rear]) {
    for (const side of [-1, 1]) {
      const wheel = new Group()
      const tread = new Mesh(rubberMesh, rubber)
      tread.castShadow = true
      wheel.add(tread, rim(spec.wheelRadius, width, metal, composite, side))
      wheel.traverse((o) => (o.castShadow = true))
      wheels.push(wheel)
      group.add(wheel)
      const over = arch(spec.wheelRadius, composite)
      over.position.set(side * (shape.half - 0.015), bottom + spec.wheelRadius - 0.16, -axle.ahead)
      over.traverse((o) => (o.castShadow = true))
      group.add(over)
      // The wheel well: a dark box set into the flank so no paint shows behind the tyre.
      box(composite, 0.34, spec.wheelRadius * 1.75, spec.wheelRadius * 2.5, side * (shape.half - 0.17), bottom + spec.wheelRadius * 0.82, -axle.ahead)
    }
  }
  // The cabin, for the driver's view and for anyone looking in through the glass.
  const interior = buildInterior(grime, shape.floor, shape.belt, shape.roof, shape.half)
  group.add(interior.group)

  return { group, wheels, headlamps, tails, beams, interior, shell: shellMesh, cabin: cabinMesh, loose, belt: shape.belt, floor: shape.floor, mount: [0, top + 0.055, 0.45] }
}
