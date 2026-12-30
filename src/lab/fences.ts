import { attribute, float, mix, mrt, mx_noise_float, positionWorld, smoothstep, uv, vec2, vec3, vec4, cameraPosition } from 'three/tsl'
import { CylinderGeometry, DoubleSide, Euler, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshStandardNodeMaterial, PlaneGeometry, Quaternion, Vector3, type Material } from 'three/webgpu'
import { FENCE } from '../world/gen/fences'

/** What a car did to a fence: where, and how hard it was going. */
export interface Flattened {
  x: number
  y: number
  z: number
  speed: number
}

const SQUARE = 48
const POST = 2.15

/**
 * Woven wire as it is: two sets of wires crossing in diamonds a hand across, galvanised grey where it is sound and
 * rust where it is not, with holes where the rust has gone through — more of both the older the run. Close to, every
 * wire is there; from far off the wires are finer than a pixel, and the mesh becomes the thin veil it then looks.
 */
function meshMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ side: DoubleSide, transparent: true, depthWrite: false, roughness: 0.6, metalness: 0.7 })
  const worn = attribute('wear', 'vec2')
  // The panel's own metres: across it and up it.
  const at = uv().mul(vec2(FENCE.section, FENCE.tall))
  const pitch = 0.062
  const one = at.x.add(at.y).div(pitch).fract().sub(0.5).abs()
  const other = at.x.sub(at.y).div(pitch).fract().sub(0.5).abs()
  const wire = smoothstep(0.34, 0.42, one.max(other))
  // Rust eats it in patches, and where it has eaten through there is nothing.
  const patch = mx_noise_float(vec3(at.x.mul(0.9).add(worn.y.mul(37)), at.y.mul(1.4), worn.y.mul(11))).mul(0.5).add(0.5)
  const rusted = smoothstep(0.35, 0.75, patch.sub(worn.x.mul(0.62)).add(0.31)).oneMinus().mul(worn.x.mul(1.2).min(1))
  const hole = smoothstep(0.02, 0.1, patch.sub(worn.x.sub(0.55).max(0).mul(0.9))).oneMinus()
  const far = smoothstep(9, 38, positionWorld.sub(cameraPosition).length())
  material.colorNode = mix(vec3(0.42, 0.44, 0.45), vec3(0.3, 0.14, 0.07), rusted).mul(mx_noise_float(at.mul(7)).mul(0.12).add(0.94))
  material.roughnessNode = mix(float(0.5), float(0.95), rusted)
  material.metalnessNode = mix(float(0.75), float(0.15), rusted)
  material.opacityNode = mix(wire, float(0.3), far).mul(hole.oneMinus())
  material.mrtNode = mrt({ velocity: vec4(0, 0, 0, 0) })
  return material
}

/**
 * The fences, drawn and knocked down. Every section is a panel of mesh between two posts; all the panels are one
 * drawing and all the posts another. A car that drives into a section takes it down — it goes over the way the car
 * was going, its posts with it, and pulls its neighbours part of the way — and it lies where it fell. Nothing here
 * stops a car: a fence checks it a little and is gone.
 */
export class Fences {
  readonly group = new Group()
  private readonly count: number
  private readonly panels: InstancedMesh | null = null
  private readonly posts: InstancedMesh | null = null
  /** How far over each section is, radians about its own line, and how far it is going. */
  private readonly lean: Float32Array
  private readonly goal: Float32Array
  private readonly squares = new Map<string, number[]>()
  private readonly moving = new Set<number>()
  private readonly matrix = new Matrix4()
  private readonly turn = new Quaternion()
  private readonly euler = new Euler(0, 0, 0, 'YZX')
  private readonly at = new Vector3()
  private readonly size = new Vector3(1, 1, 1)

  constructor(
    private readonly data: Float32Array,
    post: Material,
  ) {
    this.count = data.length / FENCE.stride
    this.lean = new Float32Array(this.count)
    this.goal = new Float32Array(this.count)
    if (this.count === 0) return
    const wear = new Float32Array(this.count * 2)
    for (let i = 0; i < this.count; i++) {
      const o = i * FENCE.stride
      const stands = data[o + 7]
      this.lean[i] = this.goal[i] = stands === 2 ? 0 : stands * 0.9
      wear[i * 2] = data[o + 6]
      wear[i * 2 + 1] = ((i * 0.6180339) % 1) + 0.01
      const key = `${Math.floor((data[o] + data[o + 3]) / 2 / SQUARE)},${Math.floor((data[o + 2] + data[o + 5]) / 2 / SQUARE)}`
      const list = this.squares.get(key)
      if (list) list.push(i)
      else this.squares.set(key, [i])
    }
    const panel = new PlaneGeometry(1, 1)
    panel.translate(0, 0.5, 0)
    panel.setAttribute('wear', new InstancedBufferAttribute(wear, 2))
    this.panels = new InstancedMesh(panel, meshMaterial(), this.count)
    this.panels.frustumCulled = false
    this.panels.receiveShadow = true
    this.panels.renderOrder = 2
    const pole = new CylinderGeometry(0.035, 0.04, 1, 6)
    pole.translate(0, 0.5, 0)
    this.posts = new InstancedMesh(pole, post, this.count * 2)
    this.posts.frustumCulled = false
    this.posts.castShadow = true
    this.posts.receiveShadow = true
    this.group.add(this.panels, this.posts)
    for (let i = 0; i < this.count; i++) this.place(i)
    this.panels.instanceMatrix.needsUpdate = true
    this.posts.instanceMatrix.needsUpdate = true
  }

