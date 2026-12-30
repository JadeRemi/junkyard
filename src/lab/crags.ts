import type RAPIER from '@dimforge/rapier3d-compat'
import { BufferAttribute, BufferGeometry, Group, Mesh, type Material, type Vector3 } from 'three/webgpu'
import type { CragReply, CragRequest } from '../workers/crag.worker'
import { groundAt } from '../world/gen/scatter'
import { sampleGrid } from '../world/gen/terrain'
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
  /** What has been asked of the worker and not yet come back, and when it was asked. */
  private readonly asked = new Map<string, number>()
  /**
   * Stand-ins: where the ground was lowered for rock that is not solid yet — not arrived, or only in its coarse
   * make — the land as it was before the lowering, as a sheet to drive on. Without it the lowered ground is an open
   * trench along the rim of every tableland until the rock comes, and for good if a piece never does.
   */
  private readonly caps = new Map<string, RAPIER.Collider>()
  /** Squares found to need none: nowhere in them was the ground lowered by enough to matter. */
  private readonly flat = new Set<string>()
  private readonly terrain: Terrain | null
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
    this.terrain = terrain.crag ? terrain : null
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
    for (const cap of this.caps.values()) this.physics.removeCollider(cap, false)
    this.caps.clear()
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

  /** The land of one square as it stood before it was lowered, wherever it was lowered by more than a step; null if nowhere. */
  private cap(cx: number, cz: number): RAPIER.Collider | null {
    const t = this.terrain
    if (!t?.crag) return null
    const span = CRAG.cells * CRAG.cell
    const side = 12
    const step = span / side
    const positions = new Float32Array((side + 1) * (side + 1) * 3)
    const drop = new Float32Array((side + 1) * (side + 1))
    for (let j = 0; j <= side; j++) {
      for (let i = 0; i <= side; i++) {
        const x = cx * span + i * step
        const z = cz * span + j * step
        const k = j * (side + 1) + i
        drop[k] = sampleGrid(t, t.crag, x, z)
        positions[k * 3] = x
        positions[k * 3 + 1] = groundAt(t, x, z) + drop[k]
        positions[k * 3 + 2] = z
      }
    }
    const indices: number[] = []
    for (let j = 0; j < side; j++) {
      for (let i = 0; i < side; i++) {
        const a = j * (side + 1) + i
        const b = a + 1
        const c = a + side + 1
        const d = c + 1
        if (Math.max(drop[a], drop[b], drop[c], drop[d]) < 0.6) continue
        indices.push(a, c, b, b, c, d)
      }
    }
    if (indices.length === 0) return null
    return this.physics.createCollider(this.rapier.ColliderDesc.trimesh(positions, new Uint32Array(indices), this.rapier.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(0.7))
  }

  /** Keeps a stand-in under the car wherever the rock near it is not solid, and takes each away when its rock is. */
  private standIn(car: { x: number; z: number }): void {
    const span = CRAG.cells * CRAG.cell
    const wanted = new Set<string>()
    if (this.solidOn && this.terrain) {
      const reach = Math.ceil(SOLID[0] / span)
      const ex = Math.floor(car.x / span)
      const ez = Math.floor(car.z / span)
      for (let dz = -reach; dz <= reach; dz++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const cx = ex + dx
          const cz = ez + dz
          if (Math.hypot((cx + 0.5) * span - car.x, (cz + 0.5) * span - car.z) > SOLID[0]) continue
          const key = `${cx},${cz}`
          const piece = this.pieces.get(key)
          // Solid already; or arrived in full and found to hold no rock, when the ground is all there is.
          if (piece?.collider || (piece && !piece.mesh && !this.asked.has(key))) continue
          if (!this.source.has(cx, cz)) continue
          wanted.add(key)
          if (this.caps.has(key)) continue
          if (this.flat.has(key)) continue
          const cap = this.cap(cx, cz)
          if (cap) this.caps.set(key, cap)
          else this.flat.add(key)
        }
      }
    }
    for (const [key, cap] of this.caps) {
      if (wanted.has(key)) continue
      this.physics.removeCollider(cap, false)
      this.caps.delete(key)
    }
  }

  /** How many squares are standing in for rock that is not solid yet. */
  get standing(): number {
    return this.caps.size
  }

  update(eye: Vector3, car: { x: number; z: number }): void {
    // A piece asked for long ago and never heard of again is asked for anew: one lost answer must not stop all the rest.
    const now = performance.now()
    for (const [key, when] of this.asked) {
      if (now - when < 12_000) continue
      this.asked.delete(key)
      this.owing = true
    }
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
            this.asked.set(key, performance.now())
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
    this.standIn(car)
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
    for (const cap of this.caps.values()) this.physics.removeCollider(cap, false)
    this.caps.clear()
    for (const piece of this.pieces.values()) this.drop(piece)
    this.pieces.clear()
    this.worker?.terminate()
  }
}
