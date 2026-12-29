import { Matrix4, Mesh, type BufferGeometry, type Material, type Object3D } from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

/**
 * Replaces a group's fixed meshes by one mesh per finish. Every separate mesh is looked at and
 * submitted by the renderer once for the picture and once more for each shadow map, so a model made
 * of two hundred boxes costs like two hundred models; merged, it costs like four.
 * Anything in `keep` is left as it is, with everything under it — that is how moving parts stay
 * movable. Instanced meshes are left alone. With `deep` unset only the group's own children are taken.
 */
export function mergeStatic(group: Object3D, options: { keep?: ReadonlySet<Object3D>; deep?: boolean } = {}): void {
  const keep = options.keep ?? new Set<Object3D>()
  const sets = new Map<string, { material: Material; parts: Array<{ mesh: Mesh; matrix: Matrix4 }> }>()
  const ids = new Map<Material, number>()
  const visit = (node: Object3D, matrix: Matrix4): void => {
    for (const child of [...node.children]) {
      if (keep.has(child)) continue
      child.updateMatrix()
      const here = matrix.clone().multiply(child.matrix)
      const fixed = child instanceof Mesh && !Array.isArray(child.material) && !(child as { isInstancedMesh?: boolean }).isInstancedMesh
      if (fixed && (options.deep || child.children.length === 0)) {
        const material = child.material as Material
        if (!ids.has(material)) ids.set(material, ids.size)
        // Only like goes with like: the same finish, the same per-point data, casting shadows or not.
        const geometry = child.geometry as BufferGeometry
        const key = `${ids.get(material)}|${Object.keys(geometry.attributes).sort().join(',')}|${geometry.index ? 'i' : 'n'}|${child.castShadow ? 1 : 0}`
        const set = sets.get(key)
        if (set) set.parts.push({ mesh: child, matrix: here })
        else sets.set(key, { material, parts: [{ mesh: child, matrix: here }] })
      }
      if (options.deep && child.children.length > 0) visit(child, here)
    }
  }
  visit(group, new Matrix4())
  for (const { material, parts } of sets.values()) {
    if (parts.length < 2) continue
    const pieces = parts.map(({ mesh, matrix }) => (mesh.geometry as BufferGeometry).clone().applyMatrix4(matrix))
    const merged = mergeGeometries(pieces)
    for (const piece of pieces) piece.dispose()
    if (!merged) continue
    const one = new Mesh(merged, material)
    one.castShadow = parts[0].mesh.castShadow
    one.receiveShadow = parts.some((p) => p.mesh.receiveShadow)
    for (const { mesh } of parts) {
      // What hung from a merged mesh stays where it was, now hanging from the group.
      for (const below of [...mesh.children]) {
        below.updateMatrix()
        mesh.updateMatrix()
        below.applyMatrix4(parts.find((p) => p.mesh === mesh)!.matrix)
        group.add(below)
      }
      mesh.removeFromParent()
    }
    group.add(one)
  }
}
