import { cameraPosition, exp, float, mrt, positionWorld, screenCoordinate, smoothstep, texture, uniform, vec2, vec3, vec4 } from 'three/tsl'
import { BackSide, Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshBasicNodeMaterial, RepeatWrapping, RGBAFormat, SphereGeometry, UnsignedByteType, Vector2, Vector3, type Node, type Scene } from 'three/webgpu'
import { stream } from '../core/rng'

/** The layer the clouds lie in, metres above the level of the map, and how many places along each line of sight are looked at. */
export const CLOUDS = { base: 1100, top: 2100, steps: 11 }

/** A square of noise that repeats: broad shapes in red, their detail in green, wisps in blue. */
function noiseTile(size: number): DataTexture {
  const rng = stream(23, 'clouds')
  const layer = (period: number): Float32Array => {
    const lattice = new Float32Array(period * period)
    for (let i = 0; i < lattice.length; i++) lattice[i] = rng()
    const out = new Float32Array(size * size)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = (x / size) * period
        const v = (y / size) * period
        const i = Math.floor(u)
        const j = Math.floor(v)
        const fu = u - i
        const fv = v - j
        const su = fu * fu * (3 - 2 * fu)
        const sv = fv * fv * (3 - 2 * fv)
        const at = (a: number, b: number): number => lattice[(b % period) * period + (a % period)]
        const top = at(i, j) + (at(i + 1, j) - at(i, j)) * su
        const low = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * su
        out[y * size + x] = top + (low - top) * sv
      }
    }
    return out
  }
  const sum = (periods: number[]): Float32Array => {
    const out = new Float32Array(size * size)
    let amp = 1
    let norm = 0
    for (const period of periods) {
      const l = layer(period)
      for (let k = 0; k < out.length; k++) out[k] += l[k] * amp
      norm += amp
      amp *= 0.55
    }
    for (let k = 0; k < out.length; k++) out[k] /= norm
    return out
  }
  const broad = sum([3, 6, 12, 24])
  const detail = sum([8, 16, 32, 64])
  const wisps = sum([24, 48, 96])
  const data = new Uint8Array(size * size * 4)
  for (let k = 0; k < size * size; k++) {
    data[k * 4] = Math.round(broad[k] * 255)
    data[k * 4 + 1] = Math.round(detail[k] * 255)
    data[k * 4 + 2] = Math.round(wisps[k] * 255)
    data[k * 4 + 3] = 255
  }
  const tile = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType)
  tile.wrapS = tile.wrapT = RepeatWrapping
  tile.magFilter = LinearFilter
  tile.minFilter = LinearMipmapLinearFilter
  tile.generateMipmaps = true
  tile.needsUpdate = true
  return tile
}

/**
 * Clouds with depth, drawn on a dome that travels with the eye.
 *
 * The cloud is a layer of air a kilometre thick, a kilometre up, thicker here and thinner there as
 * noise decides and as the weather sets how much of the sky it covers. For each point of the sky the
 * line of sight is followed through that layer and looked at in a few places along the way: how
 * thick the cloud is there, and how much of the sun gets down to it through the cloud above — one
 * more look, toward the sun. Cloud in the sun's path is dark underneath and bright where the sun
 * strikes it; the thin edges glow. What is far off thins into the haze at the horizon. Nothing of
 * it is a picture of a cloud: the same sky from another place, or an hour later, is another sky.
 */
export class Clouds {
  private readonly dome: Mesh
  private readonly cover = uniform(0.3)
  private readonly gloom = uniform(0)
  private readonly sunWay = uniform(new Vector3(0.3, 0.8, 0.2))
  private readonly sunLight = uniform(new Color(1, 1, 1))
  private readonly skyLight = uniform(new Color(0.5, 0.6, 0.8))
  private readonly drift = uniform(new Vector2(0, 0))

