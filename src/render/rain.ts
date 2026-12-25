import { instancedDynamicBufferAttribute, mrt, uniform, vec2, vec3, vec4 } from 'three/tsl'
import { InstancedBufferAttribute, Sprite, SpriteNodeMaterial, type Scene, type Vector3 } from 'three/webgpu'

const DROPS = 2400
const BOX = { x: 34, y: 24, z: 34 }

/**
 * Rain as streaks falling through a box that travels with the camera. A drop that leaves the box
 * comes back in on the far side, so the air is full however fast the camera moves; only as many
 * drops are drawn as the rain is heavy.
 */
export class Rain {
  private readonly sprite: Sprite
  private readonly position: InstancedBufferAttribute
  private readonly drift: Float32Array
  private readonly strength = uniform(0)
  private readonly shade = uniform(0.5)
  private readonly slant = uniform(0)

  constructor(scene: Scene) {
    this.position = new InstancedBufferAttribute(new Float32Array(DROPS * 3), 3)
    this.drift = new Float32Array(DROPS)
    for (let i = 0; i < DROPS; i++) {
      this.position.setXYZ(i, (Math.random() - 0.5) * BOX.x, Math.random() * BOX.y, (Math.random() - 0.5) * BOX.z)
      this.drift[i] = 0.85 + Math.random() * 0.3
    }
    const material = new SpriteNodeMaterial({ transparent: true, depthWrite: false })
    material.positionNode = instancedDynamicBufferAttribute(this.position, 'vec3')
    material.scaleNode = vec2(0.014, 0.62)
    material.rotationNode = this.slant
    material.colorNode = vec3(0.74, 0.78, 0.84).mul(this.shade)
    material.opacityNode = this.strength.mul(0.42)
    material.mrtNode = mrt({ velocity: vec4(0, 0, 0, 0) })
    this.sprite = new Sprite(material)
    this.sprite.count = 0
    this.sprite.frustumCulled = false
    this.sprite.renderOrder = 11
    this.sprite.visible = false
    scene.add(this.sprite)
  }

  /**
   * `amount` 0..1 is how hard it rains; `windX`/`windZ` blow the drops; `light` is how brightly they show.
   * `sideways` is the camera's speed across its own view, which leans the streaks on screen.
   */
  update(dt: number, camera: Vector3, amount: number, windX: number, windZ: number, light: number, sideways: number): void {
    this.sprite.visible = amount > 0.01
    if (!this.sprite.visible) return
    this.sprite.count = Math.max(1, Math.floor(DROPS * Math.min(1, amount * 1.1)))
    this.strength.value = Math.min(1, 0.5 + amount * 0.5)
    this.shade.value = light
    this.slant.value = Math.max(-0.5, Math.min(0.5, -sideways * 0.03))
    const p = this.position.array as Float32Array
    const fall = 11 * dt
    for (let i = 0; i < this.sprite.count; i++) {
      let x = p[i * 3] + windX * dt
      let y = p[i * 3 + 1] - fall * this.drift[i]
      let z = p[i * 3 + 2] + windZ * dt
      // Keep every drop inside the box round the camera, wrapping at its faces.
      x = camera.x + ((((x - camera.x + BOX.x / 2) % BOX.x) + BOX.x) % BOX.x) - BOX.x / 2
      z = camera.z + ((((z - camera.z + BOX.z / 2) % BOX.z) + BOX.z) % BOX.z) - BOX.z / 2
      const low = camera.y - BOX.y * 0.4
      y = low + ((((y - low) % BOX.y) + BOX.y) % BOX.y)
      p[i * 3] = x
      p[i * 3 + 1] = y
      p[i * 3 + 2] = z
    }
    this.position.needsUpdate = true
  }
}
