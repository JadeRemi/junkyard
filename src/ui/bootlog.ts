const KEY = 'junkyard.bootlog'

interface Entry {
  stage: string
  /** Seconds from the page opening to this stage starting. */
  at: number
  /** The longest the page went without answering during it, seconds. */
  stall: number
  /** Script memory when it started, megabytes; 0 where the browser does not say. */
  heap: number
}

interface Attempt {
  facts: Record<string, string | number>
  entries: Entry[]
  finished: boolean
}

function heap(): number {
  const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
  return memory ? Math.round(memory.usedJSHeapSize / 1e6) : 0
}

function written(attempt: Attempt): string {
  const lines = Object.entries(attempt.facts).map(([key, value]) => `${key}: ${value}`)
  lines.push('seconds  stall  memory  stage')
  for (const e of attempt.entries) lines.push(`${e.at.toFixed(1).padStart(7)}  ${e.stall.toFixed(1).padStart(5)}  ${String(e.heap).padStart(6)}  ${e.stage}`)
  lines.push(attempt.finished ? 'finished' : 'DID NOT FINISH — the last line is where it stopped')
  return lines.join('\n')
}

/**
 * What loading did, kept in the browser as it happens: each stage, when it began, and the longest the page
 * stood still in it. Written at once, so that if the page freezes and is closed the next visit can still
 * say where. Opened with `?bootlog` the page shows the last attempt and this one, to be copied out.
 */
export class BootLog {
  private readonly attempt: Attempt = { facts: {}, entries: [], finished: false }
  private readonly before: string | null
  private beat = performance.now()
  private saved = 0
  private timer = 0
  private shown: HTMLPreElement | null = null

  constructor(show: boolean) {
    this.before = this.read()
    const nav = navigator as unknown as { deviceMemory?: number; hardwareConcurrency?: number; userAgent: string }
    this.attempt.facts = {
      when: new Date().toISOString(),
      browser: nav.userAgent,
      cores: nav.hardwareConcurrency ?? 0,
      'memory GB (as the browser tells it, 8 at most)': nav.deviceMemory ?? 0,
      screen: `${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio}`,
    }
    // A clock that should tick twenty times a second: how late a tick comes is how long the page stood still.
    this.timer = window.setInterval(() => {
      const now = performance.now()
      const late = (now - this.beat - 50) / 1000
      this.beat = now
      const current = this.attempt.entries[this.attempt.entries.length - 1]
      if (!current || late <= current.stall) return
      current.stall = late
      if (late > 0.3) this.save()
    }, 50)
    if (show) this.show()
  }

  fact(key: string, value: string | number): void {
    this.attempt.facts[key] = value
    this.save()
  }

  /** A stage has begun. What follows a dash in its name is detail that changes as it goes, and is not kept. */
  note(stage: string): void {
    const name = stage.split(' — ')[0]
    const current = this.attempt.entries[this.attempt.entries.length - 1]
    if (current && current.stage === name) {
      if (performance.now() - this.saved > 1000) this.save()
      return
    }
    this.attempt.entries.push({ stage: name, at: performance.now() / 1000, stall: 0, heap: heap() })
    this.save()
  }

  finish(): void {
    this.attempt.finished = true
    this.attempt.entries.push({ stage: 'Ready', at: performance.now() / 1000, stall: 0, heap: heap() })
    window.clearInterval(this.timer)
    this.save()
  }

  private read(): string | null {
    try {
      const raw = localStorage.getItem(KEY)
      return raw ? written(JSON.parse(raw) as Attempt) : null
    } catch {
      return null
    }
  }

  private save(): void {
    this.saved = performance.now()
    try {
      localStorage.setItem(KEY, JSON.stringify(this.attempt))
    } catch {
      // Storage full or refused: the log is lost, the game is not.
    }
    if (this.shown) this.shown.textContent = this.text()
  }

  private text(): string {
    return `THE VISIT BEFORE THIS ONE\n${this.before ?? 'nothing kept'}\n\nTHIS VISIT\n${written(this.attempt)}`
  }

  private show(): void {
    const box = document.createElement('div')
    box.className = 'bootlog'
    const copy = document.createElement('button')
    copy.type = 'button'
    copy.textContent = 'Copy'
    const close = document.createElement('button')
    close.type = 'button'
    close.textContent = 'Close'
    const text = document.createElement('pre')
    text.textContent = this.text()
    copy.addEventListener('click', () => {
      void navigator.clipboard.writeText(this.text()).then(
        () => (copy.textContent = 'Copied'),
        () => (copy.textContent = 'Select the text and copy it'),
      )
    })
    close.addEventListener('click', () => {
      box.remove()
      this.shown = null
    })
    box.append(copy, close, text)
    document.body.append(box)
    this.shown = text
  }
}
