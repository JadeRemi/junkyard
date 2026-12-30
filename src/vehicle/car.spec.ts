import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeAll, expect, it } from 'vitest'
import type { Controls } from '../core/input'
import { addGround, CAR, Car, createWorld, DRY_ASPHALT, EARTH, WET_ASPHALT } from './car'
import { GRAVITY } from './engine'

const STEP = 1 / 120
const IDLE: Controls = { throttle: 0, brake: 0, steer: 0, handbrake: false }
const figures: Record<string, string> = {}

type Vec = { x: number; y: number; z: number }

async function rig(options: { gravity?: Vec; wet?: boolean; at?: Vec } = {}) {
  const world = await createWorld(STEP, options.gravity)
  addGround(world)
  const at = options.at ?? { x: 0, y: 0, z: 0 }
  const car = new Car(world, CAR, { x: at.x, y: Car.restHeight(CAR) + 0.02, z: at.z })
  car.surface = options.wet ? WET_ASPHALT : DRY_ASPHALT
  let time = 0
  const run = (seconds: number, drive: (t: number) => Controls | null): number => {
    const steps = Math.round(seconds / STEP)
    for (let i = 0; i < steps; i++) {
      const asked = drive(time)
      if (asked === null) return time
      car.update(asked, STEP)
      world.step()
      time += STEP
    }
    return time
  }
  run(1.5, () => IDLE)
  time = 0
  return { world, car, run, now: () => time }
}

const kmh = (car: Car): number => car.telemetry.speed * 3.6

beforeAll(async () => {
  await createWorld(STEP)
})

it('sits level and still on flat ground', async () => {
  const { car, run } = await rig()
  run(3, () => IDLE)
  const at = car.body.translation()
  const v = car.body.linvel()
  expect(Math.abs(at.y - Car.restHeight(CAR))).toBeLessThan(0.02)
  expect(Math.hypot(v.x, v.y, v.z)).toBeLessThan(0.01)
  expect(Math.hypot(at.x, at.z)).toBeLessThan(0.01)
  for (const w of car.wheels) expect(w.onGround).toBe(true)
  const front = car.wheels[0].load + car.wheels[1].load
  const rear = car.wheels[2].load + car.wheels[3].load
  expect(front + rear).toBeCloseTo(CAR.body.mass * GRAVITY, -2)
  expect(front / (front + rear)).toBeGreaterThan(0.5)
  expect(front / (front + rear)).toBeLessThan(0.54)
})

it('reaches 100 km/h from rest in 2.8 to 3.6 s', async () => {
  const { car, run } = await rig()
  let at60 = 0
  const t = run(12, (now) => {
    if (at60 === 0 && kmh(car) >= 60) at60 = now
    return kmh(car) >= 100 ? null : { ...IDLE, throttle: 1 }
  })
  figures['0-100 km/h'] = `${t.toFixed(2)} s (60 at ${at60.toFixed(2)} s, gear ${car.telemetry.gear})`
  const loose = await rig()
  loose.car.assists.traction = false
  const free = loose.run(12, () => (kmh(loose.car) >= 100 ? null : { ...IDLE, throttle: 1 }))
  figures['0-100 no TC'] = `${free.toFixed(2)} s`
  const rolling = await rig()
  rolling.car.warp(60 / 3.6)
  const from60 = rolling.run(12, () => (kmh(rolling.car) >= 100 ? null : { ...IDLE, throttle: 1 }))
  figures['60-100'] = `${from60.toFixed(2)} s`
  expect(t).toBeGreaterThan(2.8)
  expect(t).toBeLessThan(3.6)
})

async function brakingDistance(wet: boolean): Promise<number> {
  const { car, run } = await rig({ wet })
  car.warp(100 / 3.6)
  run(0.5, () => ({ ...IDLE, throttle: 0.15 }))
  car.warp(100 / 3.6)
  const from = car.body.translation().z
  run(12, () => (car.telemetry.speed < 0.3 ? null : { ...IDLE, brake: 1 }))
  return Math.abs(car.body.translation().z - from)
}

it('stops from 100 km/h in 35 to 40 m on dry asphalt', async () => {
  const metres = await brakingDistance(false)
  figures['100-0 dry'] = `${metres.toFixed(1)} m`
  expect(metres).toBeGreaterThan(35)
  expect(metres).toBeLessThan(40)
})

