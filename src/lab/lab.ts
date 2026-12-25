import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js'
import { SkyMesh } from 'three/addons/objects/SkyMesh.js'
import { ACESFilmicToneMapping, DirectionalLight, HemisphereLight, Quaternion, PCFShadowMap, PerspectiveCamera, PMREMGenerator, Scene, Vector3, WebGPURenderer, type Object3D, type RenderTarget } from 'three/webgpu'
import { Input } from '../core/input'
import { FixedLoop } from '../core/loop'
import { Overlay } from '../core/overlay'
import { PARAMS } from '../core/params'
import { DynamicResolution, QUALITY, type Quality, type QualitySettings } from '../game/quality'
import { CameraRig } from '../camera/rig'
import { Hud } from '../ui/hud'
import { addGround, CAR, Car, createWorld, DRY_ASPHALT, EARTH, RAPIER, type Telemetry } from '../vehicle/car'
import { sampleGrid } from '../world/gen/terrain'
import type { WorldData } from '../world/gen/types'
import { buildWorldScene, type Progress, type WorldScene } from './worldscene'
import { CarRig } from '../vehicle/rig'
import { loadTurret } from '../vehicle/turretrig'
import { GUN, Rounds, Trigger, type Cast, type Strike } from '../vehicle/ballistics'
import { Tracers } from '../vehicle/tracers'
import { random } from '../core/rng'
import { placeFinds, Salvage, type SalvageEvent } from '../game/salvage'
import { SalvageRig } from '../game/salvagerig'
import { blowStrength, detectBlow, strikePoint } from '../vehicle/damage'
import { AMBIENCE, copyAmbience, easeAmbience, Haze, sunDirection, type Ambience, type Location } from '../render/ambience'
import { surfaceWeather } from '../render/materials/surface'
import { Fleet } from '../drones/fleet'
import { FleetRig } from '../drones/rig'
import { clockText, daylight } from '../render/daylight'
import { Rain } from '../render/rain'
import { weathered, wetted } from '../weather/apply'
import { Weather, WEATHER_LABELS, type WeatherMode } from '../weather/weather'
import { Particles } from '../render/particles'
import { Post } from '../render/post'
import { Skidmarks } from '../render/skidmarks'
import { Stars } from '../render/stars'
import type { Controls } from '../core/input'
import { Materials } from './materials'
import { buildWorld, PERIOD, ROAD, type World } from './world'

export interface LabState {
  location: Location
  /** Travel along the road, km/h. The yard has no road; speed is ignored there. */
  speed: number
  age: number
  damage: number
  wetness: number
  puddles: number
  seed: number
  /** Hour of the day, 0..24. */
  hour: number
  /** `auto` lets the weather wander; a name holds it there. */
  weather: WeatherMode
}

export const LAB_DEFAULTS: LabState = { location: 'world', speed: 0, age: 0.55, damage: 0.4, wetness: 0, puddles: 0, seed: 1, hour: 10.5, weather: 'auto' }

/** `attract` shows the car off with nobody driving; `drive` hands it to the player. */
export type Mode = 'attract' | 'drive'

const IDLE: Controls = { throttle: 0, brake: 0, steer: 0, handbrake: true }

const SHUTTER_SECONDS = 1 / 110
const START = { x: ROAD.laneWidth / 2, z: -6 }
const STEP = 1 / 120

/**
 * The running game: the level, the car, the air, the clock and the camera, plus three test places
 * (a sample yard, a straight road through the waste, one between towers) kept for judging materials.
 */
export class Lab {
  readonly state: LabState = { ...LAB_DEFAULTS }
  frame = 0

