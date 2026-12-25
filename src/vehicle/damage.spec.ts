import { expect, it } from 'vitest'
import { BLOW, blowStrength, Dents, detectBlow, FULL_BLOW, strikePoint, type Hit } from './damage'

/** A flat panel of points a decimetre apart, facing +x, a metre and a half square. */
function panel(): Float32Array {
  const points: number[] = []
  for (let y = 0; y <= 1.5 + 1e-9; y += 0.1) for (let z = -0.75; z <= 0.75 + 1e-9; z += 0.1) points.push(1, y, z)
  return new Float32Array(points)
}
const OPTIONS = { limit: 0.24, floor: 0.15 }
const hit = (strength: number, y = 0.8, z = 0): Hit => ({ point: { x: 1, y, z }, push: { x: -1, y: 0, z: 0 }, strength })

it('tells a blow from the ordinary push and pull of driving', () => {
  expect(detectBlow({ x: 30, y: 0, z: 0 }, { x: 29.9, y: -0.08, z: 0.05 })).toBeNull()
  expect(detectBlow({ x: 0, y: 0, z: 0 }, { x: BLOW * 0.99, y: 0, z: 0 })).toBeNull()
  const blow = detectBlow({ x: 20, y: 0, z: 0 }, { x: 17, y: 0, z: -4 })!
  expect(blow.speed).toBeCloseTo(5, 6)
  expect(blow.direction.x).toBeCloseTo(-0.6, 6)
  expect(blow.direction.z).toBeCloseTo(-0.8, 6)
  expect(blowStrength(BLOW)).toBe(0)
  expect(blowStrength(FULL_BLOW)).toBe(1)
  expect(blowStrength(100)).toBe(1)
  expect(blowStrength((BLOW + FULL_BLOW) / 2)).toBeCloseTo(0.5, 6)
})

it('places the strike on the face the shove came from', () => {
  const half: [number, number, number] = [0.9, 0.3, 2.2]
  // Shoved to the left: hit on the right side.
  expect(strikePoint({ x: -1, y: 0, z: 0 }, half, 0.24)).toEqual({ x: 0.9, y: 0.24, z: 0 })
  // Shoved backward (+z): hit on the nose (−z).
  const nose = strikePoint({ x: 0, y: 0, z: 1 }, half, 0.24)
  expect(nose.z).toBeCloseTo(-2.2, 6)
  // A corner blow lands on the surface of the box, not inside it.
  const corner = strikePoint({ x: -0.6, y: 0, z: 0.8 }, half, 0.24)
  expect(Math.abs(corner.x)).toBeLessThanOrEqual(0.9 + 1e-9)
  expect(Math.abs(corner.z)).toBeLessThanOrEqual(2.2 + 1e-9)
  expect(Math.max(Math.abs(corner.x) / 0.9, Math.abs(corner.z) / 2.2)).toBeCloseTo(1, 6)
})

it('dishes the panel in where it was hit and nowhere else', () => {
  const built = panel()
  const dents = new Dents(built, OPTIONS)
  const moved = dents.apply(hit(0.5))
  const radius = 0.32 + 0.8 * 0.5
  expect(moved).toBeGreaterThan(10)
  let deepestAt = Infinity
  let deepest = 0
  for (let i = 0; i < built.length / 3; i++) {
    const d = Math.hypot(built[i * 3 + 1] - 0.8, built[i * 3 + 2])
    const push = built[i * 3] - dents.positions[i * 3]
    expect(push).toBeGreaterThanOrEqual(0)
    if (d >= radius) expect(push).toBe(0)
    if (push > deepest) {
      deepest = push
      deepestAt = d
    }
    // Only pushed straight in.
    expect(dents.positions[i * 3 + 1]).toBeCloseTo(built[i * 3 + 1], 6)
    expect(dents.positions[i * 3 + 2]).toBeCloseTo(built[i * 3 + 2], 6)
  }
  expect(deepestAt).toBeLessThan(0.08)
  expect(deepest).toBeGreaterThan(0.08)
  expect(deepest).toBeLessThan(0.2)
})

it('dents more for a harder blow, and battering shows where the blow landed', () => {
  const soft = new Dents(panel(), OPTIONS)
  const hard = new Dents(panel(), OPTIONS)
  soft.apply(hit(0.1))
  hard.apply(hit(0.9))
  expect(hard.deepest()).toBeGreaterThan(soft.deepest() * 2)
  expect(Math.max(...hard.wear)).toBeGreaterThan(0.9)
  expect(Math.max(...soft.wear)).toBeLessThan(0.6)
  expect(Math.min(...hard.wear)).toBe(0)
})

it('never folds past its limit however often it is hit, and each blow adds less', () => {
  const dents = new Dents(panel(), OPTIONS)
  let last = 0
  const gains: number[] = []
  for (let k = 0; k < 40; k++) {
    dents.apply(hit(1))
    const now = dents.deepest()
    gains.push(now - last)
    last = now
  }
  expect(last).toBeLessThanOrEqual(OPTIONS.limit + 1e-6)
  expect(last).toBeGreaterThan(OPTIONS.limit * 0.9)
  expect(gains[5]).toBeLessThan(gains[0])
  expect(gains[39]).toBeLessThan(0.001)
})

it('leaves the floor and sills where they are, but still marks them', () => {
  const dents = new Dents(panel(), OPTIONS)
  dents.apply(hit(1, 0.2))
  const built = panel()
  let marked = false
  for (let i = 0; i < built.length / 3; i++) {
    if (built[i * 3 + 1] >= OPTIONS.floor) continue
    expect(dents.positions[i * 3]).toBe(built[i * 3])
    if (dents.wear[i] > 0) marked = true
  }
  expect(marked).toBe(true)
})

it('keeps its own record of the body as built, whatever happens to the array it was given', () => {
  const given = panel()
  const dents = new Dents(given, OPTIONS)
  dents.apply(hit(0.8))
  // The owner copies the dented shape over its array, as a renderer would.
  given.set(dents.positions)
  expect(dents.deepest()).toBeGreaterThan(0.08)
  dents.repair()
  expect(Array.from(dents.positions)).toEqual(Array.from(panel()))
})

it('gives the same body for the same blows, and the built body back on repair', () => {
  const blows = [hit(0.4, 0.6, 0.3), hit(0.9, 1.1, -0.4), hit(0.2, 0.8, 0)]
  const a = new Dents(panel(), OPTIONS)
  const b = new Dents(panel(), OPTIONS)
  for (const blow of blows) {
    a.apply(blow)
    b.apply(blow)
  }
  expect(Array.from(a.positions)).toEqual(Array.from(b.positions))
  expect(a.deepest()).toBeGreaterThan(0)
  a.repair()
  expect(Array.from(a.positions)).toEqual(Array.from(panel()))
  expect(Math.max(...a.wear)).toBe(0)
  expect(a.deepest()).toBe(0)
})
