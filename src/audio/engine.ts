import { random } from '../core/rng'
import { doppler, easeBlocked, layers, loudness, muffle, steal, vary, type Claim } from './mix'
import { RECORDED, SOUND_NAMES, SOUNDS, type Bus, type SoundDef, type SoundName } from './sounds'
import { synthesize } from './synth'

export interface Place {
  x: number
  y: number
  z: number
  vx?: number
  vy?: number
  vz?: number
}

export interface Ears extends Place {
  /** The way they face and which way is up, as unit vectors. */
  fx: number
  fy: number
  fz: number
  ux: number
  uy: number
  uz: number
}

/** Most one-off sounds heard at once; one more, and the least worth hearing is given up. */
const VOICES = 28
/** Puts a placed sound where it is: by its parameters where the browser has them, by the older call where it has not. */
function place(panner: PannerNode, at: { x: number; y: number; z: number }): void {
  if (panner.positionX) {
    panner.positionX.value = at.x
    panner.positionY.value = at.y
    panner.positionZ.value = at.z
  } else panner.setPosition(at.x, at.y, at.z)
}

/** Sounds with a place whose line to the listener is looked at each frame, for whether something solid is in it. */
const LOOKED_AT = 3

export interface Voice extends Claim {
  source: AudioBufferSourceNode
  gain: GainNode
  filter: BiquadFilterNode
  panner: PannerNode | null
  place: Place | null
  def: SoundDef
  base: number
  rate: number
  blocked: number
  done: boolean
}

/**
 * A sound that runs for as long as it is wanted — an engine, rain, a rotor. It is told how loud and
 * at what pitch to be, as often as that changes, and where it is, if it is anywhere; it starts when
 * first made audible and is silent, not stopped, when turned down to nothing.
 */
export class Loop {
  private voices: Voice[] = []
  private wanted = 0
  private pitch = 1
  private value: number | null = null
  private where: Place | null = null
  blocked = 0

  constructor(
    private readonly engine: SoundEngine,
    readonly name: SoundName,
    private readonly variant = 0,
  ) {}

  /** `gain` 0..1 of its own loudness; `rate` its pitch as a ratio; `value` — for a thing recorded at several speeds — the speed it is at now. */
  set(gain: number, rate = 1, value?: number): void {
    this.wanted = Math.max(0, gain)
    this.pitch = rate
    this.value = value ?? null
  }

  at(place: Place | null): void {
    this.where = place
  }

  get place(): Place | null {
    return this.where
  }

  /** Called by the engine each frame. */
  apply(context: AudioContext, ears: Ears, dt: number): void {
    const def: SoundDef = SOUNDS[this.name]
    if (this.voices.length === 0) {
      if (this.wanted <= 0.001) return
      const files = def.recordedAt ? def.files.map((_, k) => k) : [Math.min(this.variant, def.files.length - 1)]
      for (const k of files) {
        const voice = this.engine.start(this.name, k, this.where, true)
        if (voice) this.voices.push(voice)
      }
      if (this.voices.length === 0) return
    }
    let heard = this.wanted * def.gain
    let rate = this.pitch
    if (this.where && def.reach) {
      const dx = this.where.x - ears.x
      const dy = this.where.y - ears.y
      const dz = this.where.z - ears.z
      const distance = Math.hypot(dx, dy, dz) || 1
      heard *= loudness(distance, def.reach[0], def.reach[1])
      // Coming or going changes its pitch.
      const toward = -((this.where.vx ?? 0) * dx + (this.where.vy ?? 0) * dy + (this.where.vz ?? 0) * dz) / distance
      const listening = ((ears.vx ?? 0) * dx + (ears.vy ?? 0) * dy + (ears.vz ?? 0) * dz) / distance
      rate *= doppler(toward, listening)
    }
    const through = muffle(this.blocked)
    const mix = def.recordedAt && this.value !== null ? layers(this.value, def.recordedAt) : null
    const soon = context.currentTime + Math.max(0.02, dt)
    this.voices.forEach((voice, k) => {
      voice.gain.gain.linearRampToValueAtTime(heard * through.gain * (mix ? mix[k].gain : 1), soon)
      voice.source.playbackRate.linearRampToValueAtTime(Math.min(4, Math.max(0.25, rate * (mix ? mix[k].rate : 1))), soon)
      voice.filter.frequency.linearRampToValueAtTime(through.cutoff, soon)
      if (voice.panner && this.where) place(voice.panner, this.where)
    })
  }

  stop(): void {
    for (const voice of this.voices) this.engine.release(voice)
    this.voices = []
    this.wanted = 0
  }
}

/**
 * Everything that is heard. Off until asked for: nothing is loaded, no audio device is opened and
 * no sound is made until `enable` is called — which a browser allows only from a key or a click.
 *
 * Sounds are recordings, each played through its own chain: a filter that takes the top off it when
 * something solid stands between it and the listener; its own loudness; a place in space, if it has
 * one, heard through the head's own shadow and falling off with distance; and one of three mixes —
 * the car, the world, the standing sound of the place — into a master with a gentle limit on it so
 * that a gun and an engine together do not tear. One-off sounds are varied every time they are
 * played. There are only so many voices; the least worth hearing gives way.
 */