  private readonly scene = new Scene()
  private readonly camera = new PerspectiveCamera(52, 1, 0.1, 8000)
  private readonly controls: OrbitControls
  private readonly sun = new DirectionalLight(0xffffff, 4)
  /** Light thrown back up by the ground, and a neutral fill from above: what keeps shadows from being pure sky-blue. */
  private readonly bounce = new HemisphereLight(0xc9cdd2, 0x8a7458, 0)
  private readonly cascades: CSMShadowNode
  private readonly sky = new SkyMesh()
  private readonly ambientSky = new SkyMesh()
  private readonly ambientScene = new Scene()
  private readonly pmrem: PMREMGenerator
  private readonly materials: Materials
  private readonly world: World
  private readonly haze: Haze
  private readonly post: Post
  private readonly ambience: Ambience = copyAmbience(AMBIENCE.yard)
  private readonly toSun = new Vector3()
  private environment: RenderTarget | null = null
  private settling = true
  private sinceSkyLight = 0
  private bakeDue = true
  private running = false
  private free = false
  private wrapped = false
  private readonly car: Car
  private readonly carRig: CarRig
  private readonly cameraRig: CameraRig
  private readonly hud: Hud
  private readonly flat: RAPIER.Collider
  private levelScene!: WorldScene
  private readonly particles: Particles
  private readonly skidmarks: Skidmarks
  private readonly stars: Stars
  private readonly rain: Rain
  private readonly weather: Weather
  private fleet!: Fleet
  /** What is lying at the sites to be found and taken. */
  salvage!: Salvage
  private salvageRig!: SalvageRig
  /** Called when the scanner locates a find or the player takes one. */
  onSalvage: (event: SalvageEvent) => void = () => {}
  private fleetRig!: FleetRig
  private sinceDrones = 0
  private flash = 0
  private readonly wind = { x: 2.6, z: 0.7 }
  private readonly toSky = new Vector3()
  private night = 0
  private beams = 0
  private envElevation = 999
  private envCloud = 0
  private wall = 0
  private asked: Controls = IDLE
  private dayMinutes = 48
  private hudOn = true
  private brightness = 1
  private priming = 0
  private unprime: (() => void) | null = null
  private station = 0
  private quality: QualitySettings = QUALITY.high
  private adaptive = false
  private readonly resolution = new DynamicResolution({ target: 60, min: 0.6, max: 1 })
  private readonly glow = { r: 1, g: 1, b: 1 }
  /** Who has the wheel. */
  mode: Mode = 'drive'
  private readonly gazeAt = new Vector3()
  private readonly trigger = new Trigger()
  private readonly rounds = new Rounds()
  private readonly scatter = random(PARAMS.seed ^ 0x9e37)
  private readonly muzzleAt = new Vector3()
  private readonly muzzleAlong = new Vector3()
  private tracers!: Tracers
  private readonly shotRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 })
  private readonly sweep: Cast = (x, y, z, dx, dy, dz, max) => {
    this.shotRay.origin.x = x
    this.shotRay.origin.y = y
    this.shotRay.origin.z = z
    this.shotRay.dir.x = dx
    this.shotRay.dir.y = dy
    this.shotRay.dir.z = dz
    const hit = this.physics.castRayAndGetNormal(this.shotRay, max, true, undefined, undefined, undefined, this.car.body)
    return hit ? { distance: hit.timeOfImpact, nx: hit.normal.x, ny: hit.normal.y, nz: hit.normal.z, what: hit.collider } : null
  }
  private goal: Ambience = AMBIENCE.yard
  private last = 0
  private readonly loop = new FixedLoop({ rate: 1 / STEP, maxSteps: 8 })
  private readonly input = new Input(window, (code) => {
    if (code === 'F3') this.overlay.toggle()
    if (code === 'KeyC' && this.driving) this.cameraRig.toggle()
    if (code === 'KeyE' && this.driving && this.mode === 'drive') this.car.shiftBy(1)
    if (code === 'KeyQ' && this.driving && this.mode === 'drive') this.car.shiftBy(-1)
    if (code === 'KeyT' && this.driving && this.mode === 'drive') this.carRig.turret.toggle()
    if (code === 'KeyR' && this.driving) this.place(this.car.body.translation().z, true)
    this.onPress(code)
  })
  private readonly overlay = new Overlay(document.body)
  /** Called for every key pressed, after the lab's own handling. */
  onPress: (code: string) => void = () => {}
  /** Called once a frame with its length in seconds. */
  onFrame: (dt: number) => void = () => {}
  /** Metres driven along the road since the start; backing up counts down. */
  odometer = 0
  private renderScale = 1
  /** Frames a second to stop at while driving; 0 for as many as the screen shows. */
  private frameLimit = 60
  private blurOn = true
  /** Called whenever a setting changes, by hand or from the keys. */
  onChange: (state: LabState) => void = () => {}

  private constructor(
    private readonly renderer: WebGPURenderer,
    private readonly canvas: HTMLCanvasElement,
    private readonly physics: Awaited<ReturnType<typeof createWorld>>,
    private readonly level: WorldData,
  ) {
    renderer.toneMapping = ACESFilmicToneMapping
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = PCFShadowMap
    this.pmrem = new PMREMGenerator(renderer)
    this.materials = new Materials(renderer, PARAMS.textureSize || (PARAMS.forceWebGL ? 1024 : 2048))

    this.sky.scale.setScalar(3000)
    this.ambientSky.scale.setScalar(3000)
    this.ambientSky.showSunDisc.value = 0
    this.scene.add(this.sky)
    this.ambientScene.add(this.ambientSky)

    this.sun.castShadow = true
    const map = 2048
    this.sun.shadow.mapSize.set(map, map)
    this.scene.add(this.sun, this.sun.target, this.bounce)
    // The sun's shadow in three nested maps, each covering a longer stretch of the view than the
    // last: sharp under the car, still there on the towers half a kilometre off.
    this.cascades = new CSMShadowNode(this.sun, { cascades: 3, maxFar: 420, mode: 'practical', lightMargin: 1100 })
    this.cascades.fade = true
    this.sun.shadow.shadowNode = this.cascades
    this.sun.shadow.bias = -0.0004
    this.sun.shadow.normalBias = 0.06

    this.world = buildWorld(this.materials)
    this.scene.add(this.world.yard, this.world.badlands, this.world.city, this.world.road)

    this.flat = addGround(physics)
    this.car = new Car(physics, CAR, { x: START.x, y: Car.restHeight(CAR) + 0.03, z: START.z })
    this.carRig = new CarRig(this.car, this.materials.set('grime'))
    this.scene.add(this.carRig.group)
    this.cameraRig = new CameraRig(this.camera, this.car)
    const probe = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 })
    this.cameraRig.clear = (from, direction, max) => {
      probe.origin = { x: from.x, y: from.y, z: from.z }
      probe.dir = { x: direction.x, y: direction.y, z: direction.z }
      return this.physics.castRay(probe, max, true, undefined, undefined, undefined, this.car.body)?.timeOfImpact ?? max
    }
    this.hud = new Hud(document.body, CAR.driveline.engine.redline)

    this.particles = new Particles(this.scene)
    this.tracers = new Tracers(this.scene)
    this.skidmarks = new Skidmarks(this.scene, this.car.wheels.length)
    this.stars = new Stars(this.scene)
    this.rain = new Rain(this.scene)
    this.weather = new Weather(level.seed)
    this.weather.setMode('clear', true)
    this.weather.setMode(this.state.weather)
    this.car.surfaceOf = (collider) => {
      if (this.state.location !== 'world' || collider !== this.levelScene.ground) return null
      const at = this.car.body.translation()
      return this.levelScene.paved(at.x, at.z) ? wetted(DRY_ASPHALT, this.wetness, this.puddles, true) : wetted(EARTH, this.wetness, this.puddles, false)
    }

    this.haze = new Haze(this.scene)
    this.post = new Post(renderer, this.scene, this.camera)

    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enableDamping = true
    this.controls.maxPolarAngle = Math.PI * 0.495
    this.controls.minDistance = 0.4
    this.controls.maxDistance = 80
  }

  /** Builds everything, reporting what it is doing as it goes so a loading screen can show it. */
  static async create(canvas: HTMLCanvasElement, level: WorldData, progress: Progress): Promise<Lab> {
    await progress('Graphics', 0)
    const renderer = new WebGPURenderer({ canvas, antialias: false, forceWebGL: PARAMS.forceWebGL })
    await renderer.init()
    await progress('Materials', 0.05)
    const lab = new Lab(renderer, canvas, await createWorld(STEP), level)
    lab.materials.bake(lab.state.age, lab.state.damage, lab.state.seed)
    lab.bakeDue = false
    await progress('Materials', 0.14)
    lab.levelScene = await buildWorldScene(level, lab.materials, lab.physics, RAPIER, (stage, share) => progress(stage, 0.14 + share * 0.8))
    lab.levelScene.group.visible = false
    lab.carRig.ground = (x, z) => (lab.state.location === 'world' ? sampleGrid(level.terrain, level.terrain.height, x, z) : 0)
    lab.scene.add(lab.levelScene.group)
    lab.salvage = new Salvage(placeFinds(level.seed, level.sites))
    lab.salvageRig = new SalvageRig(lab.salvage.finds, lab.materials.set('grime'), (x, z) => sampleGrid(level.terrain, level.terrain.height, x, z))
    lab.levelScene.group.add(lab.salvageRig.group)
    await progress('Models', 0.94)
    lab.carRig.mountTurret(await loadTurret(`${import.meta.env.BASE_URL}models/turret.glb`), lab.materials.set('grime'))
    await progress('Drones', 0.95)
    lab.fleet = new Fleet(level)
    lab.fleetRig = new FleetRig(lab.scene, lab.fleet, lab.materials.set('grime'))
    lab.arrive()
    await progress('Light', 0.97)
    lab.settle()
    return lab
  }

  set(patch: Partial<LabState>): void {
    const before = { ...this.state }
    Object.assign(this.state, patch)
    if (before.age !== this.state.age || before.damage !== this.state.damage || before.seed !== this.state.seed) this.bakeDue = true
    if (before.location !== this.state.location) {
      this.settling = true
      this.arrive()
    }
    if (before.weather !== this.state.weather) this.weather.setMode(this.state.weather)
    if (before.speed !== this.state.speed) {
      this.car.warp(this.state.speed / 3.6)
      this.free = false
    }
    this.onChange(this.state)
  }

  /** Puts the camera somewhere by hand; it stays there until the place changes or the run starts. */
  view(position: [number, number, number], target: [number, number, number]): void {
    this.free = true
    this.camera.position.set(...position)
    this.controls.target.set(...target)
    this.controls.update()
  }

  /** True on the road with the driver's camera, false in the yard or with the camera moved by hand. */
  get onRoad(): boolean {
    return this.state.location !== 'yard'
  }

  get telemetry(): Telemetry {
    return this.car.telemetry
  }

  /** Stops or restarts time; the picture keeps being drawn. */
  set paused(paused: boolean) {
    this.loop.scale = paused ? 0 : 1
  }

  /** Applies the player's options. */
  configure(options: { quality: Quality; frameLimit: number; dynamicResolution: boolean; renderScale: number; brightness: number; contrast: number; motionBlur: boolean; abs: boolean; traction: boolean; stability: boolean; manualGears: boolean; mph: boolean; dayMinutes: number }): void {
    this.brightness = options.brightness
    this.frameLimit = options.frameLimit
    this.post.occlusion.value = options.quality === 'low' ? 0 : 0.8
    this.quality = QUALITY[options.quality]
    this.adaptive = options.dynamicResolution
    if (!this.adaptive) this.resolution.reset()
    const side = PARAMS.forceWebGL ? Math.min(2048, this.quality.shadowMap) : this.quality.shadowMap
    if (this.sun.shadow.mapSize.x !== side) {
      this.sun.shadow.mapSize.set(side, side)
      this.sun.shadow.map?.dispose()
      this.sun.shadow.map = null
    }
    this.post.contrast.value = options.contrast
    this.dayMinutes = options.dayMinutes
    this.renderScale = options.renderScale
    this.blurOn = options.motionBlur
    this.car.assists = { abs: options.abs, traction: options.traction, stability: options.stability }
    this.car.manual = options.manualGears
    this.hud.mph = options.mph
  }

  /** How much sand lies on the loop where the car is; 0 anywhere else. Follows the car from station to station. */
  private sandUnderCar(): number {
    if (this.state.location !== 'world') return 0
    const loop = this.level.roads[0]
    const at = this.car.body.translation()
    let best = Infinity
    let nearest = this.station
    for (let k = -6; k <= 40; k++) {
      const i = (((this.station + k) % loop.count) + loop.count) % loop.count
      const d = (loop.x[i] - at.x) ** 2 + (loop.z[i] - at.z) ** 2
      if (d < best) {
        best = d
        nearest = i
      }
    }
    // Lost the road (a reset, a drive across country): look everywhere once.
    if (best > 60 * 60) {
      for (let i = 0; i < loop.count; i += 4) {
        const d = (loop.x[i] - at.x) ** 2 + (loop.z[i] - at.z) ** 2
        if (d < best) {
          best = d
          nearest = i
        }
      }
    }
    this.station = nearest
    return best < (loop.width / 2) ** 2 ? loop.sand[nearest] : 0
  }

  /** How wet the ground is: the weather's doing, or the dial's if that is higher. */
  private get wetness(): number {
    return Math.max(this.state.wetness, this.weather.wetness)
  }

  private get puddles(): number {
    return Math.max(this.state.puddles, this.weather.puddles)
  }

  /** Where every drone is, for the map. */
  drones(): ReadonlyArray<{ x: number; y: number; z: number }> {
    return this.state.location === 'world' ? this.fleet.drones.map((d) => d.position) : []
  }

  /** Which graphics backend is actually running. */
  get backend(): string {
    return (this.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2'
  }

  /** Shows or hides the driver's instruments; they never show in the yard. */
  showHud(on: boolean): void {
    this.hudOn = on
    this.hud.visible = on && this.state.location !== 'yard'
  }

  /** Strikes the car as a barrier would at about `kmh`, on its front right corner. For checks and for looking at damage. */
  bash(kmh: number): void {
    const r = this.car.body.rotation()
    const shove = new Vector3(-0.55, 0, 0.83).normalize().applyQuaternion(new Quaternion(r.x, r.y, r.z, r.w))
    this.struck(kmh / 3.6 / 2.2, shove)
  }

  /** The car as built again: dents out, glass whole, parts back on. */
  repair(): void {
    this.carRig.repair()
  }

  /** How deep the car's worst dent is, metres. */
  get damage(): number {
    return this.carRig.damage
  }

  /**
   * The car has been hit: `speed` is how much its velocity jumped in one step and `direction` which
   * way it was shoved, in the world. The blow is turned into the car's own frame, lands on the face
   * it came from, marks the body, and throws sparks and dust from the point.
   */
  private struck(speed: number, direction: { x: number; y: number; z: number }): void {
    const strength = blowStrength(speed)
    const body = this.car.body
    const r = body.rotation()
    const at = body.translation()
    // Into the body's frame: the rotation undone.
    const q = new Quaternion(r.x, r.y, r.z, r.w)
    const push = new Vector3(direction.x, direction.y, direction.z).applyQuaternion(q.clone().invert())
    const point = strikePoint(push, CAR.hull, CAR.hullRise)
    const v = body.linvel()
    this.carRig.hit({ point, push, strength }, new Vector3(v.x, v.y, v.z))
    const where = new Vector3(point.x, point.y, point.z).applyQuaternion(q).add(new Vector3(at.x, at.y, at.z))
    const sparks = Math.round((6 + strength * 26) * this.quality.particles)
    for (let i = 0; i < sparks; i++) {
      this.particles.emit({ x: where.x, y: where.y, z: where.z, vx: v.x * 0.5 + (Math.random() - 0.5) * 9, vy: 1 + Math.random() * 5, vz: v.z * 0.5 + (Math.random() - 0.5) * 9, size: 0.05 + Math.random() * 0.06, growth: -0.03, life: 0.25 + Math.random() * 0.5, r: 1, g: 0.62, b: 0.22, alpha: 0.95 })
    }
    for (let i = 0; i < 3 + strength * 6; i++) {
      this.particles.emit({ x: where.x, y: where.y, z: where.z, vx: (Math.random() - 0.5) * 3, vy: 0.5 + Math.random() * 1.5, vz: (Math.random() - 0.5) * 3, size: 0.5 + Math.random() * 0.5, growth: 2.5, life: 1 + Math.random(), r: 0.5 * this.glow.r, g: 0.47 * this.glow.g, b: 0.42 * this.glow.b, alpha: 0.22 })
    }
  }

  /** Puts the car back at the start of the loop, at rest. */
  restart(): void {
    this.place(START.z, false)
  }

  /** Chooses the driver's view. */
  look(view: 'chase' | 'cockpit', orbit?: [number, number, number]): void {
    this.cameraRig.view = view
    if (orbit) {
      this.cameraRig.orbit.yaw = orbit[0]
      this.cameraRig.orbit.pitch = orbit[1]
      this.cameraRig.orbit.idle = 0
      this.cameraRig.distance = orbit[2]
    }
    this.free = false
  }

  /** Jumps the air and light to their final values instead of easing. */
  settle(): void {
    easeAmbience(this.ambience, this.wanted(), 1)
    this.weather.setMode(this.state.weather, true)
    this.settling = true
    this.sinceSkyLight = 1e9
    this.envElevation = 999
  }

  /**
   * Runs the game unseen until it runs smoothly. The first frames are where the GPU compiles every
   * shader and the sky's light is first captured — seconds of work a loading screen should cover,
   * not the title. Rain, smoke and rubber are shown once here too, so their first real use is not
   * a hitch either. Resolves when several frames in a row have been quick, or after a limit.
   */
  warm(): Promise<void> {
    this.priming = 4
    // Every place and everything in it is drawn for those few frames, in view or not, so that no
    // material is first met — and its shaders built — in the middle of a drive.
    const groups = [this.world.yard, this.world.badlands, this.world.city, this.world.road, this.levelScene.group, this.carRig.group]
    const shown = groups.map((g) => g.visible)
    for (const g of groups) g.visible = true
    const culled: Object3D[] = []
    this.scene.traverse((o) => {
      if (!o.frustumCulled) return
      o.frustumCulled = false
      culled.push(o)
    })
    this.unprime = () => {
      groups.forEach((g, i) => (g.visible = shown[i]))
      for (const o of culled) o.frustumCulled = true
    }
    this.start()
    return new Promise((resolve) => {
      const began = performance.now()
      let quick = 0
      const before = this.onFrame
      this.onFrame = (dt) => {
        before(dt)
        quick = dt < 0.12 ? quick + 1 : 0
        if ((this.frame > 6 && quick >= 5) || performance.now() - began > 20_000) {
          this.onFrame = before
          resolve()
        }
      }
    })
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.last = performance.now()
    void this.renderer.setAnimationLoop(() => this.tick())
  }

  stop(): void {
    if (!this.running) return
    this.running = false
    void this.renderer.setAnimationLoop(null)
  }

  dispose(): void {
    this.stop()
    this.input.dispose()
    this.controls.dispose()
    this.post.dispose()
    this.materials.dispose()
    this.environment?.dispose()
    this.pmrem.dispose()
    this.renderer.dispose()
  }

  private get driving(): boolean {
    return this.state.location !== 'yard' && !this.free
  }

  private arrive(): void {
    const place = this.state.location
    this.world.yard.visible = place === 'yard'
    this.world.badlands.visible = place === 'badlands'
    this.world.city.visible = place === 'city'
    this.world.road.visible = place === 'badlands' || place === 'city'
    this.levelScene.group.visible = place === 'world'
    this.levelScene.solid(place === 'world')
    this.flat.setEnabled(place !== 'world')
    this.carRig.group.visible = place !== 'yard'
    this.fleetRig.visible = place === 'world'
    this.hud.visible = this.hudOn && place !== 'yard'
    this.free = false
    this.place(START.z, false)
    if (place === 'yard') {
      this.camera.position.set(0.5, 1.7, 8.5)
      this.controls.target.set(0, 1.9, -3)
      this.camera.fov = 50
      this.camera.updateProjectionMatrix()
      this.controls.update()
    }
  }

  private tick(): void {
    const now = performance.now()
    // Nothing is gained by drawing a paused picture or a title screen as fast as a race: they idle.
    const limit = this.priming > 0 ? 0 : this.loop.scale === 0 ? 20 : this.mode === 'attract' ? 30 : this.frameLimit
    if (limit > 0 && now - this.last < 1000 / limit - 2) return
    const dt = Math.min(0.1, (now - this.last) / 1000)
    this.last = now
    this.resize()

    const { steps } = this.loop.advance(dt)
    this.wrapped = false
    if (this.state.location !== 'yard') for (let i = 0; i < steps; i++) this.step(this.loop.step)
    this.wall += dt
    if (this.dayMinutes > 0 && steps > 0) this.state.hour = (this.state.hour + (steps * this.loop.step * 24) / (this.dayMinutes * 60)) % 24

    this.weather.update(steps * this.loop.step)
    surfaceWeather.wetness.value = this.wetness
    surfaceWeather.puddles.value = this.puddles
    const road = wetted(DRY_ASPHALT, this.wetness, this.puddles, true)
    const sand = this.sandUnderCar()
    this.car.surface = { grip: road.grip * (1 - 0.32 * sand), rollingResistance: road.rollingResistance * (1 + 2.5 * sand) }
    this.fleetRig.update()
    if (this.bakeDue) {
      this.bakeDue = false
      this.materials.bake(this.state.age, this.state.damage, this.state.seed)
    }

    this.carRig.update(this.loop.scale > 0 ? dt : 0)
    // The roof mount points where the player is looking, a little above the line to the car.
    this.camera.getWorldDirection(this.gazeAt)
    this.gazeAt.y += 0.14
    this.carRig.aim(this.loop.scale > 0 ? dt : 0, this.gazeAt.normalize())
    if (this.state.location === 'world') this.levelScene.loose.update()
    if (this.state.location === 'world' && this.mode === 'drive' && this.loop.scale > 0) {
      const at = this.car.body.translation()
      for (const event of this.salvage.update(dt, at.x, at.z, this.car.telemetry.speed)) {
        if (event.kind === 'taken') this.salvageRig.remove(event.find.id)
        this.onSalvage(event)
      }
      this.salvageRig.update(dt)
    }
    this.hud.update(this.car.telemetry, `${WEATHER_LABELS[this.weather.state]}  ${clockText(this.state.hour)}`)
    if (this.driving) this.ride(dt)
    else this.roam()
    this.air(dt)
    this.effects(dt)
    // A fixed shutter time, so the smear is the same length whatever the frame rate.
    if (this.adaptive && this.loop.scale > 0) this.resolution.update(dt)
    this.post.blur.value = this.wrapped || !this.blurOn || !this.quality.motionBlur ? 0 : Math.min(1, SHUTTER_SECONDS / Math.max(dt, 1e-3))
    this.post.render()
    this.overlay.frame(dt, () => ({
      frameMs: dt * 1000,
      drawCalls: this.renderer.info.render.drawCalls,
      triangles: this.renderer.info.render.triangles,
      note: `${this.state.location}   ${(this.car.telemetry.speed * 3.6).toFixed(0)} km/h   ${this.car.telemetry.rpm.toFixed(0)} rpm`,
    }))
    this.onFrame(dt)
    this.frame++
    if (PARAMS.quitAfter > 0 && this.frame >= PARAMS.quitAfter) this.stop()
  }

  private roam(): void {
    this.controls.enabled = true
    this.controls.update()
  }

  /** The air a place calls for; in the level it follows the car in and out of the city. */
  private wanted(): Ambience {
    const place = this.state.location
    if (place !== 'world') return AMBIENCE[place]
    const at = this.car.body.translation()
    const inCity = sampleGrid(this.level.terrain, this.level.terrain.city, at.x, at.z)
    return inCity > (this.goal === AMBIENCE.city ? 0.35 : 0.65) ? AMBIENCE.city : AMBIENCE.badlands
  }

  /** Where the car is on the map, and which way it points: 0 north (−z), clockwise positive. */
  /** What the last frame cost to draw. */
  get drawn(): { calls: number; triangles: number } {
    const info = this.renderer.info.render
    return { calls: info.drawCalls, triangles: info.triangles }
  }

  /** Puts back finds located and taken in an earlier session. */
  restoreSalvage(saved: unknown): void {
    this.salvage.restore(saved)
    for (const id of this.salvage.taken) this.salvageRig.remove(id)
  }

  carPose(): { x: number; y: number; z: number; heading: number } {
    const at = this.car.body.translation()
    const r = this.car.body.rotation()
    const fx = -2 * (r.x * r.z + r.w * r.y)
    const fz = -(1 - 2 * (r.x * r.x + r.y * r.y))
    return { x: at.x, y: at.y, z: at.z, heading: Math.atan2(fx, -fz) }
  }

  /**
   * Stands the car on the road, still and straight. On the lab's road that is the lane at `z`; in the
   * level it is the loop — its start, or with `nearest` the station closest to where the car is.
   */
  private place(z: number, nearest: boolean): void {
    const body = this.car.body
    const rise = Car.restHeight(CAR) + 0.06
    if (this.state.location === 'world') {
      const loop = this.level.roads[0]
      let i = 0
      if (nearest) {
        const at = body.translation()
        let best = Infinity
        for (let k = 0; k < loop.count; k++) {
          const d = (loop.x[k] - at.x) ** 2 + (loop.z[k] - at.z) ** 2
          if (d < best) {
            best = d
            i = k
          }
        }
      }
      const j = (i + 1) % loop.count
      const tx = loop.x[j] - loop.x[i]
      const tz = loop.z[j] - loop.z[i]
      const len = Math.hypot(tx, tz) || 1
      // In the second lane to the right of the median.
      const side = 5.6
      const yaw = Math.atan2(-tx, -tz)
      body.setTranslation({ x: loop.x[i] + (-tz / len) * side, y: loop.y[i] + rise + 0.25, z: loop.z[i] + (tx / len) * side }, true)
      body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true)
    } else {
      body.setTranslation({ x: START.x, y: rise, z }, true)
      body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true)
    }
    this.car.warp(0)
    this.cameraRig.snap()
  }

  /** One simulation step: the driver's inputs go to the car, the physics moves it. */
  private step(dt: number): void {
    this.asked = this.mode === 'drive' ? this.input.controls() : IDLE
    this.car.update(this.asked, dt)
    this.shoot(dt)
    const v0 = this.car.body.linvel()
    const before = { x: v0.x, y: v0.y, z: v0.z }
    this.physics.step()
    const blow = detectBlow(before, this.car.body.linvel())
    if (blow) this.struck(blow.speed, blow.direction)
    this.odometer -= this.car.body.linvel().z * dt
    // Drones think four times slower than the car is simulated: plenty for things that fly in straight lines.
    this.sinceDrones += dt
    if (this.state.location === 'world' && this.sinceDrones >= 1 / 30) {
      const at0 = this.car.body.translation()
      const v = this.car.body.linvel()
      this.fleet.update(this.sinceDrones, { x: at0.x, y: at0.y, z: at0.z, vx: v.x, vy: v.y, vz: v.z })
      this.sinceDrones = 0
    }
    // The scenery repeats every period, so the car is quietly carried back by one to drive for ever.
    const at = this.car.body.translation()
    const shift = this.state.location === 'world' ? 0 : at.z < -PERIOD ? PERIOD : at.z > 0 ? -PERIOD : 0
    if (shift !== 0) {
      this.car.body.setTranslation({ x: at.x, y: at.y, z: at.z + shift }, true)
      this.wrapped = true
      this.cameraRig.snap()
    }
  }

  /** The gun: rounds leave while the key is held and the mount is up, fly as bodies of their own, and mark what they meet. */
  private shoot(dt: number): void {
    const held = this.mode === 'drive' && this.driving && this.input.keys.has('KeyF')
    const shots = this.trigger.pull(dt, held && this.carRig.turret.raised >= 1 && this.carRig.turret.ready)
    if (shots > 0) {
      this.carRig.sync()
      if (this.carRig.muzzle(this.muzzleAt, this.muzzleAlong)) {
        const v = this.car.body.linvel()
        const w = this.car.body.angvel()
        const swing = Math.hypot(this.carRig.turret.yawRate, this.carRig.turret.pitchRate) + Math.hypot(w.x, w.y, w.z)
        for (let k = 0; k < shots; k++) {
          this.rounds.fire(this.muzzleAt.x, this.muzzleAt.y, this.muzzleAt.z, this.muzzleAlong.x, this.muzzleAlong.y, this.muzzleAlong.z, this.trigger.spread(swing), [v.x, v.y, v.z], this.scatter)
          // The car takes the round's momentum at the mount, the other way.
          const push = -GUN.mass * GUN.muzzle
          this.car.body.applyImpulseAtPoint({ x: this.muzzleAlong.x * push, y: this.muzzleAlong.y * push, z: this.muzzleAlong.z * push }, this.muzzleAt, true)
        }
        this.carRig.kick()
        this.tracers.fired(this.muzzleAt)
        const m = this.muzzleAt
        const d = this.muzzleAlong
        for (let i = 0; i < 3; i++) {
          this.particles.emit({ x: m.x + d.x * 0.15, y: m.y + d.y * 0.15, z: m.z + d.z * 0.15, vx: v.x + d.x * (14 + i * 9), vy: v.y + d.y * (14 + i * 9), vz: v.z + d.z * (14 + i * 9), size: 0.16 - i * 0.03, growth: 2.2, life: 0.05 + i * 0.015, r: 1, g: 0.72, b: 0.3, alpha: 0.9 })
        }
        this.particles.emit({ x: m.x, y: m.y, z: m.z, vx: v.x + d.x * 3, vy: v.y + 0.8, vz: v.z + d.z * 3, size: 0.2, growth: 1.6, life: 0.7, r: 0.55 * this.glow.r, g: 0.55 * this.glow.g, b: 0.56 * this.glow.b, alpha: 0.16 })
      }
    }
    for (const strike of this.rounds.step(dt, this.sweep)) this.landed(strike)
  }

  /** What a round does where it lands: throws dust or sparks by what it met, and shoves anything loose. */
  private landed(s: Strike): void {
    const collider = s.what as RAPIER.Collider
    const soft = this.state.location === 'world' && collider.handle === this.levelScene.ground
    const body = collider.parent()
    if (body?.isDynamic()) {
      const share = GUN.mass * (s.glanced ? 0.25 : 0.9)
      body.applyImpulseAtPoint({ x: s.vx * share, y: s.vy * share, z: s.vz * share }, { x: s.x, y: s.y, z: s.z }, true)
    }
    const many = Math.max(1, Math.round((soft ? 5 : 3) * this.quality.particles))
    const tone = soft ? [0.5, 0.42, 0.31] : [0.52, 0.5, 0.47]
    for (let i = 0; i < many; i++) {
      const out = 1.5 + Math.random() * 4
      this.particles.emit({ x: s.x, y: s.y, z: s.z, vx: s.nx * out + (Math.random() - 0.5) * 2.5, vy: s.ny * out + Math.random() * 1.5, vz: s.nz * out + (Math.random() - 0.5) * 2.5, size: 0.25 + Math.random() * 0.3, growth: soft ? 3 : 2, life: 0.7 + Math.random() * (soft ? 1.2 : 0.6), r: tone[0] * this.glow.r, g: tone[1] * this.glow.g, b: tone[2] * this.glow.b, alpha: soft ? 0.32 : 0.24 })
    }
    if (soft) return
    const sparks = Math.round((s.glanced ? 9 : 5) * this.quality.particles)
    const speed = Math.hypot(s.vx, s.vy, s.vz)
    for (let i = 0; i < sparks; i++) {
      // Sparks leave along the mirrored path of the round, scattered.
      const into = -(s.vx * s.nx + s.vy * s.ny + s.vz * s.nz) / speed
      const k = 6 + Math.random() * 16
      this.particles.emit({ x: s.x, y: s.y, z: s.z, vx: (s.vx / speed + 2 * into * s.nx) * k + (Math.random() - 0.5) * 7, vy: (s.vy / speed + 2 * into * s.ny) * k + (Math.random() - 0.5) * 7 + 1.5, vz: (s.vz / speed + 2 * into * s.nz) * k + (Math.random() - 0.5) * 7, size: 0.035 + Math.random() * 0.04, growth: -0.04, life: 0.15 + Math.random() * 0.35, r: 1, g: 0.66, b: 0.25, alpha: 0.95 })
    }
  }

  private ride(dt: number): void {
    this.controls.enabled = false
    const wheel = this.input.takeWheel()
    if (this.mode === 'attract') {
      this.cameraRig.attract(this.wall)
      return
    }
    if (wheel !== 0) this.cameraRig.zoom(wheel)
    this.cameraRig.look(...this.input.takeLook())
    this.cameraRig.update(dt, this.loop.time)
  }

  private air(dt: number): void {
    const goal = this.wanted()
    if (goal !== this.goal) {
      this.goal = goal
      this.settling = true
    }
    const apart = this.settling ? easeAmbience(this.ambience, goal, 1 - Math.exp(-dt * 2.2)) : 0
    // The place gives the daytime air; the hour then takes it through dusk, night and dawn.
    const sky = this.weather.now
    const now = daylight(weathered(this.ambience, sky), this.state.hour)
    // Lightning: for an instant the whole sky is a lamp.
    this.flash = Math.max(0, this.flash - dt * 7)
    if (this.weather.state === 'storm' && sky.rain > 0.8 && this.loop.scale > 0 && Math.random() < dt / 9) this.flash = 1
    now.ambience.skyLight += this.flash * 2.2
    this.wind.x = 2.6 * sky.wind
    this.wind.z = 0.7 * sky.wind
    const a = now.ambience
    this.night = now.night
    sunDirection(a, this.toSun)
    sunDirection({ ...a, sunElevation: now.sky.elevation, sunAzimuth: now.sky.azimuth }, this.toSky)

    for (const sky of [this.sky, this.ambientSky]) {
      sky.sunPosition.value.copy(this.toSky)
      // The copy of the sky that lights the scene is paler than the one that is seen: real shade is
      // filled by the whole hazy sky and the ground, not by the deepest blue overhead.
      sky.rayleigh.value = sky === this.ambientSky ? a.rayleigh * 0.45 : a.rayleigh
      sky.mieCoefficient.value = (a.mie * a.turbidity) / 2
      sky.cloudCoverage.value = a.cloudCoverage
    }
    this.sky.position.copy(this.camera.position)
    this.stars.update(this.camera.position, now.night, 1 - a.cloudCoverage * 0.7)

    const reach = a.shadowReach * this.quality.shadowReach
    const grid = reach / 64
    const centre = this.sun.target.position
    const floor = this.state.location === 'world' ? this.car.body.translation().y - 1 : 0
    centre.set(Math.round(this.camera.position.x / grid) * grid, floor, Math.round(this.camera.position.z / grid) * grid)
    this.sun.position.copy(centre).addScaledVector(this.toSun, reach * 3)
    this.sun.intensity = a.sunStrength
    this.sun.color.copy(a.sunColour)
    // How far the cascades reach follows the place and the quality setting.
    if (Math.abs(this.cascades.maxFar - reach * 1.4) > 1) {
      this.cascades.maxFar = reach * 1.4
      this.cascades.updateFrustums()
    }

    this.haze.apply(a, this.toSky.y > -0.05 ? this.toSky : this.toSun)
    // What a puff of dust or smoke would catch of the light there is, so it never glows in the dark.
    const direct = Math.min(1, a.sunStrength / 7) * 0.7
    const ambient = Math.min(1, a.skyLight * 1.4)
    this.glow.r = Math.min(1, a.sunColour.r * direct + ambient * 0.8)
    this.glow.g = Math.min(1, a.sunColour.g * direct + ambient * 0.85)
    this.glow.b = Math.min(1, a.sunColour.b * direct + ambient * 0.95)
    if (!this.quality.bloom) a.bloom = 0
    this.post.apply(a)
    this.renderer.toneMappingExposure = a.exposure * this.brightness
    this.scene.environmentIntensity = a.skyLight
    this.bounce.intensity = a.skyLight * 1.1 + Math.min(1, a.sunStrength / 6) * 0.35
    this.bounce.groundColor.copy(a.hazeColour).lerp(a.sunColour, 0.35)

    // Headlights come on by themselves as the light goes.
    const want = now.night > 0.4 && this.state.location !== 'yard' ? 1 : 0
    this.beams += (want - this.beams) * Math.min(1, dt * 3)
    this.carRig.lights(this.beams, this.asked.brake > 0.1 && this.mode === 'drive')

    // The sky's light on the scene is re-captured while the place is changing and as the sun moves.
    this.sinceSkyLight += dt
    const moved = Math.abs(now.sky.elevation - this.envElevation) > 1.2 || Math.abs(sky.cover + sky.dark - this.envCloud) > 0.06
    if ((this.settling || moved) && (apart === 0 || this.sinceSkyLight > 0.5 || this.environment === null)) {
      this.sinceSkyLight = 0
      this.envElevation = now.sky.elevation
      this.envCloud = sky.cover + sky.dark
      this.environment?.dispose()
      this.environment = this.pmrem.fromScene(this.ambientScene)
      this.scene.environment = this.environment.texture
      if (apart === 0) this.settling = false
    }
  }

  /** Smoke, dust and rubber from the tyres, and the dust that hangs in the air of the waste. */
  private effects(dt: number): void {
    const lit = this.glow
    const plenty = this.quality.particles
    if (this.state.location !== 'yard' && this.loop.scale > 0) {
      const onEarth = this.state.location === 'world'
      const speed = Math.abs(this.car.telemetry.speed)
      this.car.wheels.forEach((w, i) => {
        if (!w.onGround) {
          this.skidmarks.mark(i, 0, 0, 0, 0)
          return
        }
        const c = w.contact
        if (onEarth && w.ground === this.levelScene.ground) {
          this.skidmarks.mark(i, 0, 0, 0, 0)
          const much = Math.min(1, speed / 22 + w.slide / 5)
          if (speed > 1.5 && Math.random() < much * dt * 45 * plenty) {
            this.particles.emit({ x: c.x, y: c.y + 0.15, z: c.z, vx: (Math.random() - 0.5) * 2, vy: 0.8 + Math.random() * 1.6, vz: (Math.random() - 0.5) * 2, size: 0.7 + Math.random() * 0.6, growth: 2.2 + much * 2.5, life: 1.6 + Math.random() * 1.6, r: 0.42 * lit.r, g: 0.35 * lit.g, b: 0.25 * lit.b, alpha: 0.2 + much * 0.16 })
          }
          return
        }
        const burn = Math.min(1, Math.max(0, (w.slide - 2.5) / 7))
        this.skidmarks.mark(i, c.x, c.y, c.z, burn > 0 ? 0.2 + burn * 0.55 : 0)
        if (burn > 0 && Math.random() < burn * dt * 70 * plenty) {
          this.particles.emit({ x: c.x, y: c.y + 0.1, z: c.z, vx: (Math.random() - 0.5) * 1.5, vy: 0.5 + Math.random(), vz: (Math.random() - 0.5) * 1.5, size: 0.5 + Math.random() * 0.4, growth: 1.8 + burn * 2, life: 1.2 + Math.random() * 1.4, r: 0.72 * lit.r, g: 0.72 * lit.g, b: 0.74 * lit.b, alpha: 0.1 + burn * 0.2 })
        }
      })
      // Dust adrift in the open: only by day, only outside the city, thicker the faster the air goes by.
      const dusty = this.weather.now.dust
      if (onEarth && (this.goal === AMBIENCE.badlands || dusty > 0.3) && this.night < 0.6 && this.weather.now.rain < 0.1 && Math.random() < dt * (10 + speed * 0.5) * (1 + dusty * 7) * plenty) {
        const p = this.camera.position
        const a = Math.random() * Math.PI * 2
        const d = 8 + Math.random() * 60
        this.particles.emit({ x: p.x + Math.cos(a) * d, y: p.y - 1 + Math.random() * 5, z: p.z + Math.sin(a) * d, vx: 3, vy: 0.1, vz: 1, size: 2.5 + Math.random() * 4, growth: 0.6, life: 4 + Math.random() * 4, r: 0.5 * lit.r, g: 0.43 * lit.g, b: 0.32 * lit.b, alpha: 0.05 })
      }
    }
    const live = this.loop.scale > 0 ? dt : 0
    // While warming up, one of everything is drawn somewhere out of sight.
    const priming = this.priming > 0
    if (priming) {
      this.priming--
      if (this.priming === 0) {
        this.unprime?.()
        this.unprime = null
      }
      const p = this.camera.position
      this.particles.emit({ x: p.x, y: p.y - 40, z: p.z, vx: 0, vy: 0, vz: 0, size: 0.5, growth: 0, life: 0.5, r: 0, g: 0, b: 0, alpha: 0.02 })
      this.skidmarks.mark(0, p.x, p.y - 40, p.z, 0.3)
      this.skidmarks.mark(0, p.x + 1, p.y - 40, p.z, 0.3)
      this.skidmarks.mark(0, 0, 0, 0, 0)
    }
    this.particles.update(live, this.wind.x, this.wind.z)
    this.tracers.update(live, this.rounds.pool)
    const shade = Math.max(lit.r, lit.g, lit.b) * 0.8 + this.flash
    const v = this.car.body.linvel()
    this.rain.update(live, this.camera.position, priming ? 0.02 : this.state.location === 'yard' ? 0 : this.weather.now.rain * plenty, this.wind.x * 2.2, this.wind.z * 2.2, shade, Math.hypot(v.x, v.z) * 0.15)
  }

  private resize(): void {
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    // Never more pixels than the quality level allows: a dense screen at full size is four times the work of a plain one.
    const densest = Math.sqrt((this.quality.megapixels * 1e6) / Math.max(1, width * height))
    const ratio = Math.min(window.devicePixelRatio, 2, densest) * Math.min(this.renderScale, this.quality.renderScale) * (this.adaptive ? this.resolution.scale : 1)
    if (this.canvas.width === Math.round(width * ratio) && this.canvas.height === Math.round(height * ratio)) return
    this.renderer.setPixelRatio(ratio)
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / Math.max(1, height)
    this.camera.updateProjectionMatrix()
  }
}
