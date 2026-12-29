import type { Object3D, Vector3 } from 'three/webgpu'
import { Horizon } from '../render/horizon'
import { LOT } from '../world/build/city'
import { LEAF } from '../world/build/foliage'

/** Nearer than this to a chunk's middle, metres, its buildings are drawn in full. */
const NEAR = 560
/** Buildings nearer than this to the eye are taken as things that hide what is behind them. */
const BLOCKERS = 460
const CELL = 128
/** Things on this layer are left out of the picture but still cast their shadows into it. */
export const HIDDEN_LAYER = 1

interface Chunk {
  x: number
  z: number
  half: number
  top: number
  near: Object3D[]
  far: Object3D | null
  full: boolean | null
  hidden: boolean
  /** What grows on its buildings, a square of the city at a time: drawn only close to. */
  leaves: Array<{ x: number; z: number; mesh: Object3D }>
}

/**
 * The city's chunks, each drawn in full, as plain masses, or not at all.
 * In full only near the eye: a tower three kilometres off is a few pixels wide, and its fins and
 * window bays cost as much to draw as those beside the road and show nothing.
 * Not at all when the buildings nearer the eye hide it: down in a street the fronts either side shut
 * out nearly all of the city behind them, and none of that needs drawing. Hidden chunks still cast
 * their shadows — a tower behind a tower can throw one into the street.
 */
export class CityLod {
  private readonly chunks: Chunk[] = []
  private readonly cells = new Map<number, number[]>()
  private readonly horizon = new Horizon()
  /** How many chunks the last update left out as hidden, and how many there are. */
  culled = 0
  /** How many squares of leaves are drawn. */
  leafy = 0
  /** Share of the distance leaves are drawn to that is used: less on a lower quality setting. */
  leafShare = 1

  constructor(private readonly lots: Float32Array) {
    for (let k = 0; k + LOT - 1 < lots.length; k += LOT) {
      const key = Math.floor(lots[k + 1] / CELL) * 65536 + Math.floor(lots[k] / CELL)
      const list = this.cells.get(key)
      if (list) list.push(k)
      else this.cells.set(key, [k])
    }
  }

  get count(): number {
    return this.chunks.length
  }

  /** `half` is half the chunk's side, padded for what overhangs it; `top` the height of its tallest roof. */
  add(x: number, z: number, half: number, top: number, near: Object3D[], far: Object3D | null, leaves: Array<{ x: number; z: number; mesh: Object3D }> = []): void {
    for (const mesh of near) mesh.visible = false
    if (far) far.visible = false
    for (const leafy of leaves) leafy.mesh.visible = false
    this.chunks.push({ x, z, half, top, near, far, full: null, hidden: false, leaves })
  }

  update(eye: Vector3): void {
    const lots = this.lots
    this.horizon.begin(eye.x, eye.y, eye.z)
    const span = Math.ceil(BLOCKERS / CELL)
    const cx = Math.floor(eye.x / CELL)
    const cz = Math.floor(eye.z / CELL)
    for (let dz = -span; dz <= span; dz++) {
      for (let dx = -span; dx <= span; dx++) {
        for (const k of this.cells.get((cz + dz) * 65536 + cx + dx) ?? []) {
          if (Math.abs(lots[k] - eye.x) > BLOCKERS || Math.abs(lots[k + 1] - eye.z) > BLOCKERS) continue
          this.horizon.add({ x: lots[k], z: lots[k + 1], hx: lots[k + 2], hz: lots[k + 3], yaw: lots[k + 4], top: lots[k + 5] })
        }
      }
    }
    let culled = 0
    for (const chunk of this.chunks) {
      const distance = Math.hypot(chunk.x - eye.x, chunk.z - eye.z)
      // A little slack, so a chunk on the line does not flick back and forth.
      const full = distance < (chunk.full ? NEAR * 1.08 : NEAR)
      if (full !== chunk.full) {
        chunk.full = full
        for (const mesh of chunk.near) mesh.visible = full
        if (chunk.far) chunk.far.visible = !full
      }
      const hidden = this.horizon.hides(chunk)
      if (hidden) culled++
      for (const leafy of chunk.leaves) {
        // The square's own half-diagonal is added: a leaf at its corner is as near as one at its middle.
        const seen = !hidden && Math.hypot(leafy.x - eye.x, leafy.z - eye.z) < LEAF.seen * this.leafShare + LEAF.cell * 0.71 + (leafy.mesh.visible ? 12 : 0)
        if (seen !== leafy.mesh.visible) {
          leafy.mesh.visible = seen
          if (seen) this.leafy++
          else this.leafy--
        }
      }
      if (hidden === chunk.hidden) continue
      chunk.hidden = hidden
      for (const mesh of chunk.near) mesh.layers.set(hidden ? HIDDEN_LAYER : 0)
      chunk.far?.layers.set(hidden ? HIDDEN_LAYER : 0)
    }
    this.culled = culled
  }
}
