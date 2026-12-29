import { expect, it } from 'vitest'
import { random } from '../core/rng'
import { BODY, BODY_PARTS, PAINTS, PRICES, SCRAP, scrapIn, UPGRADES, Wallet } from '../game/economy'
import { GUN, Rounds } from './ballistics'
import { chooseTarget, FIRE, flightTime, Magazine, solution } from './firecontrol'

it('lays the gun where a moving target will be, raised for the drop, and the round arrives there', () => {
  // A drone 300 m off, crossing at 30 m/s and climbing; the car doing 40 m/s the other way.
  const from = { x: 0, y: 2, z: 0 }
  const carried = { x: -40, y: 0, z: 0 }
  const target = { x: 60, y: 45, z: -290 }
  const moving = { x: 30, y: 4, z: 6 }
  const aim = solution(from, carried, target, moving)
  expect(Math.hypot(aim.x, aim.y, aim.z)).toBeCloseTo(1, 9)
  expect(aim.time).toBeGreaterThan(0.45)
  expect(aim.time).toBeLessThan(0.7)
  // Fired with no scatter, it passes within a drone's width of where the drone then is.
  const rounds = new Rounds()
  rounds.fire(from.x, from.y, from.z, aim.x, aim.y, aim.z, 0, [carried.x, carried.y, carried.z], random(1))
  let nearest = Infinity
  let t = 0
  const dt = 1 / 600
  while (t < 1.2) {
    rounds.step(dt, () => null)
    t += dt
    const r = rounds.pool[0]
    nearest = Math.min(nearest, Math.hypot(r.x - (target.x + moving.x * t), r.y - (target.y + moving.y * t), r.z - (target.z + moving.z * t)))
  }
  expect(nearest).toBeLessThan(0.6)
  // Pointed straight at where it is now, it misses by many metres: the lead is what hits.
  const naive = new Rounds()
  const d = Math.hypot(target.x - from.x, target.y - from.y, target.z - from.z)
  naive.fire(from.x, from.y, from.z, (target.x - from.x) / d, (target.y - from.y) / d, (target.z - from.z) / d, 0, [carried.x, carried.y, carried.z], random(1))
  let wide = Infinity
  t = 0
  while (t < 1.2) {
    naive.step(dt, () => null)
    t += dt
    const r = naive.pool[0]
    wide = Math.min(wide, Math.hypot(r.x - (target.x + moving.x * t), r.y - (target.y + moving.y * t), r.z - (target.z + moving.z * t)))
  }
  expect(wide).toBeGreaterThan(15)
  expect(flightTime(0)).toBe(0)
  expect(flightTime(GUN.muzzle)).toBeGreaterThan(1)
})

it('takes the target the gunner is looking at, and none that is out of the cone, out of range or dead', () => {
  const eye = { x: 0, y: 2, z: 0 }
  const look = { x: 0, y: 0, z: -1 }
  const at = (x: number, y: number, z: number, alive = true) => ({ position: { x, y, z }, alive })
  const ahead = at(2, 4, -200)
  const beside = at(12, 2, -200)
  const wide = at(90, 2, -200)
  const far = at(0, 2, -FIRE.range - 50)
  const dead = at(0, 2, -100, false)
  expect(chooseTarget(eye, look, [wide, far, dead])).toBeNull()
  expect(chooseTarget(eye, look, [beside, ahead, wide, far, dead])).toBe(ahead)
  // Close by, a wider angle still counts.
  const close = at(6, 2, -28)
  expect(chooseTarget(eye, look, [close])).toBe(close)
  expect(chooseTarget(eye, look, [at(6 * 8, 2, -28 * 8)])).toBeNull()
})

it('runs the belt down and the barrel up, shuts down when hot and comes back when cooled', () => {
  const gun = new Magazine()
  expect(gun.ready).toBe(true)
  let fired = 0
  // Held down without a pause: it stops for heat long before the belt is empty.
  for (let k = 0; k < 400 && gun.ready; k++) {
    fired += gun.fire(1)
    gun.cool(1 / GUN.rate)
  }
  expect(gun.overheated).toBe(true)
  expect(fired).toBeGreaterThan(40)
  expect(fired).toBeLessThan(FIRE.belt)
  expect(gun.fire(3)).toBe(0)
  gun.cool(1)
  expect(gun.overheated).toBe(true)
  gun.cool(3)
  expect(gun.overheated).toBe(false)
  // Short bursts with a breath between cost no shutdown, only rounds.
  const careful = new Magazine()
  for (let k = 0; k < 30; k++) {
    for (let s = 0; s < 8; s++) {
      careful.fire(1)
      careful.cool(1 / GUN.rate)
    }
    careful.cool(1.2)
    expect(careful.overheated).toBe(false)
  }
  expect(careful.rounds).toBe(0)
  expect(careful.ready).toBe(false)
  expect(careful.load(FIRE.refill)).toBe(FIRE.refill)
  expect(careful.load(10_000)).toBe(FIRE.belt - FIRE.refill)
  expect(careful.rounds).toBe(FIRE.belt)
})

it('keeps scrap and what was bought with it, at the prices the config gives', () => {
  const wallet = new Wallet()
  expect(wallet.scrap).toBe(SCRAP.start)
  for (const upgrade of UPGRADES) expect(wallet.canBuy(upgrade)).toBe(false)
  for (let find = 0; find < 40; find++) {
    expect(scrapIn(find)).toBe(scrapIn(find))
    expect(scrapIn(find)).toBeGreaterThanOrEqual(SCRAP.find[0])
    expect(scrapIn(find)).toBeLessThanOrEqual(SCRAP.find[0] + SCRAP.find[1])
  }
  wallet.earn(PRICES.chains)
  expect(wallet.buy('jet')).toBe(false)
  expect(wallet.buy('chains')).toBe(true)
  expect(wallet.scrap).toBe(0)
  expect(wallet.owns('chains')).toBe(true)
  expect(wallet.buy('chains')).toBe(false)
  wallet.earn(500)
  const again = new Wallet()
  again.restore(JSON.parse(JSON.stringify(wallet.save())))
  expect(again.scrap).toBe(500)
  expect(again.owns('chains')).toBe(true)
  expect(again.owns('jet')).toBe(false)
  // Paint and body parts: the first paint is the car's own and costs nothing; the rest are bought once.
  expect(again.has(`paint:${PAINTS[0].id}`)).toBe(true)
  expect(again.has('paint:black')).toBe(false)
  expect(again.get('paint:black')).toBe(true)
  expect(again.scrap).toBe(500 - PAINTS.find((p) => p.id === 'black')!.price)
  expect(again.get('paint:black')).toBe(true)
  expect(again.scrap).toBe(500 - PAINTS.find((p) => p.id === 'black')!.price)
  expect(again.get('body:rack')).toBe(true)
  expect(again.get('body:wheels-of-gold')).toBe(false)
  const kept = new Wallet()
  kept.restore(JSON.parse(JSON.stringify(again.save())))
  expect(kept.has('paint:black')).toBe(true)
  expect(kept.has('body:rack')).toBe(true)
  expect(kept.has('body:wing')).toBe(false)
  again.earn(500 - again.scrap)
  again.restore('nonsense')
  again.restore({ scrap: -5, bought: ['wings'] })
  expect(again.scrap).toBe(500)
  for (const part of BODY_PARTS) expect(BODY[part].price).toBeGreaterThan(0)
})
