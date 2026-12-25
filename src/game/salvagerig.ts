import { BoxGeometry, CylinderGeometry, Group, Mesh, type Material } from 'three/webgpu'
import type { MaterialSet } from '../render/materials/procedural/bake'
import { worn } from '../vehicle/paint'
import type { Find } from './salvage'

/**
 * What a find looks like where it lies: a strapped case on skids with a marker mast whose lamp
 * pulses, so it can be picked out among the junk of a site by day and from far off at night.
 */
export class SalvageRig {
  readonly group = new Group()
  private readonly cases = new Map<number, Group>()
  private readonly lamp: ReturnType<typeof worn>
  private clock = 0

  constructor(finds: readonly Find[], grime: MaterialSet, ground: (x: number, z: number) => number) {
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
    for (const find of finds) {
      const one = new Group()
      for (const [geometry, material, x, y, z] of parts) {
        const mesh = new Mesh(geometry, material)
        mesh.position.set(x, y, z)
        mesh.castShadow = material !== this.lamp
        mesh.receiveShadow = true
        one.add(mesh)
      }
      one.position.set(find.x, ground(find.x, find.z), find.z)
      one.rotation.y = find.id * 2.399
      this.cases.set(find.id, one)
      this.group.add(one)
    }
  }

  /** Takes a find's case out of the world. */
  remove(id: number): void {
    const one = this.cases.get(id)
    if (!one) return
    this.group.remove(one)
    this.cases.delete(id)
  }

  update(dt: number): void {
    this.clock += dt
    // Two short flashes, then dark, every two seconds.
    const t = this.clock % 2
    this.lamp.emissiveIntensity = t < 0.12 || (t > 0.28 && t < 0.4) ? 9 : 0.4
  }
}
