import { attribute, fract, mix, mx_cell_noise_float, mx_noise_float, positionLocal, positionWorld, sin, smoothstep, step, time, vec3 } from 'three/tsl'
import type RAPIER from '@dimforge/rapier3d-compat'
import { BufferAttribute, BufferGeometry, DoubleSide, Euler, Group, InstancedMesh, Matrix4, Mesh, MeshStandardNodeMaterial, Quaternion, Vector3, type Material } from 'three/webgpu'
import type { F, V3 } from '../render/materials/procedural/noise'
import type { MeshArrays } from '../world/build/boxes'
import { cactus, cactusStump, creosote, juniper, juniperStump, reed, yucca } from '../world/build/plants'
import { boulder, shrub, shrubMound, tuft, type Rock } from '../world/build/rock'
import { SCATTER, type Strewer } from '../world/gen/scatter'

/** How far each thing is drawn, metres, before the quality setting's share is taken. */
const REACH = {
  /** Large and middling rocks in full; beyond, the same rocks coarsely made, to their own limits. */
  largeFine: 200,
  mediumFine: 110,
  largeFar: 640,
  mediumFar: 360,
  /** Gravel: this far, and further the larger it is. */
  small: 80,
  /** The furthest any plant is drawn. */
  plants: 640,
  tuft: 62,
  /** The small stones of the scree: this far, and further the larger each is. */
  gravel: 40,
  /** Rocks are solid this near the car, and stop being so beyond the second distance. */
  solid: [75, 105] as [number, number],
}
const SHAPES = [11, 23, 37]
/**
 * Every kind of plant, in the order of the number kept for each: its shape close to and from far
 * off, how far each of those is drawn, how many of each can be drawn at once, and — for the ones
 * with a trunk a car would stop against — how thick and how tall that trunk is for a plant of size one.
 */
const KINDS: Array<{ fine: () => MeshArrays; far: () => MeshArrays; near: number; reach: number; most: [number, number]; trunk?: [number, number]; stump?: () => MeshArrays; fells?: number }> = [
  { fine: () => shrub(101, 'sage'), far: () => shrubMound(101, 'sage'), near: 70, reach: 380, most: [420, 1600] },
  { fine: () => shrub(108, 'thorn'), far: () => shrubMound(108, 'thorn'), near: 70, reach: 380, most: [420, 1600] },
  { fine: () => shrub(115, 'dead'), far: () => shrubMound(115, 'dead'), near: 70, reach: 200, most: [420, 1600] },
  { fine: () => creosote(131), far: () => creosote(131, true), near: 70, reach: 380, most: [260, 1400] },
  { fine: () => juniper(149), far: () => juniper(149, true), near: 120, reach: 640, most: [70, 700], trunk: [0.06, 0.5], stump: () => juniperStump(149), fells: 12 },
  { fine: () => yucca(163), far: () => yucca(163, true), near: 60, reach: 300, most: [260, 900] },
  { fine: () => cactus(177), far: () => cactus(177, true), near: 90, reach: 520, most: [140, 700], trunk: [0.09, 1], stump: () => cactusStump(177), fells: 5 },
  { fine: () => reed(191), far: () => reed(191, true), near: 70, reach: 340, most: [900, 2600] },
]
/** Most squares of each kind strewn in one frame. */
const ROCK_CELLS = 4
const GROWTH_CELLS = 2

function geometry(arrays: MeshArrays): BufferGeometry {
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(arrays.positions, 3))
  g.setAttribute('normal', new BufferAttribute(arrays.normals, 3))
  g.setAttribute('uv', new BufferAttribute(arrays.uvs, 2))
  if (arrays.colors) g.setAttribute('color', new BufferAttribute(arrays.colors, 3))
  g.setIndex(new BufferAttribute(arrays.indices, 1))
  return g
}

/**
 * What scrub and dry grass are drawn with. No picture of a leaf: the colour is the plant's own —
 * weathered wood, or a leaf somewhere between straw and sage as the plant decides — darker at the
 * heart of the bush than at its outside. The wind moves it, the tips most and the root not at all,
 * in gusts that cross the ground so neighbours do not nod together.
 */
