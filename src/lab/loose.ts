import type RAPIER from '@dimforge/rapier3d-compat'
import { BoxGeometry, CylinderGeometry, InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry } from 'three/webgpu'
import { surfaceMaterial } from '../render/materials/surface'
import { cutBox, looseBody, propRotation, type LooseProp } from '../world/build/loose'
import { PROP_SKINS, type PropSkin } from '../world/build/sites'
import type { Materials } from './materials'

/** A prop has a body in the physics while the car is nearer than `IN` metres, and loses it beyond `OUT` once at rest. */
const IN = 70
const OUT = 120
/** Props are sorted into squares this size, so only those round the car are ever looked at. */
const CELL = 64
/** Pieces of broken things kept for each finish before the oldest are written over. */
const PIECES = 220

interface Entry {
  prop: LooseProp
  set: number
  index: number
  body: RAPIER.RigidBody | null
  /** Where it lies now, if it has been moved from where it was built. */
  moved: { x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number } | null
  /** Standing fixed until the last moment: tall thin things, which let go early could fall by themselves. */
  held: boolean
  resting: boolean
  /** Broken up and taken away: nothing of it is left to draw or to hit. */
  gone: boolean
  /** Times it has lost a piece. */
  chipped: number
}

/**
 * Everything in the level that can be knocked over or shoved. All of it is drawn, as instances; but
 * only what is near the car exists for the physics. A physics engine pays for every body it holds
 * on every step, moving or not, and there are thousands of these: held all at once they cost ten
 * times what the car and the whole road network do. So a prop is given its body as the car comes
 * near and loses it again, where it came to rest, once the car has gone.
 */
export class LooseProps {
  private readonly meshes: InstancedMesh[] = []
  private readonly entries: Entry[] = []
  private readonly cells = new Map<number, Entry[]>()
  private readonly live = new Set<Entry>()
  private readonly matrix = new Matrix4()
  private readonly at = new Vector3()
  private readonly turn = new Quaternion()
  private readonly size = new Vector3()
  private on = false
  /** Pieces of broken things: a ring of them for each finish, the oldest written over. */
  private readonly rings = new Map<string, { set: number; next: number; slots: Array<Entry | null> }>()
  private readonly box = new BoxGeometry(1, 1, 1)
  private readonly nothing = new Matrix4().makeScale(0, 0, 0)
  private seed = 1
  /** How many things have been broken, and pieces made, since the level began. */
  broken = 0

  constructor(
    private readonly scene: { add(object: InstancedMesh): unknown },
    private readonly physics: RAPIER.World,
    private readonly rapier: typeof RAPIER,
    props: LooseProp[],
    private readonly materials: Materials,
  ) {
    // One unit shape of each kind, stretched to each prop's own size: a box, and a round thing along each axis.
    const upright = new CylinderGeometry(0.5, 0.5, 1, 14)
    const shapes: Record<string, BufferGeometry> = {
      box: new BoxGeometry(1, 1, 1),
      y: upright,
      x: upright.clone().rotateZ(Math.PI / 2),
      z: upright.clone().rotateX(Math.PI / 2),
    }
    for (const skin of PROP_SKINS) {
     for (const shape of ['box', 'x', 'y', 'z']) {
      const mine = props.filter((p) => p.skin === skin && (p.round ?? 'box') === shape)
      if (mine.length === 0) continue
      const box = shapes[shape]
      const metal = skin === 'sheet' || skin === 'plate' || skin === 'hull'
      const mesh = new InstancedMesh(box, surfaceMaterial(materials.set(skin as PropSkin), { porosity: metal ? 0.2 : 0.85 }), mine.length)
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.frustumCulled = false
      mesh.visible = false
      const set = this.meshes.length
      this.meshes.push(mesh)
      mine.forEach((prop, index) => {
        const entry: Entry = { prop, set, index, body: null, moved: null, held: prop.sy > 3 * Math.max(prop.sx, prop.sz), resting: true, gone: false, chipped: 0 }
        this.entries.push(entry)
        const key = this.key(prop.x, prop.z)
        const list = this.cells.get(key)
        if (list) list.push(entry)
        else this.cells.set(key, [entry])
        const r = propRotation(prop.yaw, prop.tilt)
        mesh.setMatrixAt(index, this.matrix.compose(this.at.set(prop.x, prop.y, prop.z), this.turn.set(r.x, r.y, r.z, r.w), this.size.set(prop.sx, prop.sy, prop.sz)))
      })
      mesh.instanceMatrix.needsUpdate = true
      scene.add(mesh)
     }
    }
  }

  get count(): number {
    return this.entries.length
  }

  /** How many props have a body in the physics at this moment. */
  get bodies(): number {
    return this.live.size
  }

  /** Shows the props, or hides them and takes whatever bodies they have out of the physics. */
  enable(on: boolean): void {
    this.on = on
    for (const mesh of this.meshes) mesh.visible = on
    if (!on) for (const entry of [...this.live]) this.release(entry)
  }

