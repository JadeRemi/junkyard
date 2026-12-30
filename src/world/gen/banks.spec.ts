import { expect, it } from 'vitest'
import { clearGrid, groundAt, PLANT, SCATTER, strewer } from './scatter'
import { WATER, waterAt, waterNear } from './water'
import { generateWorld } from './world'

it('grows reeds at the water\'s edge and thicker brush along the banks, and neither anywhere else', () => {
  const world = generateWorld(2026)
  const t = world.terrain
  const built = clearGrid({ ...world, terrain: undefined })
  const withBanks = strewer(world.seed, t, clearGrid(world), undefined, built)
  const without = strewer(world.seed, t, clearGrid(world))
  const river = world.water.rivers[0]
  let reeds = 0
  let extra = 0
  for (let i = 10; i < river.count - 10; i += 12) {
    const cx = Math.floor(river.x[i] / SCATTER.cell)
    const cz = Math.floor(river.z[i] / SCATTER.cell)
    for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const grown = withBanks.plants(cx + dx, cz + dz)
      const plain = without.plants(cx + dx, cz + dz)
      // What grew before still grows, in the same places; the banks are added after.
      expect(Array.from(grown.slice(0, plain.length))).toEqual(Array.from(plain))
      extra += (grown.length - plain.length) / 6
      for (let k = plain.length; k < grown.length; k += 6) {
        const x = grown[k]
        const z = grown[k + 2]
        // On the ground, not under water, and near it.
        expect(grown[k + 1]).toBeLessThan(groundAt(t, x, z) + 0.01)
        expect(waterAt(t, x, z)).toBeLessThanOrEqual(groundAt(t, x, z) + 0.12)
        expect(waterNear(t, x, z, 36)).toBeGreaterThan(WATER.dry)
        if (grown[k + 5] === PLANT.reed) {
          reeds++
          expect(waterNear(t, x, z, 10)).toBeGreaterThan(WATER.dry)
        }
      }
    }
  }
  expect(reeds).toBeGreaterThan(40)
  expect(extra).toBeGreaterThan(reeds + 40)
  // Out in the dry waste there is none of it.
  let dry = 0
  for (let cx = -6; cx <= 6; cx++) {
    const x = (cx + 0.5) * SCATTER.cell
    if (waterNear(t, x, 3000, 400) > WATER.dry) continue
    const grown = withBanks.plants(cx, Math.floor(3000 / SCATTER.cell))
    for (let k = 5; k < grown.length; k += 6) if (grown[k] === PLANT.reed) dry++
  }
  expect(dry).toBe(0)
})
