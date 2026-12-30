import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { color, time, uv } from 'three/tsl'
import {
  AdditiveBlending,
  BoxGeometry,
  CircleGeometry,
  CylinderGeometry,
  Euler,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  Quaternion,
  SphereGeometry,
  SpotLight,
  TorusGeometry,
  Vector3,
  type BufferGeometry,
  type Material,
  type Scene,
} from 'three/webgpu'
import type { MaterialSet } from '../render/materials/procedural/bake'
import { worn } from '../vehicle/paint'
import type { Drone, DroneKind, Fleet } from './fleet'
import { SLING } from './sling'

type Part = 'hull' | 'dark' | 'disc' | 'beacon' | 'eye'

/** Collects shapes, each already moved into place, into one geometry per material. */
class Kit {
  private readonly parts: Record<Part, BufferGeometry[]> = { hull: [], dark: [], disc: [], beacon: [], eye: [] }

  put(part: Part, geometry: BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void {
    const g = geometry.index ? geometry.toNonIndexed() : geometry.clone()
    g.applyMatrix4(new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(rx, ry, rz)), new Vector3(1, 1, 1)))
    this.parts[part].push(g)
  }

  merged(part: Part): BufferGeometry | null {
    return this.parts[part].length > 0 ? mergeGeometries(this.parts[part]) : null
  }
}

/** A scout: a slim pod on four ducted rotors, a sensor ball under the nose, skids, an aerial. */
function scout(): Kit {
  const kit = new Kit()
  const pod = new CylinderGeometry(0.17, 0.2, 0.72, 8)
  kit.put('hull', pod, 0, 0, 0, Math.PI / 2, 0, Math.PI / 8)
  kit.put('hull', new BoxGeometry(0.2, 0.07, 0.34), 0, 0.15, 0.06)
  kit.put('dark', new BoxGeometry(0.26, 0.05, 0.2), 0, -0.19, 0.12)
  kit.put('eye', new SphereGeometry(0.085, 14, 10), 0, -0.14, -0.3)
  kit.put('dark', new CylinderGeometry(0.1, 0.1, 0.05, 12), 0, -0.1, -0.3)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * 0.44
      const z = sz * 0.4
      const arm = new BoxGeometry(0.5, 0.05, 0.07)
      kit.put('dark', arm, x * 0.5, 0.02, z * 0.5, 0, Math.atan2(-z, x), 0)
      kit.put('hull', new TorusGeometry(0.25, 0.028, 8, 22), x, 0.05, z, Math.PI / 2)
      kit.put('dark', new CylinderGeometry(0.045, 0.045, 0.09, 10), x, 0.04, z)
      kit.put('disc', new CircleGeometry(0.235, 20), x, 0.07, z, -Math.PI / 2)
      for (const a of [0, Math.PI / 2]) kit.put('dark', new BoxGeometry(0.5, 0.012, 0.022), x, 0.03, z, 0, a, 0)
    }
    kit.put('dark', new BoxGeometry(0.03, 0.03, 0.62), sx * 0.2, -0.27, 0)
    for (const z of [-0.2, 0.2]) kit.put('dark', new BoxGeometry(0.03, 0.13, 0.03), sx * 0.19, -0.21, z)
    kit.put('beacon', new BoxGeometry(0.035, 0.035, 0.035), sx * 0.69, 0.06, 0.4)
  }
  kit.put('dark', new BoxGeometry(0.012, 0.3, 0.012), 0.06, 0.32, 0.2)
  kit.put('beacon', new BoxGeometry(0.03, 0.03, 0.03), 0, 0.2, 0.2)
  return kit
}

/** A hauler: a long spine on six rotors with a caged load slung underneath. */
function hauler(): Kit {
  const kit = new Kit()
  kit.put('hull', new BoxGeometry(0.62, 0.3, 2.3), 0, 0, 0)
  kit.put('hull', new BoxGeometry(0.44, 0.2, 0.5), 0, 0.22, -0.7)
  kit.put('eye', new SphereGeometry(0.11, 14, 10), 0, -0.06, -1.2)
  for (const sx of [-1, 1]) {
    for (const z of [-0.95, 0, 0.95]) {
      const x = sx * 1.05
      kit.put('dark', new BoxGeometry(0.9, 0.08, 0.1), sx * 0.62, 0.05, z)
      kit.put('hull', new TorusGeometry(0.46, 0.045, 8, 26), x, 0.1, z, Math.PI / 2)
      kit.put('dark', new CylinderGeometry(0.07, 0.07, 0.14, 10), x, 0.08, z)
      kit.put('disc', new CircleGeometry(0.44, 24), x, 0.13, z, -Math.PI / 2)
      for (const a of [0, Math.PI / 2]) kit.put('dark', new BoxGeometry(0.92, 0.016, 0.03), x, 0.06, z, 0, a, 0)
    }
    kit.put('beacon', new BoxGeometry(0.05, 0.05, 0.05), sx * 1.52, 0.12, 0.95)
    // The cage and what is in it.
    for (const z of [-0.7, 0.7]) kit.put('dark', new BoxGeometry(0.04, 0.75, 0.04), sx * 0.42, -0.52, z)
    kit.put('dark', new BoxGeometry(0.04, 0.04, 1.44), sx * 0.42, -0.9, 0)
  }
  kit.put('hull', new BoxGeometry(0.72, 0.62, 1.2), 0, -0.56, 0)
  kit.put('dark', new BoxGeometry(0.88, 0.04, 1.44), 0, -0.9, 0)
  kit.put('beacon', new BoxGeometry(0.05, 0.05, 0.05), 0, 0.34, 0.9)
  return kit
}