  /**
   * Call every frame with where the car is and how fast it is going. Gives bodies to the props it is
   * coming up on, lets go of the tall ones just before it reaches them, takes bodies back from those
   * left behind at rest, and copies onto the instances every prop that moved.
   */
  update(x: number, z: number, speed: number): void {
    if (!this.on) return
    const reach = IN + Math.abs(speed) * 0.5
    const span = Math.ceil(reach / CELL)
    const cx = Math.floor(x / CELL)
    const cz = Math.floor(z / CELL)
    for (let dz = -span; dz <= span; dz++) {
      for (let dx = -span; dx <= span; dx++) {
        for (const entry of this.cells.get((cz + dz) * 65536 + cx + dx) ?? []) {
          if (entry.body || entry.gone) continue
          const p = entry.moved ?? entry.prop
          if (Math.abs(p.x - x) < reach && Math.abs(p.z - z) < reach) this.embody(entry)
        }
      }
    }
    const let_go = 2.6 + Math.abs(speed) * 0.12
    const touched = new Set<number>()
    for (const entry of this.live) {
      const body = entry.body!
      const t = body.translation()
      // A thing that breaks away stands as if bolted down until what reaches it is going fast enough to shear it off.
      if (entry.held && Math.abs(t.x - x) < let_go && Math.abs(t.z - z) < let_go && (entry.prop.fate !== 'breaks' || Math.abs(speed) >= (entry.prop.needs ?? 6))) {
        entry.held = false
        body.setBodyType(this.rapier.RigidBodyType.Dynamic, true)
      }
      const still = entry.held || body.isSleeping()
      // Struck: it was at rest and now it is moving. What that does depends on what it is.
      if (!still && entry.resting && entry.prop.fate && entry.prop.fate !== 'breaks') {
        const v = body.linvel()
        const pace = Math.hypot(v.x, v.y, v.z)
        const from = Math.atan2(x - t.x, z - t.z)
        if (entry.prop.fate === 'shatters' && pace >= (entry.prop.needs ?? 2.5)) {
          this.shatter(entry, Math.max(5, Math.min(12, Math.round((entry.prop.sx * entry.prop.sy * entry.prop.sz) / 0.12))), v, 1)
          touched.add(entry.set)
          continue
        }
        if (entry.prop.fate === 'crumbles' && pace >= 5.5) {
          // Hit hard enough to throw a tonne and a half of concrete: it comes apart in big pieces.
          this.shatter(entry, 6, v, 1)
          touched.add(entry.set)
          continue
        }
        if (entry.prop.fate === 'crumbles' && pace >= 0.5 && entry.chipped < 4) {
          // A corner goes: a few lumps off the side that was struck, and the block is that much less.
          entry.chipped++
          const half = Math.max(entry.prop.sx, entry.prop.sz) * 0.45
          for (let n = 3 + Math.floor(this.random() * 3); n > 0; n--) {
            const size = 0.14 + this.random() * 0.22
            this.piece(entry.prop.skin, t.x + Math.sin(from) * half + (this.random() - 0.5) * 0.6, t.y + (this.random() - 0.3) * entry.prop.sy * 0.5, t.z + Math.cos(from) * half + (this.random() - 0.5) * 0.6, size * (1 + this.random()), size, size * (0.7 + this.random() * 0.6), body.rotation(), { x: v.x + (this.random() - 0.5) * 3, y: 1 + this.random() * 2.5, z: v.z + (this.random() - 0.5) * 3 }, 2400 * size * size * size * 1.3)
          }
        }
      }
      if (!still || !entry.resting) {
        const r = body.rotation()
        // What has lost corners is drawn that much smaller.
        const worn = 1 - entry.chipped * 0.045
        this.meshes[entry.set].setMatrixAt(entry.index, this.matrix.compose(this.at.set(t.x, t.y, t.z), this.turn.set(r.x, r.y, r.z, r.w), this.size.set(entry.prop.sx * worn, entry.prop.sy * worn, entry.prop.sz * worn)))
        touched.add(entry.set)
        if (!entry.held) entry.moved = { x: t.x, y: t.y, z: t.z, qx: r.x, qy: r.y, qz: r.z, qw: r.w }
      }
      entry.resting = still
      if (still && (Math.abs(t.x - x) > OUT + reach - IN || Math.abs(t.z - z) > OUT + reach - IN)) this.release(entry)
    }
    for (const set of touched) this.meshes[set].instanceMatrix.needsUpdate = true
  }

  /** Makes sure whatever stands within `radius` of a point has a body and is free to move: for where a round lands. */
  rouse(x: number, z: number, radius: number): void {
    if (!this.on) return
    const span = Math.ceil(radius / CELL)
    const cx = Math.floor(x / CELL)
    const cz = Math.floor(z / CELL)
    for (let dz = -span; dz <= span; dz++) {
      for (let dx = -span; dx <= span; dx++) {
        for (const entry of this.cells.get((cz + dz) * 65536 + cx + dx) ?? []) {
          const p = entry.moved ?? entry.prop
          if (entry.gone || Math.abs(p.x - x) > radius || Math.abs(p.z - z) > radius) continue
          if (!entry.body) this.embody(entry)
          if (entry.held) {
            entry.held = false
            entry.body!.setBodyType(this.rapier.RigidBodyType.Dynamic, true)
          }
        }
      }
    }
  }

