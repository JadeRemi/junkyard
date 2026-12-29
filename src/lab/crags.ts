import type RAPIER from '@dimforge/rapier3d-compat'
import { BufferAttribute, BufferGeometry, Group, Mesh, type Material, type Vector3 } from 'three/webgpu'
import type { CragReply, CragRequest } from '../workers/crag.worker'
import type { Terrain } from '../world/gen/types'
import { CRAG, type CragSource } from '../world/volume/crag'

/**
 * The rock is drawn in full this far from the eye, metres, and beyond that — out to the second distance — in a
 * coarser make of itself that costs an eighth as much; both before the quality setting's share is taken. What has
 * been made is kept this much further than it is asked for.
 */
const REACH = 760
const FAR = 2100
const KEEP = 190
/** It is solid this near the car, and stops being so beyond the second distance. */
const SOLID: [number, number] = [240, 340]
/** Pieces being made at once. */
const AT_ONCE = 2

interface Piece {
  cx: number
  cz: number
  /** Null where the piece turned out to hold no rock. */
  mesh: Mesh | null
  /** Whether what it has is the coarse make. */
  coarse: boolean
  collider: RAPIER.Collider | null
}

/**
 * The solid rock of the faces, made and drawn round the eye only.
 *
 * Which pieces of the map hold rock at all is known from the start. Those in reach are asked for,
 * nearest first, from a worker that does nothing else, so finding the rock's surface never holds a
 * frame up; each arrives as a finished mesh. Until one has arrived the lowered ground stands in for
 * it, and it does so again when the eye has gone. Near the car a piece is also solid, in its own
 * shape: the car drives up a ledge and under an overhang, not through them.
 */
export class Crags {
  readonly group = new Group()
  private readonly worker: Worker | null
  private readonly pieces = new Map<string, Piece>()
  private readonly asked = new Set<string>()
  private solidOn = false
  private share = 1
  private square = ''
  private owing = true

  constructor(
    private readonly source: CragSource,
    seed: number,
    terrain: Terrain,
    private readonly material: Material,
    private readonly physics: RAPIER.World,
    private readonly rapier: typeof RAPIER,
  ) {
    if (!terrain.gate || !terrain.crag || typeof Worker === 'undefined') {
      this.worker = null
      return
    }
    this.worker = new Worker(new URL('../workers/crag.worker.ts', import.meta.url), { type: 'module' })
    const land: CragRequest = { kind: 'land', seed, resolution: terrain.resolution, size: terrain.size, height: terrain.height, gate: terrain.gate, crag: terrain.crag }
    this.worker.postMessage(land)
    this.worker.onmessage = (event: MessageEvent<CragReply>) => this.arrived(event.data)
  }

  reach(share: number): void {
    if (share === this.share) return
    this.share = share
    this.owing = true
  }

  /** Whether the rock can be driven on and into. */
  enable(on: boolean): void {
    this.solidOn = on
    if (on) return
    for (const piece of this.pieces.values()) {
      if (piece.collider) this.physics.removeCollider(piece.collider, false)
      piece.collider = null
    }
  }

  /** Pieces drawn, pieces solid, pieces still being made, and triangles drawn. */
  get stats(): { drawn: number; solid: number; waiting: number; triangles: number } {
    let drawn = 0
    let solid = 0
    let triangles = 0
    for (const piece of this.pieces.values()) {
      if (piece.mesh) {
        drawn++
        triangles += (piece.mesh.geometry.index?.count ?? 0) / 3
      }
      if (piece.collider) solid++
    }
    // Still to come: what has been asked for, and — when more may be asked for once that is in — one more.
    return { drawn, solid, waiting: this.asked.size + (this.owing ? 1 : 0), triangles }
  }

