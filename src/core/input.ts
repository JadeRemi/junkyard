import { Bindings, DEFAULT_KEYS, type Action } from './bindings'

/** What the player is asking for this instant, whatever device it came from. */
export interface Controls {
  /** 0..1 */
  throttle: number
  /** 0..1 */
  brake: number
  /** −1 full left .. 1 full right */
  steer: number
  handbrake: boolean
}

export interface PadState {
  axes: readonly number[]
  buttons: readonly { pressed: boolean; value: number }[]
}

/** Stick travel inside `zone` counts as centre; beyond it the full range is stretched back over 0..1 and curved. */
export function shapeAxis(value: number, zone: number, curve: number): number {
  const size = Math.abs(value)
  if (size <= zone) return 0
  const scaled = Math.min(1, (size - zone) / (1 - zone))
  return Math.sign(value) * scaled ** curve
}

/** Merges keys and a gamepad: whichever asks for more wins on each control. */
export function readControls(keys: ReadonlySet<string>, pad: PadState | null, zone = 0.12, curve = 1.6, bound: Pick<Record<Action, string>, 'throttle' | 'brake' | 'left' | 'right' | 'handbrake'> = DEFAULT_KEYS): Controls {
  const key = (...codes: string[]): number => (codes.some((code) => keys.has(code)) ? 1 : 0)
  // The arrow keys always drive as well, whatever the letters are bound to.
  let throttle = key(bound.throttle, 'ArrowUp')
  let brake = key(bound.brake, 'ArrowDown')
  let steer = key(bound.right, 'ArrowRight') - key(bound.left, 'ArrowLeft')
  let handbrake = keys.has(bound.handbrake)
  if (pad) {
    throttle = Math.max(throttle, pad.buttons[7]?.value ?? 0)
    brake = Math.max(brake, pad.buttons[6]?.value ?? 0)
    const stick = shapeAxis(pad.axes[0] ?? 0, zone, curve)
    if (Math.abs(stick) > Math.abs(steer)) steer = stick
    handbrake = handbrake || (pad.buttons[0]?.pressed ?? false)
  }
  return { throttle, brake, steer, handbrake }
}

/** Listens to the page and keeps the set of keys held, and the wheel travel since last asked. */
export class Input {
  readonly keys = new Set<string>()
  private wheel = 0
  private readonly drag = { on: false, x: 0, y: 0 }
  private readonly stop: Array<() => void> = []

  /** Which keys drive; whoever owns the player's choices replaces this. */
  bindings = new Bindings()

  constructor(target: Window, private readonly onPress: (code: string) => void = () => {}) {
    const listen = <K extends keyof WindowEventMap>(name: K, handler: (event: WindowEventMap[K]) => void, options?: AddEventListenerOptions): void => {
      target.addEventListener(name, handler, options)
      this.stop.push(() => target.removeEventListener(name, handler))
    }
    listen('keydown', (event) => {
      if (event.repeat) return
      this.keys.add(event.code)
      this.onPress(event.code)
    })
    listen('keyup', (event) => this.keys.delete(event.code))
    listen('blur', () => {
      this.keys.clear()
      this.drag.on = false
    })
    listen('mousedown', (event) => {
      if (event.button === 0 && event.target instanceof HTMLCanvasElement) this.drag.on = true
    })
    listen('mouseup', () => (this.drag.on = false))
    listen('mousemove', (event) => {
      if (!this.drag.on) return
      this.drag.x += event.movementX
      this.drag.y += event.movementY
    })
    // Only over the view itself: over a menu or the map the wheel scrolls that, and must not also move the camera behind it.
    listen(
      'wheel',
      (event) => {
        if (event.target instanceof HTMLCanvasElement) this.wheel += event.deltaY
      },
      { passive: true },
    )
  }

  /** Wheel travel since the last call, in pixels; positive is toward the player. */
  takeWheel(): number {
    const travelled = this.wheel
    this.wheel = 0
    return travelled
  }

  /** How far the mouse was dragged over the view since the last call, in pixels: right and down are positive. */
  takeLook(): [number, number] {
    const moved: [number, number] = [this.drag.x, this.drag.y]
    this.drag.x = 0
    this.drag.y = 0
    return moved
  }

  controls(): Controls {
    const pad = navigator.getGamepads?.().find((p) => p !== null && p.connected) ?? null
    const b = this.bindings
    return readControls(this.keys, pad, undefined, undefined, { throttle: b.get('throttle'), brake: b.get('brake'), left: b.get('left'), right: b.get('right'), handbrake: b.get('handbrake') })
  }

  dispose(): void {
    for (const stop of this.stop) stop()
    this.keys.clear()
  }
}
