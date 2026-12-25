import './ui/styles.css'
import { PARAMS } from './core/params'
import { number, Settings } from './core/settings'
import { generateInBackground } from './game/generate'
import { OPTIONS } from './game/options'
import { Lab, LAB_DEFAULTS, type LabState } from './lab/lab'
import { breathe, Loading } from './ui/loading'
import { MapScreen } from './ui/map'
import { drawMap } from './ui/mapdraw'
import { Menu } from './ui/menu'
import { Minimap } from './ui/minimap'
import { SalvageReadout } from './ui/salvage'
import { mountPanel } from './ui/panel'
import { Title } from './ui/title'
import { sampleGrid } from './world/gen/terrain'

/** What automated runs drive the game through. */
interface Debug {
  readonly frame: number
  set(patch: Partial<LabState>): void
  view(position: [number, number, number], target: [number, number, number]): void
  panel(visible: boolean): void
  settle(): void
  look(view: 'chase' | 'cockpit', orbit?: [number, number, number]): void
  press(code: string): void
  drawn(): { calls: number; triangles: number }
  /** A point 180 m down the first street off a highway, and where that street starts. */
  street(): { x: number; y: number; z: number; fx: number; fy: number; fz: number; streets: number } | null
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

async function boot(): Promise<void> {
  loading.set('Terrain and roads', 0.02)
  await breathe()
  const world = await generateInBackground(PARAMS.seed)
  loading.set('Graphics', 0.12)
  const lab = await Lab.create(canvas, world, async (stage, share) => {
    loading.set(stage, 0.12 + share * 0.82)
    await breathe()
  })

  loading.set('Map', 0.96)
  await breathe()
  const loop = world.roads[0]
  const map = drawMap(world)
  const minimap = new Minimap(document.body, world, map)
  const mapScreen = new MapScreen(document.body, world, map)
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

  const options = new Settings(OPTIONS, store, 'junkyard.options')
  const applyOptions = (): void => {
    const o = options.values
    lab.configure({ quality: o.quality, frameLimit: o.frameLimit === 'off' ? 0 : Number(o.frameLimit), dynamicResolution: o.dynamicResolution, renderScale: o.renderScale, brightness: o.brightness, contrast: o.contrast, motionBlur: o.motionBlur, abs: o.abs, traction: o.traction, stability: o.stability, manualGears: o.manualGears, mph: o.units === 'mph', dayMinutes: o.dayLength === 'off' ? 0 : Number(o.dayLength) })
    minimap.turns = o.mapTurns
    lab.set({ weather: o.weather })
  }
  options.onChange(applyOptions)
  applyOptions()

  // Finds: kept per world seed, shown on both maps and in a readout beside the dials.
  const readout = new SalvageReadout(document.body)
  const kept = `junkyard.finds.${world.seed}`
  try {
    lab.restoreSalvage(JSON.parse(store?.getItem(kept) ?? 'null'))
  } catch {
    // A record that cannot be read is the same as none.
  }
  const markFinds = (): void => {
    minimap.finds = mapScreen.finds = lab.salvage.marked
  }
  markFinds()
  lab.onSalvage = (event) => {
    readout.say(event.kind === 'found' ? 'Find located' : 'Find taken')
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
  const showMap = (): void => {
    const at = whereOnMap()
    mapScreen.show(at.x, at.z, at.heading)
  }
  const title = new Title(document.body, world.seed, {
    drive: () => {
      playing = true
      title.hide()
      lab.restart()
      refresh()
      canvas.focus()
    },
    map: () => {
      showMap()
      refresh()
    },
    options: () => {
      menu.show()
      refresh()
    },
  })
  const menu = new Menu(document.body, options, world.seed, {
    resume: () => {
      menu.hide()
      refresh()
    },
    map: () => {
      menu.hide()
      showMap()
      refresh()
    },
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
  })

  lab.onPress = (code) => {
    if (code === 'Escape') {
      if (mapScreen.open) mapScreen.hide()
      else if (menu.open) menu.hide()
      else if (playing) menu.show()
    } else if (code === 'KeyM' && !menu.open) {
      if (mapScreen.open) mapScreen.hide()
      else showMap()
    } else if (code === 'F2' && playing && !menu.open) {
      panel.hidden = !panel.hidden
    } else if (code === 'Enter' && title.open && !menu.open && !mapScreen.open) {
      title.hide()
      playing = true
      lab.restart()
    } else return
    refresh()
  }
  lab.onFrame = (dt) => {
    minimap.visible = playing && lab.onRoad && !menu.open && !mapScreen.open
    readout.visible = playing && lab.state.location === 'world' && !menu.open && !mapScreen.open
    if (lab.state.location === 'world') {
      const pose = lab.carPose()
      const next = lab.salvage.nearest(pose.x, pose.z)
      const bearing = next ? Math.atan2(next.find.x - pose.x, -(next.find.z - pose.z)) - pose.heading : null
      readout.update(dt, lab.salvage.taken.size, lab.salvage.total, bearing, next ? next.distance : null, lab.salvage.progress)
    }
    if (!lab.onRoad) return
    const at = whereOnMap()
    minimap.update(at.x, at.z, at.heading, lab.telemetry.speed, dt, lab.drones())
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
    street: () => {
      const exit = world.exits.find((e) => e.kind === 'street' && e.end === 0)
      if (!exit) return null
      const s = world.streets[exit.lane]
      const i = Math.min(s.count - 2, 30)
      return { x: s.x[i], y: s.y[i], z: s.z[i], fx: s.x[0], fy: world.roads[exit.road].y[exit.station], fz: s.z[0], streets: world.streets.length }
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
  loading.set('Warming up', 0.98)
  await lab.warm()
  title.show()
  refresh()
  loading.done()
}

boot().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  loading.fail(message)
  status.className = 'error'
  status.textContent = message
  console.error(error)
})