export class SoundEngine {
  enabled = false
  /** Files asked for and not found: these sounds are silent. */
  readonly missing: string[] = []
  loaded = 0
  /** Sounds made by the game itself, for want of a recording. */
  made = 0
  private context: AudioContext | null = null
  private master: GainNode | null = null
  private readonly buses = new Map<Bus, GainNode>()
  private readonly buffers = new Map<string, AudioBuffer>()
  private readonly lastVariant = new Map<SoundName, number>()
  private readonly voices: Voice[] = []
  private readonly loops: Loop[] = []
  private readonly rng = random(0x50fa)
  private ears: Ears = { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0 }
  private look = 0
  private level = 0.8

  constructor(
    /** Where the recordings are. */
    private readonly base: string,
    /** Whether something solid stands on the line between two places. */
    private readonly blocked: (from: Place, to: Place) => boolean = () => false,
  ) {}

  /** How loud everything is, 0..1. */
  set volume(level: number) {
    this.level = Math.min(1, Math.max(0, level))
    if (this.master && this.context) this.master.gain.setTargetAtTime(this.level, this.context.currentTime, 0.05)
  }

  get volume(): number {
    return this.level
  }

  /** Turns sound on: opens the device and fetches every recording there is. Call from a click or a key. */
  async enable(): Promise<void> {
    if (!this.context) {
      const context = new AudioContext({ latencyHint: 'interactive' })
      const limit = context.createDynamicsCompressor()
      limit.threshold.value = -9
      limit.knee.value = 12
      limit.ratio.value = 4
      limit.attack.value = 0.004
      limit.release.value = 0.22
      limit.connect(context.destination)
      this.master = context.createGain()
      this.master.gain.value = this.level
      this.master.connect(limit)
      for (const bus of ['car', 'world', 'ambient'] as Bus[]) {
        const gain = context.createGain()
        gain.connect(this.master)
        this.buses.set(bus, gain)
      }
      this.context = context
      await this.load(context)
    }
    await this.context.resume()
    this.enabled = true
  }

  /** Turns sound off: everything stops at once and the device is let go until it is asked for again. */
  disable(): void {
    this.enabled = false
    for (const loop of this.loops) loop.stop()
    for (const voice of [...this.voices]) this.release(voice)
    void this.context?.suspend()
  }