/** How far off a drone of ordinary size is still drawn, metres. */
const SEEN = 900
/** The most rockets and grenades drawn at once. */
const SHELLS = 64
const UP = new Vector3(0, 1, 0)

/** Draws the whole fleet: one instanced mesh per material per kind of drone, however many there are. */
export class FleetRig {
  private readonly sets = new Map<DroneKind, { meshes: InstancedMesh[]; discs: InstancedMesh | null; drones: Drone[] }>()
  /** One searchlight, carried by whichever scout is watching the car at night: a real light, and the cone of it in the air. */
  private readonly lamp = new SpotLight(0xdfe8ff, 0, 140, 0.2, 0.5, 1.4)
  private readonly cone: Mesh
  private readonly gone = new Matrix4().makeScale(0, 0, 0)
  private readonly down = new Vector3()
  private readonly matrix = new Matrix4()
  private readonly turn = new Quaternion()
  private readonly lean = new Euler(0, 0, 0, 'YXZ')
  private readonly at = new Vector3()
  private readonly size = new Vector3(1, 1, 1)
  /** What the kinds carry: crates, the dark boxes of pods and chain links, grenade drums, and whatever is in the air. */
  private readonly crates: InstancedMesh
  private readonly boxes: InstancedMesh
  private readonly drums: InstancedMesh
  private readonly shells: InstancedMesh
  private readonly fleet: Fleet
  private readonly local = new Matrix4()
  private readonly placed = new Matrix4()
  private readonly along = new Vector3()
  private readonly spin = new Quaternion()

