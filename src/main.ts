import { surfaceDetail } from './render/materials/surface'
import { BODY_PARTS, PAINTS, scrapIn } from './game/economy'
import { FIRE } from './vehicle/firecontrol'
import { SITE_LABELS } from './ui/mapdraw'
import { groundAt } from './world/gen/scatter'
import './ui/styles.css'
import { PARAMS } from './core/params'
import { number, Settings } from './core/settings'
import { generateInBackground } from './game/generate'
import { OPTIONS } from './game/options'
import { Lab, LAB_DEFAULTS, type LabState } from './lab/lab'
import { Recorder } from './core/recorder'
import { BootLog } from './ui/bootlog'
import { breathe, Loading } from './ui/loading'
import { MapScreen } from './ui/map'
import { drawMap } from './ui/mapdraw'
import { Menu } from './ui/menu'
import { Minimap } from './ui/minimap'
import { TargetMarks } from './ui/targets'
import { Notice } from './ui/notice'
import { PadNav } from './ui/padnav'
import { Bindings } from './core/bindings'
import { Problems } from './ui/problems'
import { SalvageReadout } from './ui/salvage'
import { mountPanel } from './ui/panel'
import { Title } from './ui/title'
import { Fog, fogPicture } from './game/fog'
import { sampleGrid } from './world/gen/terrain'
import { WATER, waterAt } from './world/gen/water'

/** What automated runs drive the game through. */
interface Debug {
  readonly frame: number
  fog(): { share: number; shown: boolean }
  water(): { rivers: Array<{ x: number; z: number; level: number; fx: number; fz: number; width: number; riffle: number[]; pool: number[] }>; lakes: Array<{ x: number; z: number; level: number; radius: number }>; bridge: number[] | null; pieces: number }
  wading(): { depth: number; afloat: number; stalled: boolean; speed: number }
  containers(): { counts: { squares: number; full: number; bodies: number; boxes: number }; yard: number[] | null; single: number[] | null; open: number[] | null }
  set(patch: Partial<LabState>): void
  view(position: [number, number, number], target: [number, number, number]): void
  panel(visible: boolean): void
  settle(): void
  look(view: 'chase' | 'cockpit', orbit?: [number, number, number]): void
  press(code: string): void
  drawn(): { calls: number; triangles: number }
  cliff(): { x: number; y: number; z: number } | null
  teleport(x: number, z: number, heading: number, lift?: number): void
  /** Fills the belt. */
  rearm(): void
  climbs(): Array<{ x: number; y: number; z: number; minX: number; maxX: number; minZ: number; maxZ: number; low: number; high: number; stations: number }>
  spans(): Array<{ kind: string; ax: number; ay: number; az: number; bx: number; by: number; bz: number; level: number }>
  fences(): { sections: number; down: number; first: { x: number; y: number; z: number; heading: number } | null }
  ramps(): Array<{ id: number; kind: string; x: number; y: number; z: number; heading: number; length: number; rise: number; role: string }>
  /** Where one drone of each kind is, by what it is for. */
  kinds(): Record<string, { x: number; y: number; z: number }>
  /** The middle of the first slip road, and how many there are. */
  ramp(): { x: number; y: number; z: number; ramps: number } | null
  probe(): Record<string, number>
  /** Metres from the car to the nearest building. */
  toCity(): number
  load(): { fps: number; busyMs: number; megapixels: number; budget: number; physicsMs: number; updateMs: number; drawMs: number; hidden: number; chunks: number; step: { car: number; gun: number; solver: number; after: number } }
  /** A point 180 m down the first street off a highway, and where that street starts. */
  street(): { x: number; y: number; z: number; fx: number; fy: number; fz: number; streets: number } | null
  /** A hole in a road; the hanging end, the foot and the standing edge of a fallen span; an opened wall. */
  ruin(): { hole: number[] | null; span: number[] | null; wall: number[] | null }
  /** The height of the ground at a point, and how much lies and grows round the eye. */
  ground(x: number, z: number): number
  /** A place on the scree under the rock face `cliff` gives, not on the face itself. */
  scree(): { x: number; y: number; z: number } | null
  showStrewn(on: boolean): void
  overturn(): void
  megas(): Array<{ figure: string; x: number; z: number; base: number; bays: number; ramp: number[] | null }>
  /** A free-standing rock, an arched one if there is any, for looking at. */
  stack(): { x: number; z: number; foot: number; tall: number; arch: boolean } | null
  /** Where streets cross and footbridges stand. */
  places(): { crossings: Array<{ x: number; y: number; z: number }>; bridges: Array<{ x: number; z: number; top: number; under: number }> }
  /** Whether the car is being drawn as its plain self, for distance. */
  carPlain(): boolean
  /** The first place one highway passes over another: on the lower road, and how far the eye is sheltered from rain. */
  crossing(): { x: number; y: number; z: number } | null
  sheltered(): number
  travelPoints(): Array<{ x: number; z: number }>
  chooseTravel(id: number): void
  travelState(): { speed: number; upright: number; wheels: number }
  fitAll(on: boolean): void
  showcase(hex: number, on: boolean): void
  soundOn(): boolean
  gun(): { rounds: number; heat: number; hot: boolean; locked: boolean; raised: boolean }
  scrap(): number
  postAs(temporal: boolean, reflections: boolean): void
  jet(on: boolean): void
  upright(): number
  crags(): { drawn: number; solid: number; waiting: number; triangles: number }
  largestStrewn(): { rock: number[] | null; shrub: number[] | null }
  plant(kind: number): number[] | null
  /** Turns the nearest drones on the car and says how the fight stands: marks on screen and each one's hull. */
  fight(): { marks: number; hostile: number; hull: number[] }
  /** Hits the nearest hostile drone as rounds from the car's gun would, `rounds` times; says what is left of it. */
  shootNearest(rounds: number): { share: number; state: string; alive: boolean } | null
  fire(on: boolean): void
  cityDetail(): number
  burning(): { parcels: number; fires: number; shocks: number; shove: number }
  explode(kg: number, metres: number): void
  loot(): number[]
  collect(key: number): void
  ramPlant(kind: number): number
  roadEnd(): { x: number; y: number; z: number; ax: number; az: number } | null
  say(text: string): void
  green(): { buildings: number[]; leaves: number; drawn: number }
  eye(): { x: number; y: number; z: number }
  strewn(): { rocks: number; shrubs: number; tufts: number; solid: number; squares: number }
  /** Where the first find lies. */
  find(): { x: number; y: number; z: number } | null
  pose(): { x: number; y: number; z: number; heading: number }
  /** True once the loading screen has gone and the title is up. */
  ready(): boolean
  /** Leaves the title screen as if Drive had been pressed. */
  drive(): void
  /** The first site of a type, with the ground height there. */
  site(type: string): { x: number; y: number; z: number; radius: number } | null
  /** Hits the car's front right corner as a barrier would at this speed; returns the worst dent, metres. */
  bash(kmh: number): number
  /** `webgpu` or `webgl2`: what the renderer ended up on. */
  backend(): string
  /** Stops or restarts time without any menu showing. */
  freeze(on: boolean): void
  /** Where the drone nearest the car is. */
  drone(): { x: number; y: number; z: number } | null
}