  update(eye: Vector3, car: { x: number; z: number }): void {
    if (!this.worker) return
    const span = CRAG.cells * CRAG.cell
    const ex = Math.floor(eye.x / span)
    const ez = Math.floor(eye.z / span)
    const square = `${ex},${ez}`
    if (square !== this.square || this.owing) {
      this.square = square
      this.owing = false
      const fine = REACH * this.share
      const reach = FAR * this.share
      const far = reach + KEEP
      for (const [key, piece] of this.pieces) {
        if (Math.hypot((piece.cx + 0.5) * span - eye.x, (piece.cz + 0.5) * span - eye.z) < far) continue
        this.drop(piece)
        this.pieces.delete(key)
      }
      // Nearest first: ring by ring outward from the square the eye is in. A piece is asked for in the make its
      // distance wants, and asked for again when the eye has come near enough, or gone far enough, to want the other.
      const rings = Math.ceil(reach / span)
      for (let ring = 0; ring <= rings && this.asked.size < AT_ONCE; ring++) {
        for (let dz = -ring; dz <= ring && this.asked.size < AT_ONCE; dz++) {
          for (let dx = -ring; dx <= ring && this.asked.size < AT_ONCE; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue
            const cx = ex + dx
            const cz = ez + dz
            const key = `${cx},${cz}`
            if (this.asked.has(key)) continue
            const away = Math.hypot((cx + 0.5) * span - eye.x, (cz + 0.5) * span - eye.z)
            if (away > reach) continue
            const had = this.pieces.get(key)
            // A little slack either way, so a piece on the line is not made over and over.
            const coarse = had ? (had.coarse ? away > fine * 0.92 : away > fine * 1.08) : away > fine
            if (had && (had.coarse === coarse || !had.mesh)) continue
            if (!had && !this.source.has(cx, cz) && this.source.stacks(cx * span, cz * span, (cx + 1) * span, (cz + 1) * span).length === 0) {
              this.pieces.set(key, { cx, cz, mesh: null, collider: null, coarse })
              continue
            }
            this.asked.add(key)
            const ask: CragRequest = { kind: 'piece', cx, cz, coarse }
            this.worker.postMessage(ask)
          }
        }
      }
      // While any is being made there may be more to ask for when it is done.
      if (this.asked.size > 0) this.owing = true
    }
    for (const piece of this.pieces.values()) {
      if (!piece.mesh) continue
      const away = Math.hypot((piece.cx + 0.5) * span - car.x, (piece.cz + 0.5) * span - car.z)
      if (this.solidOn && !piece.collider && !piece.coarse && away < SOLID[0]) {
        const g = piece.mesh.geometry
        piece.collider = this.physics.createCollider(this.rapier.ColliderDesc.trimesh(g.getAttribute('position').array as Float32Array, g.index!.array as Uint32Array, this.rapier.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(0.7))
      } else if (piece.collider && away > SOLID[1]) {
        this.physics.removeCollider(piece.collider, false)
        piece.collider = null
      }
    }
  }

  private arrived(reply: CragReply): void {
    const key = `${reply.cx},${reply.cz}`
    if (!this.asked.delete(key)) return
    this.owing = true
    // What it had, in the other make, goes as the new one comes.
    const had = this.pieces.get(key)
    if (had) this.drop(had)
    const piece: Piece = { cx: reply.cx, cz: reply.cz, mesh: null, collider: null, coarse: reply.coarse }
    if (reply.positions && reply.normals && reply.indices) {
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new BufferAttribute(reply.positions, 3))
      geometry.setAttribute('normal', new BufferAttribute(reply.normals, 3))
      geometry.setIndex(new BufferAttribute(reply.indices, 1))
      piece.mesh = new Mesh(geometry, this.material)
      piece.mesh.castShadow = true
      piece.mesh.receiveShadow = true
      this.group.add(piece.mesh)
    }
    this.pieces.set(key, piece)
  }

  private drop(piece: Piece): void {
    if (piece.collider) this.physics.removeCollider(piece.collider, false)
    if (piece.mesh) {
      this.group.remove(piece.mesh)
      piece.mesh.geometry.dispose()
    }
  }

  dispose(): void {
    for (const piece of this.pieces.values()) this.drop(piece)
    this.pieces.clear()
    this.worker?.terminate()
  }
}
