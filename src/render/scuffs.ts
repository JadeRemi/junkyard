import { attribute, mrt, smoothstep, vec4 } from 'three/tsl'
import { BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Mesh, MeshBasicNodeMaterial, Sphere, Vector3, type Scene } from 'three/webgpu'

const MARKS = 400

/**
 * What a collision leaves on the thing that was hit: a smear of the car's paint and a dark rub of
 * rubber and dirt, lying on the surface along the way the car was sliding. A ring of them: the
 * oldest is written over when it is full.
 */
export class Scuffs {
  private readonly positions: BufferAttribute
  private readonly shade: BufferAttribute
  private next = 0
  private readonly u = new Vector3()
  private readonly v = new Vector3()
  private readonly n = new Vector3()

  constructor(scene: Scene) {
    const geometry = new BufferGeometry()
    this.positions = new BufferAttribute(new Float32Array(MARKS * 4 * 3), 3)
    this.shade = new BufferAttribute(new Float32Array(MARKS * 4 * 4), 4)
    this.positions.setUsage(DynamicDrawUsage)
    this.shade.setUsage(DynamicDrawUsage)
    const corner = new Float32Array(MARKS * 4 * 2)
    const indices = new Uint32Array(MARKS * 6)
    for (let i = 0; i < MARKS; i++) {
      corner.set([-1, -1, 1, -1, -1, 1, 1, 1], i * 8)
      indices.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2], i * 6)
    }
    geometry.setAttribute('position', this.positions)
    geometry.setAttribute('shade', this.shade)
    geometry.setAttribute('corner', new BufferAttribute(corner, 2))
    geometry.setIndex(new BufferAttribute(indices, 1))
    geometry.boundingSphere = new Sphere(new Vector3(), 1e7)
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })
    const shade = attribute('shade', 'vec4')
    const at = attribute('corner', 'vec2')
    material.colorNode = shade.rgb
    // Dense along its middle, ragged out to nothing at the ends and edges: a rub, not a sticker.
    material.opacityNode = shade.a.mul(smoothstep(1, 0.2, at.y.abs())).mul(smoothstep(1, 0.55, at.x.abs()))
    material.side = DoubleSide
    material.fog = false
    material.mrtNode = mrt({ velocity: vec4(0, 0, 0, 0) })
    const mesh = new Mesh(geometry, material)
    mesh.frustumCulled = false
    mesh.renderOrder = 6
    scene.add(mesh)
  }

  /**
   * Leaves a mark at `point` on a surface facing `normal`, drawn out along `slide` (the way the car
   * was moving across it), `length` by `width` metres, in a colour, as strong as `alpha`.
   */
  mark(point: { x: number; y: number; z: number }, normal: { x: number; y: number; z: number }, slide: { x: number; y: number; z: number }, length: number, width: number, colour: [number, number, number], alpha: number): void {
    this.n.set(normal.x, normal.y, normal.z).normalize()
    // Along the surface: the slide with whatever of it points into the surface taken out.
    this.u.set(slide.x, slide.y, slide.z).addScaledVector(this.n, -(slide.x * this.n.x + slide.y * this.n.y + slide.z * this.n.z))
    if (this.u.lengthSq() < 1e-6) this.u.set(-this.n.z, 0, this.n.x)
    if (this.u.lengthSq() < 1e-6) this.u.set(1, 0, 0)
    this.u.normalize()
    this.v.crossVectors(this.n, this.u)
    const i = this.next
    this.next = (this.next + 1) % MARKS
    const put = (k: number, a: number, b: number): void => {
      this.positions.setXYZ(i * 4 + k, point.x + this.u.x * a * length * 0.5 + this.v.x * b * width * 0.5 + this.n.x * 0.02, point.y + this.u.y * a * length * 0.5 + this.v.y * b * width * 0.5 + this.n.y * 0.02, point.z + this.u.z * a * length * 0.5 + this.v.z * b * width * 0.5 + this.n.z * 0.02)
      this.shade.setXYZW(i * 4 + k, colour[0], colour[1], colour[2], alpha)
    }
    put(0, -1, -1)
    put(1, 1, -1)
    put(2, -1, 1)
    put(3, 1, 1)
    this.positions.addUpdateRange(i * 12, 12)
    this.shade.addUpdateRange(i * 16, 16)
    this.positions.needsUpdate = true
    this.shade.needsUpdate = true
  }
}
