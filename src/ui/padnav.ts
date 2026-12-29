/** A gamepad's buttons as the standard layout numbers them. */
const PAD = { a: 0, b: 1, start: 9, up: 12, down: 13, left: 14, right: 15 }

export interface PadNavActions {
  /** The pad's Start button: pause, or carry on. */
  start: () => void
  /** The pad's B button: back out of whatever is open. */
  back: () => void
}

/**
 * Lets a gamepad work the screens: the d-pad or left stick moves between the controls of whatever
 * screen is open, left and right change the one in focus, A presses it, B backs out, Start pauses.
 * It drives the page's own focus, so the keyboard and the pad always agree on where they are.
 */
export class PadNav {
  private held = new Set<string>()
  private repeat = 0

  constructor(private readonly actions: PadNavActions) {}

  /** Call once a frame with the screen that is open, or null when the player is driving. */
  update(dt: number, screen: HTMLElement | null): void {
    const pad = navigator.getGamepads?.().find((p) => p !== null && p.connected) ?? null
    if (!pad) return
    const down = new Set<string>()
    const pressed = (index: number): boolean => pad.buttons[index]?.pressed ?? false
    const y = pad.axes[1] ?? 0
    const x = pad.axes[0] ?? 0
    if (pressed(PAD.up) || y < -0.6) down.add('up')
    if (pressed(PAD.down) || y > 0.6) down.add('down')
    if (pressed(PAD.left) || x < -0.6) down.add('left')
    if (pressed(PAD.right) || x > 0.6) down.add('right')
    if (pressed(PAD.a)) down.add('a')
    if (pressed(PAD.b)) down.add('b')
    if (pressed(PAD.start)) down.add('start')

    // A direction held down repeats after a pause, like a held key; everything else fires once a press.
    const moving = ['up', 'down', 'left', 'right'].find((d) => down.has(d))
    const fresh = [...down].filter((name) => !this.held.has(name))
    this.repeat = moving && this.held.has(moving) ? this.repeat + dt : 0
    if (moving && this.repeat > 0.42) {
      this.repeat = 0.3
      fresh.push(moving)
    }
    this.held = down

    for (const name of fresh) {
      if (name === 'start') this.actions.start()
      else if (!screen) continue
      else if (name === 'b') this.actions.back()
      else if (name === 'a') (document.activeElement as HTMLElement | null)?.click()
      else if (name === 'up' || name === 'down') this.step(screen, name === 'down' ? 1 : -1)
      else this.nudge(name === 'right' ? 1 : -1)
    }
  }

  private step(screen: HTMLElement, by: number): void {
    const stops = [...screen.querySelectorAll<HTMLElement>('button, input, select, [tabindex]')].filter((el) => !el.hasAttribute('disabled') && el.tabIndex >= 0 && el.offsetParent !== null)
    if (stops.length === 0) return
    const at = stops.indexOf(document.activeElement as HTMLElement)
    const next = at < 0 ? (by > 0 ? 0 : stops.length - 1) : (at + by + stops.length) % stops.length
    stops[next].focus()
    stops[next].scrollIntoView({ block: 'nearest' })
  }

  /** Left and right are handed to the control in focus as the arrow keys it already understands. */
  private nudge(by: number): void {
    const target = document.activeElement as HTMLElement | null
    if (!target || target === document.body) return
    if (target instanceof HTMLInputElement && target.type === 'radio') {
      // One of a set of choices: move to its neighbour and choose it.
      const set = [...document.querySelectorAll<HTMLInputElement>(`input[type="radio"][name="${target.name}"]`)]
      const next = set[(set.indexOf(target) + by + set.length) % set.length]
      next.focus()
      next.click()
      return
    }
    if (target instanceof HTMLInputElement && target.type === 'range') {
      if (by > 0) target.stepUp()
      else target.stepDown()
      target.dispatchEvent(new Event('input', { bubbles: true }))
      target.dispatchEvent(new Event('change', { bubbles: true }))
      return
    }
    const key = by > 0 ? 'ArrowRight' : 'ArrowLeft'
    target.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true }))
    target.dispatchEvent(new KeyboardEvent('keyup', { key, code: key, bubbles: true }))
  }
}