export function scrubMaterial(look: { dry: [number, number, number]; green: [number, number, number]; wind: number } = { dry: [0.36, 0.32, 0.17], green: [0.2, 0.265, 0.17], wind: 0.03 }): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ roughness: 0.93, metalness: 0, side: DoubleSide })
  const made = attribute('color', 'vec3')
  const leaf = step(0.01, made.y)
  const wood = mix(vec3(0.2, 0.17, 0.14), vec3(0.4, 0.365, 0.32), made.x)
  const green = mix(vec3(...look.dry), vec3(...look.green), made.y)
  // Bark is the grey of old wood with its own grain along it; a leaf is not one flat green.
  const grainy = mx_noise_float(positionLocal.mul(vec3(60, 9, 60))).mul(0.22).add(1)
  const mottled = mx_noise_float(positionLocal.mul(90)).mul(0.2).add(1)
  material.colorNode = mix(wood.mul(grainy).mul(made.x.mul(0.5).add(0.5)), green.mul(mottled).mul(made.x.mul(0.75).add(0.25)), leaf)
  const gust = sin(time.mul(1.7).add(positionLocal.x.mul(0.35)).add(positionLocal.z.mul(0.27)))
    .mul(0.6)
    .add(sin(time.mul(4.3).add(positionLocal.x.mul(1.9)).add(positionLocal.z.mul(1.3))).mul(0.25))
  const bend = gust.mul(made.z).mul(made.z).mul(look.wind)
  material.positionNode = positionLocal.add(vec3(bend, 0, bend.mul(0.6)))
  return material
}

/**
 * What a mass of creeper is drawn with where its leaves are not each there: leaf over leaf over
 * leaf, three depths of them, each leaf its own green or gone dry, the dark of the plant's inside
 * between them — and the whole of it lighter and darker in broad patches, as a hanging mass is
 * where it stands out and where it lies back. In the colours of the leaves themselves, so that the
 * place where real leaves stop cannot be picked out.
 */
export function leafMassMaterial(look: { dry: [number, number, number]; green: [number, number, number] }): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ roughness: 0.86, metalness: 0 })
  const layer = (scale: number, shift: [number, number, number]): { leaf: F; tone: F } => {
    const q = positionWorld.mul(scale).add(vec3(...shift))
    // Whole numbers: the same squares as `q`, a different chance in each.
    const a = mx_cell_noise_float(q)
    const b = mx_cell_noise_float(q.add(vec3(19, 7, 31)))
    const c = mx_cell_noise_float(q.add(vec3(5, 43, 11)))
    const middle = vec3(a, b, c).sub(0.5).mul(0.5).add(0.5)
    return { leaf: smoothstep(0.16, 0.44, fract(q).sub(middle).length()).oneMinus() as F, tone: c as F }
  }
  const depth = mx_noise_float(positionWorld.mul(0.7)).mul(0.5).add(0.5)
  let colour: V3 = vec3(look.green[0] * 0.2, look.green[1] * 0.2, look.green[2] * 0.2)
  const layers: Array<[number, [number, number, number], number]> = [[3.3, [0.31, 0.57, 0.13], 0.6], [4.9, [7.21, 3.4, 9.77], 0.8], [6.3, [2.66, 8.15, 4.52], 1]]
  for (const [scale, shift, lit] of layers) {
    const { leaf, tone } = layer(scale, shift)
    const own = mix(vec3(...look.dry), vec3(...look.green), smoothstep(0.1, 0.24, tone))
    colour = mix(colour, own.mul(tone.mul(0.5).add(0.6)).mul(lit), leaf)
  }
  material.colorNode = colour.mul(depth.mul(0.5).add(0.7))
  return material
}

/** What the car did to a plant: which kind, where, how big it was, and whether it was felled or only flattened. */
export interface Struck {
  kind: number
  x: number
  y: number
  z: number
  size: number
  felled: boolean
}