  get sections(): number {
    return this.count
  }

  /** How many sections lie flat. */
  get down(): number {
    let n = 0
    for (let i = 0; i < this.count; i++) if (Math.abs(this.goal[i]) > 1.2) n++
    return n
  }

  /** Where a section's middle is, for looking at one. */
  where(i: number): { x: number; y: number; z: number; heading: number } {
    const o = i * FENCE.stride
    const d = this.data
    return { x: (d[o] + d[o + 3]) / 2, y: (d[o + 1] + d[o + 4]) / 2, z: (d[o + 2] + d[o + 5]) / 2, heading: Math.atan2(d[o + 5] - d[o + 2], d[o + 3] - d[o]) }
  }

  /** Writes one section's panel and its two posts as they stand now. */
  private place(i: number): void {
    const d = this.data
    const o = i * FENCE.stride
    const dx = d[o + 3] - d[o]
    const dy = d[o + 4] - d[o + 1]
    const dz = d[o + 5] - d[o + 2]
    const level = Math.hypot(dx, dz)
    // Turned to lie along its line, pitched to the fall of the ground between its posts, and leaned about that line.
    this.euler.set(this.lean[i], -Math.atan2(dz, dx), Math.atan2(dy, level))
    this.turn.setFromEuler(this.euler)
    const gone = d[o + 7] === 2
    // Its foot a hand into the ground, so that no light shows under it wherever the ground is not quite flat.
    this.matrix.compose(this.at.set((d[o] + d[o + 3]) / 2, (d[o + 1] + d[o + 4]) / 2 - 0.1, (d[o + 2] + d[o + 5]) / 2), this.turn, this.size.set(gone ? 0 : Math.hypot(level, dy), FENCE.tall + 0.1, 1))
    this.panels!.setMatrixAt(i, this.matrix)
    // Posts stand upright whatever the ground does, and go over with the mesh they hold.
    this.euler.set(this.lean[i], -Math.atan2(dz, dx), 0)
    this.turn.setFromEuler(this.euler)
    for (const end of [0, 1]) {
      this.matrix.compose(this.at.set(d[o + end * 3], d[o + end * 3 + 1] - 0.25, d[o + end * 3 + 2]), this.turn, this.size.set(1, POST + 0.25, 1))
      this.posts!.setMatrixAt(i * 2 + end, this.matrix)
    }
  }

  /**
   * The car at a place, going a way: every standing section it is on goes down, over to the side the car is going
   * to; the sections next along are dragged half over. Says what went down.
   */
  strike(x: number, z: number, vx: number, vz: number): Flattened[] {
    const out: Flattened[] = []
    const speed = Math.hypot(vx, vz)
    if (this.count === 0 || speed < 1.5) return out
    const cx = Math.floor(x / SQUARE)
    const cz = Math.floor(z / SQUARE)
    const d = this.data
    for (let sz = cz - 1; sz <= cz + 1; sz++) {
      for (let sx = cx - 1; sx <= cx + 1; sx++) {
        for (const i of this.squares.get(`${sx},${sz}`) ?? []) {
          if (Math.abs(this.goal[i]) > 1.2 || d[i * FENCE.stride + 7] === 2) continue
          const o = i * FENCE.stride
          const ax = d[o]
          const az = d[o + 2]
          const bx = d[o + 3] - ax
          const bz = d[o + 5] - az
          const t = Math.min(1, Math.max(0, ((x - ax) * bx + (z - az) * bz) / (bx * bx + bz * bz)))
          if (Math.hypot(x - ax - bx * t, z - az - bz * t) > 1.35) continue
          // Which side of its line the car is going to: the section falls that way.
          const side = bx * vz - bz * vx > 0 ? 1 : -1
          this.fell(i, side * 1.5)
          for (const next of [i - 1, i + 1]) {
            if (next < 0 || next >= this.count || Math.abs(this.goal[next]) > 0.8 || d[next * FENCE.stride + 7] === 2) continue
            // Only what it is joined to: the next section of the same run begins where this one ends.
            const n = next * FENCE.stride
            const joined = next > i ? Math.hypot(d[n] - d[o + 3], d[n + 2] - d[o + 5]) < 0.1 : Math.hypot(d[n + 3] - d[o], d[n + 5] - d[o + 2]) < 0.1
            if (joined) this.fell(next, side * 0.75)
          }
          out.push({ x: ax + bx * t, y: d[o + 1], z: az + bz * t, speed })
        }
      }
    }
    return out
  }

  private fell(i: number, to: number): void {
    this.goal[i] = to
    this.moving.add(i)
  }

  /** Moves what is falling. */
  update(dt: number): void {
    if (this.moving.size === 0 || !this.panels || !this.posts) return
    for (const i of this.moving) {
      const left = this.goal[i] - this.lean[i]
      const step = Math.sign(left) * Math.min(Math.abs(left), dt * 5.5)
      this.lean[i] += step
      if (Math.abs(this.goal[i] - this.lean[i]) < 1e-3) this.moving.delete(i)
      this.place(i)
    }
    this.panels.instanceMatrix.needsUpdate = true
    this.posts.instanceMatrix.needsUpdate = true
  }
}
