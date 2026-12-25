import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, MeshBasicNodeMaterial, type Scene } from 'three/webgpu'

const SEGMENTS = 1600
const WIDTH = 0.24
const GAP = 0.35

interface Trail {
  active: boolean
  x: number
  y: number
  z: number
  lx: number
  lz: number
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
    geometry.setAttribute('color', this.shade)
    geometry.setIndex(new BufferAttribute(indices, 1))
    const material = new MeshBasicNodeMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
    const mesh = new Mesh(geometry, material)
    mesh.frustumCulled = false
    mesh.renderOrder = 5
    scene.add(mesh)
    for (let i = 0; i < wheels; i++) this.trails.push({ active: false, x: 0, y: 0, z: 0, lx: 0, lz: 0 })
  }

  /** Call every step for every wheel: `strength` 0 lifts the pen, above 0 lays rubber that dark. */
  mark(wheel: number, x: number, y: number, z: number, strength: number): void {
    const t = this.trails[wheel]
    if (strength <= 0) {
      t.active = false
      return
    }
    if (!t.active) {
      Object.assign(t, { active: true, x, y, z, lx: 0, lz: 0 })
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
    const lift = 0.012
    this.positions.setXYZ(i * 4, t.x - px, t.y + lift, t.z - pz)
    this.positions.setXYZ(i * 4 + 1, t.x + px, t.y + lift, t.z + pz)
    this.positions.setXYZ(i * 4 + 2, x - sx, y + lift, z - sz)
    this.positions.setXYZ(i * 4 + 3, x + sx, y + lift, z + sz)
    const a = Math.min(0.75, strength)
    for (let k = 0; k < 4; k++) this.shade.setXYZW(i * 4 + k, 0.012, 0.012, 0.014, a)
    this.positions.needsUpdate = true
    this.shade.needsUpdate = true
    Object.assign(t, { x, y, z, lx: sx, lz: sz })
  }
}
