import type RAPIER from '@dimforge/rapier3d-compat'
import { BoxGeometry, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three/webgpu'
import { surfaceMaterial } from '../render/materials/surface'
import { looseBody, type LooseProp } from '../world/build/loose'
import { PROP_SKINS, type PropSkin } from '../world/build/sites'
import type { Materials } from './materials'

/** Everything in the level that can be knocked over or shoved: drawn as instances, moved by the physics. */
export class LooseProps {
  private readonly sets: Array<{ mesh: InstancedMesh; props: LooseProp[]; bodies: RAPIER.RigidBody[]; resting: Uint8Array }> = []
  private readonly matrix = new Matrix4()
  private readonly at = new Vector3()
  private readonly turn = new Quaternion()
  private readonly size = new Vector3()

  constructor(scene: { add(object: InstancedMesh): unknown }, physics: RAPIER.World, rapier: typeof RAPIER, props: LooseProp[], materials: Materials) {
    const box = new BoxGeometry(1, 1, 1)
    for (const skin of PROP_SKINS) {
      const mine = props.filter((p) => p.skin === skin)
      if (mine.length === 0) continue
      const metal = skin === 'sheet' || skin === 'plate' || skin === 'hull'
      const mesh = new InstancedMesh(box, surfaceMaterial(materials.set(skin as PropSkin), { porosity: metal ? 0.2 : 0.85 }), mine.length)
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.frustumCulled = false
      const bodies = mine.map((p) => {
        const body = looseBody(physics, rapier, p)
        body.setEnabled(false)
        return body
      })
      const set = { mesh, props: mine, bodies, resting: new Uint8Array(mine.length) }
      this.sets.push(set)
      mine.forEach((_, i) => this.place(set, i))
      mesh.instanceMatrix.needsUpdate = true
      scene.add(mesh)
    }
  }

  get count(): number {
    return this.sets.reduce((sum, set) => sum + set.props.length, 0)
  }

  /** Shows the props and makes them solid, or takes them out of the world. */
  enable(on: boolean): void {
    for (const set of this.sets) {
      set.mesh.visible = on
      for (const body of set.bodies) body.setEnabled(on)
    }
  }

  /** Copies onto the instances every prop that has moved since it was last drawn. */
  update(): void {
    for (const set of this.sets) {
      let changed = false
      set.bodies.forEach((body, i) => {
        if (body.isSleeping()) {
          // One last copy as it comes to rest, then nothing until it is disturbed again.
          if (set.resting[i]) return
          set.resting[i] = 1
        } else set.resting[i] = 0
        this.place(set, i)
        changed = true
      })
      if (changed) set.mesh.instanceMatrix.needsUpdate = true
    }
  }

  private place(set: { mesh: InstancedMesh; props: LooseProp[]; bodies: RAPIER.RigidBody[] }, i: number): void {
    const p = set.props[i]
    const t = set.bodies[i].translation()
    const r = set.bodies[i].rotation()
    this.matrix.compose(this.at.set(t.x, t.y, t.z), this.turn.set(r.x, r.y, r.z, r.w), this.size.set(p.sx, p.sy, p.sz))
    set.mesh.setMatrixAt(i, this.matrix)
  }
}