it('stops from 100 km/h in 48 to 56 m on wet asphalt', async () => {
  const metres = await brakingDistance(true)
  figures['100-0 wet'] = `${metres.toFixed(1)} m`
  expect(metres).toBeGreaterThan(48)
  expect(metres).toBeLessThan(56)
})

it('holds 0.88 to 1.00 g round a 100 m circle before it runs wide', async () => {
  const radius = 100
  const { car, run } = await rig({ at: { x: radius, y: 0, z: 0 } })
  car.warp(20)
  let best = 0
  let lastError = 0
  run(90, (t) => {
    const at = car.body.translation()
    const v = car.body.linvel()
    const speed = Math.hypot(v.x, v.z)
    const error = Math.hypot(at.x, at.z) - radius
    const drift = (error - lastError) / STEP
    lastError = error
    if (error > 4) return null
    if (Math.abs(error) < 1.5) best = Math.max(best, (speed * speed) / radius / GRAVITY)
    const target = 20 + t * 0.2
    const lock = Math.min(CAR.lock, (2 * 10.5 * 2.8) / Math.max(speed * speed, 1) + 0.01)
    const feedForward = (2.8 / radius) * (1 + 0.0026 * speed * speed)
    const steer = Math.max(-1, Math.min(1, -(feedForward + error * 0.05 + drift * 0.06) / lock))
    return { throttle: Math.max(0, Math.min(1, (target - speed) * 0.6 + 0.25)), brake: 0, steer, handbrake: false }
  })
  figures['lateral'] = `${best.toFixed(2)} g`
  expect(best).toBeGreaterThan(0.88)
  expect(best).toBeLessThan(1.0)
})

it('tops out between 325 and 340 km/h and runs straight there', async () => {
  const { car, run } = await rig()
  car.warp(305 / 3.6)
  run(50, () => ({ ...IDLE, throttle: 1 }))
  figures['top speed'] = `${kmh(car).toFixed(0)} km/h`
  expect(kmh(car)).toBeGreaterThan(325)
  expect(kmh(car)).toBeLessThan(340)
  expect(Math.abs(car.body.translation().x)).toBeLessThan(3)

  // A shove from the side at speed: the car must settle, not swap ends.
  car.body.applyImpulseAtPoint({ x: 900, y: 0, z: 0 }, { ...car.body.translation(), z: car.body.translation().z - 1.2 }, true)
  run(1.5, () => ({ ...IDLE, throttle: 1 }))
  expect(Math.abs(car.body.angvel().y)).toBeLessThan(0.02)
})

it('stays put on a 10 % slope with the handbrake on', async () => {
  const angle = Math.atan(0.1)
  const { car, run } = await rig({ gravity: { x: 0, y: -GRAVITY * Math.cos(angle), z: GRAVITY * Math.sin(angle) } })
  run(2, () => ({ ...IDLE, handbrake: true }))
  const from = car.body.translation()
  run(10, () => ({ ...IDLE, handbrake: true }))
  const to = car.body.translation()
  const moved = Math.hypot(to.x - from.x, to.z - from.z)
  figures['slope drift'] = `${(moved * 100).toFixed(2)} cm`
  expect(moved).toBeLessThan(0.01)
})

it('stays put across a 10 % slope without any brake', async () => {
  const angle = Math.atan(0.1)
  const { car, run } = await rig({ gravity: { x: GRAVITY * Math.sin(angle), y: -GRAVITY * Math.cos(angle), z: 0 } })
  run(2, () => IDLE)
  const from = car.body.translation()
  run(10, () => IDLE)
  const moved = Math.abs(car.body.translation().x - from.x)
  figures['side-slope drift'] = `${(moved * 100).toFixed(2)} cm`
  expect(moved).toBeLessThan(0.01)
})

