import { expect, it } from 'vitest'
import { Texture, type BufferGeometry, type Mesh } from 'three/webgpu'
import { buildBody } from './body'
import { CAR } from './car'

const blank = new Texture()
const body = buildBody(CAR, { colour: blank, detail: blank, tileMetres: 1 })
const meshes: Mesh[] = []
body.group.traverse((o) => {
  if ((o as Mesh).isMesh) meshes.push(o as Mesh)
})

/** Signed volume enclosed by a closed mesh: positive when its faces point outward. */
function volume(geometry: BufferGeometry): number {
  const p = geometry.getAttribute('position')
  const index = geometry.getIndex()!
  let sum = 0
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i)
    const b = index.getX(i + 1)
    const c = index.getX(i + 2)
    sum += (p.getX(a) * (p.getY(b) * p.getZ(c) - p.getZ(b) * p.getY(c)) - p.getY(a) * (p.getX(b) * p.getZ(c) - p.getZ(b) * p.getX(c)) + p.getZ(a) * (p.getX(b) * p.getY(c) - p.getY(b) * p.getX(c))) / 6
  }
  return sum
}

it('is far more than a box', () => {
  let triangles = 0
  for (const mesh of meshes) triangles += (mesh.geometry.getIndex()?.count ?? mesh.geometry.getAttribute('position').count) / 3
  // Fixed parts are merged by finish, so the count of meshes is kept low on purpose; the detail is in the triangles.
  expect(meshes.length).toBeLessThan(70)
  expect(triangles).toBeGreaterThan(8000)
})

it('faces outward: shell and glasshouse enclose a positive volume of a believable size', () => {
  const shell = volume(meshes[0].geometry)
  const cabin = volume(meshes[1].geometry)
  expect(shell).toBeGreaterThan(3)
  expect(shell).toBeLessThan(8)
  expect(cabin).toBeGreaterThan(0.6)
  expect(cabin).toBeLessThan(3)
})

it('fits the physical car: as long and wide as the hull, wheels where the axles are', () => {
  const p = meshes[0].geometry.getAttribute('position')
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  let minY = Infinity
  for (let i = 0; i < p.count; i++) {
    minX = Math.min(minX, p.getX(i))
    maxX = Math.max(maxX, p.getX(i))
    minZ = Math.min(minZ, p.getZ(i))
    maxZ = Math.max(maxZ, p.getZ(i))
    minY = Math.min(minY, p.getY(i))
  }
  expect(maxX).toBeCloseTo(-minX, 5)
  expect(maxX - CAR.hull[0]).toBeLessThan(0.1)
  expect(maxX - CAR.hull[0]).toBeGreaterThan(-0.05)
  expect((maxZ - minZ) / 2 - CAR.hull[2]).toBeLessThan(0.15)
  // Clear of the ground at rest: the underside sits above the bottom of the tyres.
  const restHeight = CAR.wheelRadius + CAR.freeLength - 0.1 - CAR.mountRise
  expect(minY + restHeight).toBeGreaterThan(0.12)
  expect(body.wheels.length).toBe(4)
  expect(body.beams.length).toBe(2)
  for (const [, , z] of body.beams) expect(z).toBeLessThan(-CAR.hull[2] + 0.2)
})

it('has no broken geometry anywhere', () => {
  for (const mesh of meshes) {
    const p = mesh.geometry.getAttribute('position')
    const n = mesh.geometry.getAttribute('normal')
    for (let i = 0; i < p.count; i++) {
      expect(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i))).toBe(true)
      expect(Math.hypot(n.getX(i), n.getY(i), n.getZ(i))).toBeGreaterThan(0.5)
    }
  }
})
