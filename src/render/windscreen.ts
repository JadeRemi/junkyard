import { dFdx, dFdy, float, mrt, screenUV, smoothstep, step, time, uniform, vec2, vec4, viewportLinearDepth, viewportSharedTexture } from 'three/tsl'
import { Mesh, MeshBasicNodeMaterial, PlaneGeometry, type PerspectiveCamera, type Scene } from 'three/webgpu'
import { worley } from './materials/procedural/noise'

/**
 * Rain on the glass, seen from the driver's seat.
 *
 * A sheet across the whole view, a hand's breadth in front of the eye, that shows nothing of its own:
 * only the picture behind it, bent. Where a drop stands, what is seen through it is seen from a
 * little to one side — each drop is a small lens, and the road behind it is in it upside-down and
 * squeezed, as in a real one. Small beads stand still; larger ones gather and run down, faster the
 * larger they are. How much of the glass is wet follows how hard it rains on it.
 */
export class Windscreen {
  private readonly sheet: Mesh
  private readonly wet = uniform(0)
  /** How far off, as a share of the camera's whole range, something must be to count as outside the car. */
  private readonly beyond = uniform(0)

  constructor(scene: Scene) {
    const material = new MeshBasicNodeMaterial({ transparent: true, depthTest: false, depthWrite: false, fog: false })
    // Square cells whatever the shape of the screen: drops are round.
    const across = vec2(screenUV.x.mul(1.78), screenUV.y)
    const beads = worley(across.mul(34), vec2(4096, 4096), vec2(3.3, 8.1))
    const bead = smoothstep(0.1, 0.3, beads.x).oneMinus().mul(step(beads.z, this.wet.mul(0.75)))
    // Runners: stretched down the glass and travelling down it, each column at its own pace.
    const lane = across.x.mul(13).floor()
    const pace = lane.mul(12.9898).sin().mul(43758.5453).fract().mul(0.5).add(0.25)
    const running = worley(vec2(across.x.mul(13), across.y.mul(3.2).sub(time.mul(pace))), vec2(4096, 4096), vec2(6.7, 2.9))
    const runner = smoothstep(0.08, 0.26, running.x).oneMinus().mul(step(running.z, this.wet.mul(0.42)))
    const drop = bead.max(runner)
    // The slope of the drop's surface turns the line of sight: read from how the drop changes across the screen.
    const bend = vec2(dFdx(drop), dFdy(drop)).mul(-0.9)
    const seen = viewportSharedTexture(screenUV.add(bend))
    // A lens gathers light: a touch brighter than what is behind it, brightest at its rim.
    material.colorNode = seen.rgb.mul(float(1.04).add(drop.mul(drop.oneMinus()).mul(0.9)))
    // Only where what is behind the sheet is outside the car: the drops are on the glass, not on the dashboard.
    material.opacityNode = smoothstep(0.02, 0.2, drop).mul(step(this.beyond, viewportLinearDepth))
    material.mrtNode = mrt({ velocity: vec4(0, 0, 0, 0) })
    this.sheet = new Mesh(new PlaneGeometry(1, 1), material)
    this.sheet.frustumCulled = false
    this.sheet.renderOrder = 20
    this.sheet.visible = false
    scene.add(this.sheet)
  }

  /** `amount` 0..1 is how wet the glass is; `inside` whether the eye is behind it at all. */
  update(camera: PerspectiveCamera, amount: number, inside: boolean): void {
    this.wet.value += (amount - this.wet.value) * 0.04
    this.sheet.visible = inside && this.wet.value > 0.02
    if (!this.sheet.visible) return
    const away = 0.4
    const tall = 2 * away * Math.tan((camera.fov * Math.PI) / 360)
    this.beyond.value = (2.1 - camera.near) / (camera.far - camera.near)
    this.sheet.quaternion.copy(camera.quaternion)
    this.sheet.position.copy(camera.position).addScaledVector(camera.getWorldDirection(this.sheet.up.clone()), away)
    this.sheet.scale.set(tall * camera.aspect * 1.02, tall * 1.02, 1)
  }

  /** Shown once, whatever the view, so that its shader exists before the first rain from the driver's seat. */
  prime(camera: PerspectiveCamera): void {
    this.wet.value = 0.5
    this.update(camera, 0.5, true)
  }
}