/** A bush gives way to anything faster than this, m/s; and no more than this many felled plants lie about at once. */
const CRUSH = 1.5
const LYING = 8

interface List {
  mesh: InstancedMesh
  count: number
}

/**
 * Rocks, scrub and dry grass over the wastes, drawn round the eye only.
 *
 * The land is strewn a square at a time as the eye comes near, a few squares a frame, and what a
 * square holds is kept while it is in reach. Every thing of one shape is one draw however many of it
 * there are; which things are in each draw is worked out again each time the eye has moved a few
 * metres: near ones in full, far ones coarsely made, the furthest left out, each shrinking into the
 * ground over the last of its reach so that none is seen to appear. Rocks large enough to stop a car
 * are solid — in their own shape, not a box — but only near the car, as everything else in the
 * level is.
 */
export class Scatter {
  readonly group = new Group()
  private readonly rocks = new Map<string, Float32Array>()
  private readonly growth = new Map<string, { shrubs: Float32Array; tufts: Float32Array; gravel: Float32Array }>()
  private readonly plants = new Map<string, Float32Array>()
  private readonly shapes: Rock[]
  private readonly large: List[]
  private readonly medium: List[]
  private readonly far: List[]
  private readonly small: List[]
  private readonly pebbles: List[]
  private readonly shrubFine: List[]
  private readonly shrubFar: List[]
  private readonly tufts: List
  private readonly solids = new Map<string, RAPIER.Collider>()
  /** Plants the car has flattened or felled, by the square they are in and their place in it. They stay so. */
  private readonly broken = new Set<string>()
  private readonly stumps: Array<List | null>
  /** Felled plants lying where they fell, each a body of its own. */
  private readonly lying: Array<{ body: RAPIER.RigidBody; shown: Group }> = []
  private readonly scrub: Material
  private solidOn = false
  private readonly filled = new Vector3(Infinity, 0, Infinity)
  private stale = true
  private square = ''
  private owing = true
  /** Share of every drawing distance that is used: less on a lower quality setting. */
  private share = 1
  private readonly matrix = new Matrix4()
  private readonly turn = new Quaternion()
  private readonly euler = new Euler()
  private readonly place = new Vector3()
  private readonly scale = new Vector3()

  constructor(
    private readonly strewer: Strewer,
    rock: Material,
    private readonly physics: RAPIER.World,
    private readonly rapier: typeof RAPIER,
  ) {
    const scrub = scrubMaterial()
    this.scrub = scrub
    const list = (arrays: MeshArrays, material: Material, capacity: number, casts: boolean): List => {
      const mesh = new InstancedMesh(geometry(arrays), material, capacity)
      mesh.castShadow = casts
      mesh.receiveShadow = true
      // Its things lie all round the eye: there is no one place to test against the view.
      mesh.frustumCulled = false
      mesh.count = 1
      mesh.setMatrixAt(0, this.matrix.makeScale(0, 0, 0))
      this.group.add(mesh)
      return { mesh, count: 0 }
    }
    this.shapes = SHAPES.map((seed) => boulder(seed, 1, 1))
    this.large = SHAPES.map((seed) => list(boulder(seed, 3, 3).arrays, rock, 160, true))
    this.medium = SHAPES.map((seed) => list(boulder(seed, 2, 1).arrays, rock, 360, true))
    this.far = SHAPES.map((seed) => list(boulder(seed, 1, 2).arrays, rock, 1100, false))
    this.small = SHAPES.map((seed) => list(boulder(seed, 1, 0.4).arrays, rock, 3600, false))
    // The stones of a scree are thousands at once: each is the same rock again in a dozen faces.
    this.pebbles = SHAPES.map((seed) => list(boulder(seed, 0, 0.3).arrays, rock, 5000, false))
    this.shrubFine = KINDS.map((kind) => list(kind.fine(), scrub, kind.most[0], true))
    this.shrubFar = KINDS.map((kind) => list(kind.far(), scrub, kind.most[1], kind.trunk !== undefined))
    this.tufts = list(tuft(5), scrub, 4200, false)
    this.stumps = KINDS.map((kind) => (kind.stump ? list(kind.stump(), scrub, 200, false) : null))
  }

