import { CylinderGeometry, DynamicDrawUsage, Euler, InstancedMesh, Matrix4, MeshStandardNodeMaterial, Quaternion, Vector3, type Scene } from 'three/webgpu'

const MOST = 90
const GRAVITY = 9.81

/**
 * Spent cases: one thrown out of the mount for every round fired, tumbling, falling, bouncing once
 * or twice where it lands and lying there until the ring it is kept in comes round to it again.
 */
export class Casings {
  private readonly mesh: InstancedMesh
  private readonly cases = Array.from({ length: MOST }, () => ({ live: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, turn: new Euler(), spin: new Vector3(), still: false }))
  private next = 0
  private readonly matrix = new Matrix4()
  private readonly quaternion = new Quaternion()
  private readonly at = new Vector3()
  private readonly size = new Vector3(1, 1, 1)
  /** The height of whatever a case would land on at a place. */
  ground: (x: number, z: number) => number = () => 0

  constructor(scene: Scene) {
    const brass = new MeshStandardNodeMaterial({ color: 0x9a7b3a, roughness: 0.38, metalness: 1 })
    this.mesh = new InstancedMesh(new CylinderGeometry(0.0085, 0.0095, 0.062, 7), brass, MOST)
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    this.mesh.frustumCulled = false
    this.mesh.castShadow = true
    this.mesh.count = MOST
    for (let k = 0; k < MOST; k++) this.mesh.setMatrixAt(k, this.matrix.makeScale(0, 0, 0))
    scene.add(this.mesh)
  }

  /** Throws one out from a place, to the side given, carrying the speed of the car. */
  eject(from: Vector3, side: Vector3, carried: { x: number; y: number; z: number }): void {
    const c = this.cases[this.next]
    this.next = (this.next + 1) % MOST
    c.live = true
    c.still = false
    c.x = from.x
    c.y = from.y
    c.z = from.z
    const out = 2.2 + Math.random() * 1.6
    c.vx = carried.x + side.x * out + (Math.random() - 0.5)
    c.vy = carried.y + 1.6 + Math.random() * 1.4
    c.vz = carried.z + side.z * out + (Math.random() - 0.5)
    c.turn.set(Math.random() * 6, Math.random() * 6, Math.random() * 6)
    c.spin.set((Math.random() - 0.5) * 40, (Math.random() - 0.5) * 40, (Math.random() - 0.5) * 40)
  }

  update(dt: number): void {
    if (dt <= 0) return
    this.cases.forEach((c, k) => {
      if (!c.live || c.still) return
      c.vy -= GRAVITY * dt
      c.x += c.vx * dt
      c.y += c.vy * dt
      c.z += c.vz * dt
      c.turn.x += c.spin.x * dt
      c.turn.y += c.spin.y * dt
      c.turn.z += c.spin.z * dt
      const floor = this.ground(c.x, c.z) + 0.01
      if (c.y < floor) {
        c.y = floor
        // It rings off the ground and loses most of what it had; slow enough, it stays where it is, lying down.
        c.vy = -c.vy * 0.32
        c.vx *= 0.45
        c.vz *= 0.45
        c.spin.multiplyScalar(0.4)
        if (Math.abs(c.vy) < 0.5) {
          c.still = true
          c.turn.set(Math.PI / 2, c.turn.y, 0)
        }
      }
      this.mesh.setMatrixAt(k, this.matrix.compose(this.at.set(c.x, c.y, c.z), this.quaternion.setFromEuler(c.turn), this.size))
    })
    this.mesh.instanceMatrix.needsUpdate = true
  }
}
