import { SoundEngine, type Ears, type Loop, type Place } from './engine'
import { beds } from './mix'

/** What the game tells the sound of itself, once a frame. */
export interface Heard {
  ears: Ears
  /** The car: where it is and how it moves, engine speed and how hard it is asked to pull, 0..1. */
  car: Place
  rpm: number
  load: number
  /** Road speed, m/s; how much the tyres are sliding, 0..1; how many wheels are down. */
  speed: number
  slide: number
  wheelsDown: number
  /** What is under the tyres. */
  surface: 'road' | 'earth'
  wet: number
  /** The jet, 0..1. */
  jet: number
  /** Whether the eye is in the car, with the body between it and the world. */
  inside: boolean
  /** The place: how much city, wind 0..1, rain 0..1, how far under cover, how far into the night. */
  city: number
  wind: number
  rain: number
  sheltered: number
  night: number
  /** Water: how near it is, 0 out of hearing .. 1 at its edge; and how hard the car is pushing through it, 0..1. */
  water: number
  wading: number
  /** The drones near enough to be heard, nearest first. */
  drones: Array<Place & { heavy: boolean; power: number }>
}

const ROTORS = 5

/**
 * The game's sound: which sounds run, how loud and at what pitch, from what the game is doing.
 * It owns the engine, the loops of the car and of the place, and a handful of rotors that are lent
 * to whichever drones are nearest. Everything one-off — a shot, a blow, a knock — is passed
 * straight through. While sound is off none of it does anything.
 */
export class GameSound {
  readonly engine: SoundEngine
  private loops: Record<string, Loop> | null = null
  private rotors: Loop[] = []
  private wasDown = 4
  private since = 0

  constructor(base: string, blocked: (from: Place, to: Place) => boolean) {
    this.engine = new SoundEngine(base, blocked)
  }

  get on(): boolean {
    return this.engine.enabled
  }

  /** Turns sound on or off. On must come from a key or a click: a browser opens no audio device otherwise. */
  async turn(on: boolean): Promise<void> {
    if (!on) {
      this.engine.disable()
      this.loops = null
      this.rotors = []
      return
    }
    await this.engine.enable()
    const e = this.engine
    this.loops = {
      engine: e.loop('engine'),
      load: e.loop('engineLoad'),
      road: e.loop('tyresRoad'),
      earth: e.loop('tyresEarth'),
      wetRoad: e.loop('tyresWet'),
      skid: e.loop('skid'),
      rush: e.loop('windRush'),
      jet: e.loop('jet'),
      waste: e.loop('bedWaste'),
      city: e.loop('bedCity'),
      wind: e.loop('bedWind'),
      rain: e.loop('bedRain'),
      roof: e.loop('bedRainRoof'),
      night: e.loop('bedNight'),
      river: e.loop('river'),
      wade: e.loop('wade'),
    }
    this.rotors = Array.from({ length: ROTORS }, (_, k) => e.loop('rotors', k % 2))
  }

  /** A sound once, at a place if it has one. */
  play(...args: Parameters<SoundEngine['play']>): void {
    this.engine.play(...args)
  }

  update(dt: number, h: Heard): void {
    if (!this.engine.enabled || !this.loops) return
    const l = this.loops
    this.since += dt
    // The engine: recorded at several speeds, mixed for the speed it is at; its intake over the top when it is made to work.
    l.engine.set(0.55 + h.load * 0.45, 1, Math.max(900, h.rpm))
    l.load.set(h.load * h.load, 1, Math.max(1500, h.rpm))
    // Tyres: louder with speed, on whatever they are on; a slide is its own sound over it.
    const rolling = h.wheelsDown > 0 ? Math.min(1, h.speed / 45) : 0
    const pitch = 0.7 + Math.min(1, h.speed / 70) * 0.7
    l.road.set(h.surface === 'road' ? rolling * (1 - h.wet) : 0, pitch)
    l.wetRoad.set(h.surface === 'road' ? rolling * h.wet : 0, pitch)
    l.earth.set(h.surface === 'earth' ? rolling : 0, pitch)
    l.skid.set(h.wheelsDown > 0 && h.surface === 'road' ? Math.min(1, h.slide * 1.4) * (1 - h.wet * 0.6) : 0, 0.85 + Math.min(1, h.speed / 50) * 0.35)
    l.rush.set(Math.min(1, (h.speed / 80) ** 2) * (h.inside ? 0.55 : 1), 0.8 + Math.min(1, h.speed / 90) * 0.5)
    l.jet.set(h.jet, 0.9 + h.jet * 0.2)
    // Coming down: one landing for every time the wheels find the ground again after all being off it.
    if (h.wheelsDown >= 3 && this.wasDown === 0 && this.since > 0.3) {
      this.engine.play('landing', null, Math.min(1, 0.4 + h.speed / 60))
      this.since = 0
    }
    this.wasDown = h.wheelsDown

    const place = beds(h)
    l.waste.set(place.waste)
    l.city.set(place.city)
    l.wind.set(place.wind, 0.85 + h.wind * 0.3)
    l.rain.set(place.rain)
    l.roof.set(place.rainUnderCover)
    l.night.set(place.night)
    // Water is heard before it is reached, and more from outside the car than in it; a car in it adds its own wash.
    l.river.set(h.water * h.water * (h.inside ? 0.5 : 1))
    l.wade.set(h.wading, 0.85 + h.wading * 0.3)

    this.rotors.forEach((rotor, k) => {
      const drone = h.drones[k]
      if (!drone) {
        rotor.set(0)
        return
      }
      rotor.at(drone)
      rotor.set(drone.power, 0.75 + drone.power * 0.35)
    })
    // From inside the car the world is heard through the car.
    this.engine.mix(1, h.inside ? 0.6 : 1, h.inside ? 0.75 : 1)
    this.engine.frame(dt, h.ears)
  }
}
