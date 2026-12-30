const KEY = 'junkyard.flight'
const AT = 'junkyard.flight.at'

interface Flight {
  opened: string
  /** The page was left in the ordinary way: closed, reloaded, navigated from. */
  closed: boolean
  facts: Record<string, string | number>
  /** What was last known, once a second: seconds into the visit, and the numbers of the moment. */
  beat: Record<string, string | number>
  /** Things worth keeping, the oldest dropped first. */
  notes: string[]
}

function load(): { flight: Flight; at: string } | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    return { flight: JSON.parse(raw) as Flight, at: localStorage.getItem(AT) ?? '' }
  } catch {
    return null
  }
}

/**
 * A record of the visit kept in the browser as it goes, so that a visit that ends badly — the page frozen, the
 * tab killed, the browser gone — can still say what it was doing. Once a second it writes the numbers of the
 * moment; at each part of every frame it writes which part that is; errors are written as they happen. A visit
 * that is closed in the ordinary way says so as it goes. The next visit reads what the last one left: if that
 * one never said goodbye, it did not end well, and what it wrote is the account of it.
 */
export class Recorder {
  /** What the visit before this one left, if it ended without closing; null if it closed properly or there was none. */
  readonly wreck: string | null
  private readonly flight: Flight = { opened: new Date().toISOString(), closed: false, facts: {}, beat: {}, notes: [] }
  private phaseNow = ''
  private frames = 0

  constructor() {
    const before = load()
    this.wreck = before && !before.flight.closed ? Recorder.account(before.flight, before.at) : null
    this.save()
    window.addEventListener('pagehide', () => {
      this.flight.closed = true
      this.save()
    })
    // Shown again from the back-forward cache, the visit is under way once more.
    window.addEventListener('pageshow', (event) => {
      if (!event.persisted) return
      this.flight.closed = false
      this.save()
    })
    window.addEventListener('error', (event) => this.note(`error: ${event.message} (${String(event.filename).split('/').pop()}:${event.lineno})`))
    window.addEventListener('unhandledrejection', (event) => this.note(`rejected: ${event.reason instanceof Error ? event.reason.message : String(event.reason)}`))
  }

  private static account(flight: Flight, at: string): string {
    const [phase, frame, when] = at.split('|')
    const lines = [`opened: ${flight.opened}`, ...Object.entries(flight.facts).map(([k, v]) => `${k}: ${v}`)]
    lines.push(`stopped in: ${phase || 'not known'}${frame ? ` (frame ${frame}${when ? `, ${new Date(Number(when)).toISOString()}` : ''})` : ''}`)
    lines.push('last known, up to a second before:', ...Object.entries(flight.beat).map(([k, v]) => `  ${k}: ${v}`))
    lines.push(flight.notes.length > 0 ? 'noted:' : 'nothing was noted', ...flight.notes.map((n) => `  ${n}`))
    return lines.join('\n')
  }

  private save(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.flight))
    } catch {
      // No room, or not allowed: the record is lost, nothing else.
    }
  }

  fact(key: string, value: string | number): void {
    this.flight.facts[key] = value
    this.save()
  }

  note(text: string): void {
    this.flight.notes.push(`${(performance.now() / 1000).toFixed(1)} s  ${text.replace(/\s+/g, ' ').slice(0, 400)}`)
    if (this.flight.notes.length > 40) this.flight.notes.shift()
    this.save()
  }

  /** The numbers of the moment; called about once a second. */
  beat(numbers: Record<string, string | number>): void {
    this.flight.beat = { seconds: Math.round(performance.now() / 1000), ...numbers }
    this.save()
  }

  /** Which part of the frame is beginning. Written at once: if the page never comes back from it, this is the last thing it said. */
  phase(name: string): void {
    if (name === 'physics') this.frames++
    if (name === this.phaseNow && name !== 'physics') return
    this.phaseNow = name
    try {
      localStorage.setItem(AT, `${name}|${this.frames}|${Date.now()}`)
    } catch {
      // As above.
    }
  }

  /** Puts an account on the screen, to be read and copied out. */
  static show(title: string, text: string): void {
    const box = document.createElement('div')
    box.className = 'bootlog'
    const copy = document.createElement('button')
    copy.type = 'button'
    copy.textContent = 'Copy'
    const close = document.createElement('button')
    close.type = 'button'
    close.textContent = 'Close'
    const body = document.createElement('pre')
    body.textContent = `${title}\n\n${text}`
    copy.addEventListener('click', () => {
      void navigator.clipboard.writeText(body.textContent ?? '').then(
        () => (copy.textContent = 'Copied'),
        () => (copy.textContent = 'Select the text and copy it'),
      )
    })
    close.addEventListener('click', () => box.remove())
    box.append(copy, close, body)
    document.body.append(box)
  }
}