  reach(share: number): void {
    if (share === this.share) return
    this.share = share
    this.stale = true
  }

  /** Whether rocks can be driven into. */
  enable(on: boolean): void {
    this.solidOn = on
    if (!on) {
      for (const collider of this.solids.values()) this.physics.removeCollider(collider, false)
      this.solids.clear()
    }
    this.stale = true
  }

  /** How much is drawn and held at this moment. */
  get stats(): { rocks: number; shrubs: number; tufts: number; solid: number; squares: number } {
    const sum = (lists: List[]): number => lists.reduce((n, l) => n + l.count, 0)
    return { rocks: sum(this.large) + sum(this.medium) + sum(this.far) + sum(this.small) + sum(this.pebbles), shrubs: sum(this.shrubFine) + sum(this.shrubFar), tufts: this.tufts.count, solid: this.solids.size, squares: this.rocks.size }
  }

  /** The largest rock and the largest live shrub among the squares held, each as x, y, z, size. */
  /** The nearest plant of a kind to a place, as x, y, z, size; null when none is held. */
  nearest(kind: number, x: number, z: number): number[] | null {
    let best: number[] | null = null
    let least = Infinity
    for (const plants of this.plants.values()) {
      for (let k = 0; k < plants.length; k += SCATTER.shrub) {
        const away = Math.hypot(plants[k] - x, plants[k + 2] - z)
        if (plants[k + 5] !== kind || away >= least) continue
        least = away
        best = [plants[k], plants[k + 1], plants[k + 2], plants[k + 3]]
      }
    }
    return best
  }

  get largest(): { rock: number[] | null; shrub: number[] | null } {
    let rock: number[] | null = null
    let shrub: number[] | null = null
    for (const rocks of this.rocks.values()) for (let k = 0; k < rocks.length; k += SCATTER.rock) if (!rock || rocks[k + 3] > rock[3]) rock = [rocks[k], rocks[k + 1], rocks[k + 2], rocks[k + 3]]
    for (const { shrubs } of this.growth.values()) for (let k = 0; k < shrubs.length; k += SCATTER.shrub) if (shrubs[k + 5] === 0 && (!shrub || shrubs[k + 3] > shrub[3])) shrub = [shrubs[k], shrubs[k + 1], shrubs[k + 2], shrubs[k + 3]]
    return { rock, shrub }
  }

  /** Strews every square in reach of the eye at once: for before the first frame, when a pause is not seen. */
  prime(eye: Vector3, car: { x: number; z: number }): void {
    this.strew(eye, Infinity, Infinity)
    this.fill(eye, car)
  }

