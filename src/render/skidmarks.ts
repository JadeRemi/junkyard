import { attribute, mrt, smoothstep, vec4 } from 'three/tsl'
import { BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Mesh, MeshBasicNodeMaterial, Sphere, Vector3, type Scene } from 'three/webgpu'

const SEGMENTS = 6000
const WIDTH = 0.36
const GAP = 0.35

interface Trail {
  active: boolean
  x: number
  y: number
  z: number
  lx: number
  lz: number
  /** Metres laid since the pen last came down. */
  run: number
}

/**
 * Black rubber laid where a tyre slides. One ribbon per wheel written into a shared ring of quads:
 * when the ring is full the oldest marks are overwritten.
 */
export class Skidmarks {
  private readonly positions: BufferAttribute
  private readonly shade: BufferAttribute
  private readonly trails: Trail[] = []
  private next = 0

  constructor(scene: Scene, wheels: number) {
    const geometry = new BufferGeometry()
    this.positions = new BufferAttribute(new Float32Array(SEGMENTS * 4 * 3), 3)
    this.shade = new BufferAttribute(new Float32Array(SEGMENTS * 4 * 4), 4)
    this.positions.setUsage(DynamicDrawUsage)
    this.shade.setUsage(DynamicDrawUsage)
    const indices = new Uint32Array(SEGMENTS * 6)
    for (let i = 0; i < SEGMENTS; i++) indices.set([i * 4, i * 4 + 2, i * 4 + 1, i * 4 + 1, i * 4 + 2, i * 4 + 3], i * 6)
    geometry.setAttribute('position', this.positions)
    geometry.setAttribute('shade', this.shade)
    // Where across the strip each corner is: 0 one edge, 1 the other. The mark is strongest down its middle and fades out to nothing at its edges.
    const across = new Float32Array(SEGMENTS * 4)
    for (let i = 0; i < SEGMENTS; i++) across.set([0, 1, 0, 1], i * 4)
    geometry.setAttribute('across', new BufferAttribute(across, 1))
    // The strip is everywhere the car has been: it is never out of view as a whole, and its bounds are never worked out.
    geometry.boundingSphere = new Sphere(new Vector3(), 1e7)
    geometry.setIndex(new BufferAttribute(indices, 1))
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })
    // Its colour and how much of it shows are read straight from its own data, not left to the renderer's handling of vertex colours.
    const shade = attribute('shade', 'vec4')
    material.colorNode = shade.rgb
    const fromMiddle = attribute('across', 'float').mul(2).sub(1).abs()
    material.opacityNode = shade.a.mul(smoothstep(1, 0.35, fromMiddle))
    // Seen from above, always — whichever way round the wheel that laid it was going.
    material.side = DoubleSide
    material.fog = false
    material.mrtNode = mrt({ velocity: vec4(0, 0, 0, 0) })
    const mesh = new Mesh(geometry, material)
    mesh.frustumCulled = false
    mesh.renderOrder = 5
    scene.add(mesh)
    for (let i = 0; i < wheels; i++) this.trails.push({ active: false, x: 0, y: 0, z: 0, lx: 0, lz: 0, run: 0 })
  }

  /**
   * Call every frame for every wheel: `strength` 0 lifts the pen, above 0 lays a mark that dark.
   * `earth` makes it a track pressed into loose ground — darker damp soil turned up — and not rubber.
   */
  mark(wheel: number, x: number, y: number, z: number, strength: number, earth = false): void {
    const t = this.trails[wheel]
    if (strength <= 0) {
      t.active = false
      return
    }
    if (!t.active) {
      Object.assign(t, { active: true, x, y, z, lx: 0, lz: 0, run: 0 })
      return
    }
    const dx = x - t.x
    const dz = z - t.z
    const d = Math.hypot(dx, dz)
    if (d < GAP) return
    if (d > 6) {
      Object.assign(t, { x, y, z, lx: 0, lz: 0 })
      return
    }
    const sx = (-dz / d) * (WIDTH / 2)
    const sz = (dx / d) * (WIDTH / 2)
    const px = t.lx === 0 && t.lz === 0 ? sx : t.lx
    const pz = t.lx === 0 && t.lz === 0 ? sz : t.lz
    const i = this.next
    this.next = (this.next + 1) % SEGMENTS
    const lift = earth ? 0.035 : 0.014
    this.positions.setXYZ(i * 4, t.x - px, t.y + lift, t.z - pz)
    this.positions.setXYZ(i * 4 + 1, t.x + px, t.y + lift, t.z + pz)
    this.positions.setXYZ(i * 4 + 2, x - sx, y + lift, z - sz)
    this.positions.setXYZ(i * 4 + 3, x + sx, y + lift, z + sz)
    // In earth the tread shows: every other stretch of the track is pressed a little less dark, like the blocks of a tyre.
    t.run += d
    // It comes in over its first two metres: a mark has no square end.
    const a = Math.min(0.95, strength) * (earth && i % 2 === 0 ? 0.8 : 1) * Math.min(1, t.run / 2)
    for (let k = 0; k < 4; k++) {
      if (earth) this.shade.setXYZW(i * 4 + k, 0.06, 0.045, 0.03, a)
      else this.shade.setXYZW(i * 4 + k, 0.012, 0.012, 0.014, a)
    }
    // Only the quad just written goes to the graphics card, not the whole ring.
    this.positions.addUpdateRange(i * 12, 12)
    this.shade.addUpdateRange(i * 16, 16)
    this.positions.needsUpdate = true
    this.shade.needsUpdate = true
    Object.assign(t, { x, y, z, lx: sx, lz: sz })
  }
}
