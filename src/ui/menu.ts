import type { Settings, Values } from '../core/settings'
import type { OPTIONS } from '../game/options'
import { QUALITIES, QUALITY_LABELS } from '../game/quality'
import { WEATHER_LABELS, WEATHER_NAMES, type WeatherMode } from '../weather/weather'
import { check } from './check'
import { choice } from './choice'
import { slider } from './slider'

export interface MenuActions {
  resume: () => void
  map: () => void
  restart: () => void
  repair: () => void
  title: () => void
  /** Start again in the world of this seed. */
  newWorld: (seed: number) => void
}

const CONTROLS: Array<[string, string]> = [
  ['W / S', 'Throttle / brake, reverse'],
  ['A / D', 'Steer'],
  ['Space', 'Handbrake'],
  ['E / Q', 'Gear up / down, when manual'],
  ['C', 'Chase / cockpit view'],
  ['Mouse wheel', 'Zoom'],
  ['Drag the mouse', 'Look around'],
  ['T', 'Raise / stow the roof turret'],
  ['F', 'Fire, with the turret raised'],
  ['R', 'Reset the car'],
  ['M', 'Map'],
  ['F3', 'Frame figures'],
  ['Esc', 'Pause'],
]

/** The pause screen: carry on, look at the map, change options, read the controls. */
export class Menu {
  private readonly root = document.createElement('div')

  constructor(host: HTMLElement, settings: Settings<typeof OPTIONS>, seed: number, actions: MenuActions) {
    this.root.className = 'menu'
    this.root.hidden = true
    const plate = document.createElement('div')
    plate.className = 'menu-plate'

    const button = (text: string, run: () => void): HTMLButtonElement => {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'button'
      b.textContent = text
      b.addEventListener('click', run)
      return b
    }
    const heading = (text: string): HTMLElement => {
      const h = document.createElement('h2')
      h.textContent = text
      return h
    }
    const v: Values<typeof OPTIONS> = settings.values

    const keys = document.createElement('dl')
    keys.className = 'menu-keys'
    for (const [key, does] of CONTROLS) {
      const dt = document.createElement('dt')
      dt.textContent = key
      const dd = document.createElement('dd')
      dd.textContent = does
      keys.append(dt, dd)
    }

    // A new world: type a seed or roll one.
    const world = document.createElement('div')
    world.className = 'field'
    const label = document.createElement('label')
    label.textContent = 'Seed'
    const input = document.createElement('input')
    input.type = 'text'
    input.inputMode = 'numeric'
    input.maxLength = 9
    input.value = String(seed)
    input.id = 'menu-seed'
    label.htmlFor = input.id
    input.addEventListener('keydown', (event) => event.stopPropagation())
    const chosen = (): number => {
      const n = Math.floor(Number(input.value.replace(/\D/g, '')))
      return Number.isFinite(n) && n > 0 ? n : seed
    }
    world.append(label, input, button('Roll', () => (input.value = String(1 + Math.floor(Math.random() * 999_999)))), button('Go', () => actions.newWorld(chosen())))

    plate.append(
      button('Resume', actions.resume),
      button('Map', actions.map),
      button('Back to the start', actions.restart),
      button('Repair the car', actions.repair),
      button('Title screen', actions.title),
      heading('World'),
      world,
      choice({
        label: 'Weather',
        options: (['auto', ...WEATHER_NAMES] as WeatherMode[]).map((value) => ({ value, label: WEATHER_LABELS[value] })),
        value: v.weather,
        onChange: (x) => settings.set('weather', x),
      }),
      choice({
        label: 'A day lasts',
        options: [
          { value: '12', label: '12 min' },
          { value: '24', label: '24 min' },
          { value: '48', label: '48 min' },
          { value: 'off', label: 'Frozen' },
        ],
        value: v.dayLength,
        onChange: (x) => settings.set('dayLength', x),
      }),
      heading('Graphics'),
      choice({ label: 'Quality', options: QUALITIES.map((value) => ({ value, label: QUALITY_LABELS[value] })), value: v.quality, onChange: (x) => settings.set('quality', x) }),
      choice({ label: 'Frame limit', options: [{ value: '30', label: '30' }, { value: '60', label: '60' }, { value: '120', label: '120' }, { value: 'off', label: 'Off' }], value: v.frameLimit, onChange: (x) => settings.set('frameLimit', x) }),
      check({ label: 'Hold 60 fps by lowering sharpness', value: v.dynamicResolution, onChange: (x) => settings.set('dynamicResolution', x) }),
      slider({ label: 'Render scale', min: 0.5, max: 1, step: 0.05, value: v.renderScale, format: (x) => `${Math.round(x * 100)} %`, onInput: (x) => settings.set('renderScale', x) }),
      slider({ label: 'Brightness', min: 0.5, max: 1.5, step: 0.05, value: v.brightness, format: (x) => `${Math.round(x * 100)} %`, onInput: (x) => settings.set('brightness', x) }),
      slider({ label: 'Contrast', min: 0.6, max: 1.2, step: 0.02, value: v.contrast, format: (x) => `${Math.round(x * 100)} %`, onInput: (x) => settings.set('contrast', x) }),
      check({ label: 'Motion blur', value: v.motionBlur, onChange: (x) => settings.set('motionBlur', x) }),
      heading('Driving'),
      check({ label: 'Anti-lock brakes', value: v.abs, onChange: (x) => settings.set('abs', x) }),
      check({ label: 'Traction control', value: v.traction, onChange: (x) => settings.set('traction', x) }),
      check({ label: 'Manual gears (E up, Q down)', value: v.manualGears, onChange: (x) => settings.set('manualGears', x) }),
      check({ label: 'Steering stability', value: v.stability, onChange: (x) => settings.set('stability', x) }),
      heading('Display'),
      choice({ label: 'Speed in', options: [{ value: 'kmh', label: 'km/h' }, { value: 'mph', label: 'mph' }], value: v.units, onChange: (x) => settings.set('units', x) }),
      check({ label: 'Minimap turns with the car', value: v.mapTurns, onChange: (x) => settings.set('mapTurns', x) }),
      heading('Controls'),
      keys,
    )
    this.root.append(plate)
    host.append(this.root)
  }

  get open(): boolean {
    return !this.root.hidden
  }

  show(): void {
    this.root.hidden = false
    this.root.querySelector('button')?.focus()
  }

  hide(): void {
    this.root.hidden = true
  }
}
