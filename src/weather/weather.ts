import { stream, type Random } from '../core/rng'

export type WeatherName = 'clear' | 'haze' | 'cloudy' | 'overcast' | 'fog' | 'rain' | 'storm' | 'dust'
export type WeatherMode = 'auto' | WeatherName

export const WEATHER_NAMES: WeatherName[] = ['clear', 'haze', 'cloudy', 'overcast', 'fog', 'rain', 'storm', 'dust']

export const WEATHER_LABELS: Record<WeatherMode, string> = {
  auto: 'Auto',
  clear: 'Clear',
  haze: 'Haze',
  cloudy: 'Cloudy',
  overcast: 'Overcast',
  fog: 'Fog',
  rain: 'Rain',
  storm: 'Storm',
  dust: 'Dust',
}

export interface WeatherParams {
  /** Share of the sky under cloud. */
  cover: number
  /** How dark and grey the cloud deck is. */
  dark: number
  /** Direct sunlight reaching the ground, as a share of a clear day. */
  sun: number
  /** Light from the sky, as a share of a clear day. */
  ambient: number
  /** Haze density multiplier. */
  fog: number
  /** Wind, as a multiple of a calm day's. */
  wind: number
  /** Rain, 0 none .. 1 pouring. */
  rain: number
  /** Dust in the air, 0 none .. 1 a storm of it. */
  dust: number
}

export const WEATHER_PRESETS: Record<WeatherName, WeatherParams> = {
  clear: { cover: 0.12, dark: 0, sun: 1, ambient: 1, fog: 1, wind: 1, rain: 0, dust: 0 },
  haze: { cover: 0.22, dark: 0.05, sun: 0.82, ambient: 1, fog: 2.3, wind: 0.6, rain: 0, dust: 0.15 },
  cloudy: { cover: 0.6, dark: 0.25, sun: 0.7, ambient: 0.95, fog: 1.2, wind: 1.2, rain: 0, dust: 0 },
  overcast: { cover: 1, dark: 0.6, sun: 0.16, ambient: 0.8, fog: 1.6, wind: 1.1, rain: 0, dust: 0 },
  fog: { cover: 0.9, dark: 0.3, sun: 0.2, ambient: 0.85, fog: 7, wind: 0.3, rain: 0, dust: 0 },
  rain: { cover: 1, dark: 0.7, sun: 0.1, ambient: 0.8, fog: 2.6, wind: 1.7, rain: 0.6, dust: 0 },
  storm: { cover: 1, dark: 0.9, sun: 0.05, ambient: 0.62, fog: 3.2, wind: 2.6, rain: 1, dust: 0 },
  dust: { cover: 0.3, dark: 0.2, sun: 0.5, ambient: 0.9, fog: 5, wind: 2.8, rain: 0, dust: 1 },
}

/** What tends to follow what, and how strongly. */
const FOLLOWS: Record<WeatherName, Array<[WeatherName, number]>> = {
  clear: [['haze', 3], ['cloudy', 4], ['dust', 1], ['clear', 2]],
  haze: [['clear', 3], ['dust', 2], ['cloudy', 2], ['fog', 1]],
  cloudy: [['clear', 3], ['overcast', 4], ['haze', 1]],
  overcast: [['rain', 4], ['cloudy', 3], ['fog', 2]],
  fog: [['overcast', 2], ['haze', 3], ['cloudy', 2]],
  rain: [['storm', 2], ['overcast', 4], ['cloudy', 2]],
  storm: [['rain', 4], ['overcast', 2]],
  dust: [['haze', 4], ['clear', 2]],
}

const KEYS = Object.keys(WEATHER_PRESETS.clear) as Array<keyof WeatherParams>

export const WEATHER_TIMES = {
  /** Seconds a state lasts in auto mode, least and most. */
  hold: [150, 420],
  /** Seconds one state takes to turn into the next: left to itself, and when chosen by hand. */
  blendAuto: 75,
  blendManual: 10,
  /** Seconds of steady heavy rain to soak the ground, and of clear sky to dry it. */
  soak: 70,
  dry: 420,
  /** Seconds for puddles to fill after the ground is soaked, and to drain. */
  fill: 150,
  drain: 600,
}

/** The weather as a blend between two states, plus what it has left on the ground. */
export class Weather {
  readonly now: WeatherParams = { ...WEATHER_PRESETS.clear }
  /** 0 dry .. 1 soaked. */
  wetness = 0
  /** 0 none .. 1 standing water wherever it can lie. */
  puddles = 0
  state: WeatherName = 'clear'

  private mode: WeatherMode = 'auto'
  private from: WeatherParams = { ...WEATHER_PRESETS.clear }
  private blend = 1
  private blendSeconds = WEATHER_TIMES.blendAuto
  private hold: number
  private readonly rng: Random

  constructor(seed: number) {
    this.rng = stream(seed, 'weather')
    this.hold = this.nextHold() * 0.5
  }

  get chosen(): WeatherMode {
    return this.mode
  }

  /** Hands the weather to chance, or holds it at one state. `instant` skips the change-over. */
  setMode(mode: WeatherMode, instant = false): void {
    if (mode === this.mode && !instant) return
    this.mode = mode
    if (mode === 'auto') {
      this.hold = this.nextHold()
      return
    }
    this.turnTo(mode, instant ? 0 : WEATHER_TIMES.blendManual)
  }

  update(dt: number): void {
    if (this.blend < 1) {
      this.blend = this.blendSeconds <= 0 ? 1 : Math.min(1, this.blend + dt / this.blendSeconds)
      const goal = WEATHER_PRESETS[this.state]
      const t = this.blend * this.blend * (3 - 2 * this.blend)
      for (const key of KEYS) this.now[key] = this.from[key] + (goal[key] - this.from[key]) * t
      // Arrive exactly, not within rounding of it.
      if (this.blend === 1) Object.assign(this.now, goal)
    } else if (this.mode === 'auto') {
      this.hold -= dt
      if (this.hold <= 0) {
        this.turnTo(this.pick(), WEATHER_TIMES.blendAuto)
        this.hold = this.nextHold()
      }
    }

    // The ground: rain soaks it quickly, it dries slowly, and faster under sun and wind.
    const rain = this.now.rain
    if (rain > 0.02) this.wetness = Math.min(1, this.wetness + (dt * rain) / WEATHER_TIMES.soak / 0.6)
    else this.wetness = Math.max(0, this.wetness - (dt * (0.4 + 0.6 * this.now.sun) * Math.min(1.5, this.now.wind)) / WEATHER_TIMES.dry)
    if (rain > 0.02 && this.wetness > 0.7) this.puddles = Math.min(1, this.puddles + (dt * rain) / WEATHER_TIMES.fill)
    else this.puddles = Math.max(0, this.puddles - dt / WEATHER_TIMES.drain)
  }

  private turnTo(name: WeatherName, seconds: number): void {
    this.from = { ...this.now }
    this.state = name
    this.blend = seconds <= 0 ? 1 : 0
    this.blendSeconds = seconds
    if (seconds <= 0) Object.assign(this.now, WEATHER_PRESETS[name])
  }

  private pick(): WeatherName {
    const options = FOLLOWS[this.state]
    let total = 0
    for (const [, weight] of options) total += weight
    let roll = this.rng() * total
    for (const [name, weight] of options) {
      roll -= weight
      if (roll <= 0) return name
    }
    return options[0][0]
  }

  private nextHold(): number {
    const [least, most] = WEATHER_TIMES.hold
    return least + this.rng() * (most - least)
  }
}
