import { BoxGeometry, CylinderGeometry, Euler, Matrix4, Mesh, Quaternion, Vector3, type BufferGeometry, type Material } from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

/** Dimensions the whole body hangs from, in metres, in the car's own frame (−z forward, y up from the centre of mass). */
export interface Hull {
  length: number
  half: number
  /** Underside, beltline and roof heights. */
  floor: number
  belt: number
  roof: number
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** The lower body's cross-section at a station along the car: half-width, underside and shoulder height. */
export function hullAt(hull: Hull, z: number): { w: number; floor: number; belt: number } {
  const t = Math.min(1, Math.max(0, z / hull.length + 0.5))
  // Narrow and low at the nose, full through the middle, drawn in a little and kicked up at the tail.
  const nose = 1 - smooth(0, 0.2, t)
  const tail = smooth(0.84, 1, t)
  return {
    w: hull.half * (1 - 0.3 * nose * nose - 0.16 * tail * tail),
    floor: hull.floor + 0.2 * nose * nose + 0.24 * tail * tail,
    belt: hull.belt - 0.19 * nose - 0.02 * tail + 0.05 * smooth(0.55, 0.85, t),
  }
}

/** Collects small parts by finish and hands each finish back as one mesh, so a hundred bolts cost one draw. */
class Kit {
  private readonly parts = new Map<Material, BufferGeometry[]>()
  private readonly matrix = new Matrix4()
  private readonly turn = new Quaternion()
  private readonly euler = new Euler()
  private readonly at = new Vector3()
  private readonly one = new Vector3(1, 1, 1)

  private place(material: Material, geometry: BufferGeometry, x: number, y: number, z: number, rx: number, ry: number, rz: number): void {
    this.turn.setFromEuler(this.euler.set(rx, ry, rz))
    geometry.applyMatrix4(this.matrix.compose(this.at.set(x, y, z), this.turn, this.one))
    const list = this.parts.get(material)
    if (list) list.push(geometry)
    else this.parts.set(material, [geometry])
  }