  constructor(scene: Scene) {
    const tile = noiseTile(256)
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: BackSide, fog: false })
    const way = positionWorld.sub(cameraPosition).normalize()
    const rise = way.y.max(0.03)
    const near = float(CLOUDS.base).sub(cameraPosition.y).max(50).div(rise)
    const far = float(CLOUDS.top).sub(cameraPosition.y).max(100).div(rise)
    // Where along the line each look falls is shifted a little from pixel to pixel, so the looks do not show as bands.
    const grain = screenCoordinate.x.mul(0.06711).add(screenCoordinate.y.mul(0.00584)).fract().mul(52.9829).fract()
    const thick = CLOUDS.top - CLOUDS.base

    /** How thick the cloud is at a place, 0 none .. 1, given how far up the layer the place is, 0 its base .. 1 its top. */
    const thickness = (place: Node<'vec3'>, up: Node<'float'>): Node<'float'> => {
      const broad = texture(tile, place.xz.div(6400).add(this.drift)).r
      const detail = texture(tile, place.xz.div(1500).add(this.drift.mul(2.3)).add(vec2(up.mul(0.11), up.mul(0.07)))).g
      const wisps = texture(tile, place.xz.div(420).add(this.drift.mul(5)).add(vec2(up.mul(0.31), 0))).b
      const shape = broad.mul(0.56).add(detail.mul(0.3)).add(wisps.mul(0.14))
      // Flat underneath, heaped on top: thin at the base, fullest a third of the way up, tapering to the top.
      const profile = smoothstep(0, 0.16, up).mul(smoothstep(0.42, 1, up).oneMinus())
      // The more of the sky is covered, the less the noise has to reach before there is cloud.
      const least = this.cover.mul(-0.46).add(0.74)
      // A cloud has an edge: within a short reach of the noise it goes from nothing to full.
      return shape.sub(least).mul(8).clamp(0, 1).mul(profile)
    }

    let through: Node<'float'> = float(1)
    let seen: Node<'vec3'> = vec3(0, 0, 0)
    for (let k = 0; k < CLOUDS.steps; k++) {
      const up = grain.mul(0.7).add(k + 0.15).div(CLOUDS.steps)
      const place = cameraPosition.add(way.mul(near.add(far.sub(near).mul(up))))
      const here = thickness(place, up)
      // One look toward the sun from here: what stands between this bit of cloud and the light.
      const sunward = thickness(place.add(this.sunWay.mul(260)), up.add(this.sunWay.y.mul(260 / thick)).clamp(0, 1))
      // Never quite dark: light comes round through the cloud from every side.
      const lit = exp(sunward.mul(-1.7).sub(here.mul(0.35))).mul(0.82).add(0.18)
      // Thin cloud with the sun behind it glows; thick cloud does not let it through.
      const forward = way.dot(this.sunWay).max(0).pow(8).mul(here.oneMinus()).mul(1.6)
      const glow = this.sunLight.mul(lit.mul(float(1).add(forward)))
      const ambient = this.skyLight.mul(up.mul(0.5).add(0.5)).mul(this.gloom.mul(-0.55).add(1))
      const part = here.mul(0.55).clamp(0, 1)
      seen = seen.add(glow.add(ambient).mul(part).mul(through))
      through = through.mul(part.oneMinus())
    }
    const covered = through.oneMinus()
    // Low on the horizon the layer is seen through fifty kilometres of air: it thins into the haze.
    const clear = smoothstep(0.004, 0.045, way.y)
    material.colorNode = seen.div(covered.max(1e-3))
    material.opacityNode = covered.mul(clear)
    material.mrtNode = mrt({ velocity: vec4(0, 0, 0, 0) })

    this.dome = new Mesh(new SphereGeometry(2400, 40, 14, 0, Math.PI * 2, 0, Math.PI * 0.5), material)
    this.dome.frustumCulled = false
    this.dome.renderOrder = -6
    scene.add(this.dome)
  }

  /**
   * Called every frame. `cover` 0 a clear sky .. 1 overcast; `gloom` 0..1 how heavy with rain it is;
   * `sun` the way to the sun, its colour and strength; `sky` the strength of the light from the rest
   * of the sky; `wind` in m/s, which carries the layer along.
   */
  update(dt: number, eye: Vector3, cover: number, gloom: number, sun: { way: Vector3; colour: Color; strength: number }, sky: number, windX: number, windZ: number): void {
    this.dome.visible = cover > 0.02
    this.dome.position.set(eye.x, 0, eye.z)
    this.cover.value = cover
    this.gloom.value = gloom
    // Below the horizon the sun still lights the cloud from under for a while; it is given a way that is never quite level.
    this.sunWay.value.copy(sun.way).setY(Math.max(0.08, sun.way.y)).normalize()
    const strength = Math.min(5, sun.strength * 0.55) * (1 - gloom * 0.8)
    this.sunLight.value.setRGB(sun.colour.r * strength, sun.colour.g * strength, sun.colour.b * strength)
    this.skyLight.value.setRGB(1.25 * sky, 1.38 * sky, 1.6 * sky)
    // The high wind is several times the wind on the ground, and the layer a long way off: it crosses the sky slowly.
    this.drift.value.x += (windX * 6 * dt) / 6400
    this.drift.value.y += (windZ * 6 * dt) / 6400
  }
}
