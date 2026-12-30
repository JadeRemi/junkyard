import { instanceIndex, instancedDynamicBufferAttribute, mix, mrt, mx_noise_float, smoothstep, uniform, uv, vec3, vec4 } from 'three/tsl'
import { AdditiveBlending, InstancedBufferAttribute, Sprite, SpriteNodeMaterial, type Node, type Scene } from 'three/webgpu'
import { cool, fireball, HEAT, lift, radiance } from './heat'

type F = Node<'float'>

export const BLAZE = {
  /** However long it lives, a parcel is never more than this many times the size it began. */
  largest: 4.5,
}

/**
 * Fire, as hot gas. Every parcel has a temperature and everything about it follows from that: it
 * glows by how hot it is — nothing below red heat, then dull red, orange, yellow, towards white, as
 * the fourth power — rises because it is lighter than the air, cools by mixing and by its own light,
 * swells as it goes, and when it no longer glows what is left of it is smoke, which hangs, drifts
 * with the wind and thins. Embers are the same thing small and heavy: they fly, fall and go dark.
 *
 * One pool, moved on the CPU, drawn twice from the same data: once added to the picture for the
 * light of it, once over the picture for the soot. A full pool reuses its oldest parcel, so however
 * much burns, the cost has a ceiling.
 */
export class Blaze {
  private readonly capacity: number
  private readonly position: InstancedBufferAttribute
  /** Size, temperature, soot showing, and a number of its own. */
  private readonly look: InstancedBufferAttribute
  private readonly velocity: Float32Array
  private readonly age: Float32Array
  private readonly life: Float32Array
  private readonly soot: Float32Array
  private readonly swell: Float32Array
  /** The size each parcel began at: it grows by shares of this, never of what it has grown to. */
  private readonly born: Float32Array
  private readonly ember: Uint8Array
  private next = 0
  private alive = 0
  /** How light the day is, for the colour of smoke. */
  readonly daylight = uniform(1)

  constructor(scene: Scene, capacity = 900) {
    this.capacity = capacity
    this.position = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3)
    this.look = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
    this.velocity = new Float32Array(capacity * 3)
    this.age = new Float32Array(capacity).fill(1)
    this.life = new Float32Array(capacity).fill(1)
    this.soot = new Float32Array(capacity)
    this.swell = new Float32Array(capacity)
    this.born = new Float32Array(capacity)
    this.ember = new Uint8Array(capacity)

    const look = instancedDynamicBufferAttribute(this.look, 'vec4') as unknown as Node<'vec4'>
    const place = instancedDynamicBufferAttribute(this.position, 'vec3')
    const kelvin = look.y as F
    const seed = instanceIndex.toFloat().mul(0.917).add(look.w)
    // Not a disc: its edge is eaten by a noise of its own, more of it the cooler it is, so flame has tongues and smoke has lobes.
    const billow = mx_noise_float(vec3(uv().mul(3.4), seed)).mul(0.5).add(mx_noise_float(vec3(uv().mul(9), seed.add(3.7))).mul(0.28))
    const fromCentre = uv().sub(0.5).length().mul(2)
    const body = smoothstep(0.15, 0.95, fromCentre.add(billow.mul(0.6))).oneMinus() as F

