import { BoxGeometry, CylinderGeometry, Group, Mesh } from 'three/webgpu'
import type { MaterialSet } from '../render/materials/procedural/bake'
import { mergeStatic } from '../render/merge'
import { worn } from '../vehicle/paint'
import type { TravelPoint } from '../world/gen/travel'

/** How tall a marker stands, metres. */
export const MAST = 11

/**
 * What a travel point looks like where it stands: a steel mast off the roadway on a concrete foot,
 * guyed with three stays, a cross-arm near the top and a lamp above it that is on steadily and
 * brightens in a slow beat — a different sign from a find's quick double flash, and seen from
 * much further.
 */
export class TravelRig {
  readonly group = new Group()
  private readonly lamp: ReturnType<typeof worn>
  private clock = 0

  constructor(points: readonly TravelPoint[], grime: MaterialSet, ground: (x: number, z: number) => number) {
    const steel = worn(0x5d6166, grime, 0.5, 0.85, 0.6)
    const concrete = worn(0x77736b, grime, 0.9, 0, 0.9)
    this.lamp = worn(0x0a1016, grime, 0.25, 0.2, 0.1, { hex: 0x8fd0ff, intensity: 3 }, false)
    const fixed = new Group()
    for (const point of points) {
      const y = ground(point.mastX, point.mastZ)
      const at = (mesh: Mesh, dx: number, dy: number, dz: number): Mesh => {
        mesh.position.set(point.mastX + dx, y + dy, point.mastZ + dz)
        mesh.castShadow = true
        return mesh
      }
      fixed.add(at(new Mesh(new BoxGeometry(1.1, 0.5, 1.1), concrete), 0, 0.15, 0))
      fixed.add(at(new Mesh(new CylinderGeometry(0.06, 0.1, MAST, 10), steel), 0, MAST / 2 + 0.3, 0))
      fixed.add(at(new Mesh(new BoxGeometry(1.5, 0.06, 0.06), steel), 0, MAST - 0.9, 0))
      fixed.add(at(new Mesh(new BoxGeometry(0.06, 0.06, 1.5), steel), 0, MAST - 1.5, 0))
      for (let k = 0; k < 3; k++) {
        const angle = (k / 3) * Math.PI * 2 + point.id
        const stay = new Mesh(new CylinderGeometry(0.012, 0.012, Math.hypot(MAST * 0.7, 3.4), 5), steel)
        stay.position.set(point.mastX + Math.cos(angle) * 1.7, y + MAST * 0.35 + 0.3, point.mastZ + Math.sin(angle) * 1.7)
        stay.rotation.set(0, -angle, Math.atan2(3.4, MAST * 0.7), 'YXZ')
        fixed.add(stay)
      }
      const lamp = new Mesh(new CylinderGeometry(0.16, 0.16, 0.34, 12), this.lamp)
      lamp.position.set(point.mastX, y + MAST + 0.5, point.mastZ)
      this.group.add(lamp)
    }
    mergeStatic(fixed)
    this.group.add(fixed)
  }

  update(dt: number): void {
    this.clock += dt
    this.lamp.emissiveIntensity = 3 + 5 * Math.max(0, Math.sin(this.clock * 1.6)) ** 4
  }
}
