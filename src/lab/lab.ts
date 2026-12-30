import type { Struck } from './scatter'
import { COMBAT, onRotor } from '../drones/combat'
import { Blaze } from '../render/blaze'
import { blast, fireball, HEAT, overpressure } from '../render/heat'
import type { BodyPart } from '../game/economy'
import { paintColour } from '../vehicle/paint'
import { GameSound } from '../audio/scene'
import { SCRAP, scrapIn, Wallet } from '../game/economy'
import { Casings } from '../vehicle/casings'
import { chooseTarget, FIRE, Magazine, solution } from '../vehicle/firecontrol'
import { Windscreen } from '../render/windscreen'
import { Clouds } from '../render/clouds'
import { Travel } from '../game/travel'
import { MAST, TravelRig } from '../game/travelrig'
import { placeTravel, type TravelPoint } from '../world/gen/travel'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js'
import { SkyMesh } from 'three/addons/objects/SkyMesh.js'
import { ACESFilmicToneMapping, DirectionalLight, HemisphereLight, Quaternion, PCFShadowMap, PerspectiveCamera, PMREMGenerator, Scene, Vector3, WebGPURenderer, type Object3D, type RenderTarget } from 'three/webgpu'
import { Input } from '../core/input'
import { FixedLoop } from '../core/loop'
import { Overlay } from '../core/overlay'
import type { Bindings } from '../core/bindings'
import { PARAMS } from '../core/params'
import { DynamicResolution, QUALITY, type Quality, type QualitySettings } from '../game/quality'
import { CameraRig } from '../camera/rig'
import { Hud } from '../ui/hud'
import { addGround, CAR, Car, createWorld, DRY_ASPHALT, EARTH, RAPIER, type Telemetry } from '../vehicle/car'
import { groundAt } from '../world/gen/scatter'
import { sampleGrid } from '../world/gen/terrain'
import { streamAt, surfaceAt, WATER, waterAt } from '../world/gen/water'
import type { WorldData } from '../world/gen/types'
import { buildWorldScene, type Progress, type WorldScene } from './worldscene'
import { BEAM_MODES, type BeamMode, CarRig } from '../vehicle/rig'
import { loadTurret } from '../vehicle/turretrig'
import { HIDDEN_LAYER } from './citylod'
import { GUN, Rounds, Trigger, type Cast, type Strike } from '../vehicle/ballistics'
import { Tracers } from '../vehicle/tracers'
import { random } from '../core/rng'
import { placeFinds, SALVAGE, Salvage, type SalvageEvent } from '../game/salvage'
import { SalvageRig } from '../game/salvagerig'
import { blowStrength, detectBlow, strikePoint } from '../vehicle/damage'
import { AMBIENCE, copyAmbience, easeAmbience, Haze, sunDirection, type Ambience, type Location } from '../render/ambience'
import { surfaceWeather } from '../render/materials/surface'
import { Fleet, type Drone } from '../drones/fleet'
import { placeAmbushes, type Ambush } from '../drones/ambush'
import { ORDNANCE, Ordnance } from '../drones/ordnance'
import { FleetRig } from '../drones/rig'
import { clockText, daylight } from '../render/daylight'
import { Rain } from '../render/rain'
import { weathered, wetted } from '../weather/apply'
import { Weather, WEATHER_LABELS, type WeatherMode } from '../weather/weather'
import { Particles } from '../render/particles'
import { Post } from '../render/post'
import { Skidmarks } from '../render/skidmarks'
import { Scuffs } from '../render/scuffs'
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

