import { mergeStatic } from '../render/merge'
import { BoxGeometry, CylinderGeometry, Group, Mesh, TorusGeometry, type Material, type Object3D } from 'three/webgpu'
import type { MaterialSet } from '../render/materials/procedural/bake'
import { worn } from './paint'

export interface Interior {
  group: Group
  /** Turns with the road wheels. */
  wheel: Object3D
  /** Swing with speed and revs. */
  speedNeedle: Object3D
  revNeedle: Object3D
}

/** Where the driver's eyes are, in the car's frame. */
export const SEAT_EYE: [number, number, number] = [-0.37, 0.74, 0.33]

/** A needle sweeps this far, radians, from rest to full scale. */
export const NEEDLE_SWEEP = 4.2

/**
 * What the driver sits in: a floor, a dashboard with a hooded binnacle and two working dials, a
 * steering wheel on its column, a console between two seats, a bench behind, lined doors and roof,
 * a mirror and pedals. Built to be looked at from the driver's seat and through the glass.
 * `belt` and `roof` are the heights of the shoulder line and roof, `half` the body's half width.
 */
export function buildInterior(grime: MaterialSet, floor: number, belt: number, roof: number, half: number): Interior {
  const group = new Group()
  const plastic = worn(0x26292c, grime, 0.72, 0.05, 0.35)
  const soft = worn(0x33302b, grime, 0.93, 0, 0.45)
  const trim = worn(0x3a3d40, grime, 0.5, 0.6, 0.3)
  const dial = worn(0x0a0b0c, grime, 0.35, 0.1, 0.1, { hex: 0xd9a441, intensity: 0.5 })
  const mark = worn(0xd9a441, grime, 0.5, 0.2, 0.1, { hex: 0xd9a441, intensity: 1.8 })
  const glassy = worn(0x1b1f22, grime, 0.12, 0.3, 0.2)

  const box = (material: Material, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, parent: Object3D = group): Mesh => {
    const mesh = new Mesh(new BoxGeometry(w, h, d), material)
    mesh.position.set(x, y, z)
    mesh.rotation.x = rx
    mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }
  const inner = half - 0.2
  const deck = floor + 0.16

  // Floor, tunnel and the sills seen from inside.
  box(soft, inner * 2, 0.04, 2.3, 0, deck, 0.45)
  box(plastic, 0.24, 0.2, 1.9, 0, deck + 0.1, 0.35)
  for (const side of [-1, 1]) box(plastic, 0.1, 0.16, 2.2, side * (inner - 0.03), deck + 0.08, 0.45)

  // Dashboard: a shelf under the glass, a face toward the cabin, and a lower panel.
  box(plastic, inner * 2, 0.07, 0.5, 0, belt - 0.02, -0.42, -0.12)
  box(plastic, inner * 2, 0.26, 0.09, 0, belt - 0.16, -0.2, 0.2)
  box(soft, inner * 2, 0.2, 0.3, 0, belt - 0.36, -0.3, -0.5)
  // Vents and a centre screen.
  for (const x of [-inner + 0.16, 0.28, inner - 0.16]) box(trim, 0.2, 0.06, 0.02, x, belt - 0.1, -0.148, 0.2)
  box(glassy, 0.34, 0.2, 0.02, 0.02, belt - 0.14, -0.142, 0.2)
  box(trim, 0.36, 0.22, 0.015, 0.02, belt - 0.14, -0.15, 0.2)

  // Binnacle: a hood over two dials, each with a needle that swings.
  const driver = SEAT_EYE[0]
  box(plastic, 0.46, 0.05, 0.22, driver, belt + 0.07, -0.3, -0.18)
  for (const side of [-1, 1]) box(plastic, 0.03, 0.13, 0.2, driver + side * 0.23, belt + 0.02, -0.3)
  const needles: Object3D[] = []
  for (const side of [-1, 1]) {
    const face = new Mesh(new CylinderGeometry(0.085, 0.085, 0.012, 28), dial)
    face.rotation.x = Math.PI / 2 - 0.22
    face.position.set(driver + side * 0.105, belt - 0.015, -0.26)
    group.add(face)
    // Tick marks round the rim.
    for (let k = 0; k <= 8; k++) {
      const a = -NEEDLE_SWEEP / 2 + (k / 8) * NEEDLE_SWEEP
      const tick = box(mark, 0.006, 0.02, 0.004, Math.sin(a) * 0.07, 0.009, -Math.cos(a) * 0.07, 0, face)
      tick.rotation.set(Math.PI / 2, 0, -a)
    }
    const pivot = new Group()
    pivot.position.set(0, 0.012, 0)
    face.add(pivot)
    box(mark, 0.008, 0.004, 0.07, 0, 0, -0.03, 0, pivot)
    box(trim, 0.022, 0.008, 0.022, 0, 0, 0, 0, pivot)
    needles.push(pivot)
  }

  // Steering wheel on its column.
  const column = new Group()
  column.position.set(driver, belt - 0.07, -0.1)
  column.rotation.x = -0.38
  group.add(column)
  const shaft = new Mesh(new CylinderGeometry(0.03, 0.035, 0.3, 10), plastic)
  shaft.rotation.x = Math.PI / 2
  shaft.position.z = -0.15
  column.add(shaft)
  const wheel = new Group()
  column.add(wheel)
  const rim = new Mesh(new TorusGeometry(0.175, 0.016, 10, 36), soft)
  wheel.add(rim)
  box(plastic, 0.1, 0.07, 0.03, 0, 0, 0, 0, wheel)
  for (const a of [Math.PI / 2, -Math.PI / 2, Math.PI]) {
    const spoke = box(trim, 0.024, 0.17, 0.012, Math.sin(a) * 0.085, -Math.cos(a) * 0.085, 0, 0, wheel)
    spoke.rotation.z = a
  }
  box(mark, 0.03, 0.012, 0.018, 0, 0.175, 0, 0, wheel)

  // Console, gear lever, handbrake.
  box(plastic, 0.2, 0.14, 0.5, 0, deck + 0.25, 0.05)
  box(trim, 0.03, 0.14, 0.03, 0.02, deck + 0.39, 0.0, 0.25)
  box(plastic, 0.045, 0.045, 0.045, 0.02, deck + 0.47, -0.02)
  box(trim, 0.03, 0.03, 0.2, -0.05, deck + 0.34, 0.26, -0.25)

  // Two seats and a bench.
  const seat = (x: number, z: number, width: number): void => {
    box(soft, width, 0.12, 0.48, x, deck + 0.2, z, 0.08)
    box(soft, width, 0.56, 0.11, x, deck + 0.52, z + 0.27, -0.16)
    box(soft, width * 0.55, 0.17, 0.09, x, deck + 0.87, z + 0.33, -0.1)
    for (const side of [-1, 1]) box(soft, 0.07, 0.1, 0.44, x + side * (width / 2 - 0.02), deck + 0.25, z, 0.08)
  }
  seat(driver, 0.42, 0.5)
  seat(-driver, 0.42, 0.5)
  box(soft, inner * 2 - 0.1, 0.13, 0.46, 0, deck + 0.19, 1.2, 0.08)
  box(soft, inner * 2 - 0.1, 0.5, 0.11, 0, deck + 0.47, 1.45, -0.3)

  // Door cards with an armrest and a pull, and the roof lining with a mirror hung from it.
  for (const side of [-1, 1]) {
    box(soft, 0.035, belt - deck - 0.02, 1.9, side * (inner + 0.03), (belt + deck) / 2, 0.45)
    box(plastic, 0.07, 0.05, 0.6, side * (inner - 0.01), belt - 0.16, 0.35)
    box(trim, 0.015, 0.03, 0.14, side * (inner - 0.04), belt - 0.09, 0.15)
  }
  box(soft, (half - 0.42) * 2, 0.02, 1.0, 0, roof - 0.03, 0.4)
  box(plastic, 0.02, 0.07, 0.02, 0, roof - 0.07, -0.02)
  box(glassy, 0.2, 0.055, 0.012, 0, roof - 0.12, -0.02, -0.15)

  // Pedals.
  for (const [x, w] of [
    [driver - 0.13, 0.06],
    [driver + 0.0, 0.07],
    [driver + 0.14, 0.05],
  ]) box(trim, w, 0.1, 0.02, x, deck + 0.12, -0.46, -0.5)

  mergeStatic(group, { deep: true, keep: new Set<Object3D>([wheel, ...needles]) })
  return { group, wheel, speedNeedle: needles[0], revNeedle: needles[1] }
}
