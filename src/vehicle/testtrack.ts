/** A surface to drive on, as triangles facing up. */
export interface TrackMesh {
  vertices: Float32Array
  indices: Uint32Array
}

/**
 * A banked circle of track round the origin: `radius` to its centre line, `width` across, tilted by
 * `bank` radians with the inside low. Its inner edge stands `lift` above the ground it is built on.
 * A car at (+radius, 0) pointing along −z is on it and going round to the left.
 */
export function bankedRing(radius: number, width: number, bank: number, lift = 0.2, segments = 360): TrackMesh {
  const vertices: number[] = []
  const indices: number[] = []
  const inner = radius - width / 2
  const outer = radius + width / 2
  for (let s = 0; s <= segments; s++) {
    const a = (s / segments) * Math.PI * 2
    vertices.push(inner * Math.cos(a), lift, -inner * Math.sin(a), outer * Math.cos(a), lift + width * Math.tan(bank), -outer * Math.sin(a))
  }
  for (let s = 0; s < segments; s++) {
    const k = s * 2
    indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2)
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) }
}

/** Height of the banked ring's surface at a distance from the origin. */
export function ringHeight(radius: number, width: number, bank: number, distance: number, lift = 0.2): number {
  return lift + (distance - (radius - width / 2)) * Math.tan(bank)
}

/**
 * A straight running along −z from the origin with one smooth hump in it: level for `approach`
 * metres, then up and over a crest `height` high and `length` long, then level again to `total`.
 */
export function crestStrip(width: number, approach: number, height: number, length: number, total: number, step = 2): TrackMesh {
  const vertices: number[] = []
  const indices: number[] = []
  const stations = Math.ceil((total + 40) / step)
  for (let s = 0; s <= stations; s++) {
    const along = s * step - 40
    vertices.push(-width / 2, crestHeight(approach, height, length, along), -along, width / 2, crestHeight(approach, height, length, along), -along)
  }
  for (let s = 0; s < stations; s++) {
    const k = s * 2
    indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2)
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) }
}

/** Height of the crest strip's surface `along` metres down it. */
export function crestHeight(approach: number, height: number, length: number, along: number): number {
  const t = (along - approach) / length
  return t <= 0 || t >= 1 ? 0.2 : 0.2 + (height * (1 - Math.cos(t * Math.PI * 2))) / 2
}
