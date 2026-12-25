import { mrt, vec4 } from 'three/tsl'
import { BoxGeometry, DynamicDrawUsage, InstancedMesh, Matrix4, MeshBasicNodeMaterial, PointLight, Quaternion, Vector3, type Scene } from 'three/webgpu'
import { GUN, type Round } from './ballistics'

const AHEAD = new Vector3(0, 0, 1)

/**
 * What can be seen of rounds in flight: every tracer as a bright streak as long as the distance it
 * covers in a sixtieth of a second, and the flash at the muzzle as a light that is gone in two frames.
 */
export class Tracers {
  private readonly streaks: InstancedMesh
  private readonly flash = new PointLight(0xffc27a, 0, 26, 1.6)
  private readonly matrix = new Matrix4()
  private readonly turn = new Quaternion()
  private readonly at = new Vector3()
  private readonly along = new Vector3()
  private readonly scale = new Vector3()
  private glow = 0

  constructor(scene: Scene) {
    const material = new MeshBasicNodeMaterial({ color: 0xffd9a0 })
    material.colorNode = vec4(9, 5.2, 1.6, 1)
    material.mrtNode = mrt({ velocity: vec4(0, 0, 0, 0) })
    material.fog = false
    this.streaks = new InstancedMesh(new BoxGeometry(0.035, 0.035, 1), material, GUN.capacity)
    this.streaks.instanceMatrix.setUsage(DynamicDrawUsage)
    this.streaks.frustumCulled = false
    this.streaks.count = 0
    scene.add(this.streaks, this.flash)
  }

  /** A round has just left from here. */
  fired(at: Vector3): void {
    this.flash.position.copy(at)
    this.glow = 1
  }

  update(dt: number, rounds: readonly Round[]): void {
    let n = 0
    for (const r of rounds) {
      if (!r.live || !r.tracer || r.age < 0.012) continue
      const speed = Math.hypot(r.vx, r.vy, r.vz)
      const length = Math.min(14, speed / 60)
      this.along.set(r.vx / speed, r.vy / speed, r.vz / speed)
      this.turn.setFromUnitVectors(AHEAD, this.along)
      // The streak trails the round: its head is where the round is.
      this.at.set(r.x, r.y, r.z).addScaledVector(this.along, -length / 2)
      this.streaks.setMatrixAt(n++, this.matrix.compose(this.at, this.turn, this.scale.set(1, 1, length)))
    }
    this.streaks.count = n
    this.streaks.instanceMatrix.needsUpdate = true
    this.glow = dt > 0 ? Math.max(0, this.glow - dt * 30) : this.glow
    this.flash.intensity = this.glow * 260
  }
}