  /**
   * What the car is driving through at this moment. A bush under it is flattened and stays flat. A cactus or a tree
   * stops the car unless it is going fast enough to break it: then it snaps at the foot, a stump is left, and the
   * rest of it is thrown down ahead of the car as a thing of its own, to lie where it lands.
   */
  strike(car: { x: number; z: number; heading: number; vx: number; vz: number }): Struck[] {
    const speed = Math.hypot(car.vx, car.vz)
    const out: Struck[] = []
    if (!this.solidOn || speed < CRUSH) return out
    const sin = Math.sin(car.heading)
    const cos = Math.cos(car.heading)
    const cx = Math.floor(car.x / SCATTER.cell)
    const cz = Math.floor(car.z / SCATTER.cell)
    const look = (held: Float32Array | undefined, prefix: string, key: string): void => {
      if (!held) return
      for (let k = 0; k + SCATTER.shrub - 1 < held.length; k += SCATTER.shrub) {
        const dx = held[k] - car.x
        const dz = held[k + 2] - car.z
        if (Math.abs(dx) > 5 || Math.abs(dz) > 5) continue
        const id = `${prefix}${key},${k}`
        if (this.broken.has(id)) continue
        const kind = KINDS[held[k + 5]]
        const size = held[k + 3]
        // A trunk is met a frame's travel early: it must break before the car has stopped against it.
        const radius = kind.trunk ? kind.trunk[0] * size + 0.2 + speed * 0.035 : Math.min(0.7, size * 0.3)
        // Within the car's own outline, reckoned along it and across it.
        if (Math.abs(dx * cos + dz * sin) > 1.0 + radius || Math.abs(dx * sin - dz * cos) > 2.35 + radius) continue
        if (kind.trunk && speed < (kind.fells ?? Infinity)) continue
        this.broken.add(id)
        this.stale = true
        out.push({ kind: held[k + 5], x: held[k], y: held[k + 1], z: held[k + 2], size, felled: kind.trunk !== undefined })
        if (!kind.trunk) continue
        const solid = this.solids.get(id)
        if (solid) {
          this.physics.removeCollider(solid, false)
          this.solids.delete(id)
        }
        this.fell(held[k + 5], held[k], held[k + 1], held[k + 2], size, held[k + 4], car.vx, car.vz)
      }
    }
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const key = `${cx + dx},${cz + dz}`
        look(this.growth.get(key)?.shrubs, 'g', key)
        look(this.plants.get(key), 'p', key)
      }
    }
    return out
  }

  /** Brush within a fire is burnt flat where it stands. Says where each was, for whatever goes on burning. */
  scorch(x: number, z: number, radius: number): Array<{ x: number; y: number; z: number }> {
    const out: Array<{ x: number; y: number; z: number }> = []
    const cx = Math.floor(x / SCATTER.cell)
    const cz = Math.floor(z / SCATTER.cell)
    const look = (held: Float32Array | undefined, prefix: string, key: string): void => {
      if (!held) return
      for (let k = 0; k + SCATTER.shrub - 1 < held.length; k += SCATTER.shrub) {
        if (Math.hypot(held[k] - x, held[k + 2] - z) > radius || KINDS[held[k + 5]].trunk) continue
        const id = `${prefix}${key},${k}`
        if (this.broken.has(id)) continue
        this.broken.add(id)
        this.stale = true
        out.push({ x: held[k], y: held[k + 1], z: held[k + 2] })
      }
    }
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const key = `${cx + dx},${cz + dz}`
        look(this.growth.get(key)?.shrubs, 'g', key)
        look(this.plants.get(key), 'p', key)
      }
    }
    return out
  }

  /** Throws down what stood above the stump: the plant itself, whole, as a body that falls, rolls and comes to rest. */
  private fell(kindAt: number, x: number, y: number, z: number, size: number, yaw: number, vx: number, vz: number): void {
    const kind = KINDS[kindAt]
    const tall = (kindAt === 4 ? 0.85 : 0.8) * size
    const radius = kind.trunk![0] * size * (kindAt === 4 ? 3.2 : 1.15)
    const speed = Math.hypot(vx, vz) || 1
    const body = this.physics.createRigidBody(
      this.rapier.RigidBodyDesc.dynamic()
        .setTranslation(x, y + 0.2 * size + tall / 2, z)
        .setLinvel(vx * 0.28, 1.2, vz * 0.28)
        // Over the way the car is going: its foot is knocked from under it.
        .setAngvel({ x: (vz / speed) * 2.6, y: 0, z: (-vx / speed) * 2.6 })
        .setLinearDamping(0.3)
        .setAngularDamping(0.8),
    )
    this.physics.createCollider(this.rapier.ColliderDesc.cylinder(tall / 2, radius).setDensity(kindAt === 4 ? 90 : 420).setFriction(0.9).setRestitution(0.05), body)
    const shown = new Group()
    const mesh = new Mesh(this.shrubFine[kindAt].mesh.geometry, this.scrub)
    mesh.castShadow = true
    mesh.receiveShadow = true
    // The plant from a fifth of the way up, where it broke; its lower end at the lower end of the body.
    mesh.scale.set(size, size, size)
    mesh.position.y = -tall / 2 - 0.2 * size
    mesh.rotation.y = yaw
    shown.add(mesh)
    this.group.add(shown)
    this.lying.push({ body, shown })
    if (this.lying.length > LYING) {
      const old = this.lying.shift()!
      this.physics.removeRigidBody(old.body)
      this.group.remove(old.shown)
    }
  }

  update(eye: Vector3, car: { x: number; z: number }): void {
    for (const { body, shown } of this.lying) {
      if (body.isSleeping()) continue
      const p = body.translation()
      const q = body.rotation()
      shown.position.set(p.x, p.y, p.z)
      shown.quaternion.set(q.x, q.y, q.z, q.w)
    }
    // Looked into only when the eye has entered another square, or while squares in reach are still to be strewn.
    const square = `${Math.floor(eye.x / SCATTER.cell)},${Math.floor(eye.z / SCATTER.cell)},${this.share}`
    if (square !== this.square || this.owing) {
      this.square = square
      const before = this.rocks.size + this.growth.size + this.plants.size
      this.owing = !this.strew(eye, ROCK_CELLS, GROWTH_CELLS)
      if (this.rocks.size + this.growth.size + this.plants.size !== before) this.stale = true
    }
    if (!this.stale && Math.hypot(eye.x - this.filled.x, eye.z - this.filled.z) < 9) return
    this.fill(eye, car)
  }

  /** Strews what is in reach and not yet strewn, as far as it is allowed; says whether that was all of it. */
  private strew(eye: Vector3, rockBudget: number, growthBudget: number): boolean {
    let all = true
    const around = (reach: number, each: (cx: number, cz: number, key: string) => boolean): void => {
      const span = Math.ceil(reach / SCATTER.cell)
      const ex = Math.floor(eye.x / SCATTER.cell)
      const ez = Math.floor(eye.z / SCATTER.cell)
      // Nearest squares first: what is under the wheels matters before what is on the skyline.
      for (let ring = 0; ring <= span; ring++) {
        for (let dz = -ring; dz <= ring; dz++) {
          for (let dx = -ring; dx <= ring; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue
            if (!each(ex + dx, ez + dz, `${ex + dx},${ez + dz}`)) return
          }
        }
      }
    }
    around(REACH.largeFar * this.share, (cx, cz, key) => {
      if (this.rocks.has(key)) return true
      if (rockBudget-- <= 0) {
        all = false
        return false
      }
      this.rocks.set(key, this.strewer.rocks(cx, cz))
      return true
    })
    around(REACH.plants * this.share, (cx, cz, key) => {
      if (this.plants.has(key)) return true
      if (rockBudget-- <= 0) {
        all = false
        return false
      }
      this.plants.set(key, this.strewer.plants(cx, cz))
      return true
    })
    around(KINDS[0].reach * this.share, (cx, cz, key) => {
      if (this.growth.has(key)) return true
      if (growthBudget-- <= 0) {
        all = false
        return false
      }
      this.growth.set(key, this.strewer.growth(cx, cz))
      return true
    })
    return all
  }

  private put(list: List, x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw: number, lean: number): void {
    if (list.count >= list.mesh.instanceMatrix.count) return
    this.turn.setFromEuler(this.euler.set(lean, yaw, lean * 0.6, 'YXZ'))
    list.mesh.setMatrixAt(list.count++, this.matrix.compose(this.place.set(x, y, z), this.turn, this.scale.set(sx, sy, sz)))
  }

  private fill(eye: Vector3, car: { x: number; z: number }): void {
    this.filled.copy(eye)
    this.stale = false
    const lists = [...this.large, ...this.medium, ...this.far, ...this.small, ...this.pebbles, ...this.shrubFine, ...this.shrubFar, this.tufts, ...this.stumps.filter((l): l is List => l !== null)]
    for (const list of lists) list.count = 0
    const share = this.share
    // Shrinking into the ground over the last eighth of its reach.
    const fade = (distance: number, reach: number): number => Math.min(1, Math.max(0, (reach - distance) / (reach * 0.125)))
    const keep = (REACH.largeFar * share) / SCATTER.cell + 3
    const ex = eye.x / SCATTER.cell
    const ez = eye.z / SCATTER.cell
    const wanted = new Set<string>()

    for (const [key, rocks] of this.rocks) {
      const [cx, cz] = key.split(',').map(Number)
      if (Math.max(Math.abs(cx + 0.5 - ex), Math.abs(cz + 0.5 - ez)) > keep) {
        this.rocks.delete(key)
        continue
      }
      for (let k = 0; k + SCATTER.rock - 1 < rocks.length; k += SCATTER.rock) {
        const x = rocks[k]
        const z = rocks[k + 2]
        const size = rocks[k + 3]
        const shape = rocks[k + 6]
        const distance = Math.hypot(x - eye.x, z - eye.z)
        if (size >= SCATTER.solid && this.solidOn) {
          const away = Math.hypot(x - car.x, z - car.z)
          const id = `${key},${k}`
          if (away < REACH.solid[0] || (away < REACH.solid[1] && this.solids.has(id))) {
            wanted.add(id)
            if (!this.solids.has(id)) this.harden(id, rocks, k)
          }
        }
        let list: List
        let reach: number
        if (size < 0.55) {
          reach = (REACH.small + size * 130) * share
          list = this.small[shape]
        } else if (size < 1.5) {
          reach = REACH.mediumFar * share
          list = distance < REACH.mediumFine * share ? this.medium[shape] : this.far[shape]
        } else {
          reach = REACH.largeFar * share
          list = distance < REACH.largeFine * share ? this.large[shape] : this.far[shape]
        }
        if (distance >= reach) continue
        const s = size * fade(distance, reach)
        this.put(list, x, rocks[k + 1], z, s, s, s, rocks[k + 4], rocks[k + 5])
      }
    }
    const plant = (held: Float32Array, k: number, id: string): void => {
      const kind = KINDS[held[k + 5]]
      const distance = Math.hypot(held[k] - eye.x, held[k + 2] - eye.z)
      const size = held[k + 3]
      if (this.broken.has(id)) {
        // Felled, its stump is all that stands; flattened, it lies spread on the ground it grew from.
        const left = this.stumps[held[k + 5]]
        if (left) {
          if (distance < 160 * share) this.put(left, held[k], held[k + 1], held[k + 2], size, size, size, held[k + 4], 0)
        } else if (distance < kind.near * share * 1.5) this.put(this.shrubFine[held[k + 5]], held[k], held[k + 1], held[k + 2], size * 1.25, size * 0.2, size * 1.25, held[k + 4], 0.3)
        return
      }
      if (kind.trunk && this.solidOn) {
        const away = Math.hypot(held[k] - car.x, held[k + 2] - car.z)
        if (away < REACH.solid[0] || (away < REACH.solid[1] && this.solids.has(id))) {
          wanted.add(id)
          if (!this.solids.has(id)) this.solids.set(id, this.physics.createCollider(this.rapier.ColliderDesc.cylinder((kind.trunk[1] * size) / 2, kind.trunk[0] * size).setTranslation(held[k], held[k + 1] + (kind.trunk[1] * size) / 2, held[k + 2]).setFriction(0.6)))
        }
      }
      const reach = kind.reach * share
      if (distance >= reach) return
      const s = size * fade(distance, reach)
      this.put(distance < kind.near * share ? this.shrubFine[held[k + 5]] : this.shrubFar[held[k + 5]], held[k], held[k + 1], held[k + 2], s, s * (0.85 + (k % 5) * 0.06), s, held[k + 4], 0)
    }
    const far = (REACH.plants * share) / SCATTER.cell + 2
    for (const [key, plants] of this.plants) {
      const [cx, cz] = key.split(',').map(Number)
      if (Math.max(Math.abs(cx + 0.5 - ex), Math.abs(cz + 0.5 - ez)) > far) {
        this.plants.delete(key)
        continue
      }
      for (let k = 0; k + SCATTER.shrub - 1 < plants.length; k += SCATTER.shrub) plant(plants, k, `p${key},${k}`)
    }
    for (const [id, collider] of this.solids) {
      if (wanted.has(id)) continue
      this.physics.removeCollider(collider, false)
      this.solids.delete(id)
    }

    const near = (KINDS[0].reach * share) / SCATTER.cell + 2
    for (const [key, grown] of this.growth) {
      const [cx, cz] = key.split(',').map(Number)
      if (Math.max(Math.abs(cx + 0.5 - ex), Math.abs(cz + 0.5 - ez)) > near) {
        this.growth.delete(key)
        continue
      }
      const { shrubs, tufts, gravel } = grown
      for (let k = 0; k + SCATTER.shrub - 1 < shrubs.length; k += SCATTER.shrub) plant(shrubs, k, `g${key},${k}`)
      // A square further off than its small things are drawn at all is not looked into.
      if (Math.max(Math.abs(cx + 0.5 - ex), Math.abs(cz + 0.5 - ez)) * SCATTER.cell > (REACH.gravel + 45) * share + SCATTER.cell) continue
      for (let k = 0; k + SCATTER.gravel - 1 < gravel.length; k += SCATTER.gravel) {
        const distance = Math.hypot(gravel[k] - eye.x, gravel[k + 2] - eye.z)
        const reach = (REACH.gravel + gravel[k + 3] * 110) * share
        if (distance >= reach) continue
        const s = gravel[k + 3] * fade(distance, reach)
        this.put((gravel[k + 3] < 0.2 ? this.pebbles : this.small)[(k / SCATTER.gravel) % 3], gravel[k], gravel[k + 1], gravel[k + 2], s, s, s, gravel[k + 4], (gravel[k + 4] % 0.5) - 0.25)
      }
      for (let k = 0; k + SCATTER.tuft - 1 < tufts.length; k += SCATTER.tuft) {
        const distance = Math.hypot(tufts[k] - eye.x, tufts[k + 2] - eye.z)
        const reach = REACH.tuft * share
        if (distance >= reach) continue
        const s = tufts[k + 3] * fade(distance, reach)
        this.put(this.tufts, tufts[k], tufts[k + 1], tufts[k + 2], s * 1.5, s, s * 1.5, tufts[k + 4], 0)
      }
    }

    for (const list of lists) {
      // A draw with nothing in it keeps one thing of no size, so its shaders exist before they are needed.
      if (list.count === 0) list.mesh.setMatrixAt(0, this.matrix.makeScale(0, 0, 0))
      list.mesh.count = Math.max(1, list.count)
      list.mesh.instanceMatrix.needsUpdate = true
    }
  }

  private harden(id: string, rocks: Float32Array, k: number): void {
    const size = rocks[k + 3]
    const hull = this.shapes[rocks[k + 6]].hull
    const points = new Float32Array(hull.length)
    for (let i = 0; i < hull.length; i++) points[i] = hull[i] * size
    const desc = this.rapier.ColliderDesc.convexHull(points)
    if (!desc) return
    this.turn.setFromEuler(this.euler.set(rocks[k + 5], rocks[k + 4], rocks[k + 5] * 0.6, 'YXZ'))
    this.solids.set(id, this.physics.createCollider(desc.setTranslation(rocks[k], rocks[k + 1], rocks[k + 2]).setRotation({ x: this.turn.x, y: this.turn.y, z: this.turn.z, w: this.turn.w }).setFriction(0.7)))
  }

  dispose(): void {
    this.enable(false)
    for (const { body, shown } of this.lying) {
      this.physics.removeRigidBody(body)
      this.group.remove(shown)
    }
    this.lying.length = 0
    for (const child of this.group.children) (child as InstancedMesh).geometry.dispose()
  }
}
