import { expect, it } from 'vitest'
import { Fog, FOG } from './fog'

it('nothing is known until the car has been there, and then it stays known', () => {
  const fog = new Fog(12800)
  expect(fog.share).toBe(0)
  expect(fog.known(0, 0)).toBe(false)
  expect(fog.reveal(0, 0)).toBe(true)
  expect(fog.known(0, 0)).toBe(true)
  expect(fog.known(FOG.sight - 60, 0)).toBe(true)
  expect(fog.known(FOG.sight + 120, 0)).toBe(false)
  const version = fog.version
  expect(fog.reveal(0, 0)).toBe(false)
  expect(fog.version).toBe(version)
  fog.reveal(3000, -2000)
  expect(fog.known(0, 0)).toBe(true)
  expect(fog.known(3000, -2000)).toBe(true)
})

it('is kept and put back exactly', () => {
  const fog = new Fog(12800)
  fog.reveal(-6300, -6300)
  fog.reveal(100, 250)
  fog.reveal(6390, 6390, 900)
  const again = new Fog(12800)
  again.restore(fog.save())
  expect(Array.from(again.seen)).toEqual(Array.from(fog.seen))
  expect(fog.save().length).toBeLessThan(4000)
})

it('ignores what is not its own', () => {
  const fog = new Fog(12800)
  fog.restore('zz.1')
  fog.restore(42)
  fog.restore('')
  fog.restore('-3.5')
  expect(fog.share).toBe(0)
})

it('the edge of the map is no trouble', () => {
  const fog = new Fog(12800)
  expect(() => fog.reveal(9000, -9000)).not.toThrow()
  expect(fog.known(9000, 0)).toBe(false)
})
