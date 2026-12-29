import { BufferAttribute, BufferGeometry, Euler, Group, InstancedMesh, Matrix4, Mesh, PlaneGeometry, Quaternion, Vector3, type Material } from 'three/webgpu'
import { stream } from '../core/rng'
import { BoxSoup } from '../world/build/boxes'
import { building, SKINS, type Archetype, type Lot, type Skin } from '../world/build/building'
import { roadMaterial, surfaceMaterial } from '../render/materials/surface'
import { boxInMetres, sphereInMetres } from './geometry'
import type { MaterialName, Materials } from './materials'

/** Scenery repeats every this many metres along the road, so a run down it can loop for ever. */
export const PERIOD = 400
/** Copies of one period laid end to end: four ahead of the looping stretch, one behind. */
const COPIES = [-4, -3, -2, -1, 0, 1]

const WORLD_SEED = 2

export const ROAD = { width: 15, lanes: 3, laneWidth: 3.75 }
const ROAD_LENGTH = PERIOD * COPIES.length
const ROAD_CENTRE = ((COPIES[0] - 1 + COPIES[COPIES.length - 1]) / 2) * PERIOD

export interface World {
  yard: Group
  badlands: Group
  city: Group
  road: Mesh
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Ground height of the waste: flat by the road, broken into low terraces beyond, mesas far out. Repeats along z. */
function wasteHeight(x: number, z: number): number {
  const w = (2 * Math.PI) / PERIOD
  const side = Math.abs(x)
  const rolling =
    7 * Math.sin(w * z + x * 0.013) + 5 * Math.sin(2 * w * z + x * 0.031 + 1.3) + 2.5 * Math.sin(5 * w * z - x * 0.05) + 5 * Math.sin(x * 0.021 + 0.7) + 1.2 * Math.sin(9 * w * z + x * 0.11)
  const mesas = smooth(140, 520, side) * (38 + 30 * Math.sin(w * z + x * 0.004 + 2) + 16 * Math.sin(3 * w * z + x * 0.009))
  const raw = smooth(9, 80, side) * (rolling + 6) + mesas
  const stepped = Math.round(raw / 5) * 5
  return -0.06 + raw + (stepped - raw) * 0.6 * smooth(30, 120, side)
}

function shadowed<T extends Mesh>(mesh: T): T {
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

function repeated(geometry: BufferGeometry, material: Material, place: (copy: number, matrix: Matrix4) => void): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, COPIES.length)
  const matrix = new Matrix4()
  COPIES.forEach((copy, i) => {
    place(copy, matrix)
    mesh.setMatrixAt(i, matrix)
  })
  mesh.instanceMatrix.needsUpdate = true
  mesh.computeBoundingSphere()
  mesh.frustumCulled = false
  return shadowed(mesh)
}

function buildYard(materials: Materials): Group {
  const group = new Group()
  const material = (name: MaterialName) => surfaceMaterial(materials.set(name))
  const add = (geometry: BufferGeometry, name: MaterialName, x: number, y: number, z: number, turn = 0): void => {
    const mesh = shadowed(new Mesh(geometry, name === 'asphalt' ? surfaceMaterial(materials.set(name), { porosity: 0.35, scatter: true }) : material(name)))
    mesh.position.set(x, y, z)
    mesh.rotation.y = turn
    group.add(mesh)
  }

  add(boxInMetres(90, 0.5, 90), 'cast', 0, -0.25, 0)
  const walls: MaterialName[] = ['board', 'panel', 'ribbed', 'cast']
  const wall = { width: 6, height: 4.5, depth: 0.4, gap: 0.35 }
  const span = walls.length * wall.width + (walls.length - 1) * wall.gap
  walls.forEach((name, i) => add(boxInMetres(wall.width, wall.height, wall.depth), name, -span / 2 + wall.width / 2 + i * (wall.width + wall.gap), wall.height / 2, -4))
  add(sphereInMetres(0.8), 'panel', -2.2, 0.8, 0.5)
  add(boxInMetres(1.4, 1.1, 1.4), 'board', 2.4, 0.55, 0.8, 0.5)
  add(boxInMetres(0.6, 3.2, 0.6), 'ribbed', 5.2, 1.6, -0.6, 0.3)
  add(boxInMetres(8, 0.16, 8), 'asphalt', -8, 0.08, 4)
  add(boxInMetres(8, 0.16, 8), 'earth', 9.5, 0.08, 4)
  add(boxInMetres(8, 6.4, 0.4), 'facade', -16.6, 3.2, -1.5, 0.9)
  return group
}