  private async load(context: AudioContext): Promise<void> {
    const files = new Set<string>()
    for (const name of SOUND_NAMES) for (const file of SOUNDS[name].files) files.add(file)
    for (const file of files) {
      if (RECORDED.includes(file)) {
        try {
          const reply = await fetch(`${this.base}${file}`)
          // A page served in place of a missing file is not a recording.
          if (!reply.ok || (reply.headers.get('content-type') ?? '').includes('text/html')) throw new Error('not there')
          this.buffers.set(file, await context.decodeAudioData(await reply.arrayBuffer()))
          this.loaded++
          continue
        } catch {
          // Falls through to being made here.
        }
      }
      const made = synthesize(file, context.sampleRate)
      if (!made) {
        this.missing.push(file)
        continue
      }
      const buffer = context.createBuffer(1, made.length, context.sampleRate)
      buffer.copyToChannel(made as Float32Array<ArrayBuffer>, 0)
      this.buffers.set(file, buffer)
      this.made++
      // A breath between each, so making sixty sounds does not hold the picture still.
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    this.missing.sort()
  }

  /** A sound that runs until stopped. `variant` chooses among its recordings where they are different things, not takes of one. */
  loop(name: SoundName, variant = 0): Loop {
    const loop = new Loop(this, name, variant)
    this.loops.push(loop)
    return loop
  }

  /** Plays a sound once: at a place, if it has one; `scale` 0..1 for a quieter one — a light knock, a distant hit. */
  play(name: SoundName, at: Place | null = null, scale = 1): void {
    if (!this.enabled || !this.context) return
    const def: SoundDef = SOUNDS[name]
    const drawn = vary(def.files.length, this.lastVariant.get(name) ?? -1, def.pitch ?? [1, 1], def.vary ?? [1, 1], this.rng)
    this.lastVariant.set(name, drawn.variant)
    const heard = at && def.reach ? loudness(Math.hypot(at.x - this.ears.x, at.y - this.ears.y, at.z - this.ears.z), def.reach[0], def.reach[1]) : 1
    if (heard <= 0) return
    const wanting: Claim = { priority: def.priority, heard: heard * scale, age: 0 }
    const once = this.voices.filter((v) => !v.source.loop)
    if (once.length >= VOICES) {
      const worst = steal(once, wanting)
      if (worst < 0) return
      this.release(once[worst])
    }
    const voice = this.start(name, drawn.variant, at, false)
    if (!voice) return
    voice.priority = def.priority
    voice.base = def.gain * drawn.gain * scale
    voice.rate = drawn.rate
    voice.heard = heard * scale
    voice.gain.gain.value = voice.base * heard
    voice.source.playbackRate.value = drawn.rate
  }

  /** Makes one voice and sets it going; null if the recording is not there. For the engine's own use and for loops. */
  start(name: SoundName, variant: number, at: Place | null, looping: boolean): Voice | null {
    const context = this.context
    if (!context || !this.enabled) return null
    const def: SoundDef = SOUNDS[name]
    const buffer = this.buffers.get(def.files[variant])
    if (!buffer) return null
    const source = context.createBufferSource()
    source.buffer = buffer
    source.loop = looping
    const filter = context.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 20000
    filter.Q.value = 0.5
    const gain = context.createGain()
    gain.gain.value = 0
    source.connect(filter)
    filter.connect(gain)
    let panner: PannerNode | null = null
    if (at && def.reach) {
      // Its place is given to the browser for direction only; how loud it is for its distance is worked out here,
      // so that what is heard and what is counted as heard are the same thing.
      panner = context.createPanner()
      panner.panningModel = 'HRTF'
      panner.distanceModel = 'linear'
      panner.rolloffFactor = 0
      place(panner, at)
      gain.connect(panner)
      panner.connect(this.buses.get(def.bus)!)
    } else gain.connect(this.buses.get(def.bus)!)
    const voice: Voice = { source, gain, filter, panner, place: at, def, base: def.gain, rate: 1, blocked: 0, priority: def.priority, heard: 0, age: 0, done: false }
    source.onended = () => {
      voice.done = true
    }
    // A loop is entered at a place of its own, so two of the same are never in step.
    source.start(0, looping ? this.rng() * buffer.duration : 0)
    this.voices.push(voice)
    return voice
  }

  release(voice: Voice): void {
    try {
      voice.source.stop()
    } catch {
      // Already stopped.
    }
    voice.source.disconnect()
    voice.filter.disconnect()
    voice.gain.disconnect()
    voice.panner?.disconnect()
    const k = this.voices.indexOf(voice)
    if (k >= 0) this.voices.splice(k, 1)
  }

  /** How loud each of the three mixes is, 0..1: the car, the world round it, and the standing sound of the place. */
  mix(car: number, world: number, ambient: number): void {
    if (!this.context) return
    const soon = this.context.currentTime + 0.1
    this.buses.get('car')?.gain.linearRampToValueAtTime(car, soon)
    this.buses.get('world')?.gain.linearRampToValueAtTime(world, soon)
    this.buses.get('ambient')?.gain.linearRampToValueAtTime(ambient, soon)
  }

  /** Once a frame: where the listener is, and everything that follows from it. */
  frame(dt: number, ears: Ears): void {
    this.ears = ears
    const context = this.context
    if (!context || !this.enabled) return
    const l = context.listener
    // Firefox has no settable listener parameters, only the older two calls; the others have both.
    if (l.positionX) {
      l.positionX.value = ears.x
      l.positionY.value = ears.y
      l.positionZ.value = ears.z
      l.forwardX.value = ears.fx
      l.forwardY.value = ears.fy
      l.forwardZ.value = ears.fz
      l.upX.value = ears.ux
      l.upY.value = ears.uy
      l.upZ.value = ears.uz
    } else {
      l.setPosition(ears.x, ears.y, ears.z)
      l.setOrientation(ears.fx, ears.fy, ears.fz, ears.ux, ears.uy, ears.uz)
    }

    // One-off sounds: followed through their distance and whatever comes between, and dropped when they have ended.
    for (const voice of [...this.voices]) {
      if (voice.done) {
        this.release(voice)
        continue
      }
      if (voice.source.loop) continue
      voice.age += dt
      if (!voice.place || !voice.def.reach) continue
      const through = muffle(voice.blocked)
      voice.heard = loudness(Math.hypot(voice.place.x - ears.x, voice.place.y - ears.y, voice.place.z - ears.z), voice.def.reach[0], voice.def.reach[1])
      voice.gain.gain.setTargetAtTime(voice.base * voice.heard * through.gain, context.currentTime, 0.03)
      voice.filter.frequency.setTargetAtTime(through.cutoff, context.currentTime, 0.03)
    }
    // A few lines of hearing are looked along each frame, in turn: whether a wall has come between.
    const placed = [...this.loops.filter((loop) => loop.place !== null), ...this.voices.filter((v) => !v.source.loop && v.place !== null)]
    for (let k = 0; k < Math.min(LOOKED_AT, placed.length); k++) {
      const thing = placed[this.look++ % placed.length]
      const place = thing.place!
      const is = this.blocked(ears, place)
      // Looked at once in several frames: eased as if the time between had all just passed.
      thing.blocked = easeBlocked(thing.blocked, is, dt * Math.max(1, placed.length / LOOKED_AT))
    }
    for (const loop of this.loops) loop.apply(context, ears, dt)
  }
}