it('never gains speed coasting, and backs up when asked', async () => {
  const { car, run } = await rig()
  car.warp(40)
  let last = Infinity
  run(0.1, () => IDLE)
  run(8, () => {
    expect(car.telemetry.speed).toBeLessThanOrEqual(last + 0.02)
    last = car.telemetry.speed
    return IDLE
  })
  expect(car.telemetry.speed).toBeLessThan(40)
  const still = await rig()
  still.run(3, () => ({ ...IDLE, brake: 1 }))
  expect(still.car.telemetry.gear).toBe(-1)
  expect(still.car.telemetry.speed).toBeLessThan(-2)
})

const heading = (car: Car): number => {
  const r = car.body.rotation()
  return Math.atan2(-2 * (r.x * r.z + r.w * r.y), 1 - 2 * (r.x * r.x + r.y * r.y))
}
const sideSlip = (car: Car): number => {
  const v = car.body.linvel()
  const h = heading(car)
  const forward = v.x * Math.sin(h) - v.z * Math.cos(h)
  const side = v.x * Math.cos(h) + v.z * Math.sin(h)
  return Math.atan2(side, Math.max(1, Math.abs(forward)))
}

it('goes straight when only the throttle is held, from rest to well past 200 km/h', async () => {
  const { car, run } = await rig()
  let widest = 0
  let most = 0
  run(16, () => {
    widest = Math.max(widest, Math.abs(car.body.translation().x))
    most = Math.max(most, Math.abs(heading(car)))
    return { ...IDLE, throttle: 1 }
  })
  figures['straight-line wander'] = `${widest.toFixed(2)} m, ${((most * 180) / Math.PI).toFixed(2)}°`
  expect(kmh(car)).toBeGreaterThan(200)
  // Over a kilometre of road: under two metres off line and a fraction of a degree off heading.
  expect(widest).toBeLessThan(2)
  expect(most).toBeLessThan((0.5 * Math.PI) / 180)
})

it('straightens up by itself when the wheel is let go after a hard turn', async () => {
  for (const speed of [25, 45, 70]) {
    const { car, run } = await rig()
    car.warp(speed)
    run(0.5, () => ({ ...IDLE, throttle: 0.3 }))
    run(0.6, () => ({ ...IDLE, throttle: 0.3, steer: 1 }))
    let worst = 0
    run(3, () => {
      worst = Math.max(worst, Math.abs(sideSlip(car)))
      return { ...IDLE, throttle: 0.3 }
    })
    const before = heading(car)
    run(2, () => ({ ...IDLE, throttle: 0.3 }))
    expect(Math.abs(car.body.angvel().y)).toBeLessThan(0.02)
    expect(Math.abs(sideSlip(car))).toBeLessThan(0.01)
    expect(Math.abs(heading(car) - before)).toBeLessThan(0.02)
    expect(worst).toBeLessThan(0.2)
    expect(car.telemetry.speed).toBeGreaterThan(speed * 0.7)
  }
})

it('can be thrown left and right on the keys at 250 km/h without spinning', async () => {
  const { car, run } = await rig()
  car.warp(70)
  let worst = 0
  run(7.2, (t) => {
    worst = Math.max(worst, Math.abs(sideSlip(car)))
    return { ...IDLE, throttle: 0.6, steer: Math.floor(t / 0.6) % 2 === 0 ? 1 : -1 }
  })
  run(3, () => ({ ...IDLE, throttle: 0.6 }))
  figures['slalom slip'] = `${((worst * 180) / Math.PI).toFixed(1)}°`
  expect(worst).toBeLessThan(0.16)
  expect(car.telemetry.speed).toBeGreaterThan(55)
  expect(Math.abs(car.body.angvel().y)).toBeLessThan(0.03)
})

it('still corrects a slide the driver starts with the handbrake', async () => {
  const { car, run } = await rig()
  car.warp(30)
  let thrown = 0
  run(0.45, () => {
    thrown = Math.max(thrown, Math.abs(sideSlip(car)))
    return { ...IDLE, steer: 1, handbrake: true }
  })
  run(4, () => ({ ...IDLE, throttle: 0.4 }))
  expect(thrown).toBeGreaterThan(0.02)
  expect(Math.abs(sideSlip(car))).toBeLessThan(0.03)
  expect(Math.abs(car.body.angvel().y)).toBeLessThan(0.05)
  expect(car.telemetry.speed).toBeGreaterThan(8)
  figures['handbrake slide'] = `${((thrown * 180) / Math.PI).toFixed(1)}° thrown, recovered`
})

