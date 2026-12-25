import type RAPIER from '@dimforge/rapier3d-compat'
import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, type Material } from 'three/webgpu'
import { roadMaterial, surfaceMaterial } from '../render/materials/surface'
import { joinArrays, type MeshArrays } from '../world/build/boxes'
import { SKINS } from '../world/build/building'
import { buildCity } from '../world/build/city'
import { buildGround, buildLane, buildRoad, openingsFor, type LaneJoin } from '../world/build/road'
import { buildSites, PROP_SKINS } from '../world/build/sites'
import type { WorldData } from '../world/gen/types'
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
  /** Whether a point on the ground lies on an old road or a street. */
  paved(x: number, z: number): boolean
}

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
  const add = (arrays: MeshArrays, material: Material, normals: boolean, casts: boolean): void => {
    if (arrays.indices.length === 0) return
    const mesh = new Mesh(geometry(arrays, normals), material)
    mesh.castShadow = casts
    mesh.receiveShadow = true
    group.add(mesh)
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
  add(ground, surfaceMaterial(materials.set('earth'), { porosity: 0.9, scatter: true }), true, false)
  const groundCollider = mesh(ground.positions, ground.indices)

  const concrete = surfaceMaterial(materials.set('cast'))
  concrete.side = DoubleSide
  const pier = surfaceMaterial(materials.set('board'))
  const openings = openingsFor(world.roads, world.exits)
  for (let r = 0; r < world.roads.length; r++) {
    await progress('Highways', 0.12 + (r / world.roads.length) * 0.3)
    const road = world.roads[r]
    const lanes = Math.floor((road.width - 1.5) / 3.75)
    const built = buildRoad(road, world.terrain, openings[r])
    add(built.surface, roadMaterial(materials.set('asphalt'), { width: road.width, lanes, laneWidth: 3.75, decays: true }), true, true)
    add(built.structure, concrete, true, true)
    add(built.piers.arrays(), pier, false, true)
    mesh(built.collision.vertices, built.collision.indices)
  }

  // Old roads out to the sites: the same asphalt, narrower, lying on the ground.
  const lane = roadMaterial(materials.set('asphalt'), { width: 6.5, lanes: 2, laneWidth: 3 })
  lane.polygonOffset = true
  lane.polygonOffsetFactor = -2
  lane.polygonOffsetUnits = -2
  const street = roadMaterial(materials.set('asphalt'), { width: 9, lanes: 2, laneWidth: 3.6 })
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
  for (const { kind, list, material } of lanes) {
    const surfaces = new Map<string, MeshArrays[]>()
    const walls: MeshArrays[] = []
    list.forEach((one, index) => {
      const joins: LaneJoin[] = world.exits.filter((e) => e.kind === kind && e.lane === index).map((e) => ({ end: e.end, road: world.roads[e.road], station: e.station }))
      const built = buildLane(one, world.terrain, joins)
      const mid = Math.floor(one.count / 2)
      const key = `${Math.floor(one.x[mid] / DISTRICT)},${Math.floor(one.z[mid] / DISTRICT)}`
      if (!surfaces.has(key)) surfaces.set(key, [])
      surfaces.get(key)!.push(built.surface)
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
    for (const parts of surfaces.values()) add(joinArrays(parts), material, true, false)
    if (walls.length > 0) add(joinArrays(walls), concrete, true, true)
  }

  await progress('City', 0.45)
  const skins = new Map(SKINS.map((skin) => [skin, surfaceMaterial(materials.set(skin))]))
  const city = buildCity(world)
  const chunks = city.chunks
  // Every part of a building that comes down to the ground is solid.
  for (const s of city.solids) {
    const desc = rapier.ColliderDesc.cuboid(s.hx, s.hy, s.hz)
      .setTranslation(s.x, s.y, s.z)
      .setRotation({ x: 0, y: Math.sin(s.yaw / 2), z: 0, w: Math.cos(s.yaw / 2) })
      .setFriction(0.5)
      .setEnabled(false)
    colliders.push(physics.createCollider(desc))
  }
  for (let c = 0; c < chunks.length; c++) {
    if (c % 3 === 0) await progress('City', 0.45 + (c / chunks.length) * 0.3)
    for (const skin of SKINS) if (!chunks[c].parts[skin].empty) add(chunks[c].parts[skin].arrays(), skins.get(skin)!, false, true)
  }

  await progress('Wastes', 0.78)
  const props = new Map(PROP_SKINS.map((skin) => [skin, surfaceMaterial(materials.set(skin), { porosity: skin === 'sheet' || skin === 'plate' || skin === 'hull' ? 0.2 : 0.85 })]))
  const sites = buildSites(world)
  for (const chunk of sites.chunks) {
    for (const skin of PROP_SKINS) if (!chunk.parts[skin].empty) add(chunk.parts[skin].arrays(), props.get(skin)!, false, true)
  }
  await progress('Wastes', 0.9)
  for (const s of sites.solids) {
    const desc = rapier.ColliderDesc.cuboid(s.sx / 2, s.sy / 2, s.sz / 2)
      .setTranslation(s.x, s.y, s.z)
      .setRotation({ x: 0, y: Math.sin(s.yaw / 2), z: 0, w: Math.cos(s.yaw / 2) })
      .setFriction(0.5)
      .setEnabled(false)
    colliders.push(physics.createCollider(desc))
  }
  const loose = new LooseProps(group, physics, rapier, sites.loose, materials)
  await progress('Wastes', 1)

  return {
    group,
    solid: (on) => {
      for (const c of colliders) c.setEnabled(on)
      loose.enable(on)
    },
    ground: groundCollider.handle,
    loose,
    paved: (x, z) => {
      const gx = Math.floor((x + world.size / 2) / PAVED)
      const gz = Math.floor((z + world.size / 2) / PAVED)
      return gx >= 0 && gz >= 0 && gx < pavedCells && gz < pavedCells && pavedGrid[gz * pavedCells + gx] === 1
    },
  }
}
