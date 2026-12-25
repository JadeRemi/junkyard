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
export function readControls(keys: ReadonlySet<string>, pad: PadState | null, zone = 0.12, curve = 1.6): Controls {
  const key = (...codes: string[]): number => (codes.some((code) => keys.has(code)) ? 1 : 0)
  let throttle = key('KeyW', 'ArrowUp')
  let brake = key('KeyS', 'ArrowDown')
  let steer = key('KeyD', 'ArrowRight') - key('KeyA', 'ArrowLeft')
  let handbrake = keys.has('Space')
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
    listen('wheel', (event) => (this.wheel += event.deltaY), { passive: true })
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
    return readControls(this.keys, pad)
  }

  dispose(): void {
    for (const stop of this.stop) stop()
    this.keys.clear()
  }
}