  constructor(scene: Scene, fleet: Fleet, grime: MaterialSet) {
    const hull = worn(0x4a5148, grime, 0.6, 0.35, 0.8)
    const dark = worn(0x101112, grime, 0.78, 0.2, 0.7)
    const disc = new MeshStandardNodeMaterial({ color: 0x0b0b0b, roughness: 0.9, transparent: true, opacity: 0.22, depthWrite: false, side: 2 })
    const eye = new MeshStandardNodeMaterial({ color: 0x0a0a0a, roughness: 0.15, emissive: 0xd9a441, emissiveIntensity: 1.6 })
    // Beacons blink together, a short flash each second and a half.
    const beacon = new MeshStandardNodeMaterial({ color: 0x1a0505 })
    beacon.emissiveNode = color(0xff2a14).mul(time.mul(0.66).fract().lessThan(0.12).select(9, 0.25))
    const materials: Record<Part, Material> = { hull, dark, disc, beacon, eye }

    for (const [kind, kit] of [
      ['scout', scout()],
      ['hauler', hauler()],
    ] as Array<[DroneKind, Kit]>) {
      const drones = fleet.drones.filter((d) => d.kind === kind)
      const meshes: InstancedMesh[] = []
      let discs: InstancedMesh | null = null
      for (const part of Object.keys(materials) as Part[]) {
        const geometry = kit.merged(part)
        if (!geometry || drones.length === 0) continue
        const mesh = new InstancedMesh(geometry, materials[part], drones.length)
        mesh.castShadow = part !== 'disc'
        mesh.frustumCulled = false
        if (part === 'disc') discs = mesh
        else meshes.push(mesh)
        scene.add(mesh)
      }
      this.sets.set(kind, { meshes, discs, drones })
    }
    this.fleet = fleet
    const carriers = fleet.drones.filter((d) => d.sling).length
    const make = (geometry: BoxGeometry | CylinderGeometry, material: Material, count: number): InstancedMesh => {
      const mesh = new InstancedMesh(geometry, material, Math.max(1, count))
      mesh.castShadow = true
      mesh.frustumCulled = false
      mesh.count = 0
      scene.add(mesh)
      return mesh
    }
    this.crates = make(new BoxGeometry(1, 1, 1), worn(0x6b4a2c, grime, 0.7, 0.3, 0.9), carriers)
    this.boxes = make(new BoxGeometry(1, 1, 1), dark, carriers * (SLING.links + 4) + fleet.drones.filter((d) => d.role === 'rocket').length * 2)
    this.drums = make(new CylinderGeometry(0.5, 0.5, 1, 14), dark, fleet.drones.filter((d) => d.role === 'grenade').length)
    this.shells = make(new CylinderGeometry(0.5, 0.5, 1, 8), hull, SHELLS)

    // The cone: seen from outside as a faint shaft, brighter toward the lamp.
    const shaft = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: 2, blending: AdditiveBlending })
    shaft.colorNode = color(0xcfdcff)
    shaft.opacityNode = uv().y.pow(2).mul(0.055)
    shaft.fog = false
    this.cone = new Mesh(new CylinderGeometry(0.06, 1, 1, 20, 1, true).translate(0, -0.5, 0), shaft)
    this.cone.visible = false
    this.cone.frustumCulled = false
    // The lamp is always in the scene, dark until wanted: adding and removing a light would have every material rebuilt.
    scene.add(this.lamp, this.lamp.target, this.cone)
  }

  /** A box or a drum fixed to a drone: at a place in the drone's own frame, of a size, turned with it. */
  private fix(mesh: InstancedMesh, x: number, y: number, z: number, sx: number, sy: number, sz: number): void {
    this.local.makeScale(sx, sy, sz).setPosition(x, y, z)
    mesh.setMatrixAt(mesh.count++, this.placed.multiplyMatrices(this.matrix, this.local))
  }

  /** A box from one point to another, as thick as given: a link of chain, a rocket. */
  private span(mesh: InstancedMesh, a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, thick: number, axis: Vector3): void {
    this.along.set(b.x - a.x, b.y - a.y, b.z - a.z)
    const long = this.along.length() || 1e-6
    this.spin.setFromUnitVectors(axis, this.along.divideScalar(long))
    this.placed.compose(this.at.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), this.spin, this.size.set(axis.x === 0 ? thick : long, axis.y === 0 ? thick : long, axis.z === 0 ? thick : long))
    mesh.setMatrixAt(mesh.count++, this.placed)
  }

  /**
   * What the kinds carry, and what is in the air: a carrier's chain and crate, a rocket craft's pods, a grenadier's
   * drum; and every rocket and grenade on its way.
   */
  private kit(eye: { x: number; y: number; z: number } | null, flying: ReadonlyArray<{ kind: 'rocket' | 'grenade'; x: number; y: number; z: number; vx: number; vy: number; vz: number }>): void {
    this.crates.count = this.boxes.count = this.drums.count = this.shells.count = 0
    for (const d of this.fleet.drones) {
      if (d.role === 'plain' || d.role === 'dodger') continue
      const s = d.state
      if (eye && Math.hypot(s.x - eye.x, s.y - eye.y, s.z - eye.z) > SEEN * Math.max(1, d.scale)) continue
      this.lean.set(-s.pitch, -s.yaw, -s.roll)
      this.turn.setFromEuler(this.lean)
      this.matrix.compose(this.at.set(s.x, s.y, s.z), this.turn, this.size.setScalar(d.scale))
      if (d.role === 'rocket') {
        // A pod either side, under the arms, pointing the way it faces.
        for (const side of [-1, 1]) this.fix(this.boxes, side * 0.95, -0.34, -0.1, 0.34, 0.3, 1.5)
      } else if (d.role === 'grenade') {
        // A drum under its belly, on its side.
        this.local.makeRotationZ(Math.PI / 2).scale(this.size.set(0.34, 0.42, 0.34)).setPosition(0, -0.2, 0)
        this.drums.setMatrixAt(this.drums.count++, this.placed.multiplyMatrices(this.matrix, this.local))
      } else if (d.sling) {
        const points = d.sling.points
        for (let i = 0; i < points.length - 1; i++) this.span(this.boxes, points[i], points[i + 1], i % 2 === 0 ? 0.075 : 0.05, UP)
        // The crate hangs the way the last of the chain hangs, and keeps the craft's own heading.
        const last = points[points.length - 1]
        const above = points[points.length - 2]
        this.along.set(above.x - last.x, above.y - last.y, above.z - last.z).normalize()
        this.spin.setFromUnitVectors(UP, this.along)
        this.turn.setFromAxisAngle(UP, -s.yaw).premultiply(this.spin)
        this.placed.compose(this.at.set(last.x, last.y, last.z), this.turn, this.size.set(...SLING.crate))
        this.crates.setMatrixAt(this.crates.count++, this.placed)
        // Four short legs of chain from the hook's end down to the crate's top corners.
        for (const [cx, cz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          this.down.set((cx * SLING.crate[0]) / 2.2, SLING.crate[1] / 2, (cz * SLING.crate[2]) / 2.2).applyQuaternion(this.turn).add(this.at)
          this.span(this.boxes, { x: above.x, y: above.y, z: above.z }, this.down, 0.04, UP)
        }
      }
    }
    for (const shell of flying) {
      if (this.shells.count >= SHELLS) break
      const speed = Math.hypot(shell.vx, shell.vy, shell.vz) || 1
      const long = shell.kind === 'rocket' ? 1.1 : 0.16
      const thick = shell.kind === 'rocket' ? 0.14 : 0.13
      const hx = (shell.vx / speed) * long * 0.5
      const hy = (shell.vy / speed) * long * 0.5
      const hz = (shell.vz / speed) * long * 0.5
      this.span(this.shells, { x: shell.x - hx, y: shell.y - hy, z: shell.z - hz }, { x: shell.x + hx, y: shell.y + hy, z: shell.z + hz }, thick, UP)
    }
    for (const mesh of [this.crates, this.boxes, this.drums, this.shells]) mesh.instanceMatrix.needsUpdate = true
  }

  set visible(visible: boolean) {
    for (const mesh of [this.crates, this.boxes, this.drums, this.shells]) mesh.visible = visible
    for (const set of this.sets.values()) {
      for (const mesh of set.meshes) mesh.visible = visible
      if (set.discs) set.discs.visible = visible
    }
    if (!visible) {
      this.lamp.intensity = 0
      this.cone.visible = false
    }
  }

  /**
   * Copies every drone's place and lean onto its instances. The blur of a rotor shows only while it
   * turns; one that has stopped shows its blades. `night` 0..1 and where the car is decide the
   * searchlight: after dark the scout that is watching the car lights it.
   */
  update(night = 0, car: { x: number; y: number; z: number } | null = null, eye: { x: number; y: number; z: number } | null = null, flying: ReadonlyArray<{ kind: 'rocket' | 'grenade'; x: number; y: number; z: number; vx: number; vy: number; vz: number }> = []): void {
    this.kit(eye, flying)
    let watcher: Drone | null = null
    for (const { meshes, discs, drones } of this.sets.values()) {
      // Only those near enough to be more than a speck are drawn at all: the rest of the fleet is somewhere over
      // the map, and every one of them drawn is its whole model again, in the picture and in every shadow.
      let shown = 0
      for (const d of drones) {
        const s = d.state
        if (d.mode === 'inspect' && d.kind === 'scout' && !watcher) watcher = d
        if (eye && Math.hypot(s.x - eye.x, s.y - eye.y, s.z - eye.z) > SEEN * Math.max(1, d.scale)) continue
        // Nose down when pushing forward, leaning into the turn; the model faces −z as built.
        this.lean.set(-s.pitch, -s.yaw, -s.roll)
        this.turn.setFromEuler(this.lean)
        this.matrix.compose(this.at.set(s.x, s.y, s.z), this.turn, this.size.setScalar(d.scale))
        for (const mesh of meshes) mesh.setMatrixAt(shown, this.matrix)
        discs?.setMatrixAt(shown, d.power > 0.3 ? this.matrix : this.gone)
        shown++
      }
      for (const mesh of meshes) {
        mesh.count = shown
        mesh.instanceMatrix.needsUpdate = true
      }
      if (discs) {
        discs.count = shown
        discs.instanceMatrix.needsUpdate = true
      }
    }
    const lit = watcher !== null && car !== null && night > 0.35
    this.cone.visible = lit
    if (!lit || !watcher || !car) {
      this.lamp.intensity = 0
      return
    }
    const w = (watcher as Drone).state
    this.lamp.position.set(w.x, w.y - 0.15, w.z)
    this.lamp.target.position.set(car.x, car.y, car.z)
    this.lamp.intensity = 2600 * Math.min(1, (night - 0.35) * 3)
    // The shaft runs from the lamp to the car, widening as the beam does.
    this.down.set(car.x - w.x, car.y - w.y + 0.15, car.z - w.z)
    const reach = this.down.length()
    this.cone.position.copy(this.lamp.position)
    this.cone.quaternion.setFromUnitVectors(this.at.set(0, -1, 0), this.down.normalize())
    const wide = Math.tan(0.2) * reach
    this.cone.scale.set(wide, reach, wide)
  }
}