it('holds the gear it is given when the gearbox is manual, and changes only when asked', async () => {
  const { car, run } = await rig()
  car.manual = true
  run(9, () => ({ ...IDLE, throttle: 1 }))
  // Left in first, it runs into the limiter instead of changing up.
  expect(car.telemetry.gear).toBe(1)
  expect(car.telemetry.rpm).toBeGreaterThan(6700)
  const limited = kmh(car)
  expect(limited).toBeLessThan(85)
  expect(car.shiftBy(1)).toBe(true)
  // Mid-change, a second request is refused.
  expect(car.shiftBy(1)).toBe(false)
  run(4, () => ({ ...IDLE, throttle: 1 }))
  expect(car.telemetry.gear).toBe(2)
  expect(kmh(car)).toBeGreaterThan(limited + 15)
  // Flat out in second, first would over-rev the engine: refused.
  expect(car.shiftBy(-1)).toBe(false)
  expect(car.telemetry.gear).toBe(2)
  // And it cannot be asked past the last gear or below the first.
  for (let k = 0; k < 8; k++) {
    car.shiftBy(1)
    run(0.3, () => ({ ...IDLE, throttle: 1 }))
  }
  expect(car.telemetry.gear).toBe(CAR.driveline.gears.length)
  expect(car.shiftBy(1)).toBe(false)
})

it('leaps: squats, leaves the ground level, clears two metres and comes down on its wheels', async () => {
  const { car, run } = await rig()
  const rest = car.body.translation().y
  expect(car.leap()).toBe(true)
  // Not again while one is under way.
  expect(car.leap()).toBe(false)
  let lowest = rest
  let highest = rest
  let airborne = 0
  let tilted = 0
  run(3.4, () => {
    const y = car.body.translation().y
    lowest = Math.min(lowest, y)
    highest = Math.max(highest, y)
    if (!car.wheels.some((w) => w.onGround)) airborne += STEP
    const r = car.body.rotation()
    // How far its up is from plain up.
    tilted = Math.max(tilted, Math.acos(Math.min(1, 1 - 2 * (r.x * r.x + r.z * r.z))))
    return IDLE
  })
  figures['leap'] = `squats ${((rest - lowest) * 100).toFixed(0)} cm, rises ${(highest - rest).toFixed(2)} m, ${airborne.toFixed(2)} s off the ground`
  expect(rest - lowest).toBeGreaterThan(0.01)
  expect(highest - rest).toBeGreaterThan(2)
  expect(highest - rest).toBeLessThan(3.6)
  expect(airborne).toBeGreaterThan(1)
  expect(tilted).toBeLessThan(0.2)
  // Down again, at rest, where it stood.
  expect(Math.abs(car.body.translation().y - rest)).toBeLessThan(0.05)
  expect(car.wheels.every((w) => w.onGround)).toBe(true)
  // In the air it cannot leap; back on the ground and rested, it can.
  run(0.5, () => IDLE)
  expect(car.leap()).toBe(true)
  run(0.5, () => IDLE)
  expect(car.leap()).toBe(false)

  // At speed it carries: over a wall's length of road in one bound, still pointing the way it was going.
  const fast = await rig()
  fast.car.warp(40)
  fast.run(0.3, () => IDLE)
  const from = fast.car.body.translation()
  fast.car.leap()
  let flown = 0
  let wasUp = false
  fast.run(3, () => {
    const up = !fast.car.wheels.some((w) => w.onGround)
    if (up) wasUp = true
    if (wasUp && !up && flown === 0) flown = Math.hypot(fast.car.body.translation().x - from.x, fast.car.body.translation().z - from.z)
    return IDLE
  })
  figures['leap at 144 km/h'] = `${flown.toFixed(0)} m`
  expect(flown).toBeGreaterThan(35)
  const q = fast.car.body.rotation()
  expect(Math.acos(Math.min(1, 1 - 2 * (q.x * q.x + q.z * q.z)))).toBeLessThan(0.25)
})