function buildBadlands(materials: Materials): Group {
  const group = new Group()
  const rng = stream(WORLD_SEED, 'badlands')

  const ground = new PlaneGeometry(1800, ROAD_LENGTH, 220, 320)
  ground.rotateX(-Math.PI / 2)
  ground.translate(0, 0, ROAD_CENTRE)
  const position = ground.getAttribute('position')
  const uv = ground.getAttribute('uv')
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i)
    const z = position.getZ(i)
    position.setY(i, wasteHeight(x, z))
    uv.setXY(i, x, z)
  }
  ground.computeVertexNormals()
  const earth = new Mesh(ground, surfaceMaterial(materials.set('earth'), { porosity: 0.9, scatter: true }))
  earth.receiveShadow = true
  group.add(earth)

  const shapes: Array<{ size: [number, number, number]; material: MaterialName; count: number; upright: boolean }> = [
    { size: [1.3, 0.55, 0.9], material: 'cast', count: 34, upright: false },
    { size: [2.8, 0.32, 1.5], material: 'panel', count: 22, upright: false },
    { size: [0.5, 0.5, 2.6], material: 'board', count: 20, upright: false },
    { size: [3.2, 1.7, 0.35], material: 'ribbed', count: 12, upright: false },
    { size: [7.5, 4.2, 0.4], material: 'facade', count: 5, upright: true },
    { size: [1.1, 5.5, 1.1], material: 'board', count: 5, upright: true },
  ]
  const q = new Quaternion()
  const euler = new Euler()
  const scale = new Vector3(1, 1, 1)
  const at = new Vector3()
  for (const shape of shapes) {
    const geometry = boxInMetres(...shape.size)
    const material = surfaceMaterial(materials.set(shape.material))
    for (let n = 0; n < shape.count; n++) {
      const side = rng() < 0.5 ? -1 : 1
      const x = side * (shape.upright ? 22 + rng() * 150 : 9.5 + rng() ** 1.8 * 170)
      const z = -rng() * PERIOD
      const sink = shape.upright ? shape.size[1] * (0.3 + rng() * 0.15) : shape.size[1] * (0.05 + rng() * 0.3)
      const tilt = shape.upright ? 0.12 : 0.5
      euler.set((rng() - 0.5) * tilt, rng() * Math.PI * 2, (rng() - 0.5) * tilt)
      q.setFromEuler(euler)
      group.add(
        repeated(geometry, material, (copy, matrix) => {
          const zz = z + copy * PERIOD
          at.set(x, wasteHeight(x, zz) + sink, zz)
          matrix.compose(at, q, scale)
        }),
      )
    }
  }
  return group
}

function geometryOf(soup: BoxSoup): BufferGeometry {
  const arrays = soup.arrays()
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(arrays.positions, 3))
  geometry.setAttribute('normal', new BufferAttribute(arrays.normals, 3))
  geometry.setAttribute('uv', new BufferAttribute(arrays.uvs, 2))
  geometry.setIndex(new BufferAttribute(arrays.indices, 1))
  return geometry
}

function buildCity(materials: Materials): Group {
  const group = new Group()
  const rng = stream(WORLD_SEED, 'city')
  const unit = new Quaternion()
  const one = new Vector3(1, 1, 1)
  const at = new Vector3()
  const cache = new Map<MaterialName, Material>()
  const material = (name: MaterialName): Material => {
    if (!cache.has(name)) cache.set(name, surfaceMaterial(materials.set(name)))
    return cache.get(name)!
  }
  const along = (geometry: BufferGeometry, name: MaterialName, x = 0, y = 0, z = 0): void => {
    group.add(repeated(geometry, material(name), (copy, matrix) => matrix.compose(at.set(x, y, z + copy * PERIOD), unit, one)))
  }

  const ground = new Mesh(boxInMetres(900, 0.5, ROAD_LENGTH), material('cast'))
  ground.position.set(0, -0.27, ROAD_CENTRE)
  ground.receiveShadow = true
  group.add(ground)

  // Each row's buildings are gathered into one mesh per facing, so a row costs five draws, not hundreds.
  const rows = [
    { front: 20.8, depth: [30, 52], width: [26, 58], height: [80, 250], gap: [5, 11], types: ['slab', 'point', 'stepped', 'pods', 'twin', 'monolith'] as Archetype[] },
    { front: 89.6, depth: [45, 80], width: [55, 110], height: [210, 430], gap: [8, 22], types: ['slab', 'twin', 'monolith', 'point', 'monolith'] as Archetype[] },
  ]
  for (const side of [-1, 1] as const) {
    along(boxInMetres(0.5, 0.95, PERIOD), 'cast', side * (ROAD.width / 2 + 0.6), 0.47, -PERIOD / 2)
    for (const row of rows) {
      const merged: Record<Skin, BoxSoup> = { facade: new BoxSoup(), board: new BoxSoup(), panel: new BoxSoup(), ribbed: new BoxSoup(), cast: new BoxSoup(), growth: new BoxSoup(), hollow: new BoxSoup() }
      const pick = (range: number[]): number => range[0] + rng() * (range[1] - range[0])
      let cursor = -rng() * 8
      while (cursor > -PERIOD + 20) {
        const width = Math.min(pick(row.width), cursor + PERIOD - 6)
        const depth = pick(row.depth)
        const near = row.front + rng() * 4
        const lot: Lot = {
          x0: side === 1 ? near : -(near + depth),
          x1: side === 1 ? near + depth : -near,
          z0: cursor - width,
          z1: cursor,
          height: pick(row.height),
          roadSide: side,
        }
        const made = building(lot, row.types[Math.floor(rng() * row.types.length)], rng, 0.45)
        for (const skin of SKINS) merged[skin].take(made[skin])
        cursor -= width + pick(row.gap)
      }
      for (const skin of SKINS) if (skin !== 'growth' && skin !== 'hollow' && !merged[skin].empty) along(geometryOf(merged[skin]), skin)
    }
  }
  return group
}

export function buildWorld(materials: Materials): World {
  const road = new Mesh(boxInMetres(ROAD.width, 0.3, ROAD_LENGTH), roadMaterial(materials.set('asphalt'), ROAD))
  road.position.set(0, -0.13, ROAD_CENTRE)
  road.receiveShadow = true
  road.castShadow = true
  return { yard: buildYard(materials), badlands: buildBadlands(materials), city: buildCity(materials), road }
}
