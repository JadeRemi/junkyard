import { attribute, dFdx, dFdy, exp, float, inverseSqrt, max, min, mix, mrt, mx_noise_float, normalViewGeometry, normalWorldGeometry, positionView, positionViewDirection, positionWorld, smoothstep, step, texture, uv, vec3, vec4 } from 'three/tsl'
import type RAPIER from '@dimforge/rapier3d-compat'
import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, type Material } from 'three/webgpu'
import { cragMaterial, sheerStone } from '../render/materials/stone'
import { mossy, roadMaterial, surfaceDetail, surfaceMaterial } from '../render/materials/surface'
import { BoxSoup, joinArrays, type MeshArrays } from '../world/build/boxes'
import { MODULE, SKINS } from '../world/build/building'
import { backBuilding, cityInSteps, LOT } from '../world/build/city'
import { buildRamps } from '../world/build/ramp'
import { buildSpans } from '../world/build/span'
import type { Ramp } from '../world/gen/ramps'
import { buildGround, buildLane, buildRoad, openingsFor, type LaneJoin } from '../world/build/road'
import { buildSites, PROP_SKINS } from '../world/build/sites'
import { buildWater } from '../world/build/water'
import { waterMaterial } from '../render/water'
import { containerMaterial } from '../render/materials/container'
import { Containers } from './containers'
import { Fences } from './fences'
import { clearGrid, strewer } from '../world/gen/scatter'
import type { WorldData } from '../world/gen/types'
import { cragSource } from '../world/volume/crag'
import { CityLod } from './citylod'
import { GroundTiles } from './ground'
import { BEYOND, buildBeyond } from '../world/build/ground'
import { Crags } from './crags'
import { leafMassMaterial, Scatter, scrubMaterial } from './scatter'
import { LooseProps } from './loose'
import type { Materials } from './materials'

export interface WorldScene {
  group: Group
  /** Turns the level's collision on or off. */
  solid(on: boolean): void
  /** Collider handle of the open ground, to tell earth from road under a tyre. */
  ground: number
  /** Everything that can be knocked over, drawn and made solid. */
  loose: LooseProps
  /** How deep a hole in the road is at a point, metres; 0 where the surface is whole. */
  dip(x: number, z: number): number
  /** Every building's footprint — centre x, z, half depth, half frontage, turn — for the map. */
  lots: Float32Array
  /** Measures what the physics spends its step on, destroying the level's collision as it goes. */
  probe(): Record<string, number>
  /** Metres from a point to the nearest building. */
  builtNear(x: number, z: number): number
  /** Tells the level where the car is, so that only what is near it is solid. */
  focus(x: number, z: number): void
  /** The city's chunks, drawn in full only near the eye. */
  city: CityLod
  /** The ground's tiles, which need to know where the eye is. */
  tiles: GroundTiles
  /** Whether a point on the ground lies on an old road or a street. */
  paved(x: number, z: number): boolean
  /** The solid rock of the faces: overhangs, ledges and hollows, made and made solid round the car. */
  crags: Crags
  /** Rocks, scrub and grass over the wastes, drawn and made solid round the car. */
  scatter: Scatter
  /** The megastructures: for each, the middle of its first bay, the height of its underside, and where its first ramp starts and ends. */
  megas: Array<{ figure: string; x: number; z: number; base: number; bays: number; ramp: number[] | null }>
  /** Where streets cross and where footbridges stand, for looking at them. */
  places: { crossings: Array<{ x: number; y: number; z: number }>; bridges: Array<{ x: number; z: number; top: number; under: number }> }
  /** One free-standing rock of the level — an arched one if there is any — for looking at. */
  stack: { x: number; z: number; foot: number; tall: number; arch: boolean } | null
  /** Where walls have been opened, three numbers each. */
  breaches: number[]
  /** Buildings gone green, six numbers each (x, foot, z, turn, half depth, half front), and how many leaves the city has. */
  green: { buildings: number[]; leaves: number }
  /** The shipping containers: drawn round the eye, the loose ones given bodies near the car. */
  containers: Containers
  /** The fences of the high ground: drawn, and brought down by a car. */
  fences: Fences
  /** Every ramp with the one sheet its tyres run on. */
  ramps: Array<{ ramp: Ramp; collider: RAPIER.Collider }>
  /** Pieces of water drawn. */
  waters: number
}

/**
 * What is seen through a hole in a wall. The hole is a flat face, but it is drawn as the rooms behind
 * it: for every point, the line of sight is followed in to whichever it meets first — the floor or
 * the ceiling of its storey, the wall between two rooms, or the back wall with its doorway — and
 * that is what is shown, darker the deeper in it lies. The storeys are the building's own: the face's
 * UVs are metres along the wall and up it. At the face itself each floor shows as the broken edge of its slab.
 */
function hollowMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ roughness: 1, metalness: 0 })
  const at = uv()
  const face = normalViewGeometry
  const dp1 = dFdx(positionView)
  const dp2 = dFdy(positionView)
  const du1 = dFdx(at)
  const du2 = dFdy(at)
  const p2n = dp2.cross(face)
  const np1 = face.cross(dp1)
  const tangent = p2n.mul(du1.x).add(np1.mul(du2.x))
  const bitangent = p2n.mul(du1.y).add(np1.mul(du2.y))
  const unit = inverseSqrt(max(tangent.dot(tangent), bitangent.dot(bitangent)).max(1e-12))
  const eye = positionViewDirection
  const along = eye.dot(tangent.mul(unit)).negate()
  const up = eye.dot(bitangent.mul(unit)).negate()
  const inward = eye.dot(face).max(0.05)
  const room = MODULE * 2
  const deep = 5.5
  const cu = at.x.div(room).fract()
  const cv = at.y.div(MODULE).fract()
  const toSide = mix(cu, cu.oneMinus(), step(0, along)).mul(room).div(along.abs().max(1e-4))
  const toFloor = mix(cv, cv.oneMinus(), step(0, up)).mul(MODULE).div(up.abs().max(1e-4))
  const toBack = float(deep).div(inward)
  const reach = min(toSide, min(toFloor, toBack))
  const depth = reach.mul(inward)
  const hitU = at.x.add(along.mul(reach))
  const hitV = at.y.add(up.mul(reach))
  const onBack = step(toBack, min(toSide, toFloor))
  const onFloor = step(toFloor, toSide).mul(onBack.oneMinus())
  const onSide = onBack.oneMinus().mul(onFloor.oneMinus())
  const mottle = mx_noise_float(vec3(hitU, hitV, depth).mul(1.9)).mul(0.3).add(mx_noise_float(vec3(hitU, hitV, depth).mul(7.3)).mul(0.12)).add(0.75)
  // Underfoot it is pale with dust and what came off the ceiling; overhead it is bare dark concrete.
  const floorTone = mix(vec3(0.46, 0.4, 0.34), vec3(0.2, 0.2, 0.205), step(0, up))
  const bu = hitU.div(room).fract()
  const bv = hitV.div(MODULE).fract()
  const door = step(0.38, bu).mul(step(bu, 0.6)).mul(step(bv, 0.7))
  const backTone = mix(vec3(0.3, 0.295, 0.28), vec3(0.02, 0.02, 0.02), door)
  const tone = floorTone.mul(onFloor).add(vec3(0.36, 0.355, 0.34).mul(onSide)).add(backTone.mul(onBack)).mul(mottle)
  // Daylight reaches a few metres in and no further; the corners where two surfaces meet get least of it.
  const corner = smoothstep(0, 0.16, min(min(bu, bu.oneMinus()).mul(room / MODULE), min(bv, bv.oneMinus()))).mul(0.45).add(0.55)
  const lit = exp(depth.mul(-0.3)).mul(0.85).add(0.15).mul(corner)
  const slab = step(0.925, cv)
  const broken = mx_noise_float(vec3(at.x.mul(4.1), at.y.mul(9), 3.7)).mul(0.25).add(0.8)
  material.colorNode = mix(tone.mul(lit), vec3(0.42, 0.41, 0.39).mul(broken), slab)
  return material
}

/** Boards up the board-marked tile: four metres of boards fifteen centimetres wide. */
const BOARDS = 27

/** Called between pieces of work with what is being built and how far along the whole build is, 0..1. */
export type Progress = (stage: string, share: number) => Promise<void>

function geometry(arrays: MeshArrays, computeNormals: boolean): BufferGeometry {
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(arrays.positions, 3))
  g.setAttribute('uv', new BufferAttribute(arrays.uvs, 2))
  g.setIndex(new BufferAttribute(arrays.indices, 1))
  if (arrays.colors) g.setAttribute('color', new BufferAttribute(arrays.colors, 3))
  if (computeNormals) g.computeVertexNormals()
  else g.setAttribute('normal', new BufferAttribute(arrays.normals, 3))
  return g
}

/**
 * The generated level made visible and solid: ground, the three highways with their concrete, the
 * city, and everything standing in the wastes. Built a piece at a time so a loading screen can keep
 * moving.
 */