  /** Numbers in 0..1, the same run every time the level is played the same way. */
  private random(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0
    return this.seed / 4294967296
  }

  /** Breaks a prop into pieces that fill what it was, each thrown with what it was doing and a little outward, and takes the prop away. */
  private shatter(entry: Entry, pieces: number, velocity: { x: number; y: number; z: number }, scatter: number): void {
    const body = entry.body!
    const t = body.translation()
    const r = body.rotation()
    this.turn.set(r.x, r.y, r.z, r.w)
    const worn = 1 - entry.chipped * 0.045
    const density = entry.prop.mass / (entry.prop.sx * entry.prop.sy * entry.prop.sz)
    for (const cut of cutBox(entry.prop.sx * worn, entry.prop.sy * worn, entry.prop.sz * worn, pieces, () => this.random())) {
      const at = this.at.set(cut.x, cut.y, cut.z).applyQuaternion(this.turn)
      const out = Math.hypot(at.x, at.y, at.z) || 1
      this.piece(entry.prop.skin, t.x + at.x, t.y + at.y, t.z + at.z, cut.sx, cut.sy, cut.sz, r, { x: velocity.x * 0.8 + (at.x / out) * 2.5 * scatter + (this.random() - 0.5) * 2, y: velocity.y * 0.8 + 1 + this.random() * 2.5, z: velocity.z * 0.8 + (at.z / out) * 2.5 * scatter + (this.random() - 0.5) * 2 }, density * cut.sx * cut.sy * cut.sz)
    }
    this.release(entry)
    entry.gone = true
    this.meshes[entry.set].setMatrixAt(entry.index, this.nothing)
    this.broken++
  }

  /** One piece: a loose prop like any other from now on, drawn from its finish's ring of pieces. */
  private piece(skin: PropSkin, x: number, y: number, z: number, sx: number, sy: number, sz: number, turn: { x: number; y: number; z: number; w: number }, velocity: { x: number; y: number; z: number }, mass: number): void {
    let ring = this.rings.get(skin)
    if (!ring) {
      const metal = skin === 'sheet' || skin === 'plate' || skin === 'hull'
      const mesh = new InstancedMesh(this.box, surfaceMaterial(this.materials.set(skin), { porosity: metal ? 0.2 : 0.85 }), PIECES)
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.frustumCulled = false
      for (let i = 0; i < PIECES; i++) mesh.setMatrixAt(i, this.nothing)
      this.scene.add(mesh)
      ring = { set: this.meshes.length, next: 0, slots: Array.from({ length: PIECES }, () => null) }
      this.meshes.push(mesh)
      this.rings.set(skin, ring)
    }
    // The place in the ring may still be some older piece's: that one is finished with.
    const old = ring.slots[ring.next]
    if (old) {
      this.release(old)
      old.gone = true
    }
    const prop: LooseProp = { skin, x, y, z, sx, sy, sz, yaw: 0, tilt: 0, mass: Math.max(0.5, mass) }
    const entry: Entry = { prop, set: ring.set, index: ring.next, body: null, moved: { x, y, z, qx: turn.x, qy: turn.y, qz: turn.z, qw: turn.w }, held: false, resting: false, gone: false, chipped: 0 }
    ring.slots[ring.next] = entry
    ring.next = (ring.next + 1) % PIECES
    this.entries.push(entry)
    const key = this.key(x, z)
    const list = this.cells.get(key)
    if (list) list.push(entry)
    else this.cells.set(key, [entry])
    this.embody(entry)
    entry.resting = false
    entry.body!.setLinvel(velocity, true)
    entry.body!.setAngvel({ x: (this.random() - 0.5) * 8, y: (this.random() - 0.5) * 8, z: (this.random() - 0.5) * 8 }, true)
    this.meshes[ring.set].setMatrixAt(ring.next === 0 ? PIECES - 1 : ring.next - 1, this.matrix.compose(this.at.set(x, y, z), this.turn.set(turn.x, turn.y, turn.z, turn.w), this.size.set(sx, sy, sz)))
    this.meshes[ring.set].instanceMatrix.needsUpdate = true
    this.meshes[ring.set].visible = this.on
    this.broken++
  }

  private key(x: number, z: number): number {
    return Math.floor(z / CELL) * 65536 + Math.floor(x / CELL)
  }

  private embody(entry: Entry): void {
    const body = looseBody(this.physics, this.rapier, entry.prop)
    if (entry.moved) {
      body.setTranslation({ x: entry.moved.x, y: entry.moved.y, z: entry.moved.z }, false)
      body.setRotation({ x: entry.moved.qx, y: entry.moved.qy, z: entry.moved.qz, w: entry.moved.qw }, false)
    }
    if (entry.held) body.setBodyType(this.rapier.RigidBodyType.Fixed, false)
    entry.body = body
    entry.resting = true
    this.live.add(entry)
  }

  private release(entry: Entry): void {
    if (!entry.body) return
    this.physics.removeRigidBody(entry.body)
    entry.body = null
    this.live.delete(entry)
    // Where it lies it stays; its square is where it was built, near enough for what the squares are for.
  }
}