it('settles sooner after a drop with the handbrake held, and is not pulled down by it in the air', async () => {
  const dropped = async (handbrake: boolean): Promise<{ swing: number; fall: number }> => {
    const { car, run } = await rig()
    const rest = car.body.translation().y
    const at = car.body.translation()
    car.body.setTranslation({ x: at.x, y: rest + 1.1, z: at.z }, true)
    car.body.setLinvel({ x: 0, y: 0, z: 0 }, true)
    const asked = { ...IDLE, handbrake }
    // How far it has fallen after a quarter of a second, nothing under it yet.
    run(0.25, () => asked)
    const fall = rest + 1.1 - car.body.translation().y
    let touched = false
    let swing = 0
    let last = car.body.translation().y
    run(3, () => {
      const y = car.body.translation().y
      if (y < rest + 0.02) touched = true
      if (touched) swing += Math.abs(y - last)
      last = y
      return asked
    })
    return { swing, fall }
  }
  const free = await dropped(false)
  const held = await dropped(true)
  figures['drop'] = `moves ${(free.swing * 100).toFixed(0)} cm up and down after landing, ${(held.swing * 100).toFixed(0)} cm with the handbrake held`
  expect(held.swing).toBeLessThan(free.swing * 0.8)
  expect(Math.abs(held.fall - free.fall)).toBeLessThan(0.005)
})

it('leaps from its roof and comes down on its wheels', async () => {
  for (const turn of [Math.PI, Math.PI * 0.55]) {
    const { car, run } = await rig()
    // Laid on its roof — or on its side — a little above the ground, and left to settle there.
    car.body.setRotation({ x: 0, y: 0, z: Math.sin(turn / 2), w: Math.cos(turn / 2) }, true)
    car.body.setTranslation({ x: 0, y: 1.1, z: 0 }, true)
    run(2, () => IDLE)
    const before = car.body.rotation()
    expect(1 - 2 * (before.x * before.x + before.z * before.z)).toBeLessThan(0.3)
    expect(car.leap()).toBe(true)
    // Not twice at once.
    expect(car.leap()).toBe(false)
    let highest = 0
    run(4, () => {
      highest = Math.max(highest, car.body.translation().y)
      return IDLE
    })
    const q = car.body.rotation()
    expect(1 - 2 * (q.x * q.x + q.z * q.z)).toBeGreaterThan(0.95)
    expect(car.wheels.filter((w) => w.onGround).length).toBeGreaterThanOrEqual(3)
    expect(highest).toBeGreaterThan(1.6)
  }
  // On its wheels in the air there is nothing to leap from.
  const { car } = await rig()
  car.body.setTranslation({ x: 0, y: 6, z: 0 }, true)
  car.update(IDLE, STEP)
  expect(car.leap()).toBe(false)
})

it('swims on its floats: sunk, it comes up, lies level and drives forward; without them it stays down', async () => {
  const sunk = async (floats: boolean): Promise<{ y: number; went: number; upright: number; swimming: boolean }> => {
    const { car, run } = await rig()
    // Three metres of still water over the ground it stands on.
    car.waterAt = () => ({ level: 3, vx: 0, vz: 0 })
    car.fitted.floats = floats
    run(4, () => IDLE)
    const from = car.body.translation().z
    car.swim = true
    run(8, () => ({ ...IDLE, throttle: 1 }))
    const q = car.body.rotation()
    return { y: car.body.translation().y, went: from - car.body.translation().z, upright: 1 - 2 * (q.x * q.x + q.z * q.z), swimming: car.swimming }
  }
  const without = await sunk(false)
  const with_ = await sunk(true)
  figures['swim'] = `floats ${with_.y.toFixed(2)} m up in 3 m of water and goes ${with_.went.toFixed(0)} m in 8 s; without floats sits at ${without.y.toFixed(2)} m`
  expect(without.swimming).toBe(false)
  expect(without.y).toBeLessThan(1.4)
  expect(with_.swimming).toBe(true)
  expect(with_.y).toBeGreaterThan(without.y + 1)
  expect(with_.y).toBeLessThan(3.6)
  expect(with_.went).toBeGreaterThan(8)
  expect(with_.upright).toBeGreaterThan(0.9)
})

