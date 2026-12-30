import type { BodyPart } from '../game/economy'
import { float, mix, mrt, mx_noise_float, normalView, positionGeometry, positionWorld, screenUV, smoothstep, time, uniform, vec2, vec3, vec4, viewportSharedTexture } from 'three/tsl'
import { AdditiveBlending, BoxGeometry, ConeGeometry, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicNodeMaterial, TorusGeometry, Vector3, type Material, type Node } from 'three/webgpu'
import type { MaterialSet } from '../render/materials/procedural/bake'
import { mergeStatic } from '../render/merge'
import type { CarSpec } from './car'
import { worn } from './paint'

const UP = new Vector3(0, 1, 0)

/** A length of tube from one point to another. */
function tube(material: Material, a: [number, number, number], b: [number, number, number], radius: number, sides = 10): Mesh {
  const from = new Vector3(...a)
  const to = new Vector3(...b)
  const mesh = new Mesh(new CylinderGeometry(radius, radius, from.distanceTo(to), sides), material)
  mesh.position.copy(from).add(to).multiplyScalar(0.5)
  mesh.quaternion.setFromUnitVectors(UP, to.clone().sub(from).normalize())
  mesh.castShadow = true
  return mesh
}

export interface Fittings {
  /** The bar across the nose. */
  bar: Group
  /** One set of chains a wheel, in the wheel's own frame: front left, front right, rear left, rear right. */
  chains: Group[]
  /** The turbine under the tail, and its flame, which is scaled along z by how hard it burns. */
  jet: Group
  flame: Group
  /** How hard it burns, 0..1: the flame's own material reads it. */
  burn: { value: number }
  /** Where the flame leaves the pipe, in the car's frame. */
  nozzle: [number, number, number]
  /** Parts bolted on for carrying and for looks, each hidden until fitted. */
  body: Record<BodyPart, Group>
}

/**
 * What can be bolted to the car, each as its own part so it can be fitted and taken off.
 *
 * The bar: welded steel tube across the nose, as trucks carry in country where animals stand on the
 * road at night — two uprights off the chassis rails, a hoop over the top, a rail across the middle,
 * a loop round each headlamp, and a skid plate under it.
 *
 * Chains: a ring of chain either side of each tyre and a cross-link over the tread every hand's
 * breadth, to bite into loose ground the rubber only polishes.
 *
 * The jet: a small turbine pipe hung under the tail between the exhausts, with the flame it throws
 * when lit — a hard blue core in a paler sheath, beaded with the diamonds of a jet faster than sound.
 */
