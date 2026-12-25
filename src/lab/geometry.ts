import { BoxGeometry, SphereGeometry, type BufferGeometry } from 'three/webgpu'

/** A box whose UVs are in metres, so a material's texel density is the same on every face. */
export function boxInMetres(width: number, height: number, depth: number): BufferGeometry {
  const geometry = new BoxGeometry(width, height, depth)
  const uv = geometry.getAttribute('uv')
  const faces: Array<[number, number]> = [
    [depth, height],
    [depth, height],
    [width, depth],
    [width, depth],
    [width, height],
    [width, height],
  ]
  for (let face = 0; face < 6; face++) {
    for (let v = 0; v < 4; v++) {
      const i = face * 4 + v
      uv.setXY(i, uv.getX(i) * faces[face][0], uv.getY(i) * faces[face][1])
    }
  }
  uv.needsUpdate = true
  return geometry
}

export function sphereInMetres(radius: number): BufferGeometry {
  const geometry = new SphereGeometry(radius, 96, 64)
  const uv = geometry.getAttribute('uv')
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2 * Math.PI * radius, uv.getY(i) * Math.PI * radius)
  uv.needsUpdate = true
  return geometry
}
