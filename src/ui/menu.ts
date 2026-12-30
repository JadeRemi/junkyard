import { BODY, BODY_PARTS, PAINTS, PRICES, UPGRADE_LABELS, UPGRADE_NOTES, UPGRADES, type Upgrade, type Wallet } from '../game/economy'
import { ACTION_LABELS, ACTIONS, keyLabel, type Action, type Bindings } from '../core/bindings'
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

/** What is not a key that can be moved: shown under the ones that can. */
const FIXED: Array<[string, string]> = [
  ['↑ ↓ ← →', 'Drive and steer as well'],
  ['Mouse wheel', 'Zoom'],
  ['Drag the mouse', 'Look around'],
  ['F3', 'Frame figures'],
  ['Esc', 'Pause'],
  ['Gamepad', 'Triggers drive, left stick steers, A handbrake, Start pauses; d-pad and A work the menus'],
]

/** The pause screen: carry on, look at the map, change options, read the controls. */
export class Menu {
  private readonly root = document.createElement('div')
  private first: () => void = () => {}
  private stock: () => void = () => {}

  constructor(host: HTMLElement, settings: Settings<typeof OPTIONS>, bindings: Bindings, seed: number, actions: MenuActions, shop: { wallet: Wallet; changed: () => void }, audio: { turn: (on: boolean) => Promise<string> }) {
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

    // Keys: press a key's button, then the key it should be. Taking another action's key swaps the two.
    const keys = document.createElement('dl')
    keys.className = 'menu-keys'
    const labels = new Map<Action, HTMLButtonElement>()
    let listening: (() => void) | null = null
    for (const action of ACTIONS) {
      const dt = document.createElement('dt')
      const b = button(keyLabel(bindings.get(action)), () => {
        listening?.()
        b.textContent = 'Press a key'
        b.classList.add('waiting')
        const take = (event: KeyboardEvent): void => {
          event.preventDefault()
          event.stopImmediatePropagation()
          stop()
          if (event.code !== 'Escape' && !bindings.set(action, event.code)) b.classList.add('refused')
          refresh()
        }
        const stop = (): void => {
          window.removeEventListener('keydown', take, true)
          b.classList.remove('waiting')
          listening = null
        }
        listening = () => {
          stop()
          refresh()
        }
        window.addEventListener('keydown', take, true)
      })
      b.classList.add('key-button')
      b.addEventListener('animationend', () => b.classList.remove('refused'))
      labels.set(action, b)
      dt.append(b)
      const dd = document.createElement('dd')
      dd.textContent = ACTION_LABELS[action]
      keys.append(dt, dd)
    }
    const refresh = (): void => {
      for (const [action, b] of labels) b.textContent = keyLabel(bindings.get(action))
    }
    bindings.onChange(refresh)
    for (const [key, does] of FIXED) {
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

    // Sound is off when the game starts, every time, and is turned on only here, by hand.
    const sound = document.createElement('div')
    sound.className = 'menu-sound'
    const soundNote = document.createElement('span')
    soundNote.className = 'menu-sound-note'
    const soundSwitch = button('Sound: off', () => {
      const on = soundSwitch.textContent === 'Sound: off'
      soundSwitch.textContent = on ? 'Sound: …' : 'Sound: off'
      void audio.turn(on).then((report) => {
        soundSwitch.textContent = on ? 'Sound: on' : 'Sound: off'
        soundNote.textContent = on ? report : ''
      })
    })
    sound.append(soundSwitch, slider({ label: 'Volume', min: 0, max: 1, step: 0.05, value: v.volume, format: (x) => `${Math.round(x * 100)} %`, onInput: (x) => settings.set('volume', x) }), soundNote)

    // The garage: what there is to buy, what it costs in scrap, and — once bought — whether it is on the car.
    const garage = document.createElement('div')
    garage.className = 'menu-garage'
    const fitted: Partial<Record<Upgrade, 'barOn' | 'chainsOn' | 'jetOn'>> = { bullBar: 'barOn', chains: 'chainsOn', jet: 'jetOn' }
    const stock = (): void => {
      garage.replaceChildren()
      const purse = document.createElement('p')
      purse.className = 'menu-scrap'
      purse.textContent = `Scrap: ${shop.wallet.scrap}`
      garage.append(purse)
      for (const upgrade of UPGRADES) {
        const row = document.createElement('div')
        row.className = 'menu-upgrade'
        const name = document.createElement('strong')
        name.textContent = UPGRADE_LABELS[upgrade]
        const note = document.createElement('span')
        note.textContent = UPGRADE_NOTES[upgrade]
        row.append(name, note)
        const option = fitted[upgrade]
        if (!shop.wallet.owns(upgrade)) {
          const buy = button(`Buy — ${PRICES[upgrade]} scrap`, () => {
            if (shop.wallet.buy(upgrade)) {
              // Bought, it goes straight on the car.
              if (option) settings.set(option, true)
              shop.changed()
              stock()
            }
          })
          buy.disabled = !shop.wallet.canBuy(upgrade)
          row.append(buy)
        } else if (option) {
          row.append(check({ label: 'On the car', value: settings.values[option], onChange: (x) => settings.set(option, x) }))
        } else {
          const owned = document.createElement('em')
          owned.textContent = 'Fitted'
          row.append(owned)
        }
        garage.append(row)
      }
      // Paint: a swatch for every colour; one not yet paid for shows its price, and is bought by choosing it.
      const paints = document.createElement('div')
      paints.className = 'menu-upgrade'
      const title = document.createElement('strong')
      title.textContent = 'Paint'
      const swatches = document.createElement('div')
      swatches.className = 'menu-paints'
      for (const paint of PAINTS) {
        const owned = shop.wallet.has(`paint:${paint.id}`)
        const swatch = button(owned ? paint.label : `${paint.label} — ${paint.price}`, () => {
          if (!shop.wallet.get(`paint:${paint.id}`)) return
          settings.set('paint', paint.id)
          shop.changed()
          stock()
        })
        swatch.className = 'menu-paint'
        swatch.style.setProperty('--paint', `#${paint.hex.toString(16).padStart(6, '0')}`)
        swatch.setAttribute('aria-pressed', String(settings.values.paint === paint.id))
        swatch.disabled = !owned && shop.wallet.scrap < paint.price
        swatches.append(swatch)
      }
      paints.append(title, swatches)
      garage.append(paints)
      for (const part of BODY_PARTS) {
        const row = document.createElement('div')
        row.className = 'menu-upgrade'
        const name = document.createElement('strong')
        name.textContent = BODY[part].label
        const note = document.createElement('span')
        note.textContent = BODY[part].note
        row.append(name, note)
        if (shop.wallet.has(`body:${part}`)) row.append(check({ label: 'On the car', value: settings.values[part], onChange: (x) => settings.set(part, x) }))
        else {
          const buy = button(`Buy — ${BODY[part].price} scrap`, () => {
            if (!shop.wallet.get(`body:${part}`)) return
            settings.set(part, true)
            shop.changed()
            stock()
          })
          buy.disabled = shop.wallet.scrap < BODY[part].price
          row.append(buy)
        }
        garage.append(row)
      }
    }
    this.stock = stock
    stock()

    // One thing at a time: what the pause screen offers is sorted into tabs, each short enough to be seen whole.
    const tabs = document.createElement('div')
    tabs.className = 'menu-tabs'
    tabs.setAttribute('role', 'tablist')
    const panels: Array<{ tab: HTMLButtonElement; panel: HTMLElement }> = []
    const show = (which: number): void => {
      panels.forEach(({ tab, panel }, k) => {
        panel.hidden = k !== which
        tab.setAttribute('aria-selected', String(k === which))
      })
    }
    const panel = (name: string, ...content: Array<HTMLElement>): HTMLElement => {
      const el = document.createElement('div')
      el.className = 'menu-panel'
      el.setAttribute('role', 'tabpanel')
      el.append(...content)
      const at = panels.length
      const tab = button(name, () => show(at))
      tab.className = 'menu-tab'
      tab.setAttribute('role', 'tab')
      tabs.append(tab)
      panels.push({ tab, panel: el })
      return el
    }
    plate.append(
      tabs,
      panel('Game', sound, button('Resume', actions.resume), button('Map', actions.map), button('Back to the start', actions.restart), button('Repair the car', actions.repair), button('Title screen', actions.title)),
      panel(
        'World',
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
      check({ label: 'Travel points must be found before they can be used', value: v.travelFound, onChange: (x) => settings.set('travelFound', x) }),
      check({ label: 'Fog of war: the map shows only where the car has been', value: v.fog, onChange: (x) => settings.set('fog', x) }),
      ),
      panel(
        'Graphics',
      choice({ label: 'Quality', options: QUALITIES.map((value) => ({ value, label: QUALITY_LABELS[value] })), value: v.quality, onChange: (x) => settings.set('quality', x) }),
      choice({ label: 'Frame limit', options: [{ value: '30', label: '30' }, { value: '60', label: '60' }, { value: '120', label: '120' }, { value: 'off', label: 'Off' }], value: v.frameLimit, onChange: (x) => settings.set('frameLimit', x) }),
      check({ label: 'Hold the frame rate by lowering sharpness when needed', value: v.holdFrameRate, onChange: (x) => settings.set('holdFrameRate', x) }),
      slider({ label: 'Render scale', min: 0.5, max: 1, step: 0.05, value: v.renderScale, format: (x) => `${Math.round(x * 100)} %`, onInput: (x) => settings.set('renderScale', x) }),
      slider({ label: 'Brightness', min: 0.5, max: 1.5, step: 0.05, value: v.brightness, format: (x) => `${Math.round(x * 100)} %`, onInput: (x) => settings.set('brightness', x) }),
      slider({ label: 'Contrast', min: 0.6, max: 1.2, step: 0.02, value: v.contrast, format: (x) => `${Math.round(x * 100)} %`, onInput: (x) => settings.set('contrast', x) }),
      check({ label: 'Motion blur', value: v.motionBlur, onChange: (x) => settings.set('motionBlur', x) }),
      choice({ label: 'Edges smoothed', options: [{ value: 'fxaa', label: 'Each frame' }, { value: 'temporal', label: 'Over frames' }], value: v.antialias, onChange: (x) => settings.set('antialias', x) }),
      check({ label: 'Reflections on wet ground, glass and metal', value: v.reflections, onChange: (x) => settings.set('reflections', x) }),
      ),
      panel(
        'Driving',
      check({ label: 'Anti-lock brakes', value: v.abs, onChange: (x) => settings.set('abs', x) }),
      check({ label: 'Traction control', value: v.traction, onChange: (x) => settings.set('traction', x) }),
      check({ label: 'Manual gears', value: v.manualGears, onChange: (x) => settings.set('manualGears', x) }),
      check({ label: 'Steering stability', value: v.stability, onChange: (x) => settings.set('stability', x) }),
      heading('Display'),
      choice({ label: 'Speed in', options: [{ value: 'kmh', label: 'km/h' }, { value: 'mph', label: 'mph' }], value: v.units, onChange: (x) => settings.set('units', x) }),
      check({ label: 'Minimap turns with the car', value: v.mapTurns, onChange: (x) => settings.set('mapTurns', x) }),
      check({ label: 'Coordinates under the minimap', value: v.coords, onChange: (x) => settings.set('coords', x) }),
      ),
      panel('Garage', garage),
      panel('Controls', keys, button('Default keys', () => bindings.reset())),
    )
    show(0)
    this.first = () => show(0)
    this.root.append(plate)
    host.append(this.root)
  }

  /** The screen itself, for whatever moves the focus about on it. */
  get element(): HTMLElement {
    return this.root
  }

  get open(): boolean {
    return !this.root.hidden
  }

  show(): void {
    this.root.hidden = false
    this.first()
    this.stock()
    this.root.querySelector<HTMLButtonElement>('.menu-panel:not([hidden]) button')?.focus()
  }

  hide(): void {
    this.root.hidden = true
  }
}
