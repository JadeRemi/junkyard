/** How the unexplored map is kept. */
export const FOG = {
  /** Squares along each side of the map. */
  cells: 160,
  /** How far round the car the land becomes known, metres. */
  sight: 420,
}

/**
 * What of the map the player has seen. The land is unknown until the car has been near it; what has
 * been seen stays seen, and is kept between sessions. One bit a square.
 */
export class Fog {
  readonly seen = new Uint8Array(FOG.cells * FOG.cells)
  /** Goes up whenever a new square is seen: what draws the fog redraws when this has changed. */
  version = 0

  constructor(readonly size: number) {}

  /** Marks everything within `radius` metres of a place as seen; returns whether anything new was. */
  reveal(x: number, z: number, radius = FOG.sight): boolean {
    const cell = this.size / FOG.cells
    const i0 = Math.max(0, Math.floor((x - radius + this.size / 2) / cell))
    const i1 = Math.min(FOG.cells - 1, Math.floor((x + radius + this.size / 2) / cell))
    const j0 = Math.max(0, Math.floor((z - radius + this.size / 2) / cell))
    const j1 = Math.min(FOG.cells - 1, Math.floor((z + radius + this.size / 2) / cell))
    let any = false
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * FOG.cells + i
        if (this.seen[k] || Math.hypot((i + 0.5) * cell - this.size / 2 - x, (j + 0.5) * cell - this.size / 2 - z) > radius) continue
        this.seen[k] = 1
        any = true
      }
    }
    if (any) this.version++
    return any
  }

  known(x: number, z: number): boolean {
    const cell = this.size / FOG.cells
    const i = Math.floor((x + this.size / 2) / cell)
    const j = Math.floor((z + this.size / 2) / cell)
    return i >= 0 && j >= 0 && i < FOG.cells && j < FOG.cells && this.seen[j * FOG.cells + i] === 1
  }

  /** The share of the map that has been seen, 0..1. */
  get share(): number {
    let count = 0
    for (let k = 0; k < this.seen.length; k++) count += this.seen[k]
    return count / this.seen.length
  }

  /** As text for keeping: runs of unseen and seen squares in turn, beginning with unseen. */
  save(): string {
    const runs: number[] = []
    let state = 0
    let run = 0
    for (let k = 0; k < this.seen.length; k++) {
      if (this.seen[k] === state) run++
      else {
        runs.push(run)
        state = 1 - state
        run = 1
      }
    }
    runs.push(run)
    return runs.map((n) => n.toString(36)).join('.')
  }

  /** Puts back what was kept; anything that is not this map's fog is ignored. */
  restore(saved: unknown): void {
    if (typeof saved !== 'string' || saved.length === 0) return
    const runs = saved.split('.').map((n) => parseInt(n, 36))
    if (runs.some((n) => !Number.isInteger(n) || n < 0) || runs.reduce((a, b) => a + b, 0) !== this.seen.length) return
    let k = 0
    let state = 0
    for (const run of runs) {
      if (state) this.seen.fill(1, k, k + run)
      k += run
      state = 1 - state
    }
    this.version++
  }
}

/**
 * The fog as a picture to lay over a map: one pixel a square, opaque where nothing has been seen.
 * Drawn enlarged and smoothed, its edge is a soft one.
 */
export function fogPicture(fog: Fog, into: HTMLCanvasElement): HTMLCanvasElement {
  into.width = into.height = FOG.cells
  const ctx = into.getContext('2d')!
  const image = ctx.createImageData(FOG.cells, FOG.cells)
  for (let k = 0; k < fog.seen.length; k++) {
    // Unknown country is the colour of the paper's back, a little uneven.
    const grain = ((k * 2654435761) >>> 24) / 255
    image.data[k * 4] = 15 + grain * 5
    image.data[k * 4 + 1] = 14 + grain * 5
    image.data[k * 4 + 2] = 12 + grain * 4
    image.data[k * 4 + 3] = fog.seen[k] ? 0 : 255
  }
  ctx.putImageData(image, 0, 0)
  return into
}
