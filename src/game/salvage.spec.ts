import { expect, it } from 'vitest'
import type { Site } from '../world/gen/types'
import { placeFinds, Salvage, SALVAGE } from './salvage'

const SITES: Site[] = [
  { id: 0, type: 'camp', x: 0, z: 0, radius: 40 },
  { id: 1, type: 'ruin', x: 2000, z: 500, radius: 120 },
  { id: 2, type: 'junk', x: -900, z: 3000, radius: 75 },
] as Site[]

const DT = 1 / 60

function run(salvage: Salvage, seconds: number, x: number, z: number, speed: number): string[] {
  const seen: string[] = []
  for (let k = 0; k < Math.round(seconds / DT); k++) for (const e of salvage.update(DT, x, z, speed)) seen.push(`${e.kind}:${e.find.id}`)
  return seen
}

it('leaves one to three finds inside each site, the same for the same seed', () => {
  const finds = placeFinds(7, SITES)
  expect(placeFinds(7, SITES)).toEqual(finds)
  expect(placeFinds(8, SITES)).not.toEqual(finds)
  for (const site of SITES) {
    const here = finds.filter((f) => f.site === site.id)
    expect(here.length).toBeGreaterThanOrEqual(1)
    expect(here.length).toBeLessThanOrEqual(3)
    for (const f of here) {
      const d = Math.hypot(f.x - site.x, f.z - site.z)
      expect(d).toBeGreaterThan(site.radius * 0.2)
      expect(d).toBeLessThan(site.radius * 0.66)
    }
  }
  expect(finds.map((f) => f.id)).toEqual(finds.map((_, i) => i))
})

it('finds nothing out of scanner range and marks what comes into it', () => {
  const finds = placeFinds(7, SITES)
  const salvage = new Salvage(finds)
  expect(run(salvage, 6, 9000, 9000, 30)).toEqual([])
  expect(salvage.marked).toEqual([])
  const first = finds.filter((f) => f.site === 0)
  const seen = run(salvage, SALVAGE.sweep + 0.2, 100, 0, 30)
  expect(seen.sort()).toEqual(first.map((f) => `found:${f.id}`).sort())
  expect(salvage.marked.map((f) => f.id)).toEqual(first.map((f) => f.id))
  // Seen once is enough: nothing is announced twice.
  expect(run(salvage, 6, 100, 0, 30)).toEqual([])
  expect(salvage.nearest(100, 0)!.distance).toBeLessThan(140)
})

it('is not taken by driving past, only by standing beside it for a moment', () => {
  const finds = placeFinds(7, SITES)
  const salvage = new Salvage(finds)
  const target = finds[0]
  expect(run(salvage, 3, target.x + 2, target.z, 12).filter((e) => e.startsWith('taken'))).toEqual([])
  expect(salvage.progress).toBe(0)
  expect(salvage.beside).toBe(target)
  run(salvage, SALVAGE.hold * 0.5, target.x + 2, target.z, 0.2)
  expect(salvage.progress).toBeGreaterThan(0.4)
  expect(salvage.taken.size).toBe(0)
  // Pulling away lets it go again.
  run(salvage, 1, target.x + 2, target.z, 8)
  expect(salvage.progress).toBe(0)
  const seen = run(salvage, SALVAGE.hold + 0.1, target.x + 2, target.z, 0)
  expect(seen).toContain(`taken:${target.id}`)
  expect(salvage.taken.has(target.id)).toBe(true)
  expect(salvage.marked.some((f) => f.id === target.id)).toBe(false)
  // Standing on the same spot afterwards takes nothing more unless another find is in reach.
  expect(run(salvage, 3, target.x + 2, target.z, 0).filter((e) => e === `taken:${target.id}`)).toEqual([])
})

it('keeps what was done and puts it back, ignoring anything that is not its own', () => {
  const finds = placeFinds(7, SITES)
  const salvage = new Salvage(finds)
  run(salvage, SALVAGE.sweep + 0.2, 0, 0, 30)
  run(salvage, SALVAGE.hold + 0.1, finds[0].x, finds[0].z, 0)
  const kept = JSON.parse(JSON.stringify(salvage.save())) as unknown
  const again = new Salvage(finds)
  again.restore(kept)
  expect(again.save()).toEqual(salvage.save())
  const odd = new Salvage(finds)
  odd.restore({ known: [0, 999, -1, 'x', 1.5], taken: 'no' })
  expect(odd.save()).toEqual({ known: [0], taken: [] })
  odd.restore(null)
  odd.restore('junk')
  expect(odd.save()).toEqual({ known: [0], taken: [] })
})
