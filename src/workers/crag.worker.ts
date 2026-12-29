import type { Terrain } from '../world/gen/types'
import { cragSource, type CragSource } from '../world/volume/crag'

export type CragRequest = { kind: 'land'; seed: number; resolution: number; size: number; height: Float32Array; gate: Float32Array; crag: Float32Array } | { kind: 'piece'; cx: number; cz: number; coarse: boolean }
export interface CragReply {
  cx: number
  cz: number
  coarse: boolean
  positions: Float32Array | null
  normals: Float32Array | null
  indices: Uint32Array | null
}

const scope = self as unknown as { onmessage: ((event: MessageEvent<CragRequest>) => void) | null; postMessage(message: CragReply, transfer: Transferable[]): void }
let source: CragSource | null = null

scope.onmessage = (event) => {
  const ask = event.data
  if (ask.kind === 'land') {
    const terrain: Terrain = { resolution: ask.resolution, size: ask.size, height: ask.height, city: new Float32Array(0), rock: new Float32Array(0), gate: ask.gate, crag: ask.crag }
    source = cragSource(ask.seed, terrain)
    return
  }
  const made = source?.piece(ask.cx, ask.cz, ask.coarse) ?? null
  if (!made) scope.postMessage({ cx: ask.cx, cz: ask.cz, coarse: ask.coarse, positions: null, normals: null, indices: null }, [])
  else scope.postMessage({ cx: ask.cx, cz: ask.cz, coarse: ask.coarse, ...made }, [made.positions.buffer, made.normals.buffer, made.indices.buffer])
}
