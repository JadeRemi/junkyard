import { instanceIndex, instancedDynamicBufferAttribute, mrt, mx_noise_float, smoothstep, uv, vec3, vec4 } from 'three/tsl'
import { InstancedBufferAttribute, Sprite, SpriteNodeMaterial, type Node, type Scene } from 'three/webgpu'

export interface Puff {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  /** Metres across when born, and how much it grows each second. */
  size: number
  growth: number
  /** Seconds it lasts. */
  life: number
  r: number
  g: number
  b: number
  alpha: number
}

/**
 * Soft round puffs — smoke, dust, spray — kept on the CPU and drawn in one call. A fixed pool: when it
 * is full the oldest puff is reused, so a long slide can never grow the cost.
 */
export class Particles {
  private readonly capacity: number
  private readonly position: InstancedBufferAttribute
  private readonly look: InstancedBufferAttribute
  private readonly colour: InstancedBufferAttribute
  private readonly velocity: Float32Array
  private readonly age: Float32Array
  private readonly life: Float32Array
  private readonly size: Float32Array
  private readonly growth: Float32Array
  private readonly alpha: Float32Array
  private next = 0
  private alive = 0

  constructor(scene: Scene, capacity = 1400) {
    this.capacity = capacity
    this.position = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3)
    this.look = new InstancedBufferAttribute(new Float32Array(capacity * 2), 2)
    this.colour = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3)
    this.velocity = new Float32Array(capacity * 3)
    this.age = new Float32Array(capacity).fill(1)
    this.life = new Float32Array(capacity).fill(1)
    this.size = new Float32Array(capacity)
    this.growth = new Float32Array(capacity)
    this.alpha = new Float32Array(capacity)

    const material = new SpriteNodeMaterial({ transparent: true, depthWrite: false })
    const look = instancedDynamicBufferAttribute(this.look, 'vec2') as unknown as Node<'vec2'>
    material.positionNode = instancedDynamicBufferAttribute(this.position, 'vec3')
    material.scaleNode = look.x
    // Each puff is its own billow: its edge is eaten away by a noise of its own, so it has lobes and
    // wisps instead of a circle's outline, and it is brighter on top where the sky lights it.
    const seed = instanceIndex.toFloat().mul(0.731)
    const billow = mx_noise_float(vec3(uv().mul(3.2), seed)).mul(0.5).add(mx_noise_float(vec3(uv().mul(8.5), seed.add(4.1))).mul(0.26))
    material.colorNode = (instancedDynamicBufferAttribute(this.colour, 'vec3') as unknown as Node<'vec3'>).mul(uv().y.mul(0.5).add(0.72)).mul(billow.mul(0.35).add(1))
    // Round and soft-edged. Anything fainter than the threshold is thrown away rather than blended, so the
    // empty corners of the sprite's square write nothing — not to the picture, and not to the motion
    // vectors the blur reads, which a see-through pixel would otherwise overwrite.
    const fromCentre = uv().sub(0.5).length().mul(2)
    material.opacityNode = look.y.mul(smoothstep(0.2, 0.95, fromCentre.add(billow.mul(0.55))).oneMinus())
    material.alphaTest = 0.004
    // A puff has no meaningful motion of its own for the blur to follow: say so, or the blur smears
    // whatever lies behind it along a made-up direction.
    material.mrtNode = mrt({ velocity: vec4(0, 0, 0, 0) })
    const sprite = new Sprite(material)
    sprite.count = capacity
    sprite.frustumCulled = false
    sprite.renderOrder = 10
    scene.add(sprite)
  }

  emit(p: Puff): void {
    const i = this.next
    this.next = (this.next + 1) % this.capacity
    this.position.setXYZ(i, p.x, p.y, p.z)
    this.velocity[i * 3] = p.vx
    this.velocity[i * 3 + 1] = p.vy
    this.velocity[i * 3 + 2] = p.vz
    this.colour.setXYZ(i, p.r, p.g, p.b)
    this.age[i] = 0
    this.life[i] = p.life
    this.size[i] = p.size
    this.growth[i] = p.growth
    this.alpha[i] = p.alpha
    this.alive = Math.max(this.alive, 1)
  }

  /** Moves every puff on by `dt`, in a wind, and fades it out toward the end of its life. */
  update(dt: number, windX: number, windZ: number): void {
    if (this.alive === 0) return
    const pos = this.position.array as Float32Array
    const look = this.look.array as Float32Array
    let alive = 0
    for (let i = 0; i < this.capacity; i++) {
      if (this.age[i] >= this.life[i]) {
        look[i * 2] = 0
        look[i * 2 + 1] = 0
        continue
      }
      alive++
      this.age[i] += dt
      const t = Math.min(1, this.age[i] / this.life[i])
      const drag = Math.exp(-dt * 1.8)
      this.velocity[i * 3] = windX + (this.velocity[i * 3] - windX) * drag
      this.velocity[i * 3 + 1] *= drag
      this.velocity[i * 3 + 2] = windZ + (this.velocity[i * 3 + 2] - windZ) * drag
      pos[i * 3] += this.velocity[i * 3] * dt
      pos[i * 3 + 1] += this.velocity[i * 3 + 1] * dt
      pos[i * 3 + 2] += this.velocity[i * 3 + 2] * dt
      look[i * 2] = this.size[i] + this.growth[i] * this.age[i]
      look[i * 2 + 1] = this.alpha[i] * Math.min(1, t * 8) * (1 - t) * (1 - t)
    }
    this.alive = alive
    this.position.needsUpdate = true
    this.look.needsUpdate = true
    this.colour.needsUpdate = true
  }
}
