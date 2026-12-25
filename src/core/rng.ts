/** A repeatable stream of numbers in [0, 1). */
export type Random = () => number

function mix(a: number): number {
  a = (a ^ (a >>> 16)) >>> 0
  a = Math.imul(a, 0x7feb352d) >>> 0
  a = (a ^ (a >>> 15)) >>> 0
  a = Math.imul(a, 0x846ca68b) >>> 0
  return (a ^ (a >>> 16)) >>> 0
}

export function random(seed: number): Random {
  let a = mix(seed >>> 0)
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function tagNumber(tag: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < tag.length; i++) h = Math.imul(h ^ tag.charCodeAt(i), 0x01000193) >>> 0
  return h
}

/**
 * A stream that belongs to one system or one place. The same world seed and tag always give the same
 * stream, whatever else has drawn numbers before — so a tile comes out the same in any build order.
 */
export function stream(worldSeed: number, tag: string, ...indices: number[]): Random {
  let h = mix((worldSeed >>> 0) ^ tagNumber(tag))
  for (const index of indices) h = mix(h ^ mix((index | 0) >>> 0))
  return random(h)
}
