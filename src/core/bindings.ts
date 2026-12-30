/** Everything the player does with a key that can be moved to another key. */
export const ACTIONS = ['throttle', 'brake', 'left', 'right', 'handbrake', 'leap', 'boost', 'gearUp', 'gearDown', 'view', 'turret', 'lights', 'reset', 'map'] as const
export type Action = (typeof ACTIONS)[number]

export const ACTION_LABELS: Record<Action, string> = {
  throttle: 'Throttle',
  brake: 'Brake, reverse',
  left: 'Steer left',
  right: 'Steer right',
  handbrake: 'Handbrake',
  leap: 'Leap',
  boost: 'Jet, when fitted',
  gearUp: 'Gear up, when manual',
  gearDown: 'Gear down, when manual',
  view: 'Chase / cockpit view',
  turret: 'Raise / stow the roof turret',
  lights: 'Headlamps: normal / far / dim',
  reset: 'Reset the car',
  map: 'Map',
}

export const DEFAULT_KEYS: Record<Action, string> = {
  throttle: 'KeyW',
  brake: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  handbrake: 'Space',
  leap: 'ShiftLeft',
  boost: 'KeyB',
  gearUp: 'KeyE',
  gearDown: 'KeyQ',
  view: 'KeyC',
  turret: 'KeyT',
  lights: 'KeyF',
  reset: 'KeyR',
  map: 'KeyM',
}

/** Keys the game keeps for itself: they open and close things, and a player must never lose them. */
export const RESERVED = ['Escape', 'Enter', 'F2', 'F3', 'Tab']

export interface KeyStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** How a key is written for the player: `KeyW` is W, `ArrowUp` is ↑, `Digit4` is 4. */
export function keyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3)
  if (code.startsWith('Digit')) return code.slice(5)
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`
  const named: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Space: 'Space', ShiftLeft: 'Left shift', ShiftRight: 'Right shift', ControlLeft: 'Left ctrl', ControlRight: 'Right ctrl', AltLeft: 'Left alt', AltRight: 'Right alt' }
  return named[code] ?? code
}

/**
 * Which key does what. One key an action; giving an action a key another action holds swaps the
 * two, so nothing is ever left without a key and no key does two things. Kept between visits.
 */
export class Bindings {
  private readonly keys: Record<Action, string> = { ...DEFAULT_KEYS }
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly store: KeyStore | null = null,
    private readonly name = 'junkyard.keys',
  ) {
    try {
      const saved = JSON.parse(store?.getItem(name) ?? 'null') as unknown
      if (typeof saved === 'object' && saved !== null) {
        const taken = new Set<string>()
        for (const action of ACTIONS) {
          const code = (saved as Record<string, unknown>)[action]
          // Anything odd in what was kept — a reserved key, the same key twice — and that action keeps its default.
          if (typeof code !== 'string' || code === '' || RESERVED.includes(code) || taken.has(code)) continue
          this.keys[action] = code
          taken.add(code)
        }
        // A default left standing may now clash with a kept key; the kept one wins and the other moves to a free default.
        for (const action of ACTIONS) {
          const clash = ACTIONS.find((other) => other !== action && this.keys[other] === this.keys[action])
          if (clash && !taken.has(this.keys[action])) continue
          if (clash) {
            const loser = (saved as Record<string, unknown>)[action] === this.keys[action] ? clash : action
            const free = Object.values(DEFAULT_KEYS).find((code) => !ACTIONS.some((a) => this.keys[a] === code))
            if (free) this.keys[loser] = free
          }
        }
      }
    } catch {
      // What cannot be read is the same as nothing kept.
    }
  }

  get(action: Action): string {
    return this.keys[action]
  }

  /** The action a key is bound to, if any. */
  actionFor(code: string): Action | null {
    return ACTIONS.find((action) => this.keys[action] === code) ?? null
  }

  /** Gives an action a key. Returns false, changing nothing, for a key the game keeps for itself. */
  set(action: Action, code: string): boolean {
    if (RESERVED.includes(code) || code === '') return false
    const holder = this.actionFor(code)
    if (holder === action) return true
    if (holder) this.keys[holder] = this.keys[action]
    this.keys[action] = code
    this.changed()
    return true
  }

  reset(): void {
    Object.assign(this.keys, DEFAULT_KEYS)
    this.changed()
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed(): void {
    this.store?.setItem(this.name, JSON.stringify(this.keys))
    for (const listener of this.listeners) listener()
  }
}
