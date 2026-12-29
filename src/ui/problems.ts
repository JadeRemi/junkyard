/**
 * Anything that goes wrong while the game runs, put on the screen where the player can read it and
 * pass it on: script errors, rejected promises, and whatever the renderer reports about a shader,
 * a texture or the graphics device. Nothing shows while nothing is wrong.
 */
export class Problems {
  private readonly root = document.createElement('div')
  private readonly list = document.createElement('ol')
  private readonly seen = new Map<string, number>()

  constructor(host: HTMLElement) {
    this.root.className = 'problems'
    this.root.hidden = true
    const head = document.createElement('div')
    head.className = 'problems-head'
    head.textContent = 'Something went wrong — this text helps to fix it'
    this.root.append(head, this.list)
    host.append(this.root)
  }

  get count(): number {
    return this.seen.size
  }

  report(text: string): void {
    const line = text.replace(/\s+/g, ' ').trim().slice(0, 300)
    if (line === '') return
    const times = this.seen.get(line)
    if (times !== undefined) {
      this.seen.set(line, times + 1)
      return
    }
    if (this.seen.size >= 8) return
    this.seen.set(line, 1)
    const item = document.createElement('li')
    item.textContent = line
    this.list.append(item)
    this.root.hidden = false
  }

  /** Listens to the page and the console from now on. */
  watch(): void {
    window.addEventListener('error', (event) => this.report(`${event.message} (${String(event.filename).split('/').pop() ?? ''}:${event.lineno})`))
    window.addEventListener('unhandledrejection', (event) => this.report(`unhandled: ${String((event.reason as { message?: string } | null)?.message ?? event.reason)}`))
    for (const level of ['error', 'warn'] as const) {
      const original = console[level].bind(console)
      console[level] = (...parts: unknown[]) => {
        original(...parts)
        this.report(parts.map((part) => (part instanceof Error ? part.message : typeof part === 'string' ? part : JSON.stringify(part) ?? String(part))).join(' '))
      }
    }
  }
}