export function buildFittings(spec: CarSpec, grime: MaterialSet): Fittings {
  const [hx, hy, hz] = spec.hull
  const bottom = spec.hullRise - hy
  const steel = worn(0x17181a, grime, 0.5, 0.85, 0.7)
  const bright = worn(0x8d9196, grime, 0.34, 0.95, 0.5)
  const scorched = worn(0x3a2c26, grime, 0.42, 0.9, 0.35)

  // The bar. Forward is −z.
  const bar = new Group()
  const nose = -(hz + 0.1)
  const out = nose - 0.2
  const low = bottom + 0.1
  const mid = bottom + 0.38
  const high = bottom + 0.7
  for (const side of [-1, 1]) {
    const x = side * 0.36
    bar.add(tube(steel, [x, low, out], [x, high, out], 0.034))
    // Off the chassis rail, and braced back to it.
    bar.add(tube(steel, [x, low + 0.06, out], [x, low + 0.02, nose + 0.3], 0.03))
    bar.add(tube(steel, [x, mid, out], [x, mid - 0.1, nose + 0.22], 0.022))
    const plate = new Mesh(new BoxGeometry(0.12, 0.16, 0.02), steel)
    plate.position.set(x, low + 0.02, nose + 0.3)
    bar.add(plate)
    // The hoop comes down and back round the corner of the nose; a loop stands in front of the lamp.
    const corner = side * (hx - 0.02)
    bar.add(tube(steel, [x, high, out], [side * 0.62, high - 0.03, out + 0.02], 0.034))
    bar.add(tube(steel, [side * 0.62, high - 0.03, out + 0.02], [corner, mid + 0.14, nose + 0.12], 0.034))
    bar.add(tube(steel, [corner, mid + 0.14, nose + 0.12], [corner, mid - 0.1, nose + 0.2], 0.03))
    bar.add(tube(steel, [x, mid, out], [side * 0.62, mid, out + 0.03], 0.026))
    bar.add(tube(steel, [side * 0.62, mid, out + 0.03], [corner, mid - 0.1, nose + 0.2], 0.026))
    bar.add(tube(steel, [side * 0.62, mid, out + 0.03], [side * 0.62, high - 0.03, out + 0.02], 0.02))
  }
  bar.add(tube(steel, [-0.36, high, out], [0.36, high, out], 0.034))
  bar.add(tube(steel, [-0.36, mid, out], [0.36, mid, out], 0.03))
  bar.add(tube(steel, [-0.36, low, out], [0.36, low, out], 0.03))
  for (const x of [-0.18, 0, 0.18]) bar.add(tube(steel, [x, mid, out], [x, high, out], 0.014, 6))
  const skid = new Mesh(new BoxGeometry(0.78, 0.02, 0.36), steel)
  skid.position.set(0, low - 0.03, out + 0.16)
  skid.rotation.x = -0.32
  bar.add(skid)
  bar.traverse((o) => (o.castShadow = true))
  mergeStatic(bar)

  // Chains. A wheel's axle lies along x.
  const radius = spec.wheelRadius
  const width = 0.285
  const chains = [0, 1, 2, 3].map(() => {
    const set = new Group()
    for (const side of [-1, 1]) {
      const ring = new Mesh(new TorusGeometry(radius * 0.8, 0.011, 6, 40), bright)
      ring.rotation.y = Math.PI / 2
      ring.position.x = side * (width / 2 + 0.012)
      set.add(ring)
    }
    const links = 16
    for (let k = 0; k < links; k++) {
      const angle = (k / links) * Math.PI * 2
      const y = Math.cos(angle)
      const z = Math.sin(angle)
      // Over the tread, then down each wall of the tyre to its ring.
      set.add(tube(bright, [-(width / 2 + 0.012), y * (radius + 0.012), z * (radius + 0.012)], [width / 2 + 0.012, y * (radius + 0.012), z * (radius + 0.012)], 0.012, 6))
      for (const side of [-1, 1]) set.add(tube(bright, [side * (width / 2 + 0.012), y * (radius + 0.012), z * (radius + 0.012)], [side * (width / 2 + 0.012), y * radius * 0.8, z * radius * 0.8], 0.009, 5))
    }
    mergeStatic(set)
    return set
  })

  // The jet, under the tail on the centre line: a round pipe a hand and a half across. Backward is +z.
  const jet = new Group()
  const bore = 0.15
  const y = bottom + bore + 0.05
  const tail = hz + 0.02
  const pipe = new Mesh(new CylinderGeometry(bore, bore + 0.015, 0.7, 28, 1, true), scorched)
  pipe.rotation.x = Math.PI / 2
  pipe.position.set(0, y, tail - 0.22)
  const intake = new Mesh(new CylinderGeometry(bore + 0.015, 0.1, 0.18, 28), steel)
  intake.rotation.x = Math.PI / 2
  intake.position.set(0, y, tail - 0.66)
  const lip = new Mesh(new TorusGeometry(bore + 0.004, 0.016, 8, 28), bright)
  lip.position.set(0, y, tail + 0.13)
  const core = new Mesh(new ConeGeometry(0.075, 0.3, 16), steel)
  core.rotation.x = Math.PI / 2
  core.position.set(0, y, tail + 0.02)
  jet.add(pipe, intake, lip, core)
  for (const side of [-1, 1]) jet.add(tube(steel, [side * 0.11, y + 0.11, tail - 0.34], [side * 0.17, y + 0.27, tail - 0.34], 0.014, 6))
  for (const part of jet.children) part.castShadow = true
  ;(pipe.material as Material).side = DoubleSide

  // The flame: light, not a thing — added to what is behind it, never lit, never casting. A tube and not a spike:
  // as wide as the pipe where it leaves it, swelling a little as it meets the air, then torn and bent by it, the
  // further back the more. Seen edge-on it is thin and seen through its middle thick, as a body of burning gas is.
  const burn = uniform(0)
  const flame = new Group()
  const tubeOf = (): CylinderGeometry => new CylinderGeometry(1, 1, 1, 28, 28, true)
  // Along the flame, 0 at the pipe and 1 at its tip: the tube's own y, which lies along it.
  const along = positionGeometry.y.add(0.5)
  // The whole plume swings as one, slowly near the pipe and widely at the tail; over that it shivers, fast.
  const sway = (seed: number): Node<'float'> =>
    mx_noise_float(vec2(along.mul(2.2).sub(time.mul(6.5)), seed)).mul(0.75).add(mx_noise_float(vec2(along.mul(7).sub(time.mul(19)), seed + 9)).mul(0.25))
  const shaped = (radius: number, length: number, swell: number, loose: number): Node<'vec3'> => {
    const ragged = mx_noise_float(vec3(positionGeometry.x.mul(2.6), along.mul(5.5).sub(time.mul(15)), positionGeometry.z.mul(2.6))).mul(along).mul(loose * 1.6)
    const girth = float(radius).mul(smoothstep(0, 0.2, along).mul(swell).add(1)).mul(smoothstep(0.4, 1, along).mul(0.8).oneMinus()).mul(ragged.add(1))
    const drift = along.mul(along).mul(loose)
    return vec3(positionGeometry.x.mul(girth).add(sway(3).mul(drift)), positionGeometry.y.mul(length), positionGeometry.z.mul(girth).add(sway(41).mul(drift)))
  }
  // How squarely the gas is looked through: all of it through the middle, none along its edge.
  const through = normalView.z.abs()
  const sheath = (inner: boolean): Mesh => {
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, fog: false })
    const length = inner ? 1.25 : 2.3
    material.positionNode = inner ? shaped(bore * 0.62, length, 0.1, 0.1) : shaped(bore * 1.02, length, 0.45, 0.34)
    const streaks = mx_noise_float(vec3(positionGeometry.x.mul(5), along.mul(7).sub(time.mul(26)), positionGeometry.z.mul(5))).mul(0.5).add(0.5)
    // Diamonds: the bright knots standing in a jet faster than sound, closer together toward the tip.
    const knots = along.mul(along.mul(9).add(7)).sub(time.mul(1.5)).sin().mul(0.5).add(0.5).pow(3)
    const fade = smoothstep(0, 0.05, along).mul(smoothstep(inner ? 0.5 : 0.42, 1, along).oneMinus())
    // Blue where the fuel burns clean and hard, at the pipe; violet, then the orange of what is still burning as it cools.
    const clean = vec3(0.5, 0.78, 1.7)
    const violet = vec3(0.62, 0.3, 1.1)
    const amber = vec3(1.5, 0.52, 0.1)
    const tone = inner
      ? mix(vec3(1.5, 1.7, 2.3), clean, smoothstep(0, 0.6, along)).mul(knots.mul(1.3).add(0.7))
      : mix(mix(clean, violet, smoothstep(0.1, 0.45, along)), amber, smoothstep(0.38, 0.85, along)).mul(streaks.mul(1.1).add(0.25))
    material.colorNode = tone.mul(fade).mul(burn).mul(through.pow(inner ? 1.2 : 1.7)).mul(inner ? 2.4 : 1.5)
    material.mrtNode = mrt({ velocity: vec4(0, 0, 0, 0) })
    const mesh = new Mesh(tubeOf(), material)
    mesh.rotation.x = Math.PI / 2
    mesh.position.z = length / 2
    mesh.renderOrder = 4
    mesh.frustumCulled = false
    return mesh
  }
  // The heat of it: the air round the flame and behind it bends what is seen through it, and shakes.
  const haze = (): Mesh => {
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide, fog: false })
    const length = 4.2
    material.positionNode = shaped(bore * 2.6, length, 0.9, 0.5)
    const p = positionWorld.mul(5.5)
    const rising = time.mul(7)
    const bend = vec2(mx_noise_float(vec3(p.x, p.y.sub(rising), p.z)), mx_noise_float(vec3(p.x.add(31), p.y.sub(rising), p.z.add(17))))
    const strength = smoothstep(0, 0.08, along).mul(smoothstep(0.3, 1, along).oneMinus()).mul(through.pow(2)).mul(burn)
    material.colorNode = viewportSharedTexture(screenUV.add(bend.mul(strength).mul(0.012))).rgb
    material.opacityNode = smoothstep(0.02, 0.2, strength)
    material.mrtNode = mrt({ velocity: vec4(0, 0, 0, 0) })
    const mesh = new Mesh(tubeOf(), material)
    mesh.rotation.x = Math.PI / 2
    mesh.position.z = length / 2 - 0.15
    mesh.renderOrder = 3
    mesh.frustumCulled = false
    return mesh
  }
  flame.add(haze(), sheath(false), sheath(true))
  flame.position.set(0, y, tail + 0.1)
  flame.visible = false
  jet.add(flame)

  // Body parts: bolted on for carrying and for looks.
  const belt = bottom + 0.56
  const roof = bottom + 1.05
  const part = (build: (group: Group) => void): Group => {
    const group = new Group()
    build(group)
    group.traverse((o) => (o.castShadow = true))
    mergeStatic(group)
    group.visible = false
    return group
  }
  const slab = (group: Group, material: Material, sx: number, sy: number, sz: number, x: number, yy: number, z: number, lean = 0): void => {
    const mesh = new Mesh(new BoxGeometry(sx, sy, sz), material)
    mesh.position.set(x, yy, z)
    mesh.rotation.x = lean
    group.add(mesh)
  }
  const body = {
    // A tube frame round the edge of the roof — the middle is the mount's — with a bar of lamps across the front
    // and cans lashed along each side.
    rack: part((g) => {
      const y = roof + 0.11
      for (const side of [-1, 1]) {
        g.add(tube(steel, [side * 0.6, y, -0.22], [side * 0.6, y, 0.98], 0.016))
        g.add(tube(steel, [side * 0.6, y - 0.05, -0.22], [side * 0.6, y - 0.05, 0.98], 0.011))
        for (const z of [-0.2, 0.38, 0.96]) g.add(tube(steel, [side * 0.6, roof, z], [side * 0.6, y, z], 0.013, 6))
        // Two cans a side, strapped down.
        for (const z of [0.5, 0.78]) {
          slab(g, scorched, 0.13, 0.2, 0.24, side * 0.5, y + 0.11, z)
          slab(g, steel, 0.14, 0.012, 0.03, side * 0.5, y + 0.215, z)
        }
      }
      for (const z of [-0.22, 0.98]) g.add(tube(steel, [-0.6, y, z], [0.6, y, z], 0.016))
      g.add(tube(steel, [-0.56, y + 0.07, -0.26], [0.56, y + 0.07, -0.26], 0.013))
      for (const x of [-0.42, -0.14, 0.14, 0.42]) {
        const lamp = new Mesh(new CylinderGeometry(0.05, 0.055, 0.05, 14), bright)
        lamp.rotation.x = Math.PI / 2
        lamp.position.set(x, y + 0.07, -0.3)
        g.add(lamp)
      }
    }),
    // A flat plate with end plates, on two struts off the tail.
    wing: part((g) => {
      const y = belt + 0.4
      const z = hz - 0.12
      slab(g, steel, 1.5, 0.022, 0.3, 0, y, z, -0.09)
      slab(g, steel, 1.5, 0.012, 0.06, 0, y + 0.03, z + 0.15, -0.5)
      for (const side of [-1, 1]) {
        slab(g, steel, 0.014, 0.15, 0.34, side * 0.75, y - 0.02, z)
        g.add(tube(steel, [side * 0.42, belt + 0.02, z - 0.1], [side * 0.42, y, z - 0.02], 0.014, 6))
        g.add(tube(steel, [side * 0.42, belt + 0.02, z + 0.12], [side * 0.42, y - 0.01, z + 0.06], 0.012, 6))
      }
    }),
    // A tube along each sill, standing out past the doors, on three brackets.
    steps: part((g) => {
      for (const side of [-1, 1]) {
        const x = side * (hx + 0.14)
        const y = bottom + 0.09
        g.add(tube(bright, [x, y, -0.95], [x, y, 1.05], 0.032))
        g.add(tube(bright, [x, y, -0.95], [side * (hx - 0.02), y + 0.05, -1.08], 0.03))
        g.add(tube(bright, [x, y, 1.05], [side * (hx - 0.02), y + 0.05, 1.18], 0.03))
        for (const z of [-0.6, 0.05, 0.7]) g.add(tube(steel, [x, y, z], [side * (hx - 0.05), y + 0.06, z], 0.018, 6))
        slab(g, steel, 0.11, 0.008, 1.6, side * (hx + 0.07), y + 0.035, 0.05)
      }
    }),
    // The engine's air taken from roof height: a duct up the windscreen pillar with a head facing forward.
    snorkel: part((g) => {
      const x = hx - 0.02
      slab(g, steel, 0.1, 0.09, 0.3, x, belt - 0.02, -1.0)
      g.add(tube(steel, [x + 0.03, belt, -0.88], [x - 0.2, roof - 0.05, -0.34], 0.036))
      g.add(tube(steel, [x - 0.2, roof - 0.05, -0.34], [x - 0.2, roof + 0.16, -0.34], 0.036))
      slab(g, steel, 0.12, 0.12, 0.16, x - 0.2, roof + 0.2, -0.38)
      slab(g, scorched, 0.1, 0.1, 0.012, x - 0.2, roof + 0.2, -0.465)
      for (const dy of [0.25, 0.6]) slab(g, bright, 0.09, 0.02, 0.012, x - 0.07 - dy * 0.2, belt + dy * (roof - belt), -0.72 + dy * 0.36)
    }),
  }

  return { bar, chains, jet, flame, burn, nozzle: [0, y, tail + 0.16], body }
}
