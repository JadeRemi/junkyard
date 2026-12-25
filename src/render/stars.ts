import { uniform } from 'three/tsl'
import { AdditiveBlending, BufferAttribute, BufferGeometry, Mesh, MeshBasicNodeMaterial, type Scene, type Vector3 } from 'three/webgpu'
import { stream } from '../core/rng'

/** The night sky: a few thousand small points on a far dome that follows the camera and fades in after dusk. */
export class Stars {
  private readonly mesh: Mesh
  private readonly strength = uniform(0)

  constructor(scene: Scene, count = 2600) {
    const rng = stream(11, 'stars')
    const positions = new Float32Array(count * 12)
    const colours = new Float32Array(count * 12)
    const indices = new Uint32Array(count * 6)
    const radius = 2600
    for (let i = 0; i < count; i++) {
      const y = rng() * 0.98 + 0.02
      const a = rng() * Math.PI * 2
      const r = Math.sqrt(1 - y * y)
      const cx = Math.cos(a) * r
      const cz = Math.sin(a) * r
      // Two directions across the sky at this point, to span a tiny square facing the centre.
      const ux = -Math.sin(a)
      const uz = Math.cos(a)
      const vx = -y * Math.cos(a)
      const vy = r
      const vz = -y * Math.sin(a)
      const bright = rng() ** 5
      const size = (2.2 + bright * 6) * (radius / 2600)
      const warm = rng()
      const shade = 0.12 + bright * 1.1
      const corners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]
      corners.forEach(([p, q], k) => {
        const o = (i * 4 + k) * 3
        positions[o] = cx * radius + (ux * p + vx * q) * size
        positions[o + 1] = y * radius + vy * q * size
        positions[o + 2] = cz * radius + (uz * p + vz * q) * size
        colours[o] = shade * (0.85 + warm * 0.3)
        colours[o + 1] = shade * 0.95
        colours[o + 2] = shade * (1.15 - warm * 0.3)
      })
      indices.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6)
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(positions, 3))
    geometry.setAttribute('color', new BufferAttribute(colours, 3))
    geometry.setIndex(new BufferAttribute(indices, 1))
    const material = new MeshBasicNodeMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false })
    material.opacityNode = this.strength
    material.side = 2
    this.mesh = new Mesh(geometry, material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = -1
    scene.add(this.mesh)
  }

  update(camera: Vector3, night: number, clear: number): void {
    this.mesh.position.copy(camera)
    this.strength.value = Math.max(0, night - 0.35) * 1.5 * clear
    this.mesh.visible = this.strength.value > 0.01
  }
}
