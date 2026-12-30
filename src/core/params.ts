/** Start-up switches read from the page address; used by automated runs. */
const query = new URLSearchParams(location.search)

function number(name: string, fallback: number): number {
  const raw = query.get(name)
  if (raw === null) return fallback
  const value = Number(raw)
  return Number.isFinite(value) ? value : fallback
}

export const PARAMS = {
  /** Use the WebGL2 backend even where WebGPU exists. */
  forceWebGL: query.has('webgl'),
  /** Baked texture size in pixels; 0 picks by backend. */
  textureSize: number('size', 0),
  /** World seed. */
  seed: number('seed', 2026),
  /** Ignore saved settings and start from defaults. */
  fresh: query.has('fresh'),
  /** Show what loading did, this visit and the last, to be copied out. */
  bootlog: query.has('bootlog'),
  /** Only the drones that fly alone: no swarms, no armed kinds, no guards. For automated runs that need the sky to behave the same each time. */
  calm: query.has('calm'),
  /** Stop the loop after this many frames; 0 runs until the page closes. */
  quitAfter: number('quit', 0),
}