  box(material: Material, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void {
    this.place(material, new BoxGeometry(w, h, d), x, y, z, rx, ry, rz)
  }

  /** A round bar or disc lying along an axis. */
  rod(material: Material, radius: number, length: number, x: number, y: number, z: number, axis: 'x' | 'y' | 'z', sides = 10, rx = 0): void {
    const geometry = new CylinderGeometry(radius, radius, length, sides)
    if (axis === 'x') geometry.rotateZ(Math.PI / 2)
    if (axis === 'z') geometry.rotateX(Math.PI / 2)
    this.place(material, geometry, x, y, z, rx, 0, 0)
  }

  meshes(): Mesh[] {
    return [...this.parts].map(([material, list]) => {
      const mesh = new Mesh(mergeGeometries(list), material)
      mesh.castShadow = true
      mesh.receiveShadow = true
      for (const g of list) g.dispose()
      return mesh
    })
  }
}

export interface Finishes {
  composite: Material
  metal: Material
  dark: Material
  accent: Material
  rubber: Material
  lens: Material
}

/**
 * Everything small that is fixed to the body: louvres, latches, wipers, grille bars, recovery hooks,
 * a winch, lamp pods, handles, fasteners round the arches and along the sills, rock sliders, cable
 * runs, gills, roof rails and a light bar, mud flaps, exhausts, a hitch, underbody plates.
 * `axles` are the stations of the wheels along the car, `track` their half-spacing, `radius` the tyre.
 */
export function buildGreebles(hull: Hull, f: Finishes, axles: number[], track: number, radius: number): Mesh[] {
  const kit = new Kit()
  const noseZ = -hull.length / 2
  const tailZ = hull.length / 2
  const top = hull.roof + 0.03
  const deck = (z: number): number => hullAt(hull, z).belt + 0.03
  const slope = (z: number): number => -Math.atan2(deck(z + 0.05) - deck(z - 0.05), 0.1)
  const sides = [-1, 1]

  // Bonnet: two banks of louvres, a raised intake with a mesh, pins, washer jets, edge fasteners.
  for (const side of sides) {
    for (let k = 0; k < 7; k++) {
      const z = -1.5 + k * 0.075
      kit.box(f.composite, 0.3, 0.012, 0.05, side * 0.36, deck(z) + 0.012, z, slope(z) - 0.5)
    }
    kit.box(f.dark, 0.33, 0.008, 0.56, side * 0.36, deck(-1.27) + 0.003, -1.27, slope(-1.27))
    kit.rod(f.metal, 0.016, 0.03, side * 0.5, deck(noseZ + 0.42) + 0.012, noseZ + 0.42, 'y', 8)
    kit.rod(f.dark, 0.006, 0.06, side * 0.5, deck(noseZ + 0.42) + 0.03, noseZ + 0.42, 'x', 6)
    kit.box(f.dark, 0.03, 0.012, 0.02, side * 0.22, deck(-0.86) + 0.008, -0.86)
    for (let k = 0; k < 6; k++) {
      const z = noseZ + 0.5 + k * 0.22
      kit.rod(f.metal, 0.007, 0.008, side * (hullAt(hull, z).w - 0.17), deck(z) - 0.012, z, 'y', 6)
    }
  }
  kit.box(f.composite, 0.34, 0.05, 0.62, 0, deck(-1.05) + 0.02, -1.05, slope(-1.05))
  kit.box(f.dark, 0.3, 0.04, 0.03, 0, deck(-1.36) + 0.022, -1.36, slope(-1.36))
  for (let k = 0; k < 5; k++) kit.box(f.metal, 0.006, 0.034, 0.012, -0.12 + k * 0.06, deck(-1.37) + 0.022, -1.372, slope(-1.37))

  // Wipers, resting at the foot of the windscreen.
  for (const side of sides) {
    kit.rod(f.dark, 0.014, 0.02, side * 0.3 - 0.12, deck(-0.66) + 0.02, -0.66, 'y', 8)
    kit.box(f.dark, 0.36, 0.01, 0.014, side * 0.3 + 0.05, deck(-0.64) + 0.028, -0.645, 0, 0.05)
    kit.box(f.rubber, 0.34, 0.016, 0.008, side * 0.3 + 0.05, deck(-0.63) + 0.022, -0.63, 0, 0.05)
  }

  // Nose: grille bars, a winch between two recovery hooks, four lamp pods on a bar, corner sensors.
  const nose = hullAt(hull, noseZ + 0.02)
  for (let k = 0; k < 5; k++) kit.box(f.dark, nose.w * 1.15, 0.012, 0.03, 0, nose.floor + 0.2 + k * 0.03, noseZ - 0.012)
  for (let k = 0; k < 9; k++) kit.box(f.composite, 0.008, 0.15, 0.02, -nose.w * 0.52 + (k * nose.w * 1.04) / 8, nose.floor + 0.26, noseZ - 0.02)
  kit.rod(f.metal, 0.045, 0.3, 0, nose.floor + 0.1, noseZ - 0.02, 'x', 14)
  kit.rod(f.dark, 0.06, 0.02, -0.16, nose.floor + 0.1, noseZ - 0.02, 'x', 14)
  kit.rod(f.dark, 0.06, 0.02, 0.16, nose.floor + 0.1, noseZ - 0.02, 'x', 14)
  kit.box(f.composite, 0.44, 0.03, 0.12, 0, nose.floor + 0.04, noseZ - 0.02)
  kit.box(f.metal, 0.2, 0.05, 0.016, 0, nose.floor + 0.1, noseZ - 0.085)
  for (const side of sides) {
    kit.box(f.accent, 0.035, 0.07, 0.09, side * 0.4, nose.floor + 0.09, noseZ - 0.03)
    kit.rod(f.accent, 0.03, 0.03, side * 0.4, nose.floor + 0.09, noseZ - 0.085, 'x', 10)
    kit.rod(f.dark, 0.012, 0.36, side * 0.3, nose.belt + 0.03, noseZ + 0.1, 'y', 8)
    kit.box(f.lens, 0.03, 0.02, 0.012, side * (nose.w - 0.07), nose.belt - 0.13, noseZ + 0.03)
  }
  kit.rod(f.dark, 0.016, 0.9, 0, nose.belt + 0.2, noseZ + 0.1, 'x', 8)
  for (const x of [-0.36, -0.13, 0.13, 0.36]) {
    kit.rod(f.dark, 0.055, 0.07, x, nose.belt + 0.26, noseZ + 0.09, 'z', 14)
    kit.rod(f.lens, 0.046, 0.012, x, nose.belt + 0.26, noseZ + 0.05, 'z', 14)
    kit.box(f.dark, 0.02, 0.03, 0.02, x, nose.belt + 0.21, noseZ + 0.1)
  }

  // Flanks.
  for (const side of sides) {
    const out = (z: number, inset = 0): number => side * (hullAt(hull, z).w + inset)
    // Door handles and their recesses, a filler cap on the left, a marker lamp ahead of each front wheel.
    for (const z of [-0.02, 0.84]) {
      kit.box(f.dark, 0.012, 0.05, 0.17, out(z, 0.002), hull.belt - 0.15, z)
      kit.box(f.metal, 0.018, 0.016, 0.13, out(z, 0.01), hull.belt - 0.15, z)
    }
    if (side < 0) {
      kit.rod(f.dark, 0.07, 0.012, out(1.55, 0.002), hull.belt - 0.16, 1.55, 'x', 16)
      kit.rod(f.metal, 0.045, 0.016, out(1.55, 0.006), hull.belt - 0.16, 1.55, 'x', 12)
    }
    kit.box(f.lens, 0.012, 0.022, 0.07, out(noseZ + 0.55, 0.001), hull.belt - 0.3, noseZ + 0.55)
    // Gills behind the front wheel, three slats in a frame.
    const gill = axles[0] + radius + 0.24
    kit.box(f.dark, 0.01, 0.17, 0.2, out(gill, 0.001), hull.belt - 0.27, gill)
    for (let k = 0; k < 3; k++) kit.box(f.composite, 0.02, 0.03, 0.18, out(gill, 0.008), hull.belt - 0.22 - k * 0.05, gill, 0, 0, side * 0.5)
    // Rock slider: a tube under the doors on three brackets, and the bolts of the sill plate above it.
    const from = axles[0] + radius + 0.14
    const to = axles[1] - radius - 0.14
    kit.rod(f.metal, 0.032, to - from, side * (hull.half + 0.07), hull.floor + 0.05, (from + to) / 2, 'z', 10)
    for (let k = 0; k < 3; k++) {
      const z = from + 0.12 + (k * (to - from - 0.24)) / 2
      kit.box(f.dark, 0.14, 0.03, 0.05, side * (hull.half + 0.01), hull.floor + 0.05, z)
    }
    for (let k = 0; k < 9; k++) kit.rod(f.metal, 0.008, 0.012, side * (hull.half + 0.022), hull.floor + 0.18, from + 0.06 + (k * (to - from - 0.12)) / 8, 'x', 6)
    // A cable conduit under the shoulder line, clamped every so often, dropping to a junction box at the back.
    kit.rod(f.dark, 0.011, 2.3, side * (hull.half + 0.012), hull.belt - 0.085, 0.5, 'z', 6)
    for (let k = 0; k < 6; k++) kit.box(f.metal, 0.02, 0.03, 0.018, side * (hull.half + 0.012), hull.belt - 0.085, -0.55 + k * 0.42)
    kit.box(f.composite, 0.03, 0.09, 0.12, out(1.72, 0.008), hull.belt - 0.13, 1.72)
    // Round each arch: a fastener per block, and a mud flap behind the tyre.
    for (const axle of axles) {
      const r = radius + 0.07
      for (let i = 0; i < 9; i++) {
        const a = Math.PI * (0.1 + (i / 8) * 0.8)
        kit.rod(f.metal, 0.009, 0.012, side * (hull.half + 0.035), hull.floor + 0.02 + radius - 0.16 + Math.sin(a) * r, axle + Math.cos(a) * r, 'x', 6)
      }
      kit.box(f.rubber, 0.26, 0.24, 0.012, side * (track - 0.01), hull.floor + 0.13, axle + radius + 0.1, 0.12)
      kit.box(f.metal, 0.26, 0.02, 0.016, side * (track - 0.01), hull.floor + 0.24, axle + radius + 0.098, 0.12)
    }
  }

  // Roof: rails on feet, a light bar over the windscreen, bolts round the hatch.
  for (const side of sides) {
    const x = side * (hull.half - 0.44)
    kit.rod(f.dark, 0.014, 1.2, x, top + 0.06, 0.45, 'z', 8)
    for (const z of [-0.1, 0.45, 1.0]) kit.box(f.dark, 0.035, 0.06, 0.05, x, top + 0.03, z)
    for (let k = 0; k < 5; k++) kit.rod(f.metal, 0.007, 0.01, side * (hull.half - 0.56), top + 0.058, 0.0 + k * 0.225, 'y', 6)
  }
  kit.box(f.dark, 0.86, 0.05, 0.07, 0, top + 0.05, -0.2)
  for (let k = 0; k < 8; k++) kit.box(f.lens, 0.085, 0.034, 0.012, -0.36 + k * 0.103, top + 0.05, -0.238)
  for (const x of [-0.38, 0.38]) kit.box(f.dark, 0.03, 0.05, 0.05, x, top + 0.02, -0.2)

  // Tail: exhausts in heat-stained shrouds, a hitch, recovery eyes, a plate recess, vents in the rear deck.
  const tail = hullAt(hull, tailZ - 0.02)
  for (const side of sides) {
    kit.rod(f.metal, 0.042, 0.16, side * 0.34, tail.floor + 0.08, tailZ + 0.02, 'z', 12)
    kit.rod(f.dark, 0.034, 0.17, side * 0.34, tail.floor + 0.08, tailZ + 0.022, 'z', 12)
    kit.box(f.composite, 0.13, 0.02, 0.14, side * 0.34, tail.floor + 0.135, tailZ - 0.02)
    kit.box(f.accent, 0.03, 0.06, 0.06, side * 0.56, tail.floor + 0.12, tailZ + 0.02)
    for (let k = 0; k < 5; k++) kit.box(f.composite, 0.26, 0.01, 0.035, side * 0.3, deck(tailZ - 0.5 + k * 0.06) + 0.012, tailZ - 0.5 + k * 0.06, -0.5)
  }
  kit.box(f.metal, 0.06, 0.06, 0.16, 0, tail.floor + 0.05, tailZ + 0.04)
  kit.rod(f.metal, 0.028, 0.05, 0, tail.floor + 0.1, tailZ + 0.1, 'y', 10)
  kit.box(f.dark, 0.34, 0.11, 0.012, 0, tail.floor + 0.3, tailZ + 0.03)
  kit.box(f.composite, 0.38, 0.014, 0.03, 0, tail.floor + 0.362, tailZ + 0.03)

  // Underneath, seen when the car rolls or from low down: cross-members, a guard under the nose, a silencer.
  for (let k = 0; k < 5; k++) kit.box(f.dark, hull.half * 1.5, 0.035, 0.07, 0, hull.floor - 0.005, -1.2 + k * 0.6)
  kit.box(f.metal, hull.half * 1.1, 0.012, 0.6, 0, hull.floor + 0.05, noseZ + 0.45, 0.22)
  for (const x of [-0.4, 0, 0.4]) for (const z of [0.22, 0.6]) kit.rod(f.dark, 0.012, 0.01, x, hull.floor + 0.045 + (z - 0.45) * -0.22, noseZ + z, 'y', 6)
  kit.rod(f.metal, 0.07, 0.5, 0.22, hull.floor - 0.03, 1.2, 'z', 12)
  kit.rod(f.metal, 0.022, 1.5, 0.22, hull.floor - 0.03, 0.3, 'z', 8)

  return kit.meshes()
}