export async function buildWorldScene(world: WorldData, materials: Materials, physics: RAPIER.World, rapier: typeof RAPIER, progress: Progress): Promise<WorldScene> {
  const group = new Group()
  const colliders: RAPIER.Collider[] = []
  // Boxes — building footings, site props — exist for the physics only near the car. There are
  // thousands; the physics pays for every collider it holds on every step, and nothing three
  // kilometres off can be driven into. Each square of the map keeps the description of its boxes
  // and makes them real when the car comes within two squares, and unmakes them when it has gone.
  const SECTOR = 160
  interface Box {
    x: number
    y: number
    z: number
    hx: number
    hy: number
    hz: number
    yaw: number
    rot?: { x: number; y: number; z: number; w: number }
  }
  const sectors = new Map<string, Box[]>()
  const made = new Map<string, RAPIER.Collider[]>()
  const box = (b: Box): void => {
    const key = `${Math.floor(b.x / SECTOR)},${Math.floor(b.z / SECTOR)}`
    const list = sectors.get(key)
    if (list) list.push(b)
    else sectors.set(key, [b])
  }
  let at = ''
  let solidOn = false
  const focus = (x: number, z: number, force = false): void => {
    const cx = Math.floor(x / SECTOR)
    const cz = Math.floor(z / SECTOR)
    if (!force && at === `${cx},${cz}`) return
    at = `${cx},${cz}`
    const wanted = new Set<string>()
    if (solidOn) for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) wanted.add(`${cx + dx},${cz + dz}`)
    for (const [key, list] of made) {
      if (wanted.has(key)) continue
      for (const c of list) physics.removeCollider(c, false)
      made.delete(key)
    }
    for (const key of wanted) {
      if (made.has(key)) continue
      const list = sectors.get(key)
      if (!list) continue
      made.set(
        key,
        list.map((b) => physics.createCollider(rapier.ColliderDesc.cuboid(b.hx, b.hy, b.hz).setTranslation(b.x, b.y, b.z).setRotation(b.rot ?? { x: 0, y: Math.sin(b.yaw / 2), z: 0, w: Math.cos(b.yaw / 2) }).setFriction(0.5))),
      )
    }
  }
  const add = (arrays: MeshArrays, material: Material, normals: boolean, casts: boolean): Mesh | null => {
    if (arrays.indices.length === 0) return null
    const mesh = new Mesh(geometry(arrays, normals), material)
    mesh.castShadow = casts
    mesh.receiveShadow = true
    group.add(mesh)
    return mesh
  }
  const mesh = (vertices: Float32Array, indices: Uint32Array): RAPIER.Collider => {
    // Welded and with internal edges fixed: otherwise a body sliding along a wall or over the ground
    // catches on the seam between every pair of triangles as if each were a step.
    const collider = physics.createCollider(rapier.ColliderDesc.trimesh(vertices, indices, rapier.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(0.5).setEnabled(false))
    colliders.push(collider)
    return collider
  }

  await progress('Ground', 0)
  const ground = buildGround(world.terrain, 2)
  // Drawn as tiles with levels of detail; the one coarse mesh above is only what the car stands on.
  const broken = materials.set('rock')
  const tiles = new GroundTiles(
    world.terrain,
    surfaceMaterial(materials.set('earth'), {
      porosity: 0.9,
      scatter: true,
      // In the city the ground is what a city leaves: grey, trodden, the colour of concrete dust — not open desert.
      overlay: (shading) => {
        const built = smoothstep(0.34, 0.6, attribute('color', 'vec3').x)
        const grey = shading.albedo.r.add(shading.albedo.g).add(shading.albedo.b).div(3)
        const urban = mix(shading.albedo, vec3(grey, grey, grey.mul(1.03)).mul(0.78).add(0.015), built.mul(0.9))
        // Rock faces show their beds: bands of colour a bed thick, a little uneven, darker where a hard bed overhangs a soft one.
        // Scree under them is the same stone broken small, paler and duller.
        const face = attribute('color', 'vec3').y
        const bare = smoothstep(0.55, 0.95, face)
        // Round the foot of solid rock the ground is the rock's own grit, so that where the rock comes up through it no line shows.
        const scree = smoothstep(0.12, 0.45, face).mul(float(1).sub(bare)).max(smoothstep(0.02, 0.5, attribute('color', 'vec3').z).mul(float(1).sub(bare)).mul(1.1))
        // Scree is not dried mud: it is the face's own stone lying broken, every piece its own tone, with grit between.
        const rubble = texture(broken.colour, positionWorld.xz.div(broken.tileMetres * 0.7)).rgb
        const pieces = mx_noise_float(positionWorld.xz.mul(5.7)).mul(0.5).add(mx_noise_float(positionWorld.xz.mul(19)).mul(0.3)).add(1)
        const fallen = rubble.mul(rubble).mul(pieces).mul(vec3(1.25, 1.12, 1))
        const sheer = sheerStone(broken).albedo
        const dry = mix(mix(urban, fallen, scree.mul(0.9)), sheer, bare)
        // By water the ground is the water's: damp and dark up the bank, then a strand of the river's own stones,
        // ragged at its edge, and under the water fine dark silt where it is deep.
        const shore = attribute('shore', 'float')
        const ragged = mx_noise_float(positionWorld.xz.mul(0.21)).mul(0.14).add(mx_noise_float(positionWorld.xz.mul(1.3)).mul(0.05))
        const damp = smoothstep(0.15, 0.9, shore.add(ragged))
        const strand = smoothstep(0.72, 0.98, shore.add(ragged.mul(1.6)))
        const silted = smoothstep(1.25, 1.85, shore.add(ragged))
        const stones = rubble.mul(rubble).mul(pieces).mul(vec3(1.02, 0.98, 0.9)).mul(0.8)
        const ground = mix(mix(mix(dry, dry.mul(vec3(0.5, 0.47, 0.43)), damp), stones, strand.mul(0.92)), vec3(0.05, 0.047, 0.036), silted.mul(0.85))
        // The dried mud's cracks have no place on a rock face or among fallen stone.
        return { ...shading, albedo: ground, roughness: mix(mix(shading.roughness, float(0.93), bare), float(0.55), damp.mul(0.7)), relief: float(1).sub(bare.mul(0.9)).sub(scree.mul(0.6)).sub(strand.mul(0.7)).clamp(0.08, 1) }
      },
    }),
  )
  group.add(tiles.group)
  // The edge of the map: the land carries on past it to the haze, and the car is stopped just short of it.
  {
    const far = buildBeyond(world.terrain)
    const g = geometry(far, false)
    g.setAttribute('shore', new BufferAttribute(far.shores!, 1))
    const beyond = new Mesh(g, tiles.material)
    beyond.receiveShadow = true
    group.add(beyond)
  }
  const groundCollider = mesh(ground.positions, ground.indices)
  {
    const at = world.size / 2 - BEYOND.wall
    for (const [x, z, hx, hz] of [[at + 2, 0, 2, world.size / 2], [-at - 2, 0, 2, world.size / 2], [0, at + 2, world.size / 2, 2], [0, -at - 2, world.size / 2, 2]]) {
      colliders.push(physics.createCollider(rapier.ColliderDesc.cuboid(hx, 1500, hz).setTranslation(x, 0, z).setFriction(0.1).setEnabled(false)))
    }
  }
  // What lies on the land: the stone of the faces, broken off. Each rock shows its own beds, is darker in its
  // hollows and at its foot, and carries the dust of the ground on whatever of it faces the sky.
  const rock = cragSource(world.seed, world.terrain)
  const scatter = new Scatter(
    strewer(world.seed, world.terrain, clearGrid(world), rock, clearGrid({ ...world, terrain: undefined })),
    surfaceMaterial(materials.set('rock'), {
      porosity: 0.6,
      depth: 0.05,
      overlay: (shading) => {
        const made = attribute('color', 'vec3')
        const bedded = shading.albedo.mul(mix(vec3(0.8, 0.72, 0.68), vec3(1.14, 1.05, 0.96), made.y)).mul(made.x.mul(0.75).add(0.25))
        const settled = smoothstep(0.5, 0.92, normalWorldGeometry.y).mul(smoothstep(-0.35, 0.3, mx_noise_float(positionWorld.mul(2.3))))
        return { ...shading, albedo: mix(bedded, vec3(0.21, 0.16, 0.105), settled.mul(0.6)), roughness: mix(shading.roughness, float(0.96), settled) }
      },
    }),
    physics,
    rapier,
  )
  group.add(scatter.group)
  const crags = new Crags(rock, world.seed, world.terrain, cragMaterial(broken), physics, rapier)
  group.add(crags.group)

  // Cast in lifts a metre high: the copy laid over it is two lifts up, so its seams fall on the tile's own.
  const concrete = surfaceMaterial(materials.set('cast'), { scatter: true, scatterBy: [0.37, 0.5] })
  concrete.side = DoubleSide
  const pier = surfaceMaterial(materials.set('board'), { strips: BOARDS })
  const steel = surfaceMaterial(materials.set('plate'), { porosity: 0.2 })
  const openings = openingsFor(world.roads, world.exits)
  for (let r = 0; r < world.roads.length; r++) {
    await progress('Highways', 0.12 + (r / world.roads.length) * 0.3)
    const road = world.roads[r]
    const lanes = Math.floor((road.width - 1.5) / 3.75)
    const built = buildRoad(road, world.terrain, openings[r])
    add(built.surface, roadMaterial(materials.set('asphalt'), { width: road.width, lanes, laneWidth: 3.75, decays: true }), true, true)
    add(built.structure, concrete, true, true)
    const piers = built.piers.arrays()
    add(piers, pier, false, true)
    // Piers, abutments, rails and the closed ends of parapets stop a car as the deck does.
    if (piers.indices.length > 0) mesh(piers.positions, piers.indices)
    if (!built.joints.empty) add(built.joints.arrays(), steel, false, false)
    mesh(built.collision.vertices, built.collision.indices)
  }

  // Old roads out to the sites: the same asphalt, narrower, lying on the ground.
  const lane = roadMaterial(materials.set('asphalt'), { width: 6.5, lanes: 2, laneWidth: 3, decays: true })
  lane.polygonOffset = true
  lane.polygonOffsetFactor = -2
  lane.polygonOffsetUnits = -2
  const street = roadMaterial(materials.set('asphalt'), { width: 9, lanes: 2, laneWidth: 3.6, decays: true })
  street.polygonOffset = true
  street.polygonOffsetFactor = -2
  street.polygonOffsetUnits = -2
  // Marked wherever a lane lies, so a tyre on the ground can tell tarmac from earth.
  const PAVED = 6
  const pavedCells = Math.ceil(world.size / PAVED)
  const pavedGrid = new Uint8Array(pavedCells * pavedCells)
  const lanes = [
    { kind: 'track' as const, list: world.tracks, material: lane },
    { kind: 'street' as const, list: world.streets, material: street },
  ]
  // Lanes are many and short; drawn one by one they would cost a draw each. They are gathered by district.
  const DISTRICT = 768
  // Which ends of lanes meet nothing: every point of every lane and highway is put in squares, and an end with no
  // point of another lane or of a highway near it is a loose one — the tarmac there runs out, it is not cut off.
  const MEET = 24
  const met = new Map<string, number[]>()
  const note = (x: number, z: number, owner: number): void => {
    const key = `${Math.floor(x / MEET)},${Math.floor(z / MEET)}`
    const held = met.get(key)
    if (held) held.push(x, z, owner)
    else met.set(key, [x, z, owner])
  }
  lanes.forEach(({ list }, l) => list.forEach((one, index) => {
    // Between its stations too, a few metres apart: another lane may end against its side, between two of them.
    for (let i = 0; i < one.count; i++) {
      note(one.x[i], one.z[i], l * 100000 + index)
      if (i + 1 === one.count) continue
      const pieces = Math.ceil(Math.hypot(one.x[i + 1] - one.x[i], one.z[i + 1] - one.z[i]) / 6)
      for (let p = 1; p < pieces; p++) note(one.x[i] + ((one.x[i + 1] - one.x[i]) * p) / pieces, one.z[i] + ((one.z[i + 1] - one.z[i]) * p) / pieces, l * 100000 + index)
    }
  }))
  world.roads.forEach((road) => {
    for (let i = 0; i < road.count; i++) note(road.x[i], road.z[i], -1)
  })
  const alone = (x: number, z: number, owner: number): boolean => {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const held = met.get(`${Math.floor(x / MEET) + dx},${Math.floor(z / MEET) + dz}`)
        if (!held) continue
        for (let k = 0; k < held.length; k += 3) if (held[k + 2] !== owner && Math.hypot(held[k] - x, held[k + 1] - z) < (held[k + 2] < 0 ? 30 : 16)) return false
      }
    }
    return true
  }
  for (const [l, { kind, list, material }] of lanes.entries()) {
    const surfaces = new Map<string, MeshArrays[]>()
    const walls: MeshArrays[] = []
    list.forEach((one, index) => {
      const joins: LaneJoin[] = world.exits.filter((e) => e.kind === kind && e.lane === index).map((e) => ({ end: e.end, road: world.roads[e.road], station: e.station }))
      const last = one.count - 1
      const built = buildLane(one, world.terrain, joins, [alone(one.x[0], one.z[0], l * 100000 + index), alone(one.x[last], one.z[last], l * 100000 + index)])
      const mid = Math.floor(one.count / 2)
      const key = `${Math.floor(one.x[mid] / DISTRICT)},${Math.floor(one.z[mid] / DISTRICT)}`
      if (!surfaces.has(key)) surfaces.set(key, [])
      // A lane that lies wholly under a highway has no ribbon of its own, and nothing to say of its wear.
      if (built.surface.indices.length > 0) surfaces.get(key)!.push(built.surface)
      if (built.sides.indices.length > 0) walls.push(built.sides)
      if (built.collision.indices.length > 0) mesh(built.collision.vertices, built.collision.indices)
      const reach = Math.ceil((one.width / 2 + 1) / PAVED)
      for (let i = 0; i < one.count; i++) {
        const gx = Math.floor((one.x[i] + world.size / 2) / PAVED)
        const gz = Math.floor((one.z[i] + world.size / 2) / PAVED)
        for (let dz = -reach; dz <= reach; dz++) {
          for (let dx = -reach; dx <= reach; dx++) {
            const cx = gx + dx
            const cz = gz + dz
            if (cx >= 0 && cz >= 0 && cx < pavedCells && cz < pavedCells) pavedGrid[cz * pavedCells + cx] = 1
          }
        }
      }
    })
    for (const parts of surfaces.values()) if (parts.length > 0) add(joinArrays(parts), material, true, false)
    if (walls.length > 0) add(joinArrays(walls), concrete, true, true)
  }

  // Potholes: each a ragged dark patch on the road where the surface has gone, and — for the car — a real hole of its depth.
  const HOLES = 4
  const holes = new Map<string, typeof world.potholes>()
  if (world.potholes.length > 0) {
    const positions = new Float32Array(world.potholes.length * 12)
    const uvs = new Float32Array(world.potholes.length * 8)
    const indices = new Uint32Array(world.potholes.length * 6)
    world.potholes.forEach((hole, k) => {
      const half = hole.radius * 1.45
      const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]]
      corners.forEach(([a, b], c) => {
        positions.set([hole.x + a * half, hole.y + 0.016, hole.z + b * half], k * 12 + c * 3)
        uvs.set([a, b], k * 8 + c * 2)
      })
      indices.set([k * 4, k * 4 + 2, k * 4 + 1, k * 4 + 1, k * 4 + 2, k * 4 + 3], k * 6)
      const reach = Math.ceil(hole.radius / HOLES)
      for (let dz = -reach; dz <= reach; dz++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const key = `${Math.floor(hole.x / HOLES) + dx},${Math.floor(hole.z / HOLES) + dz}`
          const list = holes.get(key)
          if (list) list.push(hole)
          else holes.set(key, [hole])
        }
      }
    })
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(positions, 3))
    g.setAttribute('uv', new BufferAttribute(uvs, 2))
    g.setIndex(new BufferAttribute(indices, 1))
    const broken = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, side: DoubleSide })
    // Its edge is eaten in and out by a noise of the ground itself, so no two holes have the same outline; the
    // bottom is the stone under the road, darker and browner than tarmac, darkest under the near lip.
    const out = uv().length().add(mx_noise_float(positionWorld.xz.mul(3.1)).mul(0.22)).add(mx_noise_float(positionWorld.xz.mul(11)).mul(0.08))
    broken.colorNode = mix(vec3(0.05, 0.04, 0.032), vec3(0.016, 0.014, 0.012), smoothstep(0.25, 0.68, out))
    broken.opacityNode = smoothstep(0.6, 0.72, out).oneMinus().mul(0.9)
    broken.fog = false
    broken.mrtNode = mrt({ velocity: vec4(0, 0, 0, 0) })
    const patches = new Mesh(g, broken)
    patches.renderOrder = 3
    group.add(patches)
  }

  // Water: every river and lake, one material, a few pieces each.
  const wet = buildWater(world.terrain, world.water)
  const waters: Mesh[] = []
  if (wet.length > 0) {
    const surface = waterMaterial()
    for (const piece of wet) {
      const g = new BufferGeometry()
      g.setAttribute('position', new BufferAttribute(piece.positions, 3))
      g.setAttribute('depth', new BufferAttribute(piece.depths, 1))
      g.setAttribute('flow', new BufferAttribute(piece.flows, 3))
      g.setIndex(new BufferAttribute(piece.indices, 1))
      g.computeVertexNormals()
      g.computeBoundingSphere()
      const sheet = new Mesh(g, surface)
      sheet.receiveShadow = true
      sheet.renderOrder = 2
      group.add(sheet)
      waters.push(sheet)
    }
  }

  await progress('City', 0.45)
  // The leaves of a creeper are darker and greener than anything in the wastes, and hang, so the wind takes them further.
  const creeper = { dry: [0.33, 0.25, 0.09] as [number, number, number], green: [0.17, 0.29, 0.085] as [number, number, number] }
  const growth = leafMassMaterial(creeper)
  // Moss is four more looks at a noise for every point of every wall: not on the plainer surfaces.
  const moss = surfaceDetail.level === 'full' ? mossy : undefined
  // The inside of a building seen through a hole in its wall: dark, and nothing more.
  const hollow = hollowMaterial()
  const skins = new Map<(typeof SKINS)[number], Material>(SKINS.map((skin) => [skin, skin === 'growth' ? growth : skin === 'hollow' ? hollow : surfaceMaterial(materials.set(skin), skin === 'panel' ? { modules: 2, overlay: moss } : skin === 'facade' ? { modules: 2, depth: 0.26 } : skin === 'board' ? { strips: BOARDS, overlay: moss } : skin === 'cast' ? { scatter: true, scatterBy: [0.37, 0.5], overlay: moss } : { overlay: moss })]))
  const steps = cityInSteps(world)
  let step = steps.next()
  let paused = performance.now()
  while (!step.done) {
    if (performance.now() - paused > 40) {
      await progress('City', 0.45 + step.value * 0.14)
      paused = performance.now()
    }
    step = steps.next()
  }
  const city = step.value
  const chunks = city.chunks
  const emptySoup = new BoxSoup()
  const emptySoups = Object.fromEntries(SKINS.map((skin) => [skin, emptySoup])) as Record<(typeof SKINS)[number], BoxSoup>
  const cityLod = new CityLod(new Float32Array(city.lots))
  // The tallest roof in each chunk, for deciding what can be seen over what.
  const roofs = new Map<string, number>()
  for (let k = 0; k + LOT - 1 < city.lots.length; k += LOT) {
    const key = `${Math.floor(city.lots[k] / 384)},${Math.floor(city.lots[k + 1] / 384)}`
    roofs.set(key, Math.max(roofs.get(key) ?? -Infinity, city.lots[k + 5]))
  }
  // What is painted on the road where streets cross: on each way in, a row of bars to walk across on and a line to
  // stop at — worn through wherever the tarmac under it is rough, as old paint is.
  if (city.crossings.length > 0) {
    const positions: number[] = []
    const uvs: number[] = []
    const indices: number[] = []
    const bar = (cx: number, cy: number, cz: number, ux: number, uz: number, long: number, wide: number): void => {
      const base = positions.length / 3
      for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        positions.push(cx + (ux * a * long) / 2 - (uz * b * wide) / 2, cy, cz + (uz * a * long) / 2 + (ux * b * wide) / 2)
        uvs.push(a, b)
      }
      indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3)
    }
    for (const c of city.crossings) {
      for (const [dx, dz, own, other] of [[c.ax, c.az, c.aWidth, c.bWidth], [-c.ax, -c.az, c.aWidth, c.bWidth], [c.bx, c.bz, c.bWidth, c.aWidth], [-c.bx, -c.bz, c.bWidth, c.aWidth]]) {
        const out = other / 2 + 2.4
        const bars = Math.floor((own - 0.8) / 1.0)
        for (let k = 0; k < bars; k++) {
          const across = (k - (bars - 1) / 2) * 1.0
          bar(c.x + dx * out - dz * across, c.y + 0.025, c.z + dz * out + dx * across, dx, dz, 2.8, 0.5)
        }
        // The stop line, on the side traffic comes in on.
        bar(c.x + dx * (out + 2.6) - dz * (own / 4), c.y + 0.025, c.z + dz * (out + 2.6) + dx * (own / 4), dx, dz, 0.35, own / 2 - 0.4)
      }
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
    g.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
    g.setIndex(new BufferAttribute(new Uint32Array(indices), 1))
    g.computeVertexNormals()
    const painted = new MeshStandardNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, side: DoubleSide, roughness: 0.82, metalness: 0 })
    const worn = smoothstep(-0.35, 0.2, mx_noise_float(positionWorld.xz.mul(1.3)).add(mx_noise_float(positionWorld.xz.mul(9)).mul(0.45)))
    painted.colorNode = vec3(0.5, 0.49, 0.45).mul(mx_noise_float(positionWorld.xz.mul(23)).mul(0.12).add(0.9))
    painted.opacityNode = worn.mul(0.86)
    const marks = new Mesh(g, painted)
    marks.renderOrder = 3
    marks.receiveShadow = true
    group.add(marks)
  }
  // The ramps up to the megastructures' car decks: each a slab from the ground to the deck, to be driven up.
  for (const mega of city.megas) {
    for (const ramp of mega.ramps) {
      const dx = ramp.x1 - ramp.x0
      const dz = ramp.z1 - ramp.z0
      const length = Math.hypot(dx, dz) || 1
      const sx = (-dz / length) * (ramp.wide / 2)
      const sz = (dx / length) * (ramp.wide / 2)
      const thick = 0.8
      const top = [
        [ramp.x0 - sx, ramp.y0, ramp.z0 - sz],
        [ramp.x0 + sx, ramp.y0, ramp.z0 + sz],
        [ramp.x1 - sx, ramp.y1, ramp.z1 - sz],
        [ramp.x1 + sx, ramp.y1, ramp.z1 + sz],
      ]
      const under = top.map(([x, y, z]) => [x, y - thick, z])
      const soup: number[] = []
      const uvs: number[] = []
      const indices: number[] = []
      const quad = (a: number[], b: number[], c: number[], d: number[], along: number, across: number): void => {
        const base = soup.length / 3
        soup.push(...a, ...b, ...c, ...d)
        uvs.push(0, 0, across, 0, 0, along, across, along)
        indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3)
      }
      const run = Math.hypot(length, ramp.y1 - ramp.y0)
      quad(top[1], top[0], top[3], top[2], run, ramp.wide)
      quad(under[0], under[1], under[2], under[3], run, ramp.wide)
      quad(top[0], under[0], top[2], under[2], run, thick)
      quad(under[1], top[1], under[3], top[3], run, thick)
      quad(under[0], top[0], under[1], top[1], thick, ramp.wide)
      const arrays: MeshArrays = { positions: new Float32Array(soup), normals: new Float32Array(soup.length), uvs: new Float32Array(uvs), indices: new Uint32Array(indices) }
      add(arrays, concrete, true, true)
      // What is driven on is its top, both ways up.
      mesh(new Float32Array([...top[0], ...top[1], ...top[2], ...top[3]]), new Uint32Array([0, 2, 1, 1, 2, 3]))
    }
  }
  // Every part of a building that comes down to the ground is solid.
  for (const s of city.solids) box(s)
  const breaches: number[] = []
  cityLod.detailer = {
    build: backBuilding,
    mesh: (skin, soup) => add(soup.arrays(), skins.get(skin)!, false, true),
    drop: (mesh) => {
      group.remove(mesh)
      ;(mesh as Mesh).geometry.dispose()
    },
  }
  const creeperLeaf = scrubMaterial({ ...creeper, wind: 0.07 })
  let leaves = 0
  for (let c = 0; c < chunks.length; c++) {
    if (performance.now() - paused > 40) {
      await progress('City', 0.59 + (c / chunks.length) * 0.16)
      paused = performance.now()
    }
    const near: Mesh[] = []
    for (const skin of SKINS) {
      const arrays = chunks[c].parts[skin].empty ? null : chunks[c].parts[skin].arrays()
      if (arrays && skin === 'hollow') breaches.push(arrays.positions[0], arrays.positions[1], arrays.positions[2])
      const mesh = arrays ? add(arrays, skins.get(skin)!, false, true) : null
      if (mesh) near.push(mesh)
    }
    const masses: Mesh[] = []
    for (const skin of SKINS) {
      const mesh = chunks[c].back[skin].empty ? null : add(chunks[c].back[skin].arrays(), skins.get(skin)!, false, true)
      if (mesh) masses.push(mesh)
    }
    const backLots = new Float32Array(chunks[c].backLots)
    chunks[c].back = emptySoups
    chunks[c].backLots = []
    const leafy: Array<{ x: number; z: number; mesh: Mesh }> = []
    for (const held of chunks[c].leaves.values()) {
      if (held.soup.empty) continue
      const packed = held.soup.packed()
      const g = new BufferGeometry()
      g.setAttribute('position', new BufferAttribute(packed.positions, 3))
      g.setAttribute('normal', new BufferAttribute(packed.normals, 4, true))
      g.setAttribute('color', new BufferAttribute(packed.colors, 4, true))
      const mesh = new Mesh(g, creeperLeaf)
      mesh.receiveShadow = true
      group.add(mesh)
      leaves += held.soup.triangles / 2
      leafy.push({ x: held.x, z: held.z, mesh })
    }
    chunks[c].leaves.clear()
    cityLod.add(chunks[c].x, chunks[c].z, 192 + 70, roofs.get(`${Math.floor(chunks[c].x / 384)},${Math.floor(chunks[c].z / 384)}`) ?? 600, near, chunks[c].far.empty ? null : add(chunks[c].far.arrays(), skins.get('facade')!, false, true), leafy, masses, backLots)
    // The boxes a chunk was built from are done with once its meshes exist: tens of millions of numbers, let go.
    chunks[c].parts = emptySoups
    chunks[c].far = emptySoup
  }

  await progress('Wastes', 0.78)
  const props = new Map(PROP_SKINS.map((skin) => [skin, surfaceMaterial(materials.set(skin), { porosity: skin === 'sheet' || skin === 'plate' || skin === 'hull' ? 0.2 : 0.85 })]))
  const sites = buildSites(world)
  for (const chunk of sites.chunks) {
    for (const skin of PROP_SKINS) if (!chunk.parts[skin].empty) add(chunk.parts[skin].arrays(), props.get(skin)!, false, true)
  }
  sites.chunks.length = 0
  // Old roads over water: bridges, causeways, and the ruins beside the fords.
  const crossings = buildSpans(world)
  for (const chunk of crossings.chunks) {
    for (const skin of PROP_SKINS) if (!chunk.parts[skin].empty) add(chunk.parts[skin].arrays(), props.get(skin)!, false, true)
  }
  for (const surface of crossings.surfaces) mesh(surface.positions, surface.indices)
  for (const s of crossings.solids) box({ x: s.x, y: s.y, z: s.z, hx: s.sx / 2, hy: s.sy / 2, hz: s.sz / 2, yaw: s.yaw })
  // Ramps: what is drawn of each, the one smooth sheet its tyres run on, and what under it stops a car.
  const ramps = buildRamps(world)
  for (const chunk of ramps.chunks) {
    for (const skin of PROP_SKINS) if (!chunk.parts[skin].empty) add(chunk.parts[skin].arrays(), props.get(skin)!, false, true)
  }
  const rampSheets = ramps.surfaces.map((surface, k) => ({ ramp: world.ramps[k], collider: mesh(surface.positions, surface.indices) }))
  for (const s of ramps.solids) box({ x: s.x, y: s.y, z: s.z, hx: s.sx / 2, hy: s.sy / 2, hz: s.sz / 2, yaw: s.yaw })
  await progress('Wastes', 0.9)
  for (const s of sites.solids) box({ x: s.x, y: s.y, z: s.z, hx: s.sx / 2, hy: s.sy / 2, hz: s.sz / 2, yaw: s.yaw })
  const loose = new LooseProps(group, physics, rapier, [...sites.loose, ...city.loose, ...ramps.loose], materials)
  const fences = new Fences(world.fences, props.get('sheet')!)
  group.add(fences.group)
  const containers = new Containers(world.containers, containerMaterial(), physics, rapier, box)
  group.add(containers.group)
  await progress('Wastes', 1)

  return {
    group,
    solid: (on) => {
      for (const c of colliders) c.setEnabled(on)
      solidOn = on
      focus(Number(at.split(',')[0] || 0) * SECTOR, Number(at.split(',')[1] || 0) * SECTOR, true)
      loose.enable(on)
      containers.enable(on)
      scatter.enable(on)
      crags.enable(on)
    },
    ground: groundCollider.handle,
    loose,
    tiles,
    scatter,
    crags,
    city: cityLod,
    dip: (x, z) => {
      const near = holes.get(`${Math.floor(x / HOLES)},${Math.floor(z / HOLES)}`)
      if (!near) return 0
      let deepest = 0
      for (const hole of near) {
        const d = Math.hypot(hole.x - x, hole.z - z) / hole.radius
        if (d < 1) deepest = Math.max(deepest, hole.depth * (1 - d * d))
      }
      return deepest
    },
    lots: new Float32Array(city.lots),
    megas: city.megas.map((m) => ({ figure: m.figure, x: m.bays[0].x, z: m.bays[0].z, base: m.base, bays: m.bays.length, ramp: m.ramps[0] ? [m.ramps[0].x0, m.ramps[0].y0, m.ramps[0].z0, m.ramps[0].x1, m.ramps[0].y1, m.ramps[0].z1] : null })),
    stack: (() => {
      const all = rock.stacks(-world.size / 2, -world.size / 2, world.size / 2, world.size / 2)
      return all.find((st) => st.arch) ?? all[0] ?? null
    })(),
    places: { crossings: city.crossings.map((c) => ({ x: c.x, y: c.y, z: c.z })), bridges: city.bridges.map((b) => ({ x: b.x, z: b.z, top: b.top, under: b.under })) },
    breaches,
    green: { buildings: city.green, leaves },
    waters: waters.length,
    containers,
    fences,
    ramps: rampSheets,
    probe: () => {
      // Destroys the level's collision a group at a time and times the physics after each: finds what a step is spent on.
      const time = (): number => {
        const t = performance.now()
        for (let i = 0; i < 150; i++) physics.step()
        return (performance.now() - t) / 150
      }
      const out: Record<string, number> = { 'bodies': physics.bodies.len(), 'colliders': physics.colliders.len(), 'ms as built': time() }
      out['loose props with a body'] = loose.bodies
      loose.enable(false)
      out['ms without loose props'] = time()
      let boxes = 0
      for (const list of made.values()) {
        for (const c of list) {
          physics.removeCollider(c, false)
          boxes++
        }
      }
      made.clear()
      out['boxes removed'] = boxes
      out['ms without boxes'] = time()
      for (const c of colliders.slice(1)) physics.removeCollider(c, false)
      out['road and ramp meshes removed'] = colliders.length - 1
      out['ms with the ground only'] = time()
      physics.removeCollider(colliders[0], false)
      out['ms with nothing but the car'] = time()
      return out
    },
    builtNear: (x, z) => {
      let least = Infinity
      for (const s of city.solids) least = Math.min(least, Math.hypot(s.x - x, s.z - z) - Math.max(s.hx, s.hz))
      return least
    },
    focus,
    paved: (x, z) => {
      const gx = Math.floor((x + world.size / 2) / PAVED)
      const gz = Math.floor((z + world.size / 2) / PAVED)
      return gx >= 0 && gz >= 0 && gx < pavedCells && gz < pavedCells && pavedGrid[gz * pavedCells + gx] === 1
    },
  }
}
