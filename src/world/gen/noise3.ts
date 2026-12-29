/** Smooth noise in −1..1 through space, repeatable for a seed. */
export function noise3(seed: number): (x: number, y: number, z: number) => number {
  const s = seed >>> 0
  const at = (ix: number, iy: number, iz: number): number => {
    let h = (Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iy, 0x165667b1) ^ Math.imul(iz, 0x1b873593) ^ s) >>> 0
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0
    return ((h ^ (h >>> 15)) >>> 0) / 2147483648 - 1
  }
  const ease = (t: number): number => t * t * (3 - 2 * t)
  return (x, y, z) => {
    const ix = Math.floor(x)
    const iy = Math.floor(y)
    const iz = Math.floor(z)
    const ux = ease(x - ix)
    const uy = ease(y - iy)
    const uz = ease(z - iz)
    const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
    const row = (dy: number, dz: number): number => lerp(at(ix, iy + dy, iz + dz), at(ix + 1, iy + dy, iz + dz), ux)
    return lerp(lerp(row(0, 0), row(1, 0), uy), lerp(row(0, 1), row(1, 1), uy), uz)
  }
}