const SHUTTER_SECONDS = 1 / 240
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
  private readonly clouds: Clouds
  private readonly windscreen: Windscreen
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
  private readonly blaze: Blaze
  private readonly skidmarks: Skidmarks
  private readonly scuffs: Scuffs
  private readonly stars: Stars
  private readonly rain: Rain
  private readonly weather: Weather
  private fleet!: Fleet
  /** What is lying at the sites to be found and taken. */
  salvage!: Salvage
  private salvageRig!: SalvageRig
  /** Called when the scanner locates a find or the player takes one. */
  onSalvage: (event: SalvageEvent) => void = () => {}
  /** Called when the car's gun brings a drone down, with what it was. */
  onKill: (kind: 'scout' | 'hauler') => void = () => {}
  /** Called when what a wreck left is put down or picked up; picked up, with what it held. */
  onLoot: (taken: { scrap: number; rounds: number } | null) => void = () => {}
  get containers(): { squares: number; full: number; bodies: number; boxes: number } {
    return this.levelScene.containers.counts
  }

  /** Pieces of water drawn, and how the car stands in it. */
  get waters(): number {
    return this.levelScene.waters
  }

  get wading(): { depth: number; afloat: number; stalled: boolean } {
    return { ...this.car.wading }
  }

  /** Called when the engine drowns, and when it runs again. */
  onDrown: (drowned: boolean) => void = () => {}
  private drowned = false
  /** What wrecks have left lying, by number: where, and what is in it. */
  readonly loot = new Map<number, { x: number; z: number; scrap: number; rounds: number }>()
  /** Drones brought down that have not yet reached the ground. */
  private readonly falling = new Set<number>()
  private dropCount = 0
  /** Holding fire for the barrel's sake; and fire asked for from outside, for looking at the gun firing. */
  private holding = false
  forceFire = false
  /** Seconds since one of the car's rounds last found a drone, and whether that one finished it: for the mark the gunner sees. */
  hitAgo = Infinity
  hitKilled = false
  /** Whether the mount came up by itself because something was attacking, and how long since anything was. */
  private selfRaised = false
  private quiet = 0
  /** Put away by hand while something was attacking: it is not brought up again until that is over. */
  private keptDown = false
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
  private busy = 0
  private readonly spent = { physics: 0, update: 0, draw: 0 }
  /** Milliseconds of one physics step, by what it was spent on, with what follows the solver. */
  private readonly parts = { car: 0, gun: 0, solver: 0, after: 0 }
  private pace = 1 / 60
  private station = 0
  private quality: QualitySettings = QUALITY.high
  private adaptive = false
  private readonly resolution = new DynamicResolution({ target: 60, min: 0.6, max: 1 })
  private readonly glow = { r: 1, g: 1, b: 1 }
  /** Who has the wheel. */
  mode: Mode = 'drive'
  private readonly gazeAt = new Vector3()
  private overturned = 0
  /** Seconds left of turning an overturned car back over; 0 when none is under way. */
  private righting = 0
  private rightingWay = 0
  /** Rounds each drone has taken. */
  private readonly pipes = [new Vector3(), new Vector3()]
  private readonly jetAt = new Vector3()
  private coverClock = 0
  private covered = false
  /** How far the eye is under cover from the rain, 0 in the open .. 1 under a roof. */
  private shelter = 0
  private flameLevel = 0
  private cityShare = 0
  private airStep = 1 / 60
  private readonly mixed: Ambience = copyAmbience(AMBIENCE.badlands)
  private sinceProbe = 0
  private paceLimit = -1
  private sunOut = true
  private spawn = -1
  private readonly trigger = new Trigger()
  private readonly rounds = new Rounds()
  /** Rounds fired at the car, by drones turned against it. */
  private readonly hostile = new Rounds()
  private hostileTracers!: Tracers
  /** The sheets of the ramps that are steel, by collider; the ramps that have given way; and those whose tyre marks are laid. */
  private readonly steel = new Set<number>()
  private readonly given = new Set<number>()
  private readonly marked = new Set<number>()
  private slowOn = 0
  /** How the headlamps are set; F goes round the three. */
  beamMode: BeamMode = 'normal'
  /** Told when the driver changes between the view from behind and the view from the seat. */
  onView: (view: 'chase' | 'cockpit') => void = () => {}
  /** Told when the headlamps are set another way. */
  onBeams: (mode: BeamMode) => void = () => {}
  /** Where drones lie in wait. */
  ambushes: Ambush[] = []
  private readonly ordnance = new Ordnance()
  private readonly droneGuns = new Map<number, number>()
  private readonly droneBursts = new Map<number, number>()
  /** Everything that is heard. Off until the player turns it on. */
  readonly sound = new GameSound(`${import.meta.env.BASE_URL}sounds/`, (from, to) => {
    const dx = to.x - from.x
    const dy = to.y - from.y
    const dz = to.z - from.z
    const far = Math.hypot(dx, dy, dz)
    if (far < 1.5) return false
    // Something solid on the line between, not counting the car itself or the last metre before the thing heard.
    return this.physics.castRay(new RAPIER.Ray(from, { x: dx / far, y: dy / far, z: dz / far }), far - 1, true, undefined, undefined, undefined, this.car.body) !== null
  })
  private wasHot = false
  private readonly earWay = new Vector3()
  private readonly earUp = new Vector3()
  /** The belt and the barrel. */
  readonly magazine = new Magazine()
  /** Scrap, and what has been bought with it. */
  readonly wallet = new Wallet(SCRAP.ownsAll)
  private casings!: Casings
  private readonly caseFrom = new Vector3()
  private readonly caseSide = new Vector3()
  /** The drone the gun is laid on, if the gunner is looking at one. */
  private locked: Drone | null = null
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
    // A drone in the way is met before whatever is behind it.
    const drone = this.state.location === 'world' ? this.fleet.cast(x, y, z, dx, dy, dz, hit ? hit.timeOfImpact : max) : null
    if (drone) return { distance: drone.distance, nx: -dx, ny: -dy, nz: -dz, what: drone.drone }
    return hit ? { distance: hit.timeOfImpact, nx: hit.normal.x, ny: hit.normal.y, nz: hit.normal.z, what: hit.collider } : null
  }
  private goal: Ambience = AMBIENCE.yard
  private last = 0
  private readonly loop = new FixedLoop({ rate: 1 / STEP, maxSteps: 4 })
  private readonly input = new Input(window, (code) => {
    if (code === 'F3') this.overlay.toggle()
    if (code === this.input.bindings.get('view') && this.driving) {
      this.cameraRig.toggle()
      this.onView(this.cameraRig.view)
    }
    if (code === this.input.bindings.get('gearUp') && this.driving && this.mode === 'drive') this.car.shiftBy(1)
    if (code === this.input.bindings.get('gearDown') && this.driving && this.mode === 'drive') this.car.shiftBy(-1)
    if (code === this.input.bindings.get('turret') && this.driving && this.mode === 'drive') {
      this.carRig.turret.toggle()
      this.selfRaised = false
      this.keptDown = !this.carRig.turret.ready
    }
    if (code === this.input.bindings.get('lights') && this.mode === 'drive' && this.loop.scale > 0) {
      this.beamMode = BEAM_MODES[(BEAM_MODES.indexOf(this.beamMode) + 1) % BEAM_MODES.length]
      this.onBeams(this.beamMode)
    }
    if (code === this.input.bindings.get('leap') && this.driving && this.mode === 'drive' && this.loop.scale > 0 && this.wallet.owns('leap') && this.car.leap()) this.sound.play('leap')
    if (code === this.input.bindings.get('reset') && this.driving) this.place(this.car.body.translation().z, true)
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
    this.clouds = new Clouds(this.scene)
    this.windscreen = new Windscreen(this.scene)
    this.ambientScene.add(this.ambientSky)

    this.sun.castShadow = true
    const map = 2048
    this.sun.shadow.mapSize.set(map, map)
    this.scene.add(this.sun, this.sun.target, this.bounce)
    // The sun's shadow in three nested maps, each covering a longer stretch of the view than the
    // last: sharp under the car, still there on the towers half a kilometre off.
    this.cascades = new CSMShadowNode(this.sun, { cascades: 2, maxFar: 420, mode: 'practical', lightMargin: 1100 })
    this.cascades.fade = true
    this.sun.shadow.shadowNode = this.cascades
    this.sun.shadow.bias = -0.0004
    this.sun.shadow.normalBias = 0.06

    this.world = buildWorld(this.materials)
    this.scene.add(this.world.yard, this.world.badlands, this.world.city, this.world.road)

    this.flat = addGround(physics)
    this.car = new Car(physics, CAR, { x: START.x, y: Car.restHeight(CAR) + 0.03, z: START.z })
    this.carRig = new CarRig(this.car, this.materials.set('grime'), this.materials.set('rubber'), this.materials.set('glass'))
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
    this.blaze = new Blaze(this.scene)
    this.tracers = new Tracers(this.scene)
    this.hostileTracers = new Tracers(this.scene)
    this.casings = new Casings(this.scene)
    this.skidmarks = new Skidmarks(this.scene, this.car.wheels.length)
    this.scuffs = new Scuffs(this.scene)
    this.stars = new Stars(this.scene)
    this.rain = new Rain(this.scene)
    this.weather = new Weather(level.seed)
    this.weather.setMode('clear', true)
    this.weather.setMode(this.state.weather)
    this.car.dipAt = (x, z) => (this.state.location === 'world' ? this.levelScene.dip(x, z) : 0)
    this.car.waterAt = (x, z) => {
      if (this.state.location !== 'world') return null
      const level = surfaceAt(this.level.terrain, x, z)
      if (level <= WATER.dry) return null
      return { level, ...streamAt(this.level.water, x, z) }
    }
    this.car.surfaceOf = (collider) => {
      // Steel underfoot: good dry, and like ice with rain on it.
      if (this.state.location === 'world' && this.steel.has(collider)) return { grip: this.wetness > 0.2 ? 0.46 : 1, rollingResistance: 0.012 }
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
    renderer.onDeviceLost = (info) => {
      lab.stop()
      lab.onDeviceLost(`${info.api}: ${info.message}`)
    }
    await lab.materials.compile((done, of) => progress(`Materials — ${done} of ${of}`, 0.05 + (done / of) * 0.08)).catch((error: unknown) => console.warn('Tile shaders could not be made ready ahead of time', error))
    lab.materials.bake(lab.state.age, lab.state.damage, lab.state.seed)
    lab.bakeDue = false
    await progress('Materials', 0.14)
    lab.levelScene = await buildWorldScene(level, lab.materials, lab.physics, RAPIER, (stage, share) => progress(stage, 0.14 + share * 0.8))
    lab.levelScene.group.visible = false
    for (const { ramp, collider } of lab.levelScene.ramps) if (ramp.kind === 'plates' || ramp.kind === 'frame' || ramp.kind === 'flatbed') lab.steel.add(collider.handle)
    lab.casings.ground = (x, z) => (lab.state.location === 'world' ? sampleGrid(level.terrain, level.terrain.height, x, z) : 0)
    lab.carRig.ground = (x, z) => (lab.state.location === 'world' ? sampleGrid(level.terrain, level.terrain.height, x, z) : 0)
    lab.scene.add(lab.levelScene.group)
    lab.salvage = new Salvage(placeFinds(level.seed, level.sites))
    lab.salvageRig = new SalvageRig(lab.salvage.finds, lab.materials.set('grime'), (x, z) => sampleGrid(level.terrain, level.terrain.height, x, z))
    lab.levelScene.group.add(lab.salvageRig.group)
    lab.travel = new Travel(placeTravel(level))
    lab.travelRig = new TravelRig(lab.travel.points, lab.materials.set('grime'), (x, z) => sampleGrid(level.terrain, level.terrain.height, x, z))
    lab.levelScene.group.add(lab.travelRig.group)
    for (const point of lab.travel.points) {
      const y = sampleGrid(level.terrain, level.terrain.height, point.mastX, point.mastZ)
      lab.masts.push(lab.physics.createCollider(RAPIER.ColliderDesc.cuboid(0.3, MAST / 2, 0.3).setTranslation(point.mastX, y + MAST / 2, point.mastZ).setEnabled(false)))
    }
    // A case is a thing, not a picture of one: it stops the car as anything else its size would.
    for (const find of lab.salvage.finds) {
      const turn = find.id * 2.399
      const y = sampleGrid(level.terrain, level.terrain.height, find.x, find.z)
      lab.cases.set(find.id, lab.physics.createCollider(RAPIER.ColliderDesc.cuboid(0.62, 0.39, 0.42).setTranslation(find.x, y + 0.39, find.z).setRotation({ x: 0, y: Math.sin(turn / 2), z: 0, w: Math.cos(turn / 2) }).setFriction(0.6).setEnabled(false)))
    }
    await progress('Models', 0.94)
    lab.carRig.mountTurret(await loadTurret(`${import.meta.env.BASE_URL}models/turret.glb`), lab.materials.set('grime'))
    await progress('Drones', 0.95)
    lab.ambushes = PARAMS.calm ? [] : placeAmbushes(level, lab.travel.points)
    lab.fleet = PARAMS.calm ? new Fleet(level) : new Fleet(level, 26, 10, 7, {
      ambushes: lab.ambushes, carriers: 7,
      rockets: 5,
      grenadiers: 5,
      dodgers: 6,
      // No guard is posted within sight of where a traveller arrives.
      posts: lab.salvage.finds.filter((f) => !lab.travel.points.some((p) => Math.hypot(p.x - f.x, p.z - f.z) < 190)).map((f) => ({ x: f.x, y: sampleGrid(level.terrain, level.terrain.height, f.x, f.z), z: f.z })),
    })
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
    // The hand-held camera is kept within 80 m of what it looks at; a view set from outside is taken as given.
    this.controls.maxDistance = Math.max(80, Math.hypot(position[0] - target[0], position[1] - target[1], position[2] - target[2]) * 1.01)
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
  configure(options: { quality: Quality; frameLimit: number; dynamicResolution: boolean; renderScale: number; brightness: number; contrast: number; motionBlur: boolean; abs: boolean; traction: boolean; stability: boolean; manualGears: boolean; mph: boolean; dayMinutes: number; bullBar?: boolean; chains?: boolean; jet?: boolean; temporal?: boolean; reflections?: boolean; paint?: number; body?: Partial<Record<BodyPart, boolean>> }): void {
    this.brightness = options.brightness
    if (options.paint !== undefined) paintColour.value.setHex(options.paint)
    this.carRig.dress(options.body ?? {})
    // Not on the fallback renderer: it has neither the spare outputs nor the speed for them.
    this.post.set({ temporal: !PARAMS.forceWebGL && (options.temporal ?? false), reflections: !PARAMS.forceWebGL && (options.reflections ?? false) })
    this.carRig.fit({ bar: options.bullBar ?? false, chains: options.chains ?? false, boost: options.jet ?? false })
    this.car.fitted.chains = options.chains ?? false
    this.car.fitted.boost = options.jet ?? false
    this.car.fitted.snorkel = options.body?.snorkel ?? false
    this.hud.jetFitted = options.jet ?? false
    this.frameLimit = options.frameLimit
    this.post.occlusion.value = options.quality === 'low' ? 0 : 0.8
    this.quality = QUALITY[options.quality]
    this.levelScene?.scatter.reach(this.quality.scatter)
    if (this.levelScene) this.levelScene.city.leafShare = this.quality.scatter
    this.levelScene?.crags.reach(this.quality.scatter)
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
  drones(): ReadonlyArray<{ x: number; y: number; z: number; hostile?: boolean }> {
    return this.state.location === 'world' ? this.fleet.drones.filter((d) => d.mode !== 'down').map((d) => ({ x: d.position.x, y: d.position.y, z: d.position.z, hostile: d.faction === 'enemy' })) : []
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
  private struck(speed: number, direction: { x: number; y: number; z: number }, from: 'thing' | 'ground' = 'thing'): void {
    let strength = blowStrength(speed)
    // Shoved up from below, it has come down on the ground: earth and tyres, not the ring of metal on something hard.
    this.sound.play(from === 'ground' ? 'thump' : 'blow', null, Math.min(1, 0.25 + strength))
    const body = this.car.body
    const r = body.rotation()
    const at = body.translation()
    // Into the body's frame: the rotation undone.
    const q = new Quaternion(r.x, r.y, r.z, r.w)
    const push = new Vector3(direction.x, direction.y, direction.z).applyQuaternion(q.clone().invert())
    const point = strikePoint(push, CAR.hull, CAR.hullRise)
    // A blow to the nose lands on the bar when there is one: the bodywork behind it takes a third.
    if (this.carRig.barFitted && push.z > 0.6) strength *= 0.3
    const v = body.linvel()
    this.carRig.hit({ point, push, strength }, new Vector3(v.x, v.y, v.z))
    const where = new Vector3(point.x, point.y, point.z).applyQuaternion(q).add(new Vector3(at.x, at.y, at.z))
    // What was hit keeps a mark of it: a dark rub where the body dragged, and in it a streak of the car's own paint.
    // Not for a landing — the ground under the wheels is not a wall.
    if (direction.y < 0.6) {
      // Only on something that is really there and stays there: the surface is looked for where the blow
      // came from, and the mark is laid on it where it is found — not in the air, and not on a thing that was knocked away.
      this.shotRay.origin.x = where.x + direction.x * 0.5
      this.shotRay.origin.y = where.y + direction.y * 0.5
      this.shotRay.origin.z = where.z + direction.z * 0.5
      this.shotRay.dir.x = -direction.x
      this.shotRay.dir.y = -direction.y
      this.shotRay.dir.z = -direction.z
      const wall = this.physics.castRayAndGetNormal(this.shotRay, 1.6, true, undefined, undefined, undefined, this.car.body)
      const held = wall && !(wall.collider.parent()?.isDynamic() ?? false)
      if (wall && held) {
        const face = { x: this.shotRay.origin.x - direction.x * wall.timeOfImpact, y: this.shotRay.origin.y - direction.y * wall.timeOfImpact, z: this.shotRay.origin.z - direction.z * wall.timeOfImpact }
        const long = 0.7 + strength * 1.8 + Math.min(2.5, Math.hypot(v.x, v.z) * 0.05)
        this.scuffs.mark(face, wall.normal, v, long, 0.26 + strength * 0.2, [0.025, 0.024, 0.022], 0.35 + strength * 0.4)
        this.scuffs.mark({ x: face.x, y: face.y + 0.05, z: face.z }, wall.normal, v, long * 0.7, 0.09, [0.2, 0.26, 0.25], 0.5 + strength * 0.4)
      }
    }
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
  async warm(report: (stage: string, share: number) => void = () => {}): Promise<void> {
    // What is out of view is brought in a part at a time, so the work is spread over frames that can each say how far it has got.
    const parts = 8
    this.levelScene.scatter.prime(this.camera.position, this.car.body.translation())
    // Every place and everything in it is drawn for those few frames, in view or not, so that no
    // material is first met — and its shaders built — in the middle of a drive.
    const groups = [this.world.yard, this.world.badlands, this.world.city, this.world.road, this.levelScene.group, this.carRig.group]
    const shown = groups.map((g) => g.visible)
    for (const g of groups) g.visible = true
    const culled: Object3D[] = []
    this.scene.traverse((o) => {
      if (o.frustumCulled) culled.push(o)
    })
    // First the shaders, built aside by the browser while the page stays awake: on some machines each takes seconds,
    // and asked for in the ordinary way they would hold the whole window still until the last was done.
    const samples = this.levelScene.city.samples()
    // The sky's light is part of every surface's shader: without it here each would be built a second time when first drawn.
    if (this.environment === null) {
      this.environment = this.pmrem.fromScene(this.ambientScene, 0, 0.1, 100, {})
      this.scene.environment = this.environment.texture
    }
    for (const o of culled) o.frustumCulled = false
    for (const o of samples) o.visible = true
    // And whatever is hidden until it is wanted — an explosion, a rocket, a searchlight's shaft — is shown for the
    // making of its shader: met first in the middle of a fight, it would be built then, with the game standing still.
    // Not the level's own hidden parts: the far city is thousands of meshes, and has had its turn above. Not lights.
    const hidden: Object3D[] = []
    const reveal = (o: Object3D): void => {
      if (o === this.levelScene.group) return
      if (!o.visible && !(o as { isLight?: boolean }).isLight) {
        o.visible = true
        hidden.push(o)
      }
      for (const child of o.children) reveal(child)
    }
    reveal(this.scene)
    const began = performance.now()
    const seconds = (): string => `${((performance.now() - began) / 1000).toFixed(1)} s`
    report('Shaders', 0)
    await this.post.compile((done, of) => report(`Shaders — ${done} of ${of} · ${seconds()}`, (done / Math.max(1, of)) * 0.7)).catch((error: unknown) => console.warn('Shaders could not be made ready ahead of time', error))
    for (const o of samples) o.visible = false
    for (const o of hidden) o.visible = false
    for (const o of culled) o.frustumCulled = true
    this.priming = parts + 4
    this.unprime = () => {
      groups.forEach((g, i) => (g.visible = shown[i]))
      for (const o of culled) o.frustumCulled = true
    }
    this.start()
    return new Promise((resolve) => {
      let quick = 0
      const before = this.onFrame
      let part = 0
      const started = performance.now()
      this.onFrame = (dt) => {
        before(dt)
        if (part < parts) {
          const from = Math.floor((culled.length * part) / parts)
          const to = Math.floor((culled.length * (part + 1)) / parts)
          for (let k = from; k < to; k++) culled[k].frustumCulled = false
          part++
          report(`Meshes — part ${part} of ${parts} · ${seconds()}`, 0.7 + (part / parts) * 0.2)
          return
        }
        quick = dt < 0.12 ? quick + 1 : 0
        report(`First frames — ${Math.round(dt * 1000)} ms a frame · ${seconds()}`, 0.9 + Math.min(1, quick / 5) * 0.1)
        if ((this.frame > parts + 6 && quick >= 5) || performance.now() - started > 20_000) {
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
    this.levelScene?.crags.dispose()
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
    for (const collider of this.cases.values()) collider.setEnabled(place === 'world')
    for (const collider of this.masts) collider.setEnabled(place === 'world')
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

  /** Told which part of the frame is beginning: `physics`, `update`, `draw`, then `idle` when the frame is done. */
  onPhase: (name: string) => void = () => {}
  /** Told when a frame threw; `fatal` when so many in a row have that the game has been stopped. */
  onFault: (error: unknown, fatal: boolean) => void = () => {}
  private faults = 0

  /**
   * One frame, and whatever goes wrong in it kept from taking the rest down: a frame that throws is given up and
   * the next one tried. Only when frame after frame throws is the game stopped — a picture standing still with
   * the reason on it, not a page that has silently died.
   */
  private tick(): void {
    try {
      this.frameNow()
      this.faults = 0
    } catch (error) {
      this.faults++
      const fatal = this.faults >= 30
      this.onFault(error, fatal)
      if (fatal) this.stop()
    }
  }

  private frameNow(): void {
    const now = performance.now()
    // Nothing is gained by drawing a paused picture or a title screen as fast as a race: they idle.
    const limit = this.priming > 0 ? 0 : this.loop.scale === 0 ? 20 : this.mode === 'attract' ? 30 : this.frameLimit
    if (limit > 0 && now - this.last < 1000 / limit - 2) return
    const dt = Math.min(0.1, (now - this.last) / 1000)
    this.last = now
    this.onPhase('physics')
    this.resize()

    const { steps } = this.loop.advance(dt)
    this.wrapped = false
    if (this.state.location !== 'yard') for (let i = 0; i < steps; i++) this.step(this.loop.step)
    const simulated = performance.now()
    this.onPhase('update')
    this.wall += dt
    if (this.dayMinutes > 0 && steps > 0) this.state.hour = (this.state.hour + (steps * this.loop.step * 24) / (this.dayMinutes * 60)) % 24

    this.weather.update(steps * this.loop.step)
    surfaceWeather.wetness.value = this.wetness
    surfaceWeather.puddles.value = this.puddles
    const road = wetted(DRY_ASPHALT, this.wetness, this.puddles, true)
    const sand = this.sandUnderCar()
    this.car.surface = { grip: road.grip * (1 - 0.32 * sand), rollingResistance: road.rollingResistance * (1 + 2.5 * sand) }
    this.fleetRig.update(this.night, this.state.location === 'world' ? this.car.body.translation() : null, this.priming > 0 ? null : this.camera.position, this.ordnance.shells)
    if (this.bakeDue) {
      this.bakeDue = false
      this.materials.bake(this.state.age, this.state.damage, this.state.seed)
    }

    this.carRig.update(this.loop.scale > 0 ? dt : 0)
    this.carRig.seenFrom(this.camera.position.distanceTo(this.carRig.group.position))
    // The roof mount points where the player is looking, a little above the line to the car.
    this.camera.getWorldDirection(this.gazeAt)
    // With the mount up, whatever drone the gunner is looking at is taken as the target, and the gun is laid not on
    // it but on where it will be when a round gets there, raised for the round's fall.
    this.watch(dt)
    this.locked = this.carRig.turret.ready && this.state.location === 'world' ? (chooseTarget(this.camera.position, this.gazeAt, this.fleet.drones.filter((d) => d.mode !== 'down' && d.faction === 'enemy')) ?? this.threat() ?? chooseTarget(this.camera.position, this.gazeAt, this.fleet.drones.filter((d) => d.mode !== 'down'))) : null
    if (this.locked) {
      const from = this.car.body.translation()
      const aim = solution({ x: from.x, y: from.y + 1.5, z: from.z }, this.car.body.linvel(), this.locked.position, this.locked.velocity)
      this.gazeAt.set(aim.x, aim.y, aim.z)
    } else this.gazeAt.y += 0.14
    this.carRig.aim(this.loop.scale > 0 ? dt : 0, this.gazeAt.normalize(), { heat: this.magazine.heat, locked: this.locked !== null })
    if (this.state.location === 'world') {
      this.levelScene.tiles.update(this.camera.position, dt)
      this.levelScene.city.update(this.camera.position)
      // Props are let go a little before the car can reach them: further ahead the faster it goes.
      const at = this.car.body.translation()
      this.levelScene.focus(at.x, at.z)
      this.levelScene.scatter.update(this.camera.position, at)
      const going = this.car.body.linvel()
      for (const hit of this.levelScene.scatter.strike({ x: at.x, z: at.z, heading: this.carPose().heading, vx: going.x, vz: going.z })) this.strikePlant(hit, going)
      // A fence in the way goes down: a rattle of wire, a little dust, and the car checked no more than by a bush.
      for (const hit of this.levelScene.fences.strike(at.x, at.z, going.x, going.z)) {
        this.sound.play('fenceDown', null, Math.min(1, 0.3 + hit.speed / 40))
        const mass = this.car.body.mass()
        this.car.body.applyImpulse({ x: -going.x * mass * 0.012, y: 0, z: -going.z * mass * 0.012 }, true)
        for (let k = 0; k < Math.round(5 * this.quality.particles); k++) this.particles.emit({ x: hit.x + (Math.random() - 0.5) * 2, y: hit.y + Math.random() * 1.2, z: hit.z + (Math.random() - 0.5) * 2, vx: going.x * 0.2 + (Math.random() - 0.5) * 2, vy: 0.6 + Math.random(), vz: going.z * 0.2 + (Math.random() - 0.5) * 2, size: 0.4 + Math.random() * 0.4, growth: 1.4, life: 0.9 + Math.random(), r: 0.5, g: 0.42, b: 0.31, alpha: 0.12 })
      }
      this.levelScene.crags.update(this.camera.position, at)
      this.levelScene.fences.update(dt)
    this.ramps(dt, at)
    this.levelScene.containers.update(this.camera.position, at.x, at.z)
      // Should the car ever get under the world — through a seam, off an edge — it is put back on the road.
      if (at.y < -700) this.place(at.z, true)
      // With the bar on, the car goes through a post as if it were going half as fast again.
      this.levelScene.loose.update(at.x, at.z, this.car.telemetry.speed * (this.carRig.barFitted ? 1.5 : 1))
    }
    if (this.state.location === 'world' && this.mode === 'drive' && this.loop.scale > 0) {
      const at = this.car.body.translation()
      for (const event of this.salvage.update(dt, at.x, at.z, this.car.telemetry.speed)) {
        if (event.kind === 'taken') {
          this.takeCase(event.find.id)
          // What a find holds: scrap, and a box of rounds for the belt.
          this.wallet.earn(scrapIn(event.find.id))
          this.sound.play('find')
          this.magazine.load(FIRE.refill)
        }
        this.onSalvage(event)
      }
      this.salvageRig.update(dt)
      this.travelRig.update(dt)
      const reached = this.travel.update(at.x, at.z)
      if (reached) this.onTravelFound(reached)
    }
    this.hud.update(this.car.telemetry, `${WEATHER_LABELS[this.weather.state]}  ${clockText(this.state.hour)}`, this.gun, this.grade)
    if (this.driving) this.ride(dt)
    else this.roam()
    this.air(dt)
    this.effects(dt)
    // A fixed shutter time, so the smear is the same length whatever the frame rate.
    if (this.adaptive && this.loop.scale > 0) {
      // With frames held to a limit, an on-time frame says nothing about how much room is left. So:
      // a late frame is reported as it is and the sharpness comes down; on-time frames are reported
      // as neither fast nor slow; and after every two seconds of running on time, half a second is
      // reported as fast, which lets the sharpness take a step back up — so a hitch costs sharpness
      // for seconds, not for the rest of the drive.
      const interval = limit > 0 ? 1 / limit : 0
      // A change of limit — title to driving, pause to play — starts the average afresh at the new pace.
      if (limit !== this.paceLimit) {
        this.paceLimit = limit
        if (interval > 0) this.pace = interval
      }
      // Late is judged on the running average, never on one frame: a browser's clock is coarse and
      // jittered (Firefox's on purpose), and single frames that look late are not a slow machine.
      const behind = interval > 0 ? this.pace / interval : 1
      // And only when the processor had time to spare. Frames late with the processor busy are late
      // for work that fewer pixels would not shorten; lowering the sharpness then costs the picture and buys nothing.
      const late = interval === 0 || (behind > 1.1 && this.busy < interval * 1000 * 0.7)
      this.sinceProbe = late ? 0 : this.sinceProbe + dt
      if (this.sinceProbe > 2.5) this.sinceProbe = 0
      this.resolution.update(interval === 0 ? dt : late ? (1 / 60) * behind : this.sinceProbe > 2 ? 1 / 200 : (1 / 60) * 0.9)
    }
    this.post.blur.value = this.wrapped || !this.blurOn || !this.quality.motionBlur ? 0 : Math.min(1, SHUTTER_SECONDS / Math.max(dt, 1e-3))
    const prepared = performance.now()
    this.onPhase('draw')
    this.post.render()
    const drawn = performance.now()
    this.onPhase('idle')
    this.spent.physics += (simulated - now - this.spent.physics) * 0.05
    this.spent.update += (prepared - simulated - this.spent.update) * 0.05
    this.spent.draw += (drawn - prepared - this.spent.draw) * 0.05
    this.overlay.frame(dt, () => ({
      frameMs: dt * 1000,
      drawCalls: this.renderer.info.render.drawCalls,
      triangles: this.renderer.info.render.triangles,
      note: `${this.state.location}   ${(this.car.telemetry.speed * 3.6).toFixed(0)} km/h   ${this.car.telemetry.rpm.toFixed(0)} rpm`,
    }))
    this.onFrame(dt)
    this.frame++
    // What the frame cost: its share of real time is the load this page puts on one processor core.
    this.busy += (performance.now() - now - this.busy) * 0.05
    this.pace += (dt - this.pace) * 0.05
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
    // The air does not change at a line on the ground: it is the waste's air and the city's mixed by how much city
    // there is round the car, and that share itself moves slowly, so driving in takes the best part of a minute to tell.
    const inCity = sampleGrid(this.level.terrain, this.level.terrain.city, at.x, at.z)
    const share = Math.min(1, Math.max(0, (inCity - 0.15) / 0.6))
    this.cityShare += (share * share * (3 - 2 * share) - this.cityShare) * Math.min(1, this.airStep * 0.12)
    easeAmbience(this.mixed, AMBIENCE.badlands, 1)
    easeAmbience(this.mixed, AMBIENCE.city, this.cityShare)
    return this.mixed
  }

  /** Where the car is on the map, and which way it points: 0 north (−z), clockwise positive. */
  /**
   * How hard the page is working, averaged over the last second or so: frames drawn a second, the
   * milliseconds of work in each, the pixels in each, and what the limit on frames currently is.
   */
  get load(): { fps: number; busyMs: number; megapixels: number; budget: number; physicsMs: number; updateMs: number; drawMs: number; hidden: number; chunks: number; step: { car: number; gun: number; solver: number; after: number } } {
    return { hidden: this.state.location === 'world' ? this.levelScene.city.culled : 0, chunks: this.state.location === 'world' ? this.levelScene.city.count : 0, step: { ...this.parts }, physicsMs: this.spent.physics, updateMs: this.spent.update, drawMs: this.spent.draw, fps: 1 / Math.max(1e-3, this.pace), busyMs: this.busy, megapixels: (this.canvas.width * this.canvas.height) / 1e6, budget: this.quality.megapixels }
  }

  /** Uses the player's own choice of keys from now on. */
  bind(bindings: Bindings): void {
    this.input.bindings = bindings
  }

  /** Called when the graphics device is lost; nothing can be drawn after that until the page is loaded again. */
  onDeviceLost: (message: string) => void = () => {}

  /** How the car has been knocked about: parts hanging loose, and the worst a wheel is out of true, radians. */
  get knocks(): { loosened: number; wheelsOut: number } {
    return { loosened: this.carRig.loosened, wheelsOut: this.carRig.wheelsOut }
  }

  private readonly cases = new Map<number, RAPIER.Collider>()
  private readonly masts: RAPIER.Collider[] = []
  /** The level's travel points and which of them may be used. */
  travel!: Travel
  private travelRig!: TravelRig
  /** Called when the car first comes up to a travel point. */
  onTravelFound: (point: TravelPoint) => void = () => {}

  /**
   * Puts the car at a travel point, facing the way out, and moves the clock on by what the drive
   * would have taken. Returns why not, if the car is in no state to be moved; null when it is done.
   */
  /** How the car lies nose to tail, degrees: above zero its nose is up — it is climbing, or would be. */
  get grade(): number {
    const q = this.car.body.rotation()
    // The height of the nose's direction: the car's own forward, −z, turned by how it lies.
    const up = 2 * (q.y * q.z - q.w * q.x)
    return (Math.asin(Math.max(-1, Math.min(1, -up))) * 180) / Math.PI
  }

  /** Why the car cannot be taken to a travel point at this moment; null when it can. */
  travelRefusal(id: number): string | null {
    const point = this.travel.points[id]
    if (!point || !this.travel.known(id)) return 'That point has not been found'
    // Its speed as it is at this moment, not as last reckoned: with the map open the game stands still.
    const moving = this.car.body.linvel()
    const refusal = this.travel.refusal({ speed: Math.hypot(moving.x, moving.y, moving.z), upright: this.upright, wheelsDown: this.wheelsDown })
    // Asked of a car the player is driving; from the title screen nobody is in it.
    return refusal && this.mode === 'drive' ? refusal : null
  }

  travelTo(id: number): string | null {
    const refusal = this.travelRefusal(id)
    if (refusal) return refusal
    const point = this.travel.points[id]
    const body = this.car.body
    const from = body.translation()
    const seconds = Travel.seconds(from.x, from.z, point)
    // What is solid round the place is made solid first, so that a clear spot can be told from a taken one.
    this.levelScene.focus(point.x, point.z)
    // One step, so that what has just been made solid is there to be found by the looks that follow.
    this.physics.step()
    const forward = { x: Math.sin(point.heading), z: -Math.cos(point.heading) }
    // What the car would stand on at a place: the first solid thing under a little above the point's own height — the
    // deck of a road where the point is on one, the ground where it is not. Never the ground under a road.
    const ground = (x: number, z: number): number => {
      this.shotRay.origin.x = x
      this.shotRay.origin.y = point.y + 3
      this.shotRay.origin.z = z
      this.shotRay.dir.x = 0
      this.shotRay.dir.y = -1
      this.shotRay.dir.z = 0
      const hit = this.physics.castRay(this.shotRay, 40, true, undefined, undefined, undefined, body)
      return hit ? point.y + 3 - hit.timeOfImpact : Math.max(point.y, this.fleet.nav.ground(x, z))
    }
    // The point itself, or failing that the nearest place along the way out — or back, or to a side — where a car's
    // length of ground has nothing standing on it: a point at a scrap field can have scrap lying on it.
    let spot = { x: point.x, z: point.z }
    const box = new RAPIER.Cuboid(1.15, 0.55, 2.6)
    const turn = { x: 0, y: Math.sin(-point.heading / 2), z: 0, w: Math.cos(-point.heading / 2) }
    search: for (const along of [0, 7, 14, 21, 28, -7, -14, 35, 42]) {
      for (const across of along === 0 ? [0] : [0, 5, -5]) {
        const x = point.x + forward.x * along - forward.z * across
        const z = point.z + forward.z * along + forward.x * across
        let taken = false
        this.physics.intersectionsWithShape({ x, y: ground(x, z) + 1.25, z }, turn, box, (collider) => {
          if (collider.handle === this.levelScene.ground || collider.parent()?.handle === body.handle) return true
          // What it stands on is not in its way: only what rises into the space the car needs.
          taken = true
          return false
        })
        if (taken) continue
        spot = { x, z }
        break search
      }
    }
    // Set down as the ground lies there, nose and wheels on it: level ground, level; a slope, along the slope.
    const e = 1.6
    const normal = new Vector3(-(ground(spot.x + e, spot.z) - ground(spot.x - e, spot.z)) / (2 * e), 1, -(ground(spot.x, spot.z + e) - ground(spot.x, spot.z - e)) / (2 * e)).normalize()
    const lie = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), normal).multiply(new Quaternion(turn.x, turn.y, turn.z, turn.w))
    body.setTranslation({ x: spot.x, y: ground(spot.x, spot.z) + Car.restHeight(CAR) + 0.08, z: spot.z }, true)
    body.setRotation({ x: lie.x, y: lie.y, z: lie.z, w: lie.w }, true)
    body.setLinvel({ x: 0, y: 0, z: 0 }, true)
    body.setAngvel({ x: 0, y: 0, z: 0 }, true)
    this.car.warp(0)
    if (this.dayMinutes > 0) this.state.hour = (this.state.hour + (seconds * 24) / (this.dayMinutes * 60)) % 24
    this.free = false
    this.cameraRig.snap()
    // What is round the new place is made ready now, behind whatever is covering the change.
    // Nothing takes against a car in the moment it arrives.
    this.fleet.hush(15)
    this.levelScene.focus(point.x, point.z)
    this.levelScene.scatter.prime(new Vector3(point.x, point.y, point.z), point)
    return null
  }

  /** Whether everything streamed round the eye has arrived: for knowing when a change of place can be shown. */
  get settled(): boolean {
    return this.levelScene.crags.stats.waiting === 0
  }

  /** What is still to come round the eye after a change of place: pieces of rock being made, and squares of city being built in full. */
  get arriving(): { rock: number; city: number } {
    return { rock: this.levelScene.crags.stats.waiting, city: this.levelScene.city.busy ? 1 : 0 }
  }

  private takeCase(id: number): void {
    this.salvageRig.remove(id)
    const collider = this.cases.get(id)
    if (collider) this.physics.removeCollider(collider, false)
    this.cases.delete(id)
  }

  /** How much lies and grows round the eye at this moment. */
  get strewn(): { rocks: number; shrubs: number; tufts: number; solid: number; squares: number } {
    return this.levelScene.scatter.stats
  }

  /** Shows or hides what lies and grows on the wastes: for telling its cost and its faults from everything else's. */
  showStrewn(on: boolean): void {
    this.levelScene.scatter.group.visible = on
  }

  /** Runs the nearest plant of a kind down as a car at speed would, for looking at what is left; says how many gave way. */
  ramPlant(kind: number): number {
    const p = this.plantNear(kind)
    if (!p) return 0
    const going = { x: 17, y: 0, z: 0 }
    const struck = this.levelScene.scatter.strike({ x: p[0] - 1.5, z: p[2], heading: Math.PI / 2, vx: going.x, vz: 0 })
    for (const hit of struck) this.strikePlant(hit, { x: 0, y: 0, z: 0 })
    return struck.length
  }

  /** A plant gives way under the car: bits of it fly, dust rises, the car is checked a little — more by a trunk than a bush. */
  private strikePlant(hit: Struck, going: { x: number; y: number; z: number }): void {
    const speed = Math.hypot(going.x, going.z)
    const mass = this.car.body.mass()
    const check = hit.felled ? Math.min(0.16, 0.035 * hit.size) : 0.006 * hit.size
    this.car.body.applyImpulse({ x: -going.x * mass * check, y: 0, z: -going.z * mass * check }, true)
    this.sound.play('plantHit', null, Math.min(1, (hit.felled ? 0.35 : 0.15) + speed / 45))
    // Cactus is green skin and pale wet flesh; a tree is bark and needles; a bush is twig and dry leaf.
    const cactus = hit.kind === 6
    const woody = hit.kind === 2 || hit.kind === 4
    const bits = hit.felled ? 26 : 12
    for (let i = 0; i < bits; i++) {
      const pale = cactus ? i % 3 === 0 : i % 4 === 0
      const colour = cactus ? (pale ? [0.5, 0.56, 0.36] : [0.16, 0.26, 0.15]) : woody || pale ? [0.3, 0.25, 0.19] : [0.27, 0.3, 0.17]
      this.particles.emit({ x: hit.x + (Math.random() - 0.5) * hit.size * 0.5, y: hit.y + Math.random() * hit.size * (hit.felled ? 0.5 : 0.3), z: hit.z + (Math.random() - 0.5) * hit.size * 0.5, vx: going.x * (0.3 + Math.random() * 0.5) + (Math.random() - 0.5) * 4, vy: 1 + Math.random() * 4, vz: going.z * (0.3 + Math.random() * 0.5) + (Math.random() - 0.5) * 4, size: 0.04 + Math.random() * (cactus ? 0.09 : 0.05), growth: -0.02, life: 0.8 + Math.random() * 0.9, r: colour[0] * this.glow.r, g: colour[1] * this.glow.g, b: colour[2] * this.glow.b, alpha: 1 })
    }
    for (let i = 0; i < 3; i++) this.particles.emit({ x: hit.x, y: hit.y + 0.2, z: hit.z, vx: going.x * 0.25 + (Math.random() - 0.5) * 2, vy: 0.5 + Math.random(), vz: going.z * 0.25 + (Math.random() - 0.5) * 2, size: 0.5 + Math.random() * 0.5, growth: 1.6, life: 1.2 + Math.random(), r: 0.5 * this.glow.r, g: 0.44 * this.glow.g, b: 0.34 * this.glow.b, alpha: 0.28 })
  }

  /** The nearest plant of a kind to the eye, as x, y, z, size. */
  plantNear(kind: number): number[] | null {
    return this.levelScene.scatter.nearest(kind, this.camera.position.x, this.camera.position.z)
  }

  /** What grows on the city: the buildings gone green, how many leaves there are in all, and how many squares of them are drawn. */
  get green(): { buildings: number[]; leaves: number; drawn: number } {
    return { ...this.levelScene.green, drawn: this.levelScene.city.leafy }
  }

  get largestStrewn(): { rock: number[] | null; shrub: number[] | null } {
    return this.levelScene.scatter.largest
  }

  /** The solid rock round the eye: pieces drawn, solid, still being made, and triangles. */
  get crags(): { drawn: number; solid: number; waiting: number; triangles: number } {
    return this.levelScene.crags.stats
  }

  /** Sets how the finished frame is treated, whatever the options say: for looking at it and for checking its shaders. */
  postAs(temporal: boolean, reflections: boolean): void {
    this.post.set({ temporal, reflections })
  }

  /** Holds the jet lit whoever has the wheel: for looking at it. */
  jetHeld = false

  /** Paints the car a colour and puts every body part on it, or takes them off: for looking at it. */
  showcase(hex: number, on: boolean): void {
    paintColour.value.setHex(hex)
    this.carRig.dress({ rack: on, wing: on, steps: on, snorkel: on })
  }

  /** Bolts everything on, or takes it all off: for looking at it. */
  fitAll(on: boolean): void {
    this.carRig.fit({ bar: on, chains: on, boost: on })
    this.hud.jetFitted = on
    this.car.fitted.chains = on
    this.car.fitted.boost = on
  }

  /** Lays the car on its roof where it stands, and how upright it is: 1 on its wheels, −1 on its roof. */
  overturn(): void {
    const body = this.car.body
    const at = body.translation()
    body.setTranslation({ x: at.x, y: at.y + 0.6, z: at.z }, true)
    body.setRotation({ x: 0, y: 0, z: 1, w: 0 }, true)
    body.setLinvel({ x: 0, y: 0, z: 0 }, true)
    body.setAngvel({ x: 0, y: 0, z: 0 }, true)
  }

  get wheelsDown(): number {
    return this.car.wheels.filter((w) => w.onGround).length
  }

  get upright(): number {
    const r = this.car.body.rotation()
    return 1 - 2 * (r.x * r.x + r.z * r.z)
  }

  get carPlain(): boolean {
    return this.carRig.plain
  }

  /** How far the eye is sheltered from the rain, 0..1. */
  get sheltered(): number {
    return this.shelter
  }

  /** The gun as the driver needs to know it: rounds left, how hot, shut down or not, and whether it is laid on something. */
  get gun(): { rounds: number; heat: number; hot: boolean; locked: boolean; raised: boolean; loaded: number; reloading: number } {
    return { rounds: this.magazine.rounds, heat: this.magazine.heat, hot: this.magazine.overheated, locked: this.locked !== null, raised: this.carRig.turret.ready, loaded: this.magazine.loaded, reloading: this.magazine.reloading }
  }

  get stack(): { x: number; z: number; foot: number; tall: number; arch: boolean } | null {
    return this.levelScene.stack
  }

  /** Where the eye is. */
  get eye(): { x: number; y: number; z: number } {
    return { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z }
  }

  get megas(): WorldScene['megas'] {
    return this.levelScene.megas
  }

  get places(): WorldScene['places'] {
    return this.levelScene.places
  }

  get breaches(): number[] {
    return this.levelScene.breaches
  }

  /** Every building's footprint, five numbers each: see `WorldScene.lots`. */
  get lots(): Float32Array {
    return this.levelScene.lots
  }

  /** Puts the car down at a point on the ground, facing `heading` (0 is −z, clockwise from above), at rest. */
  teleport(x: number, z: number, heading: number, lift = 0): void {
    const body = this.car.body
    // Above the ground as it is drawn and driven on, not only as it is stored: on a face the two differ by metres, and a car put under the one it drives on falls for ever.
    const y = Math.max(sampleGrid(this.level.terrain, this.level.terrain.height, x, z), groundAt(this.level.terrain, x, z)) + Car.restHeight(CAR) + 0.5 + lift
    body.setTranslation({ x, y, z }, true)
    body.setRotation({ x: 0, y: Math.sin(-heading / 2), z: 0, w: Math.cos(-heading / 2) }, true)
    body.setLinvel({ x: 0, y: 0, z: 0 }, true)
    body.setAngvel({ x: 0, y: 0, z: 0 }, true)
    this.free = false
    this.cameraRig.snap()
  }

  /** See `WorldScene.probe`: the level cannot be driven on afterwards. */
  probe(): Record<string, number> {
    return this.levelScene.probe()
  }

  /** Metres from the car to the nearest building. */
  get toCity(): number {
    const at = this.car.body.translation()
    return this.levelScene.builtNear(at.x, at.z)
  }

  /** What the last frame cost to draw. */
  get drawn(): { calls: number; triangles: number } {
    const info = this.renderer.info.render
    return { calls: info.drawCalls, triangles: info.triangles }
  }

  /** Puts back finds located and taken in an earlier session. */
  restoreSalvage(saved: unknown): void {
    this.salvage.restore(saved)
    for (const id of this.salvage.taken) this.takeCase(id)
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
  /**
   * A car on its roof or its side and going nowhere is rolled back onto its wheels, as a few people
   * would do it: heaved over about its own length, the shorter way, pivoting on whatever edge of it
   * is on the ground — roof rail, then flank, then tyres — with its own weight bringing it down the
   * last of the way. Nothing holds it up and nothing turns it in the air: it rolls on its own shape.
   * After a moment, so a roll that is still happening is left to finish; and if in a few seconds it
   * has not come over (it is wedged under something) it is simply stood up.
   */
  private recover(dt: number): void {
    const body = this.car.body
    const r = body.rotation()
    const up = { x: 2 * (r.x * r.y - r.w * r.z), y: 1 - 2 * (r.x * r.x + r.z * r.z), z: 2 * (r.y * r.z + r.w * r.x) }
    const v = body.linvel()
    if (this.righting <= 0) {
      const stuck = up.y < 0.35 && Math.hypot(v.x, v.y, v.z) < 2.5
      this.overturned = stuck ? this.overturned + dt : 0
      if (this.overturned < 1.4) return
      this.overturned = 0
      this.righting = 6
      this.rightingWay = 0
    }
    this.righting -= dt
    const forward = { x: -2 * (r.x * r.z + r.w * r.y), y: -2 * (r.y * r.z - r.w * r.x), z: -(1 - 2 * (r.x * r.x + r.y * r.y)) }
    if (up.y > 0.9) {
      this.righting = 0
      return
    }
    // Past the point where it would fall back, its weight does the rest.
    if (up.y < 0.45) {
      // Which way round: the shorter. Flat on its roof neither is, and it goes the way it was first sent.
      const lean = -up.z * forward.x + up.x * forward.z
      if (this.rightingWay === 0) this.rightingWay = Math.abs(lean) > 0.08 ? Math.sign(lean) : 1
      const w = body.angvel()
      const rolling = (w.x * forward.x + w.y * forward.y + w.z * forward.z) * this.rightingWay
      // Enough to lift its weight over the edge it pivots on, eased off as it gets going so it is heaved, not flung.
      const heave = CAR.body.mass * 9.81 * (CAR.hull[0] + 0.25) * 1.9 * Math.max(0, 1 - rolling / 2.4)
      body.applyTorqueImpulse({ x: forward.x * heave * this.rightingWay * dt, y: forward.y * heave * this.rightingWay * dt, z: forward.z * heave * this.rightingWay * dt }, true)
    }
    if (this.righting > 0) return
    const at = body.translation()
    const yaw = Math.atan2(forward.x, forward.z)
    body.setTranslation({ x: at.x, y: at.y + 0.9, z: at.z }, true)
    body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true)
    body.setLinvel({ x: 0, y: 0, z: 0 }, true)
    body.setAngvel({ x: 0, y: 0, z: 0 }, true)
  }

  /**
   * Where a run begins on the loop: a few seconds' drive short of the city, on a stretch that runs
   * on the ground and is not in a bend, so the first thing ahead is the skyline coming up.
   */
  private startStation(): number {
    if (this.spawn >= 0) return this.spawn
    const loop = this.level.roads[0]
    const back = Math.round(260 / loop.spacing)
    const stride = Math.max(1, Math.round(20 / loop.spacing))
    // Measured against the buildings that were actually built, not against how dense the city was meant to be.
    const near = (i: number): number => this.levelScene.builtNear(loop.x[i], loop.z[i])
    let fallback = -1
    for (let i = 0; i < loop.count; i += stride) {
      if (near(i) > 90) continue
      const before = (i - back + loop.count) % loop.count
      if (fallback < 0) fallback = before
      // The city's edge: buildings beside the road here, none yet where the run begins, and a straight run-up on the ground.
      if (near(before) < 170 || loop.carriage[before] === 3 || Math.abs(loop.curvature[before]) > 0.003) continue
      return (this.spawn = before)
    }
    return (this.spawn = Math.max(0, fallback))
  }

  private place(z: number, nearest: boolean): void {
    const body = this.car.body
    const rise = Car.restHeight(CAR) + 0.06
    if (this.state.location === 'world') {
      const loop = this.level.roads[0]
      let i = this.startStation()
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
    const t0 = performance.now()
    this.asked = this.mode === 'drive' ? this.input.controls() : IDLE
    this.car.fitted.floats = this.wallet.owns('floats')
    this.car.swim = this.mode === 'drive' && this.driving && this.input.keys.has(this.input.bindings.get('leap'))
    this.car.burn = this.jetHeld || (this.mode === 'drive' && this.driving && this.input.keys.has(this.input.bindings.get('boost')))
    this.car.update(this.asked, dt)
    const t1 = performance.now()
    this.shoot(dt)
    this.recover(dt)
    const v0 = this.car.body.linvel()
    const before = { x: v0.x, y: v0.y, z: v0.z }
    const t2 = performance.now()
    this.physics.step()
    const t3 = performance.now()
    this.parts.car += (t1 - t0 - this.parts.car) * 0.02
    this.parts.gun += (t2 - t1 - this.parts.gun) * 0.02
    this.parts.solver += (t3 - t2 - this.parts.solver) * 0.02
    const blow = detectBlow(before, this.car.body.linvel())
    if (blow) this.struck(blow.speed, blow.direction, blow.direction.y > 0.7 && this.car.wheels.some((w) => w.onGround) ? 'ground' : 'thing')
    this.odometer -= this.car.body.linvel().z * dt
    // Drones think four times slower than the car is simulated: plenty for things that fly in straight lines.
    this.sinceDrones += dt
    if (this.state.location === 'world' && this.sinceDrones >= 1 / 30) {
      const at0 = this.car.body.translation()
      const v = this.car.body.linvel()
      this.fleet.update(this.sinceDrones, { x: at0.x, y: at0.y, z: at0.z, vx: v.x, vy: v.y, vz: v.z, ...(this.carRig.turret.ready ? { aim: { x: this.gazeAt.x, y: this.gazeAt.y, z: this.gazeAt.z } } : {}) })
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
    this.parts.after += (performance.now() - t3 - this.parts.after) * 0.02
  }

  /**
   * Keeps watch for the gunner. The mount comes up by itself when something is attacking within reach, and goes
   * back down some seconds after the last of them has gone — but only if it came up by itself: raised by hand, it
   * stays until it is put away by hand. Damaged drones trail what their state says: smoke, then fire.
   */
  private watch(dt: number): void {
    this.hitAgo += dt
    if (this.state.location !== 'world' || dt <= 0) return
    const at = this.car.body.translation()
    let attacked = false
    for (const d of this.fleet.drones) {
      const away = Math.hypot(d.state.x - at.x, d.state.y - at.y, d.state.z - at.z)
      if (d.mode === 'attack' && away < COMBAT.sight) attacked = true
      if (away > 420 || d.mode === 'down') continue
      // Finished — by rounds, by fire or by a blast — it goes up, once.
      if (!d.alive && !this.blown.has(d.id)) {
        this.blown.add(d.id)
        this.explode(d.state.x, d.state.y, d.state.z, COMBAT.charge[d.kind], d.state.vx, d.state.vy, d.state.vz)
      }
      const state = this.fleet.condition(d)
      if (state === 'sound') continue
      const s = d.state
      // Hurt, it trails smoke; on fire — or finished and falling — it trails flame, torn back along the way it flies.
      const rate = (state === 'smoking' ? 9 : 24) * this.quality.particles
      if (Math.random() > dt * rate) continue
      if (state === 'smoking') this.blaze.smoke(s.x, s.y + d.radius * 0.3, s.z, d.radius * 1.1, s.vx * 0.3, s.vy * 0.3, s.vz * 0.3)
      else this.blaze.flame(s.x, s.y + d.radius * 0.2, s.z, d.radius * 1.2, s.vx * 0.45, s.vy * 0.45, s.vz * 0.45)
    }
    // A wreck that has come to rest leaves what can be had from it beside it.
    for (const id of this.falling) {
      const d = this.fleet.drones[id]
      if (d.mode !== 'down') continue
      this.falling.delete(id)
      // Hitting the ground it bursts again, smaller, and what is left of it burns where it lies.
      this.explode(d.state.x, d.state.y + 0.4, d.state.z, COMBAT.charge[d.kind] * 0.25, 0, 0, 0)
      this.fires.push({ x: d.state.x, y: d.state.y, z: d.state.z, across: d.radius * 1.6, left: COMBAT.wreckBurns, full: COMBAT.wreckBurns })
      const what = COMBAT.loot[d.kind]
      const key = 100000 + this.dropCount++
      const x = d.state.x + 1.4
      const z = d.state.z + 0.8
      this.loot.set(key, { x, z, scrap: what.scrap[0] + Math.floor(Math.random() * (what.scrap[1] + 1)), rounds: what.rounds })
      this.salvageRig.drop(key, x, this.fleet.nav.ground(x, z), z)
      this.onLoot(null)
    }
    // Picked up as a find is: by bringing the car to it.
    for (const [key, drop] of this.loot) {
      if (Math.hypot(drop.x - at.x, drop.z - at.z) > SALVAGE.reach) continue
      this.collect(key)
    }
    const turret = this.carRig.turret
    if (attacked) {
      this.quiet = 0
      if (!turret.ready && !this.keptDown && this.driving && this.mode === 'drive') {
        turret.toggle()
        this.selfRaised = true
      }
    } else if (!this.selfRaised) this.keptDown = false
    else {
      this.quiet += dt
      if (!turret.ready) this.selfRaised = false
      else if (this.quiet > 6) {
        turret.toggle()
        this.selfRaised = false
      }
    }
  }

  /** Things burning where they lie: where, how wide, and how many seconds of it are left of how many. */
  private readonly fires: Array<{ x: number; y: number; z: number; across: number; left: number; full: number }> = []
  /** Blasts whose front is still travelling: where it began, how big, how long ago, and what it has reached already. */
  private readonly shocks: Array<{ x: number; y: number; z: number; kg: number; age: number; reach: number; hit: Set<number>; car: boolean; drones: Set<number> }> = []
  private readonly blown = new Set<number>()
  /** The change of speed the last blast gave the car, m/s. */
  private shove = 0
  private readonly ball = new RAPIER.Ball(1)

  /**
   * An explosion of so many kilograms of TNT at a place. What is seen: the fireball and what it becomes, burning
   * fragments, dust thrown off the ground if it is near the ground, and the ground blackened under it. What is
   * felt comes after, with the front of the blast as it travels outward — see `shock`.
   */
  explode(x: number, y: number, z: number, kg: number, vx = 0, vy = 0, vz = 0): void {
    // No charge, or a number gone bad: nothing goes off. (The walk outward below would never end from a blast of no size.)
    if (!(kg > 1e-4) || !Number.isFinite(x + y + z + vx + vy + vz)) return
    this.blaze.burst(x, y, z, kg, vx, vy, vz, this.quality.particles)
    this.sound.play('droneDown', { x, y, z }, Math.min(1, 0.5 + kg * 0.4))
    // Felt as far as the blast is still a twentieth of an atmosphere or so: found by walking out until it is less.
    let reach = fireball(kg)
    reach = Math.max(0.3, reach)
    while (overpressure(kg, reach) > 5000 && reach < 120) reach *= 1.25
    this.shocks.push({ x, y, z, kg, age: 0, reach, hit: new Set(), car: false, drones: new Set() })
    if (this.state.location !== 'world') return
    const ground = this.fleet.nav.ground(x, z)
    const height = y - ground
    const ball = fireball(kg)
    if (height > ball * 3) return
    // Near the ground: a ring of dust driven outward along it, and scorched earth where the fire touched.
    const near = 1 - Math.max(0, height) / (ball * 3)
    for (let k = 0; k < Math.round(16 * near * this.quality.particles); k++) {
      const a = (k / 16) * Math.PI * 2 + Math.random() * 0.4
      const out = (9 + Math.random() * 14) * Math.cbrt(kg)
      this.particles.emit({ x: x + Math.cos(a) * ball * 0.6, y: ground + 0.3, z: z + Math.sin(a) * ball * 0.6, vx: Math.cos(a) * out, vy: 0.6 + Math.random() * 1.6, vz: Math.sin(a) * out, size: 0.6 + Math.random() * 0.5, growth: 2.6, life: 1.6 + Math.random() * 1.4, r: 0.5 * this.glow.r, g: 0.43 * this.glow.g, b: 0.33 * this.glow.b, alpha: 0.34 })
    }
    if (height < ball * 1.5) this.scuffs.mark({ x, y: ground + 0.02, z }, { x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, ball * 1.7, ball * 1.7, [0.02, 0.018, 0.016], 0.75)
    // Brush inside the fire is burnt flat, and some of it goes on burning.
    for (const p of this.levelScene.scatter.scorch(x, z, ball * 2.2).slice(0, 4)) this.fires.push({ x: p.x, y: p.y, z: p.z, across: 0.9, left: 7, full: 7 })
  }

  /**
   * The fronts of blasts, travelling. A front moves at the speed of sound; what it reaches is pushed away from
   * where it began by the pressure it still has there acting on the face the thing shows it: the car, hard enough
   * close to that it is marked; loose things, thrown; drones, hurt by it and knocked about — one finished by it
   * goes up in its turn. And fires burn down: flame while there is fuel, less of it as that goes, smoke at the end.
   */
  private burnAndShock(dt: number): void {
    const wet = surfaceWeather.wetness.value
    for (let k = this.fires.length - 1; k >= 0; k--) {
      const f = this.fires[k]
      f.left -= dt * (1 + wet * 2)
      if (f.left <= 0) {
        this.fires.splice(k, 1)
        continue
      }
      const strength = Math.min(1, f.left / (f.full * 0.6))
      if (Math.random() < dt * 22 * strength * this.quality.particles) this.blaze.flame(f.x, f.y, f.z, f.across * (0.5 + strength * 0.5), 0, 0, 0, 0.6)
      else if (Math.random() < dt * 5 * this.quality.particles) this.blaze.smoke(f.x, f.y + f.across * 0.3, f.z, f.across)
    }
    for (let k = this.shocks.length - 1; k >= 0; k--) {
      const s = this.shocks[k]
      s.age += dt
      const front = Math.min(s.reach, s.age * HEAT.sound)
      const push = (body: RAPIER.RigidBody, at: { x: number; y: number; z: number }, area: number, most: number): number => {
        const dx = at.x - s.x
        const dy = at.y - s.y
        const dz = at.z - s.z
        const away = Math.hypot(dx, dy, dz) || 1
        // No more than would give it this speed: a thing is torn apart before it is thrown faster.
        const j = Math.min(blast(s.kg, away, area).impulse, body.mass() * most) / away
        body.applyImpulseAtPoint({ x: dx * j, y: dy * j + Math.abs(j) * away * 0.15, z: dz * j }, { x: at.x - (dx / away) * 0.3, y: at.y, z: at.z - (dz / away) * 0.3 }, true)
        return overpressure(s.kg, away)
      }
      const car = this.car.body.translation()
      if (!s.car && Math.hypot(car.x - s.x, car.y - s.y, car.z - s.z) <= front) {
        s.car = true
        const felt = push(this.car.body, car, 6, 9)
        this.shove = Math.min(blast(s.kg, Math.hypot(car.x - s.x, car.y - s.y, car.z - s.z), 6).impulse / this.car.body.mass(), 9)
        const away = Math.hypot(car.x - s.x, car.y - s.y, car.z - s.z) || 1
        if (felt > 30_000) this.struck(Math.min(14, felt / 20_000), { x: (car.x - s.x) / away, y: (car.y - s.y) / away, z: (car.z - s.z) / away })
      }
      if (this.state.location === 'world') {
        for (const d of this.fleet.drones) {
          if (s.drones.has(d.id) || d.mode === 'down') continue
          const away = Math.hypot(d.state.x - s.x, d.state.y - s.y, d.state.z - s.z)
          if (away > front || away < 0.01) continue
          s.drones.add(d.id)
          const kick = Math.min(9, overpressure(s.kg, away) / 9000)
          this.fleet.scorch(d, (overpressure(s.kg, away) / 1000) * COMBAT.blast, { x: ((d.state.x - s.x) / away) * kick, y: ((d.state.y - s.y) / away) * kick + 1, z: ((d.state.z - s.z) / away) * kick })
        }
        this.levelScene.loose.rouse(s.x, s.z, front + 2)
      }
      // Everything loose the front has reached since the last look.
      this.ball.radius = front
      this.physics.intersectionsWithShape({ x: s.x, y: s.y, z: s.z }, { x: 0, y: 0, z: 0, w: 1 }, this.ball, (collider) => {
        const body = collider.parent()
        if (!body || !body.isDynamic() || body.handle === this.car.body.handle || s.hit.has(body.handle)) return true
        s.hit.add(body.handle)
        push(body, body.translation(), Math.max(0.05, (body.mass() / 800) ** (2 / 3)), 22)
        return true
      })
      if (front >= s.reach) this.shocks.splice(k, 1)
    }
  }

  /** How near water is to a place, 0 out of hearing .. 1 at its edge or in it: looked for on rings round the place, the nearest first. */
  private waterNear(x: number, z: number): number {
    if (this.state.location !== 'world') return 0
    const t = this.level.terrain
    const wet = (px: number, pz: number): boolean => waterAt(t, px, pz) > groundAt(t, px, pz)
    if (wet(x, z)) return 1
    for (const [reach, heard] of [[18, 0.85], [40, 0.6], [70, 0.36], [110, 0.16]]) {
      for (let a = 0; a < 8; a++) if (wet(x + Math.cos((a * Math.PI) / 4) * reach, z + Math.sin((a * Math.PI) / 4) * reach)) return heard
    }
    return 0
  }

  /**
   * What ramps need looking after as the car goes about: the marks of tyres at the foot of each, laid when the car
   * first comes near; and the ones nobody trusted, which give way under a car that crawls up them — their sheet is
   * taken from under it and their boards are boards again. Taken at speed they hold.
   */
  private ramps(dt: number, at: { x: number; y: number; z: number }): void {
    if (this.state.location !== 'world') return
    let crawling = false
    for (const { ramp, collider } of this.levelScene.ramps) {
      const dx = at.x - ramp.x
      const dz = at.z - ramp.z
      const away = Math.hypot(dx, dz)
      if (away > 420) this.marked.delete(ramp.id)
      if (away > 170) continue
      const cos = Math.cos(ramp.heading)
      const sin = Math.sin(ramp.heading)
      if (!this.marked.has(ramp.id) && ramp.on === undefined) {
        this.marked.add(ramp.id)
        // Two dark lines run up to its foot, where everyone who took it put their power down.
        for (const side of [-0.82, 0.82]) {
          for (const back of [4.5, 12]) {
            const x = ramp.x - cos * back - sin * side
            const z = ramp.z - sin * back + cos * side
            this.scuffs.mark({ x, y: groundAt(this.level.terrain, x, z) + 0.02, z }, { x: 0, y: 1, z: 0 }, { x: cos, y: 0, z: sin }, 7.6, 0.3, [0.03, 0.03, 0.03], back < 8 ? 0.5 : 0.3)
          }
        }
      }
      if (this.given.has(ramp.id)) {
        // Whatever else is made solid again, what has given way stays down.
        if (collider.isEnabled()) collider.setEnabled(false)
        continue
      }
      if (!ramp.flimsy) continue
      const along = dx * cos + dz * sin
      const across = Math.abs(-dx * sin + dz * cos)
      if (along < ramp.length * 0.35 || along > ramp.length + 0.5 || across > ramp.width / 2) continue
      if (!this.car.wheels.some((w) => w.onGround && w.ground === collider.handle) || Math.abs(this.car.telemetry.speed) > 6) continue
      crawling = true
      if (this.slowOn < 0.45) continue
      this.given.add(ramp.id)
      collider.setEnabled(false)
      this.levelScene.loose.rouse(ramp.x + cos * ramp.length * 0.5, ramp.z + sin * ramp.length * 0.5, ramp.length * 0.5 + 1.5)
      this.sound.play('propKnock', null, 1)
      this.sound.play('shatter', null, 0.5)
    }
    this.slowOn = crawling ? this.slowOn + dt : 0
  }

  /** How many ramps have given way under the car. */
  get rampsGiven(): number {
    return this.given.size
  }

  /** The fences: how many sections there are, how many lie flat, and where the first one stands. */
  get fences(): { sections: number; down: number; first: { x: number; y: number; z: number; heading: number } | null } {
    const f = this.levelScene.fences
    return { sections: f.sections, down: f.down, first: f.sections > 0 ? f.where(Math.min(f.sections - 1, 8)) : null }
  }

  /** Fills the belt, for trying the gun. */
  rearm(): void {
    this.magazine.load(10_000)
  }

  /** Where one drone of each kind is: the first of each still flying. */
  get kinds(): Record<string, { x: number; y: number; z: number }> {
    const out: Record<string, { x: number; y: number; z: number }> = {}
    for (const d of this.fleet.drones) {
      const name = d.post ? `guard ${d.role}` : d.swarm >= 0 ? 'swarm' : d.role
      if (!out[name] && d.mode !== 'down') out[name] = { x: d.state.x, y: d.state.y, z: d.state.z }
    }
    return out
  }

  /** The fight in numbers: drones in all, how many are after the car, how many are down, and what is in the air. */
  get fighting(): { drones: number; attacking: number; down: number; shells: number; 'drones mended': number } {
    const drones = this.fleet.drones
    return { drones: drones.length, attacking: drones.filter((d) => d.mode === 'attack').length, down: drones.filter((d) => d.mode === 'down').length, shells: this.ordnance.shells.length, 'drones mended': this.fleet.mended }
  }

  /** How many chunks of the city have their plainest buildings built in full round the eye now. */
  get cityDetail(): number {
    return this.levelScene.city.detailed
  }

  /** What is burning now: parcels of hot gas and smoke in the air, things alight on the ground, and blasts still travelling. */
  get burning(): { parcels: number; fires: number; shocks: number; shove: number } {
    return { parcels: this.blaze.count, fires: this.fires.length, shocks: this.shocks.length, shove: this.shove }
  }

  /** Sets off a charge beside the car, so many metres to its right and a metre up, for looking at an explosion and feeling it. */
  explodeBeside(kg: number, metres: number): void {
    const at = this.car.body.translation()
    const h = this.carPose().heading
    this.explode(at.x + Math.cos(h) * metres, at.y + 1, at.z + Math.sin(h) * metres, kg)
  }

  /** Takes what a wreck left: its scrap to the wallet, its rounds to the belt. */
  collect(key: number): void {
    const drop = this.loot.get(key)
    if (!drop) return
    this.loot.delete(key)
    this.salvageRig.remove(key)
    this.wallet.earn(drop.scrap)
    const rounds = this.magazine.load(drop.rounds)
    this.sound.play('find')
    this.onLoot({ scrap: drop.scrap, rounds })
  }

  /** Whether nothing solid stands between the mount and a drone. */
  private clearTo(d: Drone): boolean {
    const at = this.car.body.translation()
    const dx = d.state.x - at.x
    const dy = d.state.y - (at.y + 1.5)
    const dz = d.state.z - at.z
    const away = Math.hypot(dx, dy, dz) || 1
    this.shotRay.origin.x = at.x
    this.shotRay.origin.y = at.y + 1.5
    this.shotRay.origin.z = at.z
    this.shotRay.dir.x = dx / away
    this.shotRay.dir.y = dy / away
    this.shotRay.dir.z = dz / away
    return !this.physics.castRay(this.shotRay, away - d.radius, true, undefined, undefined, undefined, this.car.body)
  }

  /**
   * The enemy the gun should be on when the gunner is looking at none: of those in range and in plain view of the
   * mount, the one that asks least of it — near where it points already, close, and coming on rather than going.
   */
  private threat(): Drone | null {
    const at = this.car.body.translation()
    const v = this.car.body.linvel()
    let best: Drone | null = null
    let least = Infinity
    for (const d of this.fleet.drones) {
      if (d.faction !== 'enemy' || !d.alive || d.mode === 'down' || d.mode === 'landed') continue
      const dx = d.state.x - at.x
      const dy = d.state.y - (at.y + 1.5)
      const dz = d.state.z - at.z
      const away = Math.hypot(dx, dy, dz)
      if (away > FIRE.range * 0.75 || away < 3) continue
      const closing = -((d.state.vx - v.x) * dx + (d.state.vy - v.y) * dy + (d.state.vz - v.z) * dz) / away
      const off = Math.acos(Math.max(-1, Math.min(1, (dx * this.gazeAt.x + dy * this.gazeAt.y + dz * this.gazeAt.z) / away)))
      const score = away / 120 + off * 0.8 - closing / 40 - (d.mode === 'attack' ? 1 : 0)
      if (score >= least) continue
      // Nothing solid between the mount and it.
      this.shotRay.origin.x = at.x
      this.shotRay.origin.y = at.y + 1.5
      this.shotRay.origin.z = at.z
      this.shotRay.dir.x = dx / away
      this.shotRay.dir.y = dy / away
      this.shotRay.dir.z = dz / away
      if (this.physics.castRay(this.shotRay, away - d.radius, true, undefined, undefined, undefined, this.car.body)) continue
      least = score
      best = d
    }
    return best
  }

  /**
   * What the gunner is shown of the drones: for each that matters — the one the gun is on, those attacking, those
   * lately hit — where it is on the screen, how far, how much of its hull is left, and what state it is in.
   */
  combat(width: number, height: number): Array<{ id: number; x: number; y: number; ahead: boolean; distance: number; share: number; state: string; locked: boolean; hostile: boolean; kind: string }> {
    const out: ReturnType<Lab['combat']> = []
    if (this.state.location !== 'world') return out
    const at = this.car.body.translation()
    for (const d of this.fleet.drones) {
      const locked = d === this.locked
      const fighting = d.faction === 'enemy' && (d.mode === 'attack' || d.mode === 'flee')
      if (!locked && !fighting && !(d.hull.since < 4 && d.mode !== 'down')) continue
      const distance = Math.hypot(d.state.x - at.x, d.state.y - at.y, d.state.z - at.z)
      if (distance > 520) continue
      this.markAt.set(d.state.x, d.state.y, d.state.z).project(this.camera)
      out.push({ id: d.id, x: (this.markAt.x * 0.5 + 0.5) * width, y: (0.5 - this.markAt.y * 0.5) * height, ahead: this.markAt.z < 1, distance, share: d.hull.points / d.hull.full, state: this.fleet.condition(d), locked, hostile: d.faction === 'enemy', kind: d.kind })
    }
    return out
  }

  private readonly markAt = new Vector3()

  /** Brings the nearest few drones over the car as enemies, for looking at a fight; says what the gunner is then shown. */
  fightNow(): { marks: number; hostile: number; hull: number[] } {
    const at = this.car.body.translation()
    const near = [...this.fleet.drones].filter((d) => d.mode !== 'down').sort((a, b) => Math.hypot(a.state.x - at.x, a.state.z - at.z) - Math.hypot(b.state.x - at.x, b.state.z - at.z)).slice(0, 3)
    near.forEach((d, k) => {
      d.state.x = at.x + 30 + k * 14
      d.state.y = at.y + 14 + k * 3
      d.state.z = at.z - 40 + k * 20
      d.state.vx = d.state.vy = d.state.vz = 0
      if (d.mode === 'landed' || d.mode === 'landing') d.mode = 'transit'
    })
    this.fleet.provoke(at.x, at.z, 200, 120)
    const marks = this.combat(1280, 720)
    return { marks: marks.length, hostile: marks.filter((m) => m.hostile).length, hull: near.map((d) => d.hull.points) }
  }

  /** Hits the nearest enemy as the car's rounds would at close range; says what is left of it. */
  shootNearest(rounds: number): { share: number; state: string; alive: boolean } | null {
    const at = this.car.body.translation()
    const enemy = this.fleet.drones.filter((d) => d.faction === 'enemy' && d.alive).sort((a, b) => Math.hypot(a.state.x - at.x, a.state.z - at.z) - Math.hypot(b.state.x - at.x, b.state.z - at.z))[0]
    if (!enemy) return null
    for (let k = 0; k < rounds; k++) this.landed({ x: enemy.state.x, y: enemy.state.y - enemy.radius * 0.4, z: enemy.state.z, nx: 0, ny: -1, nz: 0, vx: 0, vy: GUN.muzzle * 0.9, vz: 0, what: enemy, glanced: false })
    return { share: enemy.hull.points / enemy.hull.full, state: this.fleet.condition(enemy), alive: enemy.alive }
  }

  /** The gun: rounds leave while the key is held and the mount is up, fly as bodies of their own, and mark what they meet. */
  private shoot(dt: number): void {
    // Nobody pulls a trigger. Laid on an enemy in reach with nothing in the way, and settled on it, the gun fires;
    // it stops before the barrel is too hot and starts again when it has cooled, and changes its own boxes.
    if (this.magazine.heat >= FIRE.holdAt) this.holding = true
    else if (this.magazine.heat <= FIRE.resumeAt) this.holding = false
    const target = this.locked
    let engaged = false
    if (target && target.faction === 'enemy' && target.alive && !this.holding && this.mode === 'drive' && this.driving && this.carRig.turret.settled(FIRE.onTarget)) {
      const at = this.car.body.translation()
      engaged = Math.hypot(target.state.x - at.x, target.state.y - at.y, target.state.z - at.z) < FIRE.engage && this.clearTo(target)
    }
    const held = engaged || (this.forceFire && this.mode === 'drive')
    this.magazine.cool(dt)
    // The belt and the barrel decide how many of the rounds the trigger asks for may leave.
    const shots = this.magazine.fire(this.trigger.pull(dt, held && this.carRig.turret.raised >= 1 && this.carRig.turret.ready && this.magazine.ready))
    if (shots > 0) {
      this.carRig.sync()
      if (this.carRig.muzzle(this.muzzleAt, this.muzzleAlong)) {
        const v = this.car.body.linvel()
        const w = this.car.body.angvel()
        const swing = Math.hypot(this.carRig.turret.yawRate, this.carRig.turret.pitchRate) + Math.hypot(w.x, w.y, w.z)
        for (let k = 0; k < shots; k++) {
          this.rounds.fire(this.muzzleAt.x, this.muzzleAt.y, this.muzzleAt.z, this.muzzleAlong.x, this.muzzleAlong.y, this.muzzleAlong.z, this.trigger.spread(swing), [v.x, v.y, v.z], this.scatter)
          // The car takes the round's momentum at the mount, the other way.
          // Its case goes out of the side of the mount.
          this.caseSide.set(this.muzzleAlong.z, 0, -this.muzzleAlong.x).normalize()
          this.casings.eject(this.caseFrom.copy(this.muzzleAt).addScaledVector(this.muzzleAlong, -0.55), this.caseSide, v)
          const push = -GUN.mass * GUN.muzzle
          this.car.body.applyImpulseAtPoint({ x: this.muzzleAlong.x * push, y: this.muzzleAlong.y * push, z: this.muzzleAlong.z * push }, this.muzzleAt, true)
        }
        this.carRig.kick()
        this.sound.play('shot')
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
    this.casings.update(dt)
    this.returnFire(dt)
  }

  /**
   * Drones that have been turned against the car shoot back: each within range lays on where the car will
   * be, as the car's own gun does on it, and fires a short burst every few seconds — not well. A round
   * that finds the car marks it as any blow does.
   */
  private returnFire(dt: number): void {
    if (this.state.location !== 'world' || dt <= 0) return
    const at = this.car.body.translation()
    const v = this.car.body.linvel()
    for (const drone of this.fleet.drones) {
      if (drone.faction !== 'enemy' || drone.mode !== 'attack') continue
      const away = Math.hypot(drone.state.x - at.x, drone.state.y - at.y, drone.state.z - at.z)
      if (away > COMBAT.range) continue
      const wait = (this.droneGuns.get(drone.id) ?? 1 + Math.random() * 2) - dt
      if (wait > 0) {
        this.droneGuns.set(drone.id, wait)
        continue
      }
      const from0 = { x: drone.state.x, y: drone.state.y - drone.radius * 0.7, z: drone.state.z }
      if (drone.role === 'rocket') {
        // One rocket, then a long wait: it has few, and each takes its time.
        if (away < 60) {
          this.droneGuns.set(drone.id, 1)
          continue
        }
        this.droneGuns.set(drone.id, 6 + Math.random() * 4)
        this.ordnance.rocket(from0, { x: at.x - from0.x, y: at.y + 6 - from0.y, z: at.z - from0.z }, drone.velocity)
        this.sound.play('rocketLaunch', from0, 1)
        continue
      }
      if (drone.role === 'grenade') {
        // Only from nearly overhead: a burst, a fifth of a second apart, each thrown at where the car will be when it lands.
        const level = Math.hypot(drone.state.x - at.x, drone.state.z - at.z)
        const height = drone.state.y - at.y
        if (level > 34 || height < 6) {
          this.droneGuns.set(drone.id, 0.4)
          continue
        }
        const thrown = (this.droneBursts.get(drone.id) ?? 0) + 1
        this.droneBursts.set(drone.id, thrown % ORDNANCE.grenade.burst)
        this.droneGuns.set(drone.id, thrown % ORDNANCE.grenade.burst === 0 ? 5 + Math.random() * 3 : 0.2)
        const fall = Math.sqrt((2 * height) / 9.81)
        const tx = at.x + v.x * fall + (Math.random() - 0.5) * 7 - from0.x
        const tz = at.z + v.z * fall + (Math.random() - 0.5) * 7 - from0.z
        const reach = Math.hypot(tx, tz) || 1
        const pace = Math.min(ORDNANCE.grenade.thrown, reach / fall)
        this.ordnance.grenade(from0, { x: (tx / reach) * pace, y: 0.5, z: (tz / reach) * pace })
        this.sound.play('grenadeThrow', from0, 0.9)
        continue
      }
      if (drone.role === 'carrier') continue
      // A burst is three rounds a tenth of a second apart — five from a hauler — then a pause.
      const long = drone.kind === 'hauler' ? 5 : 3
      const burst = (this.droneBursts.get(drone.id) ?? 0) + 1
      this.droneBursts.set(drone.id, burst % long)
      this.droneGuns.set(drone.id, burst % long === 0 ? 1.8 + Math.random() * 1.6 : 0.1)
      const from = { x: drone.state.x, y: drone.state.y - drone.radius * 0.6, z: drone.state.z }
      const aim = solution(from, drone.velocity, { x: at.x, y: at.y + 0.3, z: at.z }, v)
      this.sound.play('droneShot', from)
      this.hostile.fire(from.x + aim.x * (drone.radius + 0.3), from.y + aim.y * (drone.radius + 0.3), from.z + aim.z * (drone.radius + 0.3), aim.x, aim.y, aim.z, this.fleet.condition(drone) === 'sound' ? 0.022 : 0.04, [drone.velocity.x, drone.velocity.y, drone.velocity.z], this.scatter)
    }
    // What has been fired or thrown flies on, and goes off where it ends. A rocket trails its motor's smoke and fire.
    const heat = { x: at.x, y: at.y, z: at.z, vx: v.x, vy: v.y, vz: v.z }
    for (const burst of this.ordnance.step(dt, heat, (x, z) => this.fleet.nav.ground(x, z))) this.explode(burst.x, burst.y, burst.z, burst.kg)
    for (const shell of this.ordnance.shells) {
      if (shell.kind !== 'rocket' || shell.age > ORDNANCE.rocket.burn) continue
      for (let k = 0; k < Math.round(2 * this.quality.particles); k++) {
        this.particles.emit({ x: shell.x - shell.vx * 0.012 * (k + 1), y: shell.y - shell.vy * 0.012 * (k + 1), z: shell.z - shell.vz * 0.012 * (k + 1), vx: shell.vx * 0.08 + (Math.random() - 0.5) * 1.5, vy: shell.vy * 0.08 + Math.random() * 0.8, vz: shell.vz * 0.08 + (Math.random() - 0.5) * 1.5, size: 0.3 + Math.random() * 0.25, growth: 1.6, life: 1 + Math.random() * 0.8, r: 0.78, g: 0.76, b: 0.72, alpha: 0.2 })
      }
      this.particles.emit({ x: shell.x - shell.vx * 0.01, y: shell.y - shell.vy * 0.01, z: shell.z - shell.vz * 0.01, vx: shell.vx * 0.5, vy: shell.vy * 0.5, vz: shell.vz * 0.5, size: 0.22, growth: -0.6, life: 0.09, r: 1, g: 0.72, b: 0.3, alpha: 0.9 })
    }
    for (const s of this.hostile.step(dt, this.sweepAll)) {
      const collider = s.what as RAPIER.Collider
      if (collider.parent()?.handle === this.car.body.handle) {
        const speed = Math.hypot(s.vx, s.vy, s.vz) || 1
        this.struck(6, { x: s.vx / speed, y: s.vy / speed, z: s.vz / speed })
        for (let i = 0; i < Math.round(6 * this.quality.particles); i++) {
          this.particles.emit({ x: s.x, y: s.y, z: s.z, vx: v.x + (Math.random() - 0.5) * 9, vy: v.y + Math.random() * 6, vz: v.z + (Math.random() - 0.5) * 9, size: 0.035 + Math.random() * 0.03, growth: -0.04, life: 0.12 + Math.random() * 0.25, r: 1, g: 0.7, b: 0.3, alpha: 0.95 })
        }
      } else if (this.state.location === 'world') {
        this.scuffs.mark({ x: s.x + s.nx * 0.01, y: s.y + s.ny * 0.01, z: s.z + s.nz * 0.01 }, { x: s.nx, y: s.ny, z: s.nz }, { x: s.vx, y: s.vy, z: s.vz }, 0.1, 0.1, [0.03, 0.03, 0.03], 0.8)
      }
    }
  }

  /** A line through everything solid, the car included: what a round fired at the car is stopped by. */
  private readonly sweepAll: Cast = (x, y, z, dx, dy, dz, max) => {
    this.shotRay.origin.x = x
    this.shotRay.origin.y = y
    this.shotRay.origin.z = z
    this.shotRay.dir.x = dx
    this.shotRay.dir.y = dy
    this.shotRay.dir.z = dz
    const hit = this.physics.castRayAndGetNormal(this.shotRay, max, true)
    return hit ? { distance: hit.timeOfImpact, nx: hit.normal.x, ny: hit.normal.y, nz: hit.normal.z, what: hit.collider } : null
  }

  /** What a round does where it lands: throws dust or sparks by what it met, and shoves anything loose. */
  private landed(s: Strike): void {
    // A drone: knocked about by every round that finds it, and brought down by enough of them.
    if (!(s.what instanceof Object && 'handle' in s.what)) {
      const drone = s.what as Drone
      const speed = Math.hypot(s.vx, s.vy, s.vz)
      const done = this.fleet.hurt(drone, speed, onRotor(s.x - drone.state.x, s.y - drone.state.y, s.z - drone.state.z, drone.radius), { x: s.vx * 0.012, y: s.vy * 0.012 + 1.2, z: s.vz * 0.012 })
      if (done.dealt === 0) return
      this.hitAgo = 0
      this.hitKilled = done.destroyed
      this.sound.play(done.destroyed ? 'droneDown' : 'impactHard', s, done.destroyed ? 1 : 0.7)
      // Shot at, the others nearby stop being bystanders.
      this.fleet.provoke(drone.state.x, drone.state.z, 300, 50)
      for (let i = 0; i < Math.round((done.lostRotor ? 16 : 8) * this.quality.particles); i++) {
        this.particles.emit({ x: s.x, y: s.y, z: s.z, vx: (Math.random() - 0.5) * 12, vy: (Math.random() - 0.5) * 12, vz: (Math.random() - 0.5) * 12, size: 0.04 + Math.random() * 0.04, growth: -0.04, life: 0.15 + Math.random() * 0.3, r: 1, g: 0.7, b: 0.3, alpha: 0.95 })
      }
      if (done.destroyed) {
        this.falling.add(drone.id)
        this.onKill(drone.kind)
      }
      return
    }
    const collider = s.what as RAPIER.Collider
    const soft = this.state.location === 'world' && collider.handle === this.levelScene.ground
    if (this.state.location === 'world') this.levelScene.loose.rouse(s.x, s.z, 2.5)
    const body = collider.parent()
    if (body?.isDynamic()) {
      const share = GUN.mass * (s.glanced ? 0.25 : 0.9)
      body.applyImpulseAtPoint({ x: s.vx * share, y: s.vy * share, z: s.vz * share }, { x: s.x, y: s.y, z: s.z }, true)
    }
    this.sound.play(s.glanced ? 'ricochet' : soft ? 'impactSoft' : 'impactHard', s)
    // What a round leaves where it struck something hard: a small dark pock, a little longer along the way it came.
    if (!soft && this.state.location === 'world') this.scuffs.mark({ x: s.x + s.nx * 0.01, y: s.y + s.ny * 0.01, z: s.z + s.nz * 0.01 }, { x: s.nx, y: s.ny, z: s.nz }, { x: s.vx, y: s.vy, z: s.vz }, s.glanced ? 0.34 : 0.11, 0.09, [0.028, 0.027, 0.026], 0.85)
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
    this.airStep = dt
    const goal = this.wanted()
    if (goal !== this.goal) {
      this.goal = goal
      this.settling = true
    }
    // A change of place is taken at once-ish; within the world the mix is simply followed, having already been made gentle.
    const apart = this.settling ? easeAmbience(this.ambience, goal, 1 - Math.exp(-dt * 2.2)) : 0
    if (!this.settling && this.state.location === 'world') easeAmbience(this.ambience, goal, 1 - Math.exp(-dt * 1.2))
    // The place gives the daytime air; the hour then takes it through dusk, night and dawn.
    const sky = this.weather.now
    const now = daylight(weathered(this.ambience, sky), this.state.hour)
    // Lightning: for an instant the whole sky is a lamp.
    this.flash = Math.max(0, this.flash - dt * 7)
    if (this.weather.state === 'storm' && sky.rain > 0.8 && this.loop.scale > 0 && Math.random() < dt / 9) {
      this.flash = 1
      this.sound.play('thunder')
    }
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
      // The sky that is seen has its clouds drawn with depth, over it; the sky that only lights the scene keeps its own flat ones.
      sky.cloudCoverage.value = sky === this.ambientSky ? a.cloudCoverage : 0
    }
    this.clouds.update(this.loop.scale > 0 ? dt : 0, this.camera.position, a.cloudCoverage, Math.min(1, sky.dark + sky.rain * 0.5), { way: this.toSky, colour: a.sunColour, strength: a.sunStrength }, a.skyLight, this.wind.x + 1.5, this.wind.z + 0.6)
    this.sky.position.copy(this.camera.position)
    this.stars.update(this.camera.position, now.night, 1 - a.cloudCoverage * 0.7)

    const reach = a.shadowReach * this.quality.shadowReach
    const grid = reach / 64
    const centre = this.sun.target.position
    const floor = this.state.location === 'world' ? this.car.body.translation().y - 1 : 0
    centre.set(Math.round(this.camera.position.x / grid) * grid, floor, Math.round(this.camera.position.z / grid) * grid)
    this.sun.position.copy(centre).addScaledVector(this.toSun, reach * 3)
    this.sun.intensity = a.sunStrength
    // No sun to speak of, no shadows worth drawing: under a storm, thick overcast or at night the
    // shadow maps are left as they were instead of the whole scene being drawn again into each.
    // (Leaving them, not switching shadows off: that would have every material rebuilt, and
    // lightning would do it over and over.) In sunlight the near map is redrawn every frame and the
    // far one every other frame — what it shadows is far off and moves across the screen slowly.
    this.sunOut = a.sunStrength > (this.sunOut ? 0.5 : 0.7)
    const lights = (this.cascades as unknown as { lights: Array<{ shadow: { autoUpdate: boolean; needsUpdate: boolean } }> }).lights
    lights.forEach((light, k) => {
      // What is left out of the picture as hidden behind buildings still casts its shadow.
      ;(light.shadow as unknown as { camera: { layers: { enable(layer: number): void } } }).camera.layers.enable(HIDDEN_LAYER)
      light.shadow.autoUpdate = false
      light.shadow.needsUpdate = this.sunOut && (k === 0 || (this.frame + k) % 2 === 0)
    })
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
    this.carRig.lights(this.beams, this.asked.brake > 0.1 && this.mode === 'drive', this.beamMode)

    // The sky's light on the scene is re-captured while the place is changing and as the sun moves.
    this.sinceSkyLight += dt
    // Capturing is a dozen render passes, so it is done seldom — a few seconds apart while the sky
    // drifts, as rain clouds always do — and into the same textures each time, never new ones.
    const moved = Math.abs(now.sky.elevation - this.envElevation) > 3 || Math.abs(sky.cover + sky.dark - this.envCloud) > 0.3
    const due = this.environment === null || (this.settling ? apart === 0 || this.sinceSkyLight > 0.5 : moved && this.sinceSkyLight > 12)
    if (due) {
      this.sinceSkyLight = 0
      this.envElevation = now.sky.elevation
      this.envCloud = sky.cover + sky.dark
      this.environment = this.pmrem.fromScene(this.ambientScene, 0, 0.1, 100, this.environment ? { renderTarget: this.environment as never } : {})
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
      const sanded = onEarth ? this.sandUnderCar() : 0
      const braking = this.mode === 'drive' ? this.asked.brake : 0
      const v = this.car.body.linvel()
      const at = this.car.body.translation()
      const water = this.car.wading.depth > 0 || this.car.wading.afloat > 0 ? this.car.waterAt(at.x, at.z) : null
      if (this.car.wading.stalled !== this.drowned) {
        this.drowned = this.car.wading.stalled
        this.onDrown(this.drowned)
      }
      // A hull pushing through water throws it up ahead and to the sides.
      if (water && this.car.wading.afloat > 0.03 && speed > 1.5) {
        const bow = Math.min(1, speed / 14) * Math.min(1, this.car.wading.afloat * 3) * dt * 140 * plenty
        for (let n = Math.floor(bow) + (Math.random() < bow % 1 ? 1 : 0); n > 0; n--) {
          const side = Math.random() < 0.5 ? -1 : 1
          this.particles.emit({ x: at.x + (Math.random() - 0.5) * 1.8 + v.x * 0.08, y: water.level + 0.1, z: at.z + (Math.random() - 0.5) * 1.8 + v.z * 0.08, vx: v.x * 0.55 + (-v.z / speed) * side * (1.5 + Math.random() * 3), vy: 1.2 + Math.random() * 2.6 + speed * 0.08, vz: v.z * 0.55 + (v.x / speed) * side * (1.5 + Math.random() * 3), size: 0.3 + Math.random() * 0.45, growth: 1.9, life: 0.45 + Math.random() * 0.6, r: 0.8 * lit.r, g: 0.83 * lit.g, b: 0.84 * lit.b, alpha: 0.16 })
        }
      }
      this.car.wheels.forEach((w, i) => {
        if (!w.onGround) {
          this.skidmarks.mark(i, 0, 0, 0, 0)
          return
        }
        const c = w.contact
        // A wheel in water leaves no track and raises no dust: it throws the water up behind it and to the side.
        if (water && water.level > c.y + 0.03) {
          this.skidmarks.mark(i, 0, 0, 0, 0)
          const deep = Math.min(1, (water.level - c.y) / 0.35)
          const spray = speed > 1 ? Math.min(1, speed / 18) * deep * dt * 150 * plenty : 0
          for (let n = Math.floor(spray) + (Math.random() < spray % 1 ? 1 : 0); n > 0; n--) {
            const back = 0.25 + Math.random() * 0.4
            const out = (w.side * (1 + Math.random() * 2.5) * speed) / 12
            this.particles.emit({ x: c.x + (Math.random() - 0.5) * 0.3, y: water.level + 0.05, z: c.z + (Math.random() - 0.5) * 0.3, vx: v.x * back + (-v.z / Math.max(speed, 1)) * -out + (Math.random() - 0.5) * 1.5, vy: 1 + Math.random() * 2.2 + speed * 0.09, vz: v.z * back + (v.x / Math.max(speed, 1)) * -out + (Math.random() - 0.5) * 1.5, size: 0.16 + Math.random() * 0.3, growth: 1.5 + speed * 0.04, life: 0.35 + Math.random() * 0.55, r: 0.8 * lit.r, g: 0.83 * lit.g, b: 0.84 * lit.b, alpha: 0.12 + deep * 0.1 })
          }
          return
        }
        // Loose ground: open earth off the lanes, or road that the sand has drifted over.
        const earth = onEarth && w.ground === this.levelScene.ground && !this.levelScene.paved(c.x, c.z)
        const loose = earth ? 1 : sanded
        if (loose > 0.12) {
          // Every wheel presses its track into it, deeper where it slides or brakes, and throws dust up behind.
          this.skidmarks.mark(i, c.x, c.y, c.z, speed > 0.5 ? (0.3 + Math.min(0.3, w.slide * 0.05 + braking * 0.2)) * Math.min(1, loose * 1.6) : 0, true)
          const much = Math.min(1, speed / 22 + w.slide / 5 + braking * 0.6) * loose
          // Many small pale puffs, not a few big dark ones: dust is fine and catches the light.
          const puffs = speed > 1.5 ? much * dt * 150 * plenty : 0
          for (let n = Math.floor(puffs) + (Math.random() < puffs % 1 ? 1 : 0); n > 0; n--) {
            const back = 0.2 + Math.random() * 0.4
            const pale = 0.85 + Math.random() * 0.3
            this.particles.emit({ x: c.x + (Math.random() - 0.5) * 0.3, y: c.y + 0.1, z: c.z + (Math.random() - 0.5) * 0.3, vx: v.x * back + (Math.random() - 0.5) * 2.2, vy: 0.6 + Math.random() * 1.6 + speed * 0.025, vz: v.z * back + (Math.random() - 0.5) * 2.2, size: 0.28 + Math.random() * 0.4, growth: 1.1 + much * 1.6, life: 1.3 + Math.random() * 1.7, r: 0.74 * pale * lit.r, g: 0.64 * pale * lit.g, b: 0.47 * pale * lit.b, alpha: 0.1 + much * 0.1 })
          }
          if (earth) return
        }
        // On tarmac: rubber is laid when a tyre slides, and — fainter — under hard braking even when the
        // anti-lock keeps it turning; the brakes themselves give off a thin haze when worked hard at speed.
        // Rubber is laid only by a tyre that has gone past what it can hold: well beyond the slip of ordinary cornering,
        // or all but locked or spinning. Turning the wheel a little leaves nothing.
        const past = Math.max((Math.abs(w.alpha) - 0.16) / 0.2, (Math.abs(w.kappa) - 0.22) / 0.4)
        const burn = speed > 4 ? Math.min(1, Math.max(0, past)) : 0
        const scrub = braking > 0.85 && speed > 14 ? Math.min(1, (braking - 0.85) / 0.15) * Math.min(1, speed / 35) : 0
        if (loose <= 0.12) this.skidmarks.mark(i, c.x, c.y, c.z, burn > 0 ? 0.28 + burn * 0.42 : scrub > 0.05 ? 0.1 + scrub * 0.16 : 0)
        // On a wet road every tyre lifts the water off it: a fine pale spray thrown back and up, thicker with speed and with how wet it is.
        if (loose <= 0.12 && this.wetness > 0.2 && speed > 6) {
          const spray = this.wetness * Math.min(1, speed / 32) * dt * 130 * plenty
          for (let n = Math.floor(spray) + (Math.random() < spray % 1 ? 1 : 0); n > 0; n--) {
            const back = 0.35 + Math.random() * 0.35
            this.particles.emit({ x: c.x + (Math.random() - 0.5) * 0.25, y: c.y + 0.12, z: c.z + (Math.random() - 0.5) * 0.25, vx: v.x * back + (Math.random() - 0.5) * 1.8, vy: 0.8 + Math.random() * 1.8 + speed * 0.03, vz: v.z * back + (Math.random() - 0.5) * 1.8, size: 0.22 + Math.random() * 0.3, growth: 1.6 + speed * 0.03, life: 0.5 + Math.random() * 0.7, r: 0.78 * lit.r, g: 0.8 * lit.g, b: 0.83 * lit.b, alpha: 0.05 + this.wetness * 0.07 })
          }
        }
        if (scrub > 0 && Math.random() < scrub * dt * 40 * plenty * Math.min(1, speed / 30)) {
          this.particles.emit({ x: c.x, y: c.y + 0.2, z: c.z, vx: v.x * 0.5 + (Math.random() - 0.5), vy: 0.4 + Math.random() * 0.8, vz: v.z * 0.5 + (Math.random() - 0.5), size: 0.3 + Math.random() * 0.25, growth: 1.4, life: 0.7 + Math.random() * 0.8, r: 0.8 * lit.r, g: 0.8 * lit.g, b: 0.82 * lit.b, alpha: 0.07 + scrub * 0.12 })
        }
        if (burn > 0 && Math.random() < burn * dt * 70 * plenty) {
          this.particles.emit({ x: c.x, y: c.y + 0.1, z: c.z, vx: (Math.random() - 0.5) * 1.5, vy: 0.5 + Math.random(), vz: (Math.random() - 0.5) * 1.5, size: 0.5 + Math.random() * 0.4, growth: 1.8 + burn * 2, life: 1.2 + Math.random() * 1.4, r: 0.72 * lit.r, g: 0.72 * lit.g, b: 0.74 * lit.b, alpha: 0.1 + burn * 0.2 })
        }
      })
      // The jet: its flame, and the heat of it thrown back as quick pale-blue sparks of burning fuel.
      const alight = this.car.telemetry.burning
      this.flameLevel += ((alight ? 1 : 0) - this.flameLevel) * Math.min(1, dt * (alight ? 14 : 7))
      this.carRig.flame(this.flameLevel, this.jetAt)
      if (alight) {
        const f = this.car.body.rotation()
        const back = new Vector3(0, 0, 1).applyQuaternion(new Quaternion(f.x, f.y, f.z, f.w))
        for (let k = 0; k < Math.round(3 * plenty); k++) {
          const far = 0.3 + Math.random() * 0.9
          this.particles.emit({ x: this.jetAt.x + back.x * far, y: this.jetAt.y + back.y * far, z: this.jetAt.z + back.z * far, vx: v.x + back.x * (9 + Math.random() * 8), vy: v.y + back.y * 9 + (Math.random() - 0.5), vz: v.z + back.z * (9 + Math.random() * 8), size: 0.05 + Math.random() * 0.05, growth: 0.5, life: 0.12 + Math.random() * 0.14, r: 0.5, g: 0.75, b: 1, alpha: 0.5 })
        }
      }
      // Exhaust: a thin grey haze at idle, thicker and darker when the engine is made to work, torn away behind at speed.
      // On a cold morning or in rain it shows white, as vapour.
      if (this.mode === 'drive') {
        const work = Math.min(1, this.asked.throttle * 0.8 + this.car.telemetry.rpm / 9000)
        const pipes = this.carRig.exhausts(this.pipes)
        const vapour = Math.max(this.wetness, this.night * 0.5)
        for (let k = 0; k < pipes; k++) {
          if (Math.random() > (0.25 + work * 0.75) * dt * 34 * plenty) continue
          const p = this.pipes[k]
          const tone = 0.34 + vapour * 0.4 - work * 0.12
          this.particles.emit({ x: p.x, y: p.y, z: p.z, vx: v.x * 0.6 + (Math.random() - 0.5) * 0.6, vy: 0.25 + Math.random() * 0.5, vz: v.z * 0.6 + (Math.random() - 0.5) * 0.6, size: 0.1 + Math.random() * 0.08, growth: 0.9 + work * 0.9, life: 0.5 + Math.random() * 0.6 + vapour * 0.5, r: tone * lit.r, g: tone * lit.g, b: (tone + 0.01) * lit.b, alpha: 0.05 + work * 0.09 + vapour * 0.05 })
        }
      }
      // Rotor wash: a drone low over loose ground drives the dust out from under itself in a ring. One brought down smokes where it lies.
      if (onEarth) {
        const eye = this.camera.position
        for (const d of this.fleet.drones) {
          if (Math.abs(d.state.x - eye.x) > 260 || Math.abs(d.state.z - eye.z) > 260) continue
          const floor = this.fleet.nav.ground(d.state.x, d.state.z)
          if (d.mode === 'down') {
            if (Math.random() < dt * 5 * plenty) this.particles.emit({ x: d.state.x, y: d.state.y + 0.2, z: d.state.z, vx: (Math.random() - 0.5) * 0.6, vy: 1.2 + Math.random(), vz: (Math.random() - 0.5) * 0.6, size: 0.35, growth: 1.3, life: 2.5 + Math.random() * 2, r: 0.1 * lit.r, g: 0.1 * lit.g, b: 0.1 * lit.b, alpha: 0.3 })
            continue
          }
          const low = d.state.y - floor
          if (low > 7 || d.power < 0.3 || this.levelScene.paved(d.state.x, d.state.z)) continue
          const wash = (1 - low / 7) * d.power * (d.kind === 'hauler' ? 2.2 : 1)
          const puffs = wash * dt * 40 * plenty
          for (let n = Math.floor(puffs) + (Math.random() < puffs % 1 ? 1 : 0); n > 0; n--) {
            const a = Math.random() * Math.PI * 2
            const out = d.spec.size * (0.5 + Math.random() * 0.5)
            const blow = 3 + wash * 5
            this.particles.emit({ x: d.state.x + Math.cos(a) * out, y: floor + 0.15, z: d.state.z + Math.sin(a) * out, vx: Math.cos(a) * blow, vy: 0.4 + Math.random() * 0.8, vz: Math.sin(a) * blow, size: 0.3 + Math.random() * 0.35, growth: 1.8, life: 0.9 + Math.random() * 1.1, r: 0.74 * lit.r, g: 0.64 * lit.g, b: 0.47 * lit.b, alpha: 0.08 + wash * 0.08 })
          }
        }
      }
      // Dust adrift in the open: only by day, only outside the city, thicker the faster the air goes by.
      const dusty = this.weather.now.dust
      if (onEarth && (this.cityShare < 0.5 || dusty > 0.3) && this.night < 0.6 && this.weather.now.rain < 0.1 && Math.random() < dt * (10 + speed * 0.5) * (1 + dusty * 7) * plenty) {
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
    this.burnAndShock(live)
    this.blaze.daylight.value = Math.min(1, Math.max(0.05, this.glow.g))
    this.blaze.update(live, this.wind.x, this.wind.z, surfaceWeather.wetness.value)
    this.tracers.update(live, this.rounds.pool)
    this.hostileTracers.update(live, this.hostile.pool)
    const shade = Math.max(lit.r, lit.g, lit.b) * 0.8 + this.flash
    const v = this.car.body.linvel()
    // Under a deck, an overhang or a roof it does not rain: what is over the eye is looked for a few times a second,
    // and the rain round it thins away as it goes under and comes back as it comes out.
    this.coverClock -= dt
    if (this.coverClock <= 0) {
      this.coverClock = 0.12
      const eye = this.camera.position
      const over = this.state.location === 'world' ? this.physics.castRay(new RAPIER.Ray({ x: eye.x, y: eye.y + 0.6, z: eye.z }, { x: 0, y: 1, z: 0 }), 90, true, undefined, undefined, undefined, this.car.body) : null
      this.covered = over !== null
    }
    this.shelter += ((this.covered ? 1 : 0) - this.shelter) * Math.min(1, dt * 5)
    // What is heard: the car, the place, and the drones near enough to hear — told to the sound once a frame.
    if (this.sound.on) {
      const body = this.car.body
      const at = body.translation()
      const moving = body.linvel()
      const eye = this.camera.position
      this.camera.getWorldDirection(this.earWay)
      const up = this.earUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion)
      const down = this.car.wheels.filter((w) => w.onGround)
      const sliding = down.reduce((most, w) => Math.max(most, Math.min(1, Math.abs(w.alpha) * 3 + Math.abs(w.kappa) * 2.5)), 0)
      const onEarthNow = this.state.location === 'world' && down.some((w) => w.ground === this.levelScene.ground) && !this.levelScene.paved(at.x, at.z)
      const near = this.state.location === 'world' ? this.fleet.drones.filter((d) => d.power > 0.05 && Math.hypot(d.state.x - eye.x, d.state.z - eye.z) < 330).sort((a, b) => Math.hypot(a.state.x - eye.x, a.state.z - eye.z) - Math.hypot(b.state.x - eye.x, b.state.z - eye.z)) : []
      this.sound.update(live, {
        ears: { x: eye.x, y: eye.y, z: eye.z, vx: moving.x, vy: moving.y, vz: moving.z, fx: this.earWay.x, fy: this.earWay.y, fz: this.earWay.z, ux: up.x, uy: up.y, uz: up.z },
        car: { x: at.x, y: at.y, z: at.z, vx: moving.x, vy: moving.y, vz: moving.z },
        rpm: this.car.telemetry.rpm,
        load: this.mode === 'drive' ? this.asked.throttle : 0.2,
        speed: Math.abs(this.car.telemetry.speed),
        slide: sliding,
        wheelsDown: down.length,
        surface: onEarthNow ? 'earth' : 'road',
        wet: this.wetness,
        jet: this.flameLevel,
        inside: this.cameraRig.view === 'cockpit' && !this.free,
        city: this.cityShare,
        wind: Math.min(1, Math.hypot(this.wind.x, this.wind.z) / 3),
        rain: this.state.location === 'yard' ? 0 : this.weather.now.rain,
        sheltered: this.shelter,
        night: this.night,
        water: this.waterNear(at.x, at.z),
        wading: Math.min(1, this.car.wading.depth * 1.6) * Math.min(1, Math.abs(this.car.telemetry.speed) / 9),
        drones: near.slice(0, 5).map((d) => ({ x: d.state.x, y: d.state.y, z: d.state.z, vx: d.velocity.x, vy: d.velocity.y, vz: d.velocity.z, heavy: d.kind === 'hauler', power: d.power })),
      })
      if (this.magazine.overheated && !this.wasHot) this.sound.play('barrelHot')
      this.wasHot = this.magazine.overheated
    }
    // Rain on the glass from the driver's seat: as hard as it rains, less under cover, and drying off after.
    if (priming) this.windscreen.prime(this.camera)
    else this.windscreen.update(this.camera, this.state.location === 'yard' ? 0 : Math.max(this.weather.now.rain * (1 - this.shelter), this.wetness * 0.35), this.cameraRig.view === 'cockpit' && !this.free)
    this.rain.update(live, this.camera.position, priming ? 0.02 : this.state.location === 'yard' ? 0 : this.weather.now.rain * plenty * (1 - this.shelter * 0.94), this.wind.x * 2.2, this.wind.z * 2.2, shade, Math.hypot(v.x, v.z) * 0.15)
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
