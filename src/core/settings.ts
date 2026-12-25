/** One setting: its default and how to tell a stored value is usable. */
export type Field<T> = { default: T; valid: (value: unknown) => value is T }

export type Schema = Record<string, Field<unknown>>
export type Values<S extends Schema> = { [K in keyof S]: S[K] extends Field<infer T> ? T : never }

export const number = (fallback: number, min: number, max: number): Field<number> => ({
  default: fallback,
  valid: (v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max,
})
export const toggle = (fallback: boolean): Field<boolean> => ({ default: fallback, valid: (v): v is boolean => typeof v === 'boolean' })
export const oneOf = <T extends string>(fallback: T, options: readonly T[]): Field<T> => ({
  default: fallback,
  valid: (v): v is T => typeof v === 'string' && (options as readonly string[]).includes(v),
})

interface Stored {
  version: number
  values: Record<string, unknown>
}

/** The part of `Storage` this needs; lets specs pass a plain object. */
export interface Store {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/**
 * User settings that survive a reload. Anything missing, malformed or out of range falls back to its
 * default one field at a time, so one bad value never throws the rest away.
 */
export class Settings<S extends Schema> {
  readonly values: Values<S>
  private readonly listeners = new Set<(key: keyof S) => void>()

  constructor(
    private readonly schema: S,
    private readonly store: Store | null,
    private readonly key: string,
    private readonly version = 1,
  ) {
    const values: Record<string, unknown> = {}
    const stored = this.read()
    for (const name of Object.keys(schema)) {
      const field = schema[name]
      const kept = stored?.[name]
      values[name] = field.valid(kept) ? kept : field.default
    }
    this.values = values as Values<S>
  }

  set<K extends keyof S>(name: K, value: Values<S>[K]): void {
    if (!this.schema[name].valid(value) || this.values[name] === value) return
    this.values[name] = value
    this.write()
    for (const listener of [...this.listeners]) listener(name)
  }

  onChange(listener: (key: keyof S) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private read(): Record<string, unknown> | null {
    try {
      const raw = this.store?.getItem(this.key)
      if (!raw) return null
      const parsed = JSON.parse(raw) as Partial<Stored> | null
      if (!parsed || typeof parsed !== 'object' || parsed.version !== this.version || typeof parsed.values !== 'object' || parsed.values === null) return null
      return parsed.values
    } catch {
      return null
    }
  }

  private write(): void {
    try {
      this.store?.setItem(this.key, JSON.stringify({ version: this.version, values: this.values } satisfies Stored))
    } catch {
      // Storage full or blocked: the setting still holds for this visit.
    }
  }
}