declare global {
  interface Window {
    __junkyard?: Debug
  }
}

const canvas = document.getElementById('scene') as HTMLCanvasElement
const panel = document.getElementById('panel') as HTMLElement
const status = document.getElementById('status') as HTMLElement
const loading = new Loading(PARAMS.seed)
const bootlog = new BootLog(PARAMS.bootlog)
const recorder = new Recorder()
if (recorder.wreck) Recorder.show('The visit before this one ended without closing — frozen, crashed or killed. This is what it wrote as it went:', recorder.wreck)
loading.onStage = (stage) => bootlog.note(stage)
const problems = new Problems(document.body)
problems.watch()

async function boot(): Promise<void> {
  loading.set('Terrain and roads', 0.02)
  await breathe()
  const world = await generateInBackground(PARAMS.seed)
  loading.set('Graphics', 0.12)
  // What every surface is asked to do is settled before any is made: less on the low setting and on the fallback renderer.
  const asked = new Settings(OPTIONS, PARAMS.fresh ? null : localStorage, 'junkyard.options').values.quality
  // The fallback is what the game gets wherever the browser will not give it a graphics adapter, asked for or not.
  const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
  const adapter = PARAMS.forceWebGL || !gpu ? null : await gpu.requestAdapter().catch(() => null)
  surfaceDetail.level = !adapter || asked === 'low' ? 'lean' : 'full'
  const card = (adapter as { info?: { vendor?: string; architecture?: string; device?: string; description?: string } } | null)?.info
  bootlog.fact('graphics', adapter ? `WebGPU · ${[card?.vendor, card?.architecture, card?.device, card?.description].filter(Boolean).join(' · ') || 'card not named'}` : 'WebGL (no WebGPU adapter)')
  bootlog.fact('quality', asked)
  recorder.fact('graphics', adapter ? `WebGPU ${[card?.vendor, card?.architecture, card?.description].filter(Boolean).join(' ')}` : 'WebGL')
  recorder.fact('seed', PARAMS.seed)
  recorder.fact('browser', navigator.userAgent)
  const lab = await Lab.create(canvas, world, async (stage, share) => {
    loading.set(stage, 0.12 + share * 0.68)
    await breathe()
  })

  loading.set('Map', 0.82)
  await breathe()
  const loop = world.roads[0]
  const map = drawMap(world, lab.lots)
  const minimap = new Minimap(document.body, world, map)
  const mapScreen = new MapScreen(document.body, world, map)
  minimap.lots = mapScreen.lots = lab.lots
  mapScreen.onClose = () => closeMap()
  // On the lab's straight test roads, distance driven stands in for distance along the loop.
  const whereOnMap = (): { x: number; z: number; heading: number } => {
    if (lab.state.location === 'world') return lab.carPose()
    const i = ((Math.floor(lab.odometer / loop.spacing) % loop.count) + loop.count) % loop.count
    const j = (i + 3) % loop.count
    return { x: loop.x[i], z: loop.z[i], heading: Math.atan2(loop.x[j] - loop.x[i], -(loop.z[j] - loop.z[i])) }
  }

  const store = PARAMS.fresh ? null : localStorage
  const unit = (fallback: number) => number(fallback, 0, 1)
  const dials = new Settings({ age: unit(LAB_DEFAULTS.age), damage: unit(LAB_DEFAULTS.damage), wetness: unit(LAB_DEFAULTS.wetness), puddles: unit(LAB_DEFAULTS.puddles) }, store, 'junkyard.dials')
  lab.set(dials.values)
  lab.onChange = (state) => {
    dials.set('age', state.age)
    dials.set('damage', state.damage)
    dials.set('wetness', state.wetness)
    dials.set('puddles', state.puddles)
  }
  mountPanel(panel, lab)

  // Travel points on the map: each named for what it stands by, and marked usable or not.
  const markTravel = (): void => {
    mapScreen.travel = minimap.travel = lab.travel.points.map((p) => ({ id: p.id, x: p.x, z: p.z, label: p.by === 'site' ? SITE_LABELS[world.sites[p.site].type] : 'Crossing', known: lab.travel.known(p.id) }))
  }
  // Fog of war: what the car has been near, kept per world seed, laid over both maps.
  const fog = new Fog(world.size)
  const fogKept = `junkyard.fog.${world.seed}`
  fog.restore(store?.getItem(fogKept) ?? null)
  const fogSheet = document.createElement('canvas')
  let fogDrawn = -1
  let fogSaved = 0
  let fogWritten = fog.version
  const showFog = (on: boolean): void => {
    if (on && fogDrawn !== fog.version) {
      fogPicture(fog, fogSheet)
      fogDrawn = fog.version
    }
    mapScreen.fog = minimap.fog = on ? fogSheet : null
  }
  const options = new Settings(OPTIONS, store, 'junkyard.options')
  const applyOptions = (): void => {
    const o = options.values
    lab.configure({ quality: o.quality, frameLimit: o.frameLimit === 'off' ? 0 : Number(o.frameLimit), dynamicResolution: o.holdFrameRate, renderScale: o.renderScale, brightness: o.brightness, contrast: o.contrast, motionBlur: o.motionBlur, abs: o.abs, traction: o.traction, stability: o.stability, manualGears: o.manualGears, mph: o.units === 'mph', dayMinutes: o.dayLength === 'off' ? 0 : Number(o.dayLength), bullBar: o.barOn && lab.wallet.owns('bullBar'), chains: o.chainsOn && lab.wallet.owns('chains'), jet: o.jetOn && lab.wallet.owns('jet'), temporal: o.antialias === 'temporal', reflections: o.reflections, paint: (lab.wallet.has(`paint:${o.paint}`) ? PAINTS.find((p) => p.id === o.paint) : PAINTS[0])!.hex, body: Object.fromEntries(BODY_PARTS.map((part) => [part, o[part] && lab.wallet.has(`body:${part}`)])) })
    minimap.turns = o.mapTurns
    minimap.coords = o.coords
    lab.sound.engine.volume = o.volume
    lab.travel.revealed = !o.travelFound
    showFog(o.fog)
    markTravel()
    lab.set({ weather: o.weather })
  }
  options.onChange(applyOptions)
  applyOptions()

  // Finds: kept per world seed, shown on both maps and in a readout beside the dials.
  const readout = new SalvageReadout(document.body)
  const targets = new TargetMarks(document.body)
  const kept = `junkyard.finds.${world.seed}`
  try {
    lab.restoreSalvage(JSON.parse(store?.getItem(kept) ?? 'null'))
  } catch {
    // A record that cannot be read is the same as none.
  }
  const reached = `junkyard.travel.${world.seed}`
  try {
    lab.travel.restore(JSON.parse(store?.getItem(reached) ?? 'null'))
  } catch {
    // A record that cannot be read is the same as none.
  }
  markTravel()
  lab.onTravelFound = () => {
    if (!lab.travel.revealed) readout.say('Travel point found')
    markTravel()
    store?.setItem(reached, JSON.stringify(lab.travel.save()))
  }
  // Going to a point: the screen goes dark, the car is moved and what is round it made ready, and it comes back.
  const fade = document.createElement('div')
  fade.className = 'fade'
  // What the dark screen says while the place is made ready: where to, and a bar that keeps moving so it is seen to be alive.
  const fadeName = document.createElement('strong')
  const fadeNote = document.createElement('span')
  fadeNote.textContent = 'Making the place ready'
  const fadeBar = document.createElement('i')
  fade.append(fadeName, fadeNote, fadeBar)
  document.body.append(fade)
  let travelling = false
  const travel = (id: number): string | null => {
    if (travelling) return null
    // Asked before anything is darkened: a refusal is said on the map, where the player is looking.
    const refused = lab.travelRefusal(id)
    if (refused) return refused
    travelling = true
    fadeName.textContent = mapScreen.travel.find((p) => p.id === id)?.label ?? ''
    fadeNote.textContent = 'Leaving'
    fade.classList.add('on')
    const done = (): void => {
      fade.classList.remove('on')
      travelling = false
    }
    window.setTimeout(() => {
      // Whatever goes wrong on the way, the dark screen is taken away again: it must never be what is left on the screen.
      let why: string | null
      try {
        why = lab.travelTo(id)
      } catch (error) {
        recorder.note(`travel failed: ${error instanceof Error ? error.message : String(error)}`)
        problems.report(`travel failed — ${error instanceof Error ? error.message : String(error)}`)
        done()
        return
      }
      if (why) readout.say(why)
      else {
        // Straight to the road from the map, wherever the map was opened from.
        mapScreen.hide()
        if (!playing) title.hide()
        playing = true
        refresh()
        canvas.focus()
      }
      const began = performance.now()
      const frameAtStart = lab.frame
      const lift = (): void => {
        const waited = performance.now() - began
        const coming = lab.arriving
        // What it is waiting for, in words and numbers, so a long wait can be seen to be getting somewhere.
        const parts = [coming.rock > 0 ? `rock: ${coming.rock} piece${coming.rock === 1 ? '' : 's'} to come` : 'rock in place', coming.city > 0 ? 'city being built' : '']
        fadeNote.textContent = lab.frame === frameAtStart && waited > 1500 ? `The picture has not moved for ${(waited / 1000).toFixed(0)} s — still trying` : `Making the place ready — ${parts.filter(Boolean).join(', ')} · ${(waited / 1000).toFixed(1)} s`
        if (!why && !lab.settled && waited < 6000) {
          window.setTimeout(lift, 120)
          return
        }
        if (waited >= 6000) recorder.note(`travel shown before the place was ready: ${JSON.stringify(coming)}`)
        done()
      }
      fadeNote.textContent = 'Moving the car'
      window.setTimeout(lift, 350)
    }, 340)
    return null
  }
  mapScreen.onTravel = travel
  mapScreen.hostile = lab.ambushes
  lab.onBeams = (mode) => {
    options.set('headlamps', mode)
    readout.say(mode === 'far' ? 'Headlamps: far' : mode === 'dim' ? 'Headlamps: dim' : 'Headlamps: normal')
  }
  // What was chosen at the wheel is kept with everything chosen in the menu, and is there again on the next visit.
  lab.onView = (view) => options.set('view', view)
  lab.beamMode = options.values.headlamps
  lab.look(options.values.view)
  const purse = `junkyard.wallet.${world.seed}`
  try {
    lab.wallet.restore(JSON.parse(store?.getItem(purse) ?? 'null'))
  } catch {
    // A record that cannot be read is the same as none.
  }
  // What is bought decides what may be on the car: applied again now that the wallet is known.
  applyOptions()
  const markFinds = (): void => {
    // What wrecks have left is marked as a find is.
    minimap.finds = mapScreen.finds = [...lab.salvage.marked, ...lab.loot.values()]
  }
  markFinds()
  lab.onDrown = (drowned) => readout.say(drowned ? 'Engine flooded' : 'Engine running')
  lab.onKill = (kind) => readout.say(`${kind === 'hauler' ? 'Hauler' : 'Scout'} destroyed`)
  lab.onLoot = (taken) => {
    markFinds()
    if (!taken) return
    readout.say(`Wreck stripped  ·  +${taken.scrap} scrap  ·  +${taken.rounds} rounds`)
    store?.setItem(purse, JSON.stringify(lab.wallet.save()))
  }
  lab.onSalvage = (event) => {
    readout.say(event.kind === 'found' ? 'Salvage detected' : `Salvage recovered  ·  +${scrapIn(event.find.id)} scrap  ·  +${FIRE.refill} rounds`)
    if (event.kind === 'taken') store?.setItem(purse, JSON.stringify(lab.wallet.save()))
    markFinds()
    store?.setItem(kept, JSON.stringify(lab.salvage.save()))
  }

  // Who is on screen decides whether time runs and what the player sees around the picture.
  let playing = false
  const refresh = (): void => {
    lab.paused = menu.open || mapScreen.open
    lab.mode = playing ? 'drive' : 'attract'
    lab.showHud(playing && !menu.open && !mapScreen.open)
    if (!playing || menu.open) panel.hidden = true
  }
  // The map is opened from the title, from the pause menu or from the road, and closing it goes back to whichever it was.
  let mapFrom: 'title' | 'menu' | 'road' = 'road'
  const openMap = (from: 'title' | 'menu' | 'road'): void => {
    mapFrom = from
    if (from === 'title') title.hide()
    if (from === 'menu') menu.hide()
    showMap()
    refresh()
  }
  const closeMap = (): void => {
    mapScreen.hide()
    if (mapFrom === 'title') title.show()
    else if (mapFrom === 'menu') menu.show()
    refresh()
  }
  const showMap = (): void => {
    const at = whereOnMap()
    mapScreen.show(at.x, at.z, at.heading)
  }
  const title = new Title(document.body, `Seed ${world.seed}  ·  ${lab.backend === 'webgpu' ? 'WebGPU' : 'WebGL 2 (fallback: fewer effects)'}`, {
    drive: () => {
      playing = true
      title.hide()
      lab.restart()
      refresh()
      canvas.focus()
    },
    map: () => openMap('title'),
    options: () => {
      menu.show()
      refresh()
    },
  })
  const bindings = new Bindings(store)
  lab.bind(bindings)
  const menu = new Menu(document.body, options, bindings, world.seed, {
    resume: () => {
      menu.hide()
      refresh()
    },
    map: () => openMap('menu'),
    restart: () => {
      lab.restart()
      menu.hide()
      refresh()
    },
    repair: () => {
      lab.repair()
      menu.hide()
      refresh()
    },
    title: () => {
      playing = false
      menu.hide()
      title.show()
      refresh()
    },
    newWorld: (seed) => {
      const next = new URL(location.href)
      next.searchParams.set('seed', String(seed))
      location.assign(next)
    },
  }, { wallet: lab.wallet, changed: () => store?.setItem(purse, JSON.stringify(lab.wallet.save())) }, {
    turn: async (on) => {
      await lab.sound.turn(on)
      const e = lab.sound.engine
      // Said plainly: which recordings are there to be heard and which are not yet.
      return on ? `${e.loaded} recordings, ${e.made} sounds made by the game itself${e.missing.length > 0 ? `, ${e.missing.length} silent` : ''}` : ''
    },
  })

  lab.onPress = (code) => {
    if (code === 'Escape') {
      if (mapScreen.open) closeMap()
      else if (menu.open) menu.hide()
      else if (playing) menu.show()
    } else if (code === bindings.get('map')) {
      if (mapScreen.open) closeMap()
      else openMap(menu.open ? 'menu' : title.open ? 'title' : 'road')
      return
    } else if (code === 'F2' && playing && !menu.open) {
      panel.hidden = !panel.hidden
    } else if (code === 'Enter' && title.open && !menu.open && !mapScreen.open) {
      title.hide()
      playing = true
      lab.restart()
    } else return
    refresh()
  }
  // A lost graphics device cannot be got back; say so and offer the only way on.
  const notice = new Notice(document.body)
  lab.onPhase = (name) => recorder.phase(name)
  lab.onFault = (error, fatal) => {
    const text = error instanceof Error ? `${error.message} — ${(error.stack ?? '').split('\n').slice(1, 4).join(' | ')}` : String(error)
    recorder.note(`frame threw: ${text}`)
    problems.report(`a frame failed — ${text}`)
    if (fatal) notice.show('The game has stopped: frame after frame failed. What went wrong is written on the screen and kept for the next visit. Options, keys and finds are kept.', 'Load again', () => location.reload())
  }
  let sinceBeat = 0
  lab.onDeviceLost = (message) => {
    recorder.note(`graphics device lost: ${message}`)
    problems.report(`graphics device lost — ${message}`)
    notice.show('The graphics device was lost — the browser or the system took it away. The game cannot draw until the page is loaded again. Options, keys and finds are kept.', 'Load again', () => location.reload())
  }
  // A gamepad works the screens too: Start pauses, B backs out, the d-pad and A do the rest.
  const pad = new PadNav({ start: () => lab.onPress('Escape'), back: () => lab.onPress('Escape') })
  lab.onFrame = (dt) => {
    sinceBeat += dt
    if (sinceBeat >= 1) {
      sinceBeat = 0
      const load = lab.load
      const fire = lab.burning
      const pose = lab.carPose()
      recorder.beat({ frame: lab.frame, fps: Math.round(load.fps), 'frame ms': Math.round(load.busyMs), 'physics ms': Math.round(load.physicsMs * 10) / 10, 'update ms': Math.round(load.updateMs * 10) / 10, 'draw ms': Math.round(load.drawMs * 10) / 10, at: `${pose.x.toFixed(0)}, ${(-pose.z).toFixed(0)}`, 'km/h': Math.round(lab.telemetry.speed * 3.6), ...lab.fighting, 'fire parcels': fire.parcels, fires: fire.fires, blasts: fire.shocks, memory: Math.round(((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1e6) })
    }
    pad.update(dt, notice.open ? null : mapScreen.open ? mapScreen.element : menu.open ? menu.element : title.open ? title.element : null)
    minimap.visible = playing && lab.onRoad && !menu.open && !mapScreen.open
    targets.update(playing && !menu.open && !mapScreen.open ? lab.combat(window.innerWidth, window.innerHeight) : [], lab.hitAgo, lab.hitKilled)
    readout.visible = playing && lab.state.location === 'world' && !menu.open && !mapScreen.open
    if (lab.state.location === 'world') {
      const pose = lab.carPose()
      const next = lab.salvage.nearest(pose.x, pose.z)
      const bearing = next ? Math.atan2(next.find.x - pose.x, -(next.find.z - pose.z)) - pose.heading : null
      readout.update(dt, lab.salvage.taken.size, lab.salvage.total, bearing, next ? next.distance : null, lab.salvage.progress)
    }
    if (!lab.onRoad) return
    const at = whereOnMap()
    // The land round the car becomes known; what is known is kept, a few seconds behind.
    if (fog.reveal(at.x, at.z)) showFog(options.values.fog)
    fogSaved += dt
    if (fogSaved > 4 && fog.version !== fogWritten) {
      fogSaved = 0
      fogWritten = fog.version
      store?.setItem(fogKept, fog.save())
    }
    // What flies over ground not yet seen is not on the map either: the fog covers what is in it.
    minimap.update(at.x, at.z, at.heading, lab.telemetry.speed, dt, options.values.fog ? lab.drones().filter((d) => fog.known(d.x, d.z)) : lab.drones())
  }

  window.__junkyard = {
    get frame() {
      return lab.frame
    },
    set: (patch) => lab.set(patch),
    view: (position, target) => lab.view(position, target),
    panel: (visible) => {
      panel.hidden = !visible
    },
    settle: () => lab.settle(),
    look: (view, orbit) => lab.look(view, orbit),
    press: (code) => lab.onPress(code),
    pose: () => lab.carPose(),
    ready: () => title.open || playing,
    drive: () => {
      playing = true
      title.hide()
      refresh()
    },
    bash: (kmh) => {
      lab.bash(kmh)
      return lab.damage
    },
    backend: () => lab.backend,
    freeze: (on) => {
      lab.paused = on
    },
    drone: () => {
      const car = lab.carPose()
      let best: { x: number; y: number; z: number } | null = null
      let least = Infinity
      for (const d of lab.drones()) {
        const gap = Math.hypot(d.x - car.x, d.z - car.z)
        if (gap < least) {
          least = gap
          best = { x: d.x, y: d.y, z: d.z }
        }
      }
      return best
    },
    drawn: () => lab.drawn,
    teleport: (x, z, heading, lift) => lab.teleport(x, z, heading, lift),
    ramps: () => world.ramps,
    rearm: () => lab.rearm(),
    fences: () => lab.fences,
    spans: () => world.spans,
    climbs: () =>
      world.tracks
        .filter((t) => t.shelf)
        .map((t) => {
          const on = Array.from(t.shelf!, (v, i) => (v ? i : -1)).filter((i) => i >= 0)
          const mid = on[Math.floor(on.length / 2)]
          const xs = on.map((i) => t.x[i])
          const zs = on.map((i) => t.z[i])
          const ys = on.map((i) => t.y[i])
          return { x: t.x[mid], y: t.y[mid], z: t.z[mid], minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs), low: Math.min(...ys), high: Math.max(...ys), stations: on.length }
        }),
    kinds: () => lab.kinds,
    cliff: () => {
      // The rock face nearest the middle of the map, and the ground height there.
      const t = world.terrain
      const n = t.resolution
      let best = -1
      let least = Infinity
      for (let j = 8; j < n - 8; j += 3) {
        for (let i = 8; i < n - 8; i += 3) {
          if (t.rock[j * n + i] < 0.9) continue
          const d = Math.hypot(i - n / 2, j - n / 2)
          if (d < least) {
            least = d
            best = j * n + i
          }
        }
      }
      if (best < 0) return null
      return { x: ((best % n) / (n - 1) - 0.5) * t.size, y: t.height[best], z: (Math.floor(best / n) / (n - 1) - 0.5) * t.size }
    },
    ramp: () => {
      const r = world.roads.find((road) => road.kind === 'ramp')
      if (!r) return null
      const k = Math.floor(r.count / 2)
      return { x: r.x[k], y: r.y[k], z: r.z[k], ramps: world.roads.filter((road) => road.kind === 'ramp').length }
    },
    probe: () => lab.probe(),
    toCity: () => lab.toCity,
    load: () => lab.load,
    water: () => {
      const rivers = world.water.rivers.map((river) => {
        const mid = Math.floor(river.count / 2)
        let riffle = mid
        let pool = mid
        for (let i = 30; i < river.count - 30; i++) {
          if (river.depth[i] < river.depth[riffle]) riffle = i
          if (river.depth[i] > river.depth[pool]) pool = i
        }
        const len = Math.hypot(river.x[mid + 1] - river.x[mid], river.z[mid + 1] - river.z[mid])
        return { x: river.x[mid], z: river.z[mid], level: river.level[mid], fx: (river.x[mid + 1] - river.x[mid]) / len, fz: (river.z[mid + 1] - river.z[mid]) / len, width: river.width[mid], riffle: [river.x[riffle], river.level[riffle], river.z[riffle], river.depth[riffle]], pool: [river.x[pool], river.level[pool], river.z[pool], river.depth[pool]] }
      })
      let bridge: number[] | null = null
      for (const road of world.roads) {
        if (bridge) break
        for (let i = 0; i < road.count; i++) {
          const level = waterAt(world.terrain, road.x[i], road.z[i])
          if (level > WATER.dry && level > sampleGrid(world.terrain, world.terrain.height, road.x[i], road.z[i])) {
            bridge = [road.x[i], road.y[i], road.z[i], level, road.x[i + 1] - road.x[i], road.z[i + 1] - road.z[i]]
            break
          }
        }
      }
      return { rivers, lakes: world.water.lakes.map((lake) => ({ x: lake.x, z: lake.z, level: lake.level, radius: lake.radius })), bridge, pieces: lab.waters }
    },
    wading: () => ({ ...lab.wading, speed: lab.telemetry.speed }),
    fog: () => ({ share: fog.share, shown: mapScreen.fog !== null }),
    containers: () => {
      const yard = world.sites.find((site) => site.type === 'depot')
      const single = world.containers.find((box) => box.loose)
      const open = world.containers.find((box) => box.open)
      return { counts: lab.containers, yard: yard ? [yard.x, sampleGrid(world.terrain, world.terrain.height, yard.x, yard.z), yard.z, yard.radius] : null, single: single ? [single.x, single.y, single.z, single.yaw] : null, open: open ? [open.x, open.y, open.z, open.yaw] : null }
    },
    street: () => {
      const exit = world.exits.find((e) => e.kind === 'street' && e.end === 0)
      if (!exit) return null
      const s = world.streets[exit.lane]
      const i = Math.min(s.count - 2, 30)
      return { x: s.x[i], y: s.y[i], z: s.z[i], fx: s.x[0], fy: world.roads[exit.road].y[exit.station], fz: s.z[0], streets: world.streets.length }
    },
    ruin: () => {
      const road = world.roads.find((r) => (r.fallen ?? []).length > 0)
      const span = road ? road.fallen![0] : null
      const hole = world.potholes.find((p) => p.radius > 0.55) ?? world.potholes[0]
      const walls = lab.breaches
      return {
        hole: hole ? [hole.x, hole.y, hole.z, hole.radius] : null,
        span: road && span ? [road.x[span[0]], road.y[span[0]], road.z[span[0]], road.x[span[1] - 1], sampleGrid(world.terrain, world.terrain.height, road.x[span[1] - 1], road.z[span[1] - 1]), road.z[span[1] - 1], road.x[span[1] + 6], road.y[span[1] + 6], road.z[span[1] + 6]] : null,
        wall: walls.length > 0 ? walls.slice(0, 3) : null,
      }
    },
    ground: (x, z) => groundAt(world.terrain, x, z),
    strewn: () => lab.strewn,
    showStrewn: (on) => lab.showStrewn(on),
    overturn: () => lab.overturn(),
    megas: () => lab.megas,
    stack: () => lab.stack,
    places: () => lab.places,
    carPlain: () => lab.carPlain,
    crossing: () => {
      const c = world.crossings[0]
      return c ? { x: world.roads[c.under].x[c.underStation], y: world.roads[c.under].y[c.underStation], z: world.roads[c.under].z[c.underStation] } : null
    },
    sheltered: () => lab.sheltered,
    travelPoints: () => lab.travel.points.map((p) => ({ x: p.x, z: p.z })),
    chooseTravel: (id) => mapScreen.choose(id),
    travelState: () => ({ speed: lab.telemetry.speed, upright: lab.upright, wheels: lab.wheelsDown }),
    fitAll: (on) => lab.fitAll(on),
    showcase: (hex, on) => lab.showcase(hex, on),
    soundOn: () => lab.sound.on,
    gun: () => lab.gun,
    scrap: () => lab.wallet.scrap,
    postAs: (temporal, reflections) => lab.postAs(temporal, reflections),
    jet: (on) => (lab.jetHeld = on),
    upright: () => lab.upright,
    crags: () => lab.crags,
    largestStrewn: () => lab.largestStrewn,
    plant: (kind) => lab.plantNear(kind),
    fight: () => lab.fightNow(),
    shootNearest: (rounds) => lab.shootNearest(rounds),
    fire: (on) => (lab.forceFire = on),
    cityDetail: () => lab.cityDetail,
    burning: () => lab.burning,
    explode: (kg, metres) => lab.explodeBeside(kg, metres),
    loot: () => [...lab.loot.keys()],
    collect: (key) => lab.collect(key),
    ramPlant: (kind) => lab.ramPlant(kind),
    roadEnd: () => {
      const road = world.roads.find((r) => r.kind === 'secondary' && r.carriage[0] !== 3)
      if (!road) return null
      const along = Math.hypot(road.x[6] - road.x[0], road.z[6] - road.z[0]) || 1
      return { x: road.x[0], y: road.y[0], z: road.z[0], ax: (road.x[6] - road.x[0]) / along, az: (road.z[6] - road.z[0]) / along }
    },
    say: (text) => readout.say(text),
    green: () => lab.green,
    eye: () => lab.eye,
    scree: () => {
      const t = world.terrain
      const n = t.resolution
      const from = window.__junkyard!.cliff()
      if (!from) return null
      const ci = Math.round((from.x / t.size + 0.5) * (n - 1))
      const cj = Math.round((from.z / t.size + 0.5) * (n - 1))
      let best = -1
      let least = Infinity
      // Every second sample: there the ground is drawn exactly where it is stored.
      for (let j = Math.max(4, (cj - 40) & ~1); j < Math.min(n - 4, cj + 40); j += 2) {
        for (let i = Math.max(4, (ci - 40) & ~1); i < Math.min(n - 4, ci + 40); i += 2) {
          const k = j * n + i
          if (t.rock[k] < 0.2 || t.rock[k] > 0.7) continue
          if (Math.abs(t.height[k + 2] - t.height[k - 2]) + Math.abs(t.height[k + 2 * n] - t.height[k - 2 * n]) > 45) continue
          const d = Math.hypot(i - ci, j - cj)
          if (d < least) {
            least = d
            best = k
          }
        }
      }
      if (best < 0) return null
      return { x: ((best % n) / (n - 1) - 0.5) * t.size, y: t.height[best], z: (Math.floor(best / n) / (n - 1) - 0.5) * t.size }
    },
    find: () => {
      const f = lab.salvage.finds[0]
      return f ? { x: f.x, y: sampleGrid(world.terrain, world.terrain.height, f.x, f.z), z: f.z } : null
    },
    site: (type) => {
      const site = world.sites.find((s) => s.type === type)
      return site ? { x: site.x, y: sampleGrid(world.terrain, world.terrain.height, site.x, site.z), z: site.z, radius: site.radius } : null
    },
  }

  document.addEventListener('visibilitychange', () => (document.hidden ? lab.stop() : lab.start()))
  window.addEventListener('pagehide', () => lab.dispose())
  // The loading screen stays until the game has drawn its first frames and runs smoothly behind it.
  refresh()
  loading.set('Shaders', 0.84)
  await lab.warm((stage, share) => loading.set(stage, 0.84 + share * 0.16))
  title.show()
  refresh()
  loading.done()
  bootlog.finish()
}

boot().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  loading.fail(message)
  status.className = 'error'
  status.textContent = message
  console.error(error)
})