    // The light of it. Colour by temperature, the way a heated body goes: red at 900 K, orange by 1400, yellow by 1900, near white above 2400.
    const glow = new SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending })
    const warm = smoothstep(HEAT.glows, 1400, kelvin)
    const hot = smoothstep(1400, 1950, kelvin)
    const white = smoothstep(1950, HEAT.core, kelvin)
    const colour = mix(mix(mix(vec3(0.75, 0.06, 0.0), vec3(1.0, 0.32, 0.03), warm), vec3(1.0, 0.62, 0.14), hot), vec3(1.0, 0.86, 0.6), white)
    // As the fourth power of its temperature, against a flame's; brighter in its heart than at its edge.
    const power = kelvin.div(HEAT.flame).pow(4).mul(smoothstep(HEAT.glows, HEAT.glows + 150, kelvin))
    glow.positionNode = place
    glow.scaleNode = look.x
    glow.colorNode = colour.mul(power).mul(body.mul(body).mul(1.5).add(0.15))
    glow.opacityNode = body
    glow.alphaTest = 0.004
    glow.fog = false
    glow.mrtNode = mrt({ velocity: vec4(0, 0, 0, 0) })

    // The soot of it: dark, lit a little from above by the sky, and from inside by whatever of it is still red.
    const smoke = new SpriteNodeMaterial({ transparent: true, depthWrite: false })
    const lit = uv().y.mul(0.55).add(0.6).mul(billow.mul(0.4).add(1)).mul(this.daylight.mul(0.85).add(0.15))
    smoke.positionNode = place
    smoke.scaleNode = look.x
    smoke.colorNode = vec3(0.075, 0.07, 0.066).mul(lit)
    smoke.opacityNode = look.z.mul(body)
    smoke.alphaTest = 0.004
    smoke.mrtNode = mrt({ velocity: vec4(0, 0, 0, 0) })

    for (const [material, order] of [[smoke, 11], [glow, 12]] as Array<[SpriteNodeMaterial, number]>) {
      const sprite = new Sprite(material)
      sprite.count = capacity
      sprite.frustumCulled = false
      sprite.renderOrder = order
      scene.add(sprite)
    }
  }

  /** The size of the largest parcel there is at this moment, metres across. */
  get widest(): number {
    let most = 0
    const look = this.look.array as Float32Array
    for (let i = 0; i < this.capacity; i++) if (this.age[i] < this.life[i]) most = Math.max(most, look[i * 4])
    return most
  }

  /** How many parcels are alight or smoking now. */
  get count(): number {
    return this.alive
  }

  private put(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, kelvin: number, soot: number, life: number, swell: number, ember = false): void {
    const i = this.next
    this.next = (this.next + 1) % this.capacity
    this.position.setXYZ(i, x, y, z)
    this.velocity[i * 3] = vx
    this.velocity[i * 3 + 1] = vy
    this.velocity[i * 3 + 2] = vz
    this.look.setXYZW(i, size, kelvin, 0, Math.random() * 40)
    this.age[i] = 0
    this.life[i] = life
    this.soot[i] = soot
    this.swell[i] = swell
    this.born[i] = size
    this.ember[i] = ember ? 1 : 0
    this.alive = Math.max(this.alive, 1)
  }

  /**
   * A breath of flame from something burning: gas at flame heat leaving a place about `across` metres
   * wide, carried at first by whatever it is burning on. Called as often as the fire is strong.
   */
  flame(x: number, y: number, z: number, across: number, vx = 0, vy = 0, vz = 0, soot = 0.5): void {
    const r = (): number => (Math.random() - 0.5) * across
    this.put(x + r(), y + Math.random() * across * 0.3, z + r(), vx + r() * 0.8, vy + 0.6 + Math.random() * 0.8, vz + r() * 0.8, across * (0.45 + Math.random() * 0.35), HEAT.flame * (0.85 + Math.random() * 0.25), soot, 2.6 + Math.random() * 2.2, 0.9)
    if (Math.random() < 0.12) this.put(x + r(), y + across * 0.4, z + r(), vx + r() * 3, vy + 2 + Math.random() * 3, vz + r() * 3, 0.035 + Math.random() * 0.03, 1500, 0, 1.2 + Math.random(), 0, true)
  }

  /** Smoke with no fire in it: what something damaged trails, or what is left smouldering. */
  smoke(x: number, y: number, z: number, across: number, vx = 0, vy = 0, vz = 0, soot = 0.45): void {
    const r = (): number => (Math.random() - 0.5) * across
    this.put(x + r(), y, z + r(), vx + r() * 0.5, vy + 0.8, vz + r() * 0.5, across * (0.5 + Math.random() * 0.4), 560 + Math.random() * 120, soot, 2.4 + Math.random() * 1.8, 0.9)
  }

  /**
   * An explosion of so many kilograms of TNT, seen: a heart at white heat thrown outward and rolling
   * up as it cools, the flame round it, the smoke that both become, and burning fragments flung clear.
   * `share` thins it for the lower quality settings.
   */
  burst(x: number, y: number, z: number, kilograms: number, vx = 0, vy = 0, vz = 0, share = 1): void {
    const reach = fireball(kilograms)
    const sphere = (): [number, number, number] => {
      const a = Math.random() * Math.PI * 2
      const u = Math.random() * 2 - 1
      const s = Math.sqrt(1 - u * u)
      return [Math.cos(a) * s, u, Math.sin(a) * s]
    }
    const heart = Math.round((5 + 5 * Math.cbrt(kilograms)) * share)
    for (let k = 0; k < heart; k++) {
      const [dx, dy, dz] = sphere()
      const out = reach * (3 + Math.random() * 5)
      this.put(x + dx * reach * 0.2, y + dy * reach * 0.2, z + dz * reach * 0.2, vx * 0.4 + dx * out, vy * 0.4 + Math.abs(dy) * out * 0.8, vz * 0.4 + dz * out, reach * (0.7 + Math.random() * 0.5), HEAT.core * (0.85 + Math.random() * 0.2), 0.75, 4.5 + Math.random() * 3, 1.6)
    }
    const round = Math.round((8 + 8 * Math.cbrt(kilograms)) * share)
    for (let k = 0; k < round; k++) {
      const [dx, dy, dz] = sphere()
      const out = reach * (5 + Math.random() * 7)
      this.put(x + dx * reach * 0.4, y + dy * reach * 0.4, z + dz * reach * 0.4, vx * 0.4 + dx * out, vy * 0.4 + dy * out * 0.7 + 1, vz * 0.4 + dz * out, reach * (0.4 + Math.random() * 0.4), HEAT.flame * (0.9 + Math.random() * 0.35), 0.6, 3.5 + Math.random() * 3, 1.3)
    }
    const flung = Math.round((14 + 16 * Math.cbrt(kilograms)) * share)
    for (let k = 0; k < flung; k++) {
      const [dx, dy, dz] = sphere()
      const out = 8 + Math.random() * 22 * Math.cbrt(kilograms)
      this.put(x, y, z, vx + dx * out, vy + Math.abs(dy) * out + 2, vz + dz * out, 0.04 + Math.random() * 0.05, 1700 + Math.random() * 500, 0, 1.2 + Math.random() * 1.8, 0, true)
    }
  }

  /** Moves everything on by `dt` in a wind; `wet` 0..1 is how much rain is in the air. */
  update(dt: number, windX: number, windZ: number, wet = 0): void {
    if (this.alive === 0 || dt <= 0) return
    const pos = this.position.array as Float32Array
    const look = this.look.array as Float32Array
    let alive = 0
    for (let i = 0; i < this.capacity; i++) {
      if (this.age[i] >= this.life[i]) {
        if (look[i * 4] !== 0) {
          look[i * 4] = 0
          look[i * 4 + 2] = 0
        }
        continue
      }
      alive++
      this.age[i] += dt
      const v = i * 3
      let kelvin = look[i * 4 + 1]
      if (this.ember[i]) {
        // A glowing crumb: thrown, falling, slowed a little by the air, going dark; done when it no longer shows.
        kelvin = HEAT.ambient + (kelvin - HEAT.ambient) * Math.exp(-dt * (0.9 + wet))
        this.velocity[v + 1] -= HEAT.gravity * dt
        const drag = Math.exp(-dt * 0.5)
        this.velocity[v] *= drag
        this.velocity[v + 1] *= drag
        this.velocity[v + 2] *= drag
        if (kelvin < HEAT.glows + 40) this.age[i] = this.life[i]
      } else {
        kelvin = cool(kelvin, dt, wet)
        // It rises by its heat and is slowed by the air; the hotter it is the more it churns; the wind takes it as it cools.
        const seed = look[i * 4 + 3]
        const churn = 0.6 + radiance(kelvin) * 1.2
        this.velocity[v] += Math.sin(seed + this.age[i] * 3.1) * churn * dt
        this.velocity[v + 2] += Math.cos(seed * 1.7 + this.age[i] * 2.6) * churn * dt
        this.velocity[v + 1] += lift(kelvin) * dt
        const drag = Math.exp(-dt * 1.7)
        this.velocity[v] = windX + (this.velocity[v] - windX) * drag
        this.velocity[v + 1] *= drag
        this.velocity[v + 2] = windZ + (this.velocity[v + 2] - windZ) * drag
        // Swelling: fast while it is hot gas expanding, slowly afterwards as smoke spreading.
        // By shares of the size it began at: growing by shares of itself, a cloud that lives seven seconds ends the size of a hill.
        look[i * 4] = Math.min(this.born[i] * BLAZE.largest, look[i * 4] + this.born[i] * this.swell[i] * (0.25 + Math.min(1.5, radiance(kelvin)) * 0.5) * dt)
        // Never past the end of its life: a step may carry it over, and a negative number to a broken power is no
        // number at all — which is drawn as a black disc the size of the parcel, for one frame, as each one dies.
        const t = Math.min(1, this.age[i] / this.life[i])
        // Soot shows as the glow goes, and thins to nothing over the rest of its time.
        const cold = 1 - Math.min(1, Math.max(0, (kelvin - 700) / 600))
        look[i * 4 + 2] = this.soot[i] * cold * Math.min(1, this.age[i] * 6) * (1 - t) ** 1.4
      }
      look[i * 4 + 1] = kelvin
      pos[v] += this.velocity[v] * dt
      pos[v + 1] += this.velocity[v + 1] * dt
      pos[v + 2] += this.velocity[v + 2] * dt
    }
    this.alive = alive
    this.position.needsUpdate = true
    this.look.needsUpdate = true
  }
}
