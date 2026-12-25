import type { WorldData } from '../world/gen/types'
import { generateWorld } from '../world/gen/world'

/** Builds the level's data off the main thread, so the page stays alive while it works. */
export function generateInBackground(seed: number): Promise<WorldData> {
  return new Promise((resolve) => {
    let worker: Worker
    try {
      worker = new Worker(new URL('../workers/worldgen.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      resolve(generateWorld(seed))
      return
    }
    worker.onmessage = (event: MessageEvent<WorldData>) => {
      worker.terminate()
      resolve(event.data)
    }
    // A worker that cannot start is no reason to fail: the same work is done here instead.
    worker.onerror = () => {
      worker.terminate()
      resolve(generateWorld(seed))
    }
    worker.postMessage({ seed })
  })
}
