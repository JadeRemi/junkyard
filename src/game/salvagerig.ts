import { BoxGeometry, CylinderGeometry, Group, InstancedMesh, Matrix4, Mesh, Quaternion, Vector3, type Material } from 'three/webgpu'
import type { MaterialSet } from '../render/materials/procedural/bake'
import { mergeStatic } from '../render/merge'
import { worn } from '../vehicle/paint'
import type { Find } from './salvage'

const UP = new Vector3(0, 1, 0)
/** Places kept for what drones leave where they fall: the same case, smaller. */
const SPARE = 48

/**
 * What a find looks like where it lies: a strapped case on skids with a marker mast whose lamp
 * pulses, so it can be picked out among the junk of a site by day and from far off at night.
 * One case is modelled; all of them are drawn from it, a finish at a time.
 */
export class SalvageRig {
  readonly group = new Group()
  private readonly sets: InstancedMesh[] = []
  private readonly slot = new Map<number, number>()
  private readonly lamp: ReturnType<typeof worn>
  private clock = 0
  private first = 0
  private dropped = 0

  constructor(finds: readonly Find[], grime: MaterialSet, ground: (x: number, z: number) => number) {
    this.first = finds.length
    const shell = worn(0x2b3136, grime, 0.6, 0.4, 0.7)
    const dark = worn(0x131517, grime, 0.75, 0.2, 0.8)
    const strap = worn(0xd9a441, grime, 0.5, 0.3, 0.6)
    this.lamp = worn(0x120d04, grime, 0.25, 0.2, 0.1, { hex: 0xffb347, intensity: 2 }, false)
    const parts: Array<[BoxGeometry | CylinderGeometry, Material, number, number, number]> = [
      [new BoxGeometry(1.2, 0.62, 0.8), shell, 0, 0.43, 0],
      [new BoxGeometry(1.24, 0.07, 0.84), dark, 0, 0.75, 0],
      [new BoxGeometry(1.1, 0.1, 0.12), dark, 0, 0.06, -0.26],
      [new BoxGeometry(1.1, 0.1, 0.12), dark, 0, 0.06, 0.26],
      [new BoxGeometry(0.07, 0.66, 0.83), strap, -0.36, 0.44, 0],
      [new BoxGeometry(0.07, 0.66, 0.83), strap, 0.36, 0.44, 0],
      [new BoxGeometry(0.16, 0.1, 0.03), dark, 0, 0.5, 0.41],
      [new BoxGeometry(0.16, 0.1, 0.03), dark, 0, 0.5, -0.41],
      [new CylinderGeometry(0.018, 0.024, 1.9, 8), dark, 0.5, 1.72, 0.3],
      [new BoxGeometry(0.1, 0.1, 0.1), dark, 0.5, 0.82, 0.3],
      [new CylinderGeometry(0.05, 0.05, 0.11, 12), this.lamp, 0.5, 2.7, 0.3],
    ]
    const one = new Group()
    for (const [geometry, material, x, y, z] of parts) {
      const mesh = new Mesh(geometry, material)
      mesh.position.set(x, y, z)
      one.add(mesh)
    }
    mergeStatic(one)
    const matrix = new Matrix4()
    const turn = new Quaternion()
    const at = new Vector3()
    const size = new Vector3(1, 1, 1)
    for (const piece of one.children as Mesh[]) {
      piece.updateMatrix()
      const set = new InstancedMesh(piece.geometry.clone().applyMatrix4(piece.matrix), piece.material, finds.length + SPARE)
      set.count = finds.length + SPARE
      // Some of them are put down later, anywhere on the map: there is no one place to test against the view.
      set.frustumCulled = false
      for (let k = 0; k < SPARE; k++) set.setMatrixAt(finds.length + k, matrix.makeScale(0, 0, 0))
      set.castShadow = piece.material !== this.lamp
      set.receiveShadow = true
      finds.forEach((find, k) => {
        this.slot.set(find.id, k)
        set.setMatrixAt(k, matrix.compose(at.set(find.x, ground(find.x, find.z), find.z), turn.setFromAxisAngle(UP, find.id * 2.399), size))
      })
      set.instanceMatrix.needsUpdate = true
      this.sets.push(set)
      this.group.add(set)
    }
  }

  /** Puts a smaller case down at a place, under a number of its own, for what a wreck left. */
  drop(id: number, x: number, y: number, z: number): void {
    const k = this.first + (this.dropped++ % SPARE)
    for (const [held, slot] of this.slot) if (slot === k) this.slot.delete(held)
    this.slot.set(id, k)
    const matrix = new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromAxisAngle(UP, id * 1.7), new Vector3(0.55, 0.55, 0.55))
    for (const set of this.sets) {
      set.setMatrixAt(k, matrix)
      set.instanceMatrix.needsUpdate = true
    }
  }

  /** Takes a find's case out of the world. */
  remove(id: number): void {
    const k = this.slot.get(id)
    if (k === undefined) return
    this.slot.delete(id)
    const gone = new Matrix4().makeScale(0, 0, 0)
    for (const set of this.sets) {
      set.setMatrixAt(k, gone)
      set.instanceMatrix.needsUpdate = true
    }
  }

  update(dt: number): void {
    this.clock += dt
    // Two short flashes, then dark, every two seconds.
    const t = this.clock % 2
    this.lamp.emissiveIntensity = t < 0.12 || (t > 0.28 && t < 0.4) ? 9 : 0.4
  }
}