it('climbs loose ground on chains that the bare tyre spins on, and gives a little away on tarmac', async () => {
  // A slope of 65 %: more than earth holds a bare tyre on, less than it holds a chained one.
  const angle = Math.atan(0.65)
  const climb = async (chains: boolean): Promise<number> => {
    const { car, run } = await rig({ gravity: { x: 0, y: -GRAVITY * Math.cos(angle), z: GRAVITY * Math.sin(angle) } })
    car.surface = EARTH
    car.fitted.chains = chains
    const from = car.body.translation().z
    run(6, () => ({ ...IDLE, throttle: 1 }))
    // Up the slope is −z.
    return from - car.body.translation().z
  }
  const bare = await climb(false)
  const chained = await climb(true)
  figures['65 % earth slope, 6 s'] = `bare ${bare.toFixed(0)} m, chains ${chained.toFixed(0)} m`
  expect(bare).toBeLessThan(0)
  // It starts by rolling back, as the bare one does, then finds its feet and climbs.
  expect(chained).toBeGreaterThan(0)
  expect(chained).toBeGreaterThan(bare + 30)
  const stop = async (chains: boolean): Promise<number> => {
    const { car, run } = await rig()
    car.fitted.chains = chains
    car.warp(100 / 3.6)
    run(0.2, () => IDLE)
    const from = car.body.translation().z
    run(8, () => (car.telemetry.speed > 0.2 ? { ...IDLE, brake: 1 } : null))
    return Math.abs(car.body.translation().z - from)
  }
  expect(await stop(true)).toBeGreaterThan((await stop(false)) * 1.02)
})

it('is pushed hard by the jet for as long as its burn lasts, and must wait for it to come back', async () => {
  const run = async (fitted: boolean): Promise<{ gained: number; left: number; car: Car; go: (seconds: number, burn: boolean) => void }> => {
    const r = await rig()
    r.car.fitted.boost = fitted
    r.car.warp(30)
    r.run(0.2, () => IDLE)
    const from = r.car.telemetry.speed
    const go = (seconds: number, burn: boolean): void => {
      r.car.burn = burn
      r.run(seconds, () => IDLE)
    }
    go(2, true)
    return { gained: r.car.telemetry.speed - from, left: r.car.telemetry.boost, car: r.car, go }
  }
  const without = await run(false)
  const withJet = await run(true)
  figures['jet, 2 s from 108 km/h'] = `${(withJet.gained * 3.6).toFixed(0)} km/h gained, ${(without.gained * 3.6).toFixed(0)} without`
  expect(without.gained).toBeLessThan(0)
  expect(without.left).toBe(1)
  expect(withJet.gained).toBeGreaterThan(without.gained + 14)
  expect(withJet.left).toBeLessThan(0.25)
  // Burnt out: no more push, however long it is asked for.
  withJet.go(1.5, true)
  expect(withJet.car.telemetry.boost).toBe(0)
  expect(withJet.car.telemetry.burning).toBe(false)
  // Let go, it comes back; and it will not relight on a trickle.
  withJet.go(1.2, false)
  expect(withJet.car.telemetry.boost).toBeGreaterThan(0.05)
  expect(withJet.car.telemetry.boost).toBeLessThan(0.2)
  withJet.go(0.1, true)
  expect(withJet.car.telemetry.burning).toBe(false)
  withJet.go(8, false)
  expect(withJet.car.telemetry.boost).toBe(1)
  withJet.go(0.1, true)
  expect(withJet.car.telemetry.burning).toBe(true)
})

it('gives the same run for the same inputs', async () => {
  const drive = (t: number): Controls => ({ throttle: t < 4 ? 1 : 0, brake: t > 6 ? 0.6 : 0, steer: Math.sin(t * 1.3) * 0.5, handbrake: false })
  const a = await rig()
  const b = await rig()
  a.run(9, drive)
  b.run(9, drive)
  expect(a.car.body.translation()).toEqual(b.car.body.translation())
  expect(a.car.body.rotation()).toEqual(b.car.body.rotation())
})

it('reports its figures', () => {
  mkdirSync(resolve(import.meta.dirname, '../../docs/figures'), { recursive: true })
  writeFileSync(resolve(import.meta.dirname, '../../docs/figures/vehicle.json'), JSON.stringify(figures, null, 2))
  expect(Object.keys(figures).length).toBeGreaterThan(0)
})
