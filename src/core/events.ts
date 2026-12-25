/** A small typed message bus: systems announce, others listen, neither knows the other. */
export class Events<Map extends Record<string, unknown>> {
  private readonly listeners = new Map<keyof Map, Set<(payload: never) => void>>()

  on<K extends keyof Map>(name: K, listener: (payload: Map[K]) => void): () => void {
    let set = this.listeners.get(name)
    if (!set) this.listeners.set(name, (set = new Set()))
    set.add(listener as (payload: never) => void)
    return () => set.delete(listener as (payload: never) => void)
  }

  emit<K extends keyof Map>(name: K, payload: Map[K]): void {
    const set = this.listeners.get(name)
    if (!set) return
    for (const listener of [...set]) (listener as (payload: Map[K]) => void)(payload)
  }
}
