/**
 * Sounds made here, for every sound that has no recording yet.
 *
 * Not tones and beeps. Each is put together from what makes the real sound: air and grit are noise
 * shaped by the resonances of what it passes through; an engine is the pulse of each cylinder firing
 * in its order, through an exhaust; a thing struck rings at the handful of frequencies its shape
 * allows, each dying at its own rate; a shot is a crack, the body of the report and the air
 * answering afterwards. A file's name says which recipe; its number makes each take of one sound a
 * little different. Loops are made to join end to start with no step.
 *
 * A recording put in `public/sounds/` and named in `RECORDED` replaces what is made here.
 */

type Samples = Float32Array

function random(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A resonant filter of the usual two-pole kind (the "cookbook" forms), run a sample at a time. */
class Filter {
  private b0 = 1
  private b1 = 0
  private b2 = 0
  private a1 = 0
  private a2 = 0
  private x1 = 0
  private x2 = 0
  private y1 = 0
  private y2 = 0

  constructor(
    private readonly kind: 'low' | 'high' | 'band',
    private readonly rate: number,
    hertz: number,
    q = 0.707,
  ) {
    this.tune(hertz, q)
  }

  tune(hertz: number, q = 0.707): void {
    const w = (2 * Math.PI * Math.min(this.rate * 0.45, Math.max(10, hertz))) / this.rate
    const alpha = Math.sin(w) / (2 * q)
    const cos = Math.cos(w)
    const a0 = 1 + alpha
    if (this.kind === 'low') {
      this.b0 = (1 - cos) / 2 / a0
      this.b1 = (1 - cos) / a0
      this.b2 = this.b0
    } else if (this.kind === 'high') {
      this.b0 = (1 + cos) / 2 / a0
      this.b1 = -(1 + cos) / a0
      this.b2 = this.b0
    } else {
      this.b0 = alpha / a0
      this.b1 = 0
      this.b2 = -alpha / a0
    }
    this.a1 = (-2 * cos) / a0
    this.a2 = (1 - alpha) / a0
  }

  run(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2
    this.x2 = this.x1
    this.x1 = x
    this.y2 = this.y1
    this.y1 = y
    return y
  }
}

/** Noise with as much in every octave as in the next (Kellet's filter of white noise): the colour of wind, tyres and rain. */
function pink(rnd: () => number): () => number {
  let b0 = 0
  let b1 = 0
  let b2 = 0
  return () => {
    const white = rnd() * 2 - 1
    b0 = 0.99765 * b0 + white * 0.099046
    b1 = 0.963 * b1 + white * 0.2965164
    b2 = 0.57 * b2 + white * 1.0526913
    return (b0 + b1 + b2 + white * 0.1848) * 0.25
  }
}

/** Scales to a peak, so no sound is made louder or quieter than another by accident. */
function level(out: Samples, peak = 0.85): Samples {
  let most = 1e-9
  for (let i = 0; i < out.length; i++) most = Math.max(most, Math.abs(out[i]))
  const k = peak / most
  for (let i = 0; i < out.length; i++) out[i] *= k
  return out
}

/** Makes a stretch join its own start: its last part is faded out over its first part fading in. */
function looped(long: Samples, length: number): Samples {
  const out = long.slice(0, length)
  const over = long.length - length
  for (let i = 0; i < over; i++) {
    const t = i / over
    out[i] = out[i] * t + long[length + i] * (1 - t)
  }
  return out
}

/** Something struck: it rings at each of its own frequencies, each dying at its own rate. `hits` are when, and how hard. */
function struck(rate: number, seconds: number, partials: Array<[number, number, number]>, hits: Array<[number, number]> = [[0, 1]]): Samples {
  const out = new Float32Array(Math.ceil(seconds * rate))
  for (const [when, hard] of hits) {
    const from = Math.floor(when * rate)
    for (const [hertz, gain, dies] of partials) {
      const step = (2 * Math.PI * hertz) / rate
      const fade = Math.exp(-1 / (dies * rate))
      let amp = gain * hard
      for (let i = from; i < out.length && amp > 1e-4; i++) {
        out[i] += Math.sin((i - from) * step) * amp
        amp *= fade
      }
    }
  }
  return out
}

/** Noise through a filter, under an envelope given as a function of time. */
function shaped(rate: number, seconds: number, rnd: () => number, filters: Filter[], envelope: (t: number) => number, source?: () => number): Samples {
  const out = new Float32Array(Math.ceil(seconds * rate))
  const from = source ?? ((): number => rnd() * 2 - 1)
  for (let i = 0; i < out.length; i++) {
    let x = from()
    for (const f of filters) x = f.run(x)
    out[i] = x * envelope(i / rate)
  }
  return out
}

function mixed(...parts: Array<[Samples, number]>): Samples {
  const out = new Float32Array(Math.max(...parts.map(([p]) => p.length)))
  for (const [part, gain] of parts) for (let i = 0; i < part.length; i++) out[i] += part[i] * gain
  return out
}

const decay = (seconds: number) => (t: number): number => Math.exp(-t / seconds)

/**
 * An engine running at a steady speed, as a loop of a whole number of its cycles. A four-stroke
 * fires each cylinder once every two turns; eight of them unevenly loud make the note, with every
 * multiple of the cycle's own frequency present and the firing frequency and its neighbours
 * strongest. Under it, the rush of the exhaust, louder at each firing; over it, at speed, the gear.
 */
function engine(rate: number, rpm: number, rnd: () => number, intake = false): Samples {
  const cycle = rpm / 120
  const cycles = Math.max(4, Math.round(1.4 * cycle))
  const length = Math.round((cycles / cycle) * rate)
  // Made a little longer than the loop: what the firing does repeats exactly, the rush of gas does not, and the extra is
  // what the end is faded over so that the rush has no seam either.
  const out = new Float32Array(length + Math.floor(rate * 0.05))
  const cylinders = 8
  const strength = Array.from({ length: cylinders }, () => 0.75 + rnd() * 0.5)
  const hiss = pink(rnd)
  const tone = new Filter('low', rate, intake ? 1800 + rpm * 0.5 : 700 + rpm * 0.45, 0.9)
  const body = new Filter('band', rate, intake ? 420 : 150 + rpm * 0.02, 1.4)
  // The pressure pulse of one firing: a sharp rise and a ringing fall, as long as a fraction of the gap to the next.
  const gap = rate / (cycle * cylinders)
  const pulse = (since: number): number => (since < 0 ? 0 : Math.exp(-since / (gap * 0.55)) * Math.sin((since / gap) * Math.PI * (intake ? 3.2 : 2.1)))
  for (let i = 0; i < out.length; i++) {
    const at = ((i / rate) * cycle * cylinders) % (cylinders * cycles)
    let fired = 0
    // The firing now and the one before it still ringing.
    for (let back = 0; back < 3; back++) {
      const index = Math.floor(at) - back
      const which = ((index % cylinders) + cylinders) % cylinders
      fired += pulse((at - index) * gap) * strength[which]
    }
    const rush = tone.run(hiss()) * (0.35 + Math.abs(fired) * (intake ? 1.6 : 0.9))
    out[i] = body.run(fired) * (intake ? 0.5 : 1.2) + fired * 0.35 + rush * (intake ? 1.4 : 0.55)
  }
  return level(looped(out, length), intake ? 0.7 : 0.85)
}

/** A steady rush — tyres, wind, a jet, rain — as a loop: noise through its resonances, breathing slowly. */
function rush(rate: number, seconds: number, rnd: () => number, bands: Array<[number, number, number]>, breathes: number, low = 0, high = 0): Samples {
  const length = Math.round(seconds * rate)
  const long = new Float32Array(length + Math.floor(rate * 0.6))
  const source = pink(rnd)
  const filters = bands.map(([hertz, q]) => new Filter('band', rate, hertz, q))
  const floor = low > 0 ? new Filter('high', rate, low) : null
  const ceiling = high > 0 ? new Filter('low', rate, high) : null
  // Two slow wanderings of different length, so the breathing does not repeat with the loop's own period showing.
  const a = 0.13 + rnd() * 0.1
  const b = 0.31 + rnd() * 0.17
  const pa = rnd() * 6.28
  const pb = rnd() * 6.28
  for (let i = 0; i < long.length; i++) {
    const t = i / rate
    let x = source()
    if (floor) x = floor.run(x)
    if (ceiling) x = ceiling.run(x)
    let y = 0
    bands.forEach(([, , gain], k) => (y += filters[k].run(x) * gain))
    long[i] = (y + x * 0.15) * (1 + breathes * (Math.sin(t * a * 6.28 + pa) * 0.6 + Math.sin(t * b * 6.28 + pb) * 0.4))
  }
  return level(looped(long, length), 0.8)
}

/** Small sharp things at random moments — stones under a tyre, drops, sparks of grit — added to a stretch. */
function sprinkle(out: Samples, rate: number, rnd: () => number, perSecond: number, hertz: [number, number], gain: number, dies = 0.004): void {
  const count = Math.round((out.length / rate) * perSecond)
  for (let n = 0; n < count; n++) {
    const from = Math.floor(rnd() * (out.length - rate * 0.05))
    const step = (2 * Math.PI * (hertz[0] + rnd() * (hertz[1] - hertz[0]))) / rate
    const fade = Math.exp(-1 / (dies * (0.5 + rnd()) * rate))
    let amp = gain * (0.3 + rnd() * 0.7)
    for (let i = 0; amp > 1e-3 && from + i < out.length; i++) {
      out[from + i] += Math.sin(i * step) * amp
      amp *= fade
    }
  }
}

/** Scraps of noise at random moments, each a millisecond or two and none with a pitch: grit and small stones thrown about. */
function grit(out: Samples, rate: number, rnd: () => number, perSecond: number, gain: number): void {
  const count = Math.round((out.length / rate) * perSecond)
  for (let n = 0; n < count; n++) {
    const from = Math.floor(rnd() * (out.length - rate * 0.02))
    const long = Math.floor(rate * (0.0006 + rnd() * 0.002))
    // How dull each is differs: a low-pass of its own, so no two sound alike and none rings.
    const dull = 0.25 + rnd() * 0.6
    const loud = gain * (0.25 + rnd() * 0.75)
    let held = 0
    for (let i = 0; i < long; i++) {
      held += (rnd() * 2 - 1 - held) * dull
      const shape = Math.sin((Math.PI * i) / long)
      out[from + i] += held * shape * shape * loud
    }
  }
}

/** A gun's report: the crack, the body of it, the thump in the chest, and the air answering for a moment after. */
function report(rate: number, rnd: () => number, size: number): Samples {
  const crack = shaped(rate, 0.5, rnd, [new Filter('high', rate, 1800 / size)], (t) => Math.exp(-t / 0.012) * (t < 0.0006 ? t / 0.0006 : 1))
  const body = shaped(rate, 0.5, rnd, [new Filter('band', rate, 420 / size, 0.8), new Filter('low', rate, 2400 / size)], decay(0.05 * size))
  const thump = struck(rate, 0.5, [[68 / size, 1, 0.045 * size], [118 / size, 0.5, 0.03 * size]])
  const air = shaped(rate, 0.9 * size, rnd, [new Filter('low', rate, 1500 / size), new Filter('high', rate, 120)], (t) => Math.exp(-t / (0.22 * size)) * Math.min(1, t / 0.03))
  return level(mixed([crack, 0.9], [body, 1.3], [thump, 1.1], [air, 0.35]))
}

/** Metal hit hard: it rings at frequencies that are not multiples of each other, with the crunch of the blow in front. */
function clang(rate: number, rnd: () => number, base: number, seconds: number, ring: number): Samples {
  const partials: Array<[number, number, number]> = []
  for (let k = 0; k < 9; k++) partials.push([base * (1 + k * (1.3 + rnd() * 0.9)), 1 / (1 + k * 0.6), ring * (0.4 + rnd() * 0.8) / (1 + k * 0.35)])
  const crunch = shaped(rate, seconds, rnd, [new Filter('band', rate, base * 2.2, 0.6), new Filter('low', rate, 5200)], decay(0.035))
  const thud = struck(rate, seconds, [[base * 0.22 + 38, 1, 0.07]])
  return level(mixed([struck(rate, seconds, partials), 0.5], [crunch, 1.2], [thud, 0.9]))
}

/**
 * The samples of one sound, by the name of its file, at a sample rate; null for a name there is no
 * recipe for. The same name gives the same sound every time.
 */
export function synthesize(file: string, rate: number): Samples | null {
  const name = file.replace(/^.*\//, '').replace(/\.[a-z0-9]+$/, '')
  const take = Number(/-(\d+)$/.exec(name)?.[1] ?? 1)
  const kind = name.replace(/-\d+$/, '')
  let seed = 7
  for (let i = 0; i < name.length; i++) seed = (seed * 31 + name.charCodeAt(i)) >>> 0
  const rnd = random(seed)
  switch (kind) {
    case 'engine':
      return engine(rate, take, rnd)
    case 'intake':
      return engine(rate, take, rnd, true)
    case 'tyres-asphalt':
      return rush(rate, 3, rnd, [[620, 0.8, 1], [1350, 1.1, 0.7], [2600, 1.4, 0.3]], 0.12, 120, 5200)
    case 'tyres-gravel': {
      const out = rush(rate, 3, rnd, [[380, 0.7, 1], [900, 0.9, 0.7]], 0.18, 90, 3600)
      // Stones under the tread: each a scrap of noise a millisecond or two long, with no note of its own. (They were
      // short pure tones at random pitches, and at speed the tyres played them like a row of hollow bones.)
      grit(out, rate, rnd, 110, 0.2)
      return level(out, 0.8)
    }
    case 'tyres-wet':
      return rush(rate, 3, rnd, [[900, 0.7, 0.6], [3400, 0.8, 1], [6200, 1, 0.6]], 0.1, 300, 0)
    case 'skid': {
      // Rubber sliding sings: a few narrow resonances, each wandering, rough with the stick and slip of the tread.
      const length = Math.round(2.2 * rate)
      const long = new Float32Array(length + Math.floor(rate * 0.3))
      const voices = [880, 1240, 1710].map((hertz) => ({ hertz: hertz * (0.92 + rnd() * 0.16 + take * 0.03), filter: new Filter('band', rate, hertz, 14), drift: rnd() * 6.28 }))
      const rough = new Filter('low', rate, 90)
      for (let i = 0; i < long.length; i++) {
        const t = i / rate
        const grit = rnd() * 2 - 1
        let y = 0
        for (const v of voices) {
          if (i % 64 === 0) v.filter.tune(v.hertz * (1 + 0.035 * Math.sin(t * 5.3 + v.drift) + 0.02 * Math.sin(t * 13.1 + v.drift * 2)), 14)
          y += v.filter.run(grit)
        }
        long[i] = y * (0.7 + 0.3 * Math.abs(rough.run(rnd() * 2 - 1)) * 18) + grit * 0.03
      }
      return level(looped(long, length), 0.8)
    }
    case 'wind-rush':
      return rush(rate, 4, rnd, [[240, 0.6, 1], [700, 0.7, 0.6], [1900, 0.8, 0.25]], 0.3, 60, 3200)
    case 'jet':
      return rush(rate, 3, rnd, [[180, 0.6, 1], [900, 0.6, 0.9], [3200, 1.6, 0.8], [5400, 2.2, 0.5]], 0.06, 50, 0)
    case 'scrape': {
      const out = rush(rate, 2.4, rnd, [[1150, 3, 1], [2300, 4, 0.7], [3900, 5, 0.4]], 0.35, 500, 7000)
      sprinkle(out, rate, rnd, 90, [2500, 7000], 0.35, 0.002)
      return level(out, 0.8)
    }
    case 'leap':
      return level(mixed([struck(rate, 0.6, [[86 - take * 6, 1, 0.09], [43, 0.7, 0.14]]), 1], [shaped(rate, 0.6, rnd, [new Filter('high', rate, 2600)], (t) => Math.exp(-t / 0.1) * Math.min(1, t / 0.008)), 0.5], [shaped(rate, 0.6, rnd, [new Filter('band', rate, 300, 1)], decay(0.05)), 0.8]))
    case 'rocket-launch': {
      // A rocket leaving its rail: the bang of the motor lighting, then its roar going away, thinning as it goes.
      const seconds = 1.5
      const roar = shaped(rate, seconds, rnd, [new Filter('band', rate, 520 + take * 60, 0.5), new Filter('low', rate, 4200)], (t) => Math.min(1, t / 0.02) * Math.exp(-t / 0.5))
      const hiss = shaped(rate, seconds, rnd, [new Filter('high', rate, 2600)], (t) => Math.min(1, t / 0.05) * Math.exp(-t / 0.32))
      const kick = struck(rate, seconds, [[74 + take * 6, 1, 0.09], [130, 0.5, 0.05]])
      return level(mixed([roar, 1.2], [hiss, 0.6], [kick, 0.9]))
    }
    case 'grenade-throw':
      // A grenade thrown from a tube: a hollow thump and the snap of the spring behind it.
      return level(mixed([struck(rate, 0.35, [[150 + take * 14, 1, 0.045], [310, 0.4, 0.02]]), 1], [shaped(rate, 0.35, rnd, [new Filter('band', rate, 1300, 0.7)], decay(0.012)), 0.6]))
    case 'river': {
      // Water going by: its low run, the wash of it over stones, and the small sounds of its surface — none with a pitch.
      const out = rush(rate, 4, rnd, [[260, 0.6, 1], [820, 0.8, 0.8], [2300, 0.9, 0.45]], 0.16, 70, 6000)
      grit(out, rate, rnd, 80, 0.12)
      return level(out, 0.8)
    }
    case 'wade': {
      // A car pushing through water: the wash thrown off its nose and what falls back.
      const out = rush(rate, 3, rnd, [[700, 0.7, 1], [2100, 0.8, 0.9], [4600, 1, 0.5]], 0.22, 200, 0)
      grit(out, rate, rnd, 160, 0.22)
      return level(out, 0.8)
    }
    case 'fence':
      // Wire mesh run down: its whole length rattling against its posts, a post going, the wire singing out after.
      return level(mixed([shaped(rate, 0.9, rnd, [new Filter('band', rate, 3100 + take * 300, 1.4), new Filter('high', rate, 900)], (t) => Math.min(1, t / 0.004) * Math.exp(-t / 0.16) * (0.6 + 0.4 * Math.sin(t * 190))), 1], [struck(rate, 0.9, [[210 + take * 20, 0.6, 0.05]]), 0.6], [shaped(rate, 0.9, rnd, [new Filter('low', rate, 500)], decay(0.05)), 0.7]))
    case 'landing':
      // Tyres and springs taking the car's weight: a low thump and the slap of rubber, and nothing in it that rings.
      return level(mixed([struck(rate, 0.7, [[58 + take * 5, 1, 0.1], [97, 0.5, 0.06]]), 1.2], [shaped(rate, 0.7, rnd, [new Filter('low', rate, 420)], decay(0.07)), 1], [shaped(rate, 0.7, rnd, [new Filter('band', rate, 900 + take * 120, 0.8), new Filter('low', rate, 2400)], (t) => Math.exp(-t / 0.035) * Math.min(1, t / 0.004)), 0.45]))
    case 'thump':
      // The car coming down hard on the ground, or its underside meeting it: a dead blow, earth and rubber, no metal.
      return level(mixed([struck(rate, 0.6, [[46 + take * 6, 1, 0.12], [82 + take * 5, 0.6, 0.07]]), 1.3], [shaped(rate, 0.6, rnd, [new Filter('low', rate, 300)], decay(0.09)), 1.1], [shaped(rate, 0.6, rnd, [new Filter('band', rate, 1500, 0.5), new Filter('low', rate, 3200)], (t) => Math.exp(-t / 0.05) * Math.min(1, t / 0.006)), 0.35]))
    case 'plant': {
      // Something that grew, broken through: stems snapping one after another in the first tenth of a second, the
      // rush of what it was made of being torn, and a soft blow under both.
      const out = mixed([shaped(rate, 0.6, rnd, [new Filter('band', rate, 1700 + take * 250, 0.5), new Filter('high', rate, 500)], (t) => Math.exp(-t / 0.09) * Math.min(1, t / 0.005)), 1], [shaped(rate, 0.6, rnd, [new Filter('low', rate, 260)], decay(0.06)), 0.9])
      grit(out, rate, rnd, 240, 0.5)
      for (let i = Math.floor(rate * 0.16); i < out.length; i++) out[i] *= Math.exp(-(i / rate - 0.16) / 0.07)
      return level(out, 0.8)
    }
    case 'blow':
      return clang(rate, rnd, 170 + take * 45, 1.1, 0.32)
    case 'shift':
      return level(mixed([struck(rate, 0.2, [[1900 + take * 200, 0.6, 0.008], [420, 1, 0.02]], [[0, 0.7], [0.055, 1]]), 1], [shaped(rate, 0.2, rnd, [new Filter('band', rate, 900, 1)], decay(0.012)), 0.4]))
    case 'shot':
      return report(rate, rnd, 1 + (take - 3) * 0.03)
    case 'drone-shot':
      return report(rate, rnd, 0.72 + take * 0.03)
    case 'casing':
      return level(struck(rate, 0.5, [[3400 + take * 300, 1, 0.03], [5900 + take * 210, 0.7, 0.022], [8200, 0.4, 0.014]], [[0, 1], [0.085 + take * 0.01, 0.55], [0.15 + take * 0.012, 0.3], [0.19 + take * 0.013, 0.16]]), 0.7)
    case 'ricochet': {
      // A round thrown off something hard, tumbling: its whine falls and flutters as it goes away.
      const out = new Float32Array(Math.ceil(0.7 * rate))
      let phase = 0
      for (let i = 0; i < out.length; i++) {
        const t = i / rate
        const hertz = (2600 + take * 500) * Math.exp(-t * 2.6) + 500
        phase += (2 * Math.PI * hertz * (1 + 0.06 * Math.sin(t * (38 + take * 9)))) / rate
        out[i] = Math.sin(phase) * Math.exp(-t / 0.22) * Math.min(1, t / 0.004) * (0.75 + 0.25 * Math.sin(t * 70))
      }
      return level(mixed([out, 1], [shaped(rate, 0.7, rnd, [new Filter('high', rate, 2000)], decay(0.006)), 0.9]))
    }
    case 'impact-concrete': {
      const out = mixed([shaped(rate, 0.5, rnd, [new Filter('band', rate, 1900 + take * 260, 0.7)], decay(0.016)), 1.3], [struck(rate, 0.5, [[150, 0.8, 0.03]]), 0.8])
      sprinkle(out, rate, rnd, 70, [1800, 6000], 0.14, 0.003)
      for (let i = 0; i < out.length; i++) out[i] *= Math.exp(-i / rate / 0.16)
      return level(out)
    }
    case 'impact-earth':
      return level(mixed([shaped(rate, 0.4, rnd, [new Filter('low', rate, 300 + take * 60)], decay(0.04)), 1.4], [shaped(rate, 0.4, rnd, [new Filter('band', rate, 2400, 0.6)], (t) => Math.exp(-t / 0.09) * Math.min(1, t / 0.02)), 0.25]))
    case 'overheat': {
      const out = shaped(rate, 1.3, rnd, [new Filter('high', rate, 3800)], (t) => Math.min(1, t / 0.12) * Math.exp(-t / 0.5))
      const ticks = struck(rate, 1.3, [[2900, 1, 0.006], [5100, 0.6, 0.004]], [[0.2, 1], [0.46, 0.8], [0.61, 0.6], [0.95, 0.5]])
      return level(mixed([out, 1], [ticks, 0.5]), 0.7)
    }
    case 'rotors-small':
    case 'rotors-heavy': {
      // Blades passing: a note at the rate they pass with every multiple of it, beating as the rotors drift apart, in the wash they make.
      const pass = kind === 'rotors-small' ? 186 : 92
      const cycles = Math.round(1.6 * pass)
      const length = Math.round((cycles / pass) * rate)
      const out = new Float32Array(length)
      const wash = rush(rate, length / rate, rnd, [[pass * 3.1, 0.7, 1], [pass * 9, 0.9, 0.5]], 0.1, 80, 5000)
      for (let i = 0; i < length; i++) {
        const t = i / rate
        let y = 0
        for (let h = 1; h <= 9; h++) y += (Math.sin(2 * Math.PI * pass * h * t + h) + 0.6 * Math.sin(2 * Math.PI * pass * h * t * (1 + 4 / cycles) + h * 2)) / h ** 1.15
        out[i] = y * 0.5 + wash[i] * 0.55
      }
      return level(out, 0.8)
    }
    case 'drone-crash': {
      // An explosion some way off: the blow, the long roll after it, and bits coming down.
      const boom = new Float32Array(Math.ceil(2.4 * rate))
      let phase = 0
      for (let i = 0; i < boom.length; i++) {
        const t = i / rate
        phase += (2 * Math.PI * (34 + 70 * Math.exp(-t * 9))) / rate
        boom[i] = Math.sin(phase) * Math.exp(-t / 0.32)
      }
      const roll = shaped(rate, 2.4, rnd, [new Filter('low', rate, 420 + take * 60), new Filter('high', rate, 35)], (t) => Math.exp(-t / 0.6) * Math.min(1, t / 0.004))
      const crack = shaped(rate, 2.4, rnd, [new Filter('high', rate, 1500)], decay(0.03))
      const out = mixed([boom, 1.1], [roll, 1.5], [crack, 0.6])
      sprinkle(out, rate, rnd, 14, [900, 4200], 0.08, 0.006)
      return level(out, 0.9)
    }
    case 'knock':
      return level(mixed([struck(rate, 0.35, [[260 + take * 70, 1, 0.035], [610 + take * 110, 0.6, 0.022], [1380 + take * 150, 0.3, 0.012]]), 1], [shaped(rate, 0.35, rnd, [new Filter('band', rate, 800, 0.8)], decay(0.01)), 0.5]))
    case 'shatter': {
      // A pane going: many small pieces, each ringing high and short, over half a second.
      const out = new Float32Array(Math.ceil(0.9 * rate))
      for (let n = 0; n < 34; n++) {
        const from = Math.floor(rnd() * rnd() * 0.55 * rate)
        const step = (2 * Math.PI * (2600 + rnd() * 7000)) / rate
        const fade = Math.exp(-1 / ((0.012 + rnd() * 0.03) * rate))
        let amp = 0.25 + rnd() * 0.75
        for (let i = 0; amp > 1e-4 && from + i < out.length; i++) {
          out[from + i] += Math.sin(i * step) * amp
          amp *= fade
        }
      }
      return level(mixed([out, 1], [shaped(rate, 0.9, rnd, [new Filter('high', rate, 3000)], decay(0.05)), 0.8]))
    }
    case 'thunder': {
      const out = shaped(rate, 5, rnd, [new Filter('low', rate, 150 + take * 30), new Filter('low', rate, 320)], (t) => Math.exp(-t / 1.6) * Math.min(1, t / 0.05) * (0.55 + 0.45 * Math.sin(t * (2.1 + take * 0.4) + take) ** 2))
      const first = shaped(rate, 5, rnd, [new Filter('band', rate, 900, 0.5)], (t) => (take === 1 ? Math.exp(-t / 0.09) : 0))
      return level(mixed([out, 1], [first, 0.35]), 0.9)
    }
    case 'find-taken':
      // A case being opened and emptied: two catches, and the lid.
      return level(mixed([struck(rate, 0.8, [[520, 1, 0.03], [1250, 0.5, 0.018], [2900, 0.3, 0.008]], [[0, 0.8], [0.11, 1], [0.42, 0.6]]), 1], [shaped(rate, 0.8, rnd, [new Filter('band', rate, 1400, 1.2)], (t) => (t > 0.16 && t < 0.42 ? Math.sin(((t - 0.16) / 0.26) * Math.PI) * 0.5 : 0)), 0.5]), 0.7)
    case 'waste':
      return rush(rate, 8, rnd, [[180, 0.6, 1], [520, 0.7, 0.35]], 0.5, 40, 1800)
    case 'wind':
      return rush(rate, 8, rnd, [[260, 0.7, 1], [640, 0.9, 0.6], [1500, 1.2, 0.2]], 0.6, 60, 2600)
    case 'city-empty': {
      // Wind between towers: a low moan in the streets, and now and then something loose, far off.
      const out = rush(rate, 8, rnd, [[92, 2.5, 1], [141, 3, 0.7], [410, 0.8, 0.3]], 0.45, 35, 1400)
      const far = struck(rate, 8, [[310, 0.05, 0.5], [477, 0.035, 0.35], [820, 0.02, 0.2]], [[1.7, 1], [5.3, 0.6]])
      for (let i = 0; i < out.length; i++) out[i] += far[i]
      return level(out, 0.8)
    }
    case 'rain': {
      const out = rush(rate, 6, rnd, [[2400, 0.5, 1], [5600, 0.6, 0.9], [9000, 0.8, 0.5]], 0.08, 500, 0)
      sprinkle(out, rate, rnd, 260, [1800, 6500], 0.08, 0.002)
      return level(out, 0.8)
    }
    case 'rain-under-cover': {
      const out = rush(rate, 6, rnd, [[700, 0.6, 1], [1500, 0.7, 0.5]], 0.08, 120, 2200)
      sprinkle(out, rate, rnd, 9, [1100, 2600], 0.3, 0.02)
      return level(out, 0.75)
    }
    case 'night': {
      // Still air, and insects: short trains of high clicks, each insect at its own pitch, starting and stopping.
      const out = rush(rate, 8, rnd, [[150, 0.6, 1]], 0.3, 40, 700)
      for (let insect = 0; insect < 5; insect++) {
        const hertz = 3900 + rnd() * 1700
        const every = 0.045 + rnd() * 0.03
        const from = rnd() * 5
        const until = from + 1.2 + rnd() * 2
        for (let t = from; t < until; t += every) {
          const start = Math.floor(t * rate)
          for (let i = 0; i < rate * 0.012 && start + i < out.length; i++) out[start + i] += Math.sin((2 * Math.PI * hertz * i) / rate) * Math.sin((i / (rate * 0.012)) * Math.PI) * 0.035
        }
      }
      return level(out, 0.7)
    }
    default:
      return null
  }
}
