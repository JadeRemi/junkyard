import { mkdirSync, writeFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { resolve } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright-core'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const OUT = resolve(import.meta.dirname, '../../docs/screens/webgpu')

type Vec = [number, number, number]
interface Debug {
  readonly frame: number
  set(patch: Record<string, number | string>): void
  view(position: Vec, target: Vec): void
  settle(): void
  pose(): { x: number; y: number; z: number; heading: number }
  drive(): void
  ready(): boolean
  freeze(on: boolean): void
  backend(): string
  press(code: string): void
  bash(kmh: number): number
  look(view: 'chase' | 'cockpit', orbit?: [number, number, number]): void
  find(): { x: number; y: number; z: number } | null
  drawn(): { calls: number; triangles: number }
  teleport(x: number, z: number, heading: number): void
  cliff(): { x: number; y: number; z: number } | null
  ramp(): { x: number; y: number; z: number; ramps: number } | null
  ruin(): { hole: number[] | null; span: number[] | null; wall: number[] | null }
  ground(x: number, z: number): number
  scree(): { x: number; y: number; z: number } | null
  showStrewn(on: boolean): void
  plant(kind: number): number[] | null
  fight(): { marks: number; hostile: number; hull: number[] }
  scrap(): number
  fire(on: boolean): void
  cityDetail(): number
  burning(): { parcels: number; fires: number; shocks: number; shove: number }
  explode(kg: number, metres: number): void
  loot(): number[]
  collect(key: number): void
  shootNearest(rounds: number): { share: number; state: string; alive: boolean } | null
  ramPlant(kind: number): number
  roadEnd(): { x: number; y: number; z: number; ax: number; az: number } | null
  say(text: string): void
  green(): { buildings: number[]; leaves: number; drawn: number }
  overturn(): void
  megas(): Array<{ figure: string; x: number; z: number; base: number; bays: number; ramp: number[] | null }>
  stack(): { x: number; z: number; foot: number; tall: number; arch: boolean } | null
  places(): { crossings: Array<{ x: number; y: number; z: number }>; bridges: Array<{ x: number; z: number; top: number; under: number }> }
  carPlain(): boolean
  crossing(): { x: number; y: number; z: number } | null
  sheltered(): number
  travelPoints(): Array<{ x: number; z: number }>
  chooseTravel(id: number): void
  travelState(): { speed: number; upright: number; wheels: number }
  fitAll(on: boolean): void
  showcase(hex: number, on: boolean): void
  soundOn(): boolean
  gun(): { rounds: number; heat: number; hot: boolean; locked: boolean; raised: boolean }
  rearm(): void
  postAs(temporal: boolean, reflections: boolean): void
  jet(on: boolean): void
  upright(): number
  crags(): { drawn: number; solid: number; waiting: number; triangles: number }
  largestStrewn(): { rock: number[] | null; shrub: number[] | null }
  eye(): { x: number; y: number; z: number }
  strewn(): { rocks: number; shrubs: number; tufts: number; solid: number; squares: number }
  load(): { fps: number; busyMs: number; megapixels: number; budget: number; physicsMs: number; updateMs: number; drawMs: number }
  street(): { x: number; y: number; z: number; fx: number; fy: number; fz: number; streets: number } | null
}
declare const window: { __junkyard?: Debug }
declare const document: { querySelector(selector: string): { textContent: string | null } | null }

let server: ViteDevServer
let browser: Browser
let page: Page
const problems: string[] = []

/*
 * The game as a player's browser runs it: on the real GPU, on WebGPU, at full texture size and a
 * sharp pixel ratio. The other screen spec forces the WebGL2 fallback on a software renderer, which
 * proves the fallback but says nothing about this path.
 */
beforeAll(async () => {
  mkdirSync(OUT, { recursive: true })
  server = await createServer({ server: { open: false, port: 5212, host: '127.0.0.1' }, logLevel: 'warn' })
  await server.listen()
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    // The collector is exposed so that memory is read after a collection: what is held, not what is waiting to be thrown away.
    args: ['--enable-unsafe-webgpu', '--enable-features=WebGPU', '--use-angle=metal', '--ignore-gpu-blocklist', '--js-flags=--expose-gc'],
  })
  page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })
  page.setDefaultTimeout(240_000)
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`)
  })
  page.on('pageerror', (e) => problems.push(String(e)))
})

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

/** Reads a PNG as the browser writes one — eight bits a channel, not interlaced — into RGBA. */
function decodePng(file: Buffer): { width: number; height: number; data: Uint8Array } {
  const width = file.readUInt32BE(16)
  const height = file.readUInt32BE(20)
  const channels = file[25] === 6 ? 4 : 3
  const parts: Buffer[] = []
  for (let at = 8; at < file.length; ) {
    const length = file.readUInt32BE(at)
    if (file.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(file.subarray(at + 8, at + 8 + length))
    at += length + 12
  }
  const raw = inflateSync(Buffer.concat(parts))
  const stride = width * channels
  const rows = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? rows[y * stride + x - channels] : 0
      const up = y > 0 ? rows[(y - 1) * stride + x] : 0
      const corner = x >= channels && y > 0 ? rows[(y - 1) * stride + x - channels] : 0
      const guess = left + up - corner
      const paeth = Math.abs(guess - left) <= Math.abs(guess - up) && Math.abs(guess - left) <= Math.abs(guess - corner) ? left : Math.abs(guess - up) <= Math.abs(guess - corner) ? up : corner
      const add = filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : filter === 4 ? paeth : 0
      rows[y * stride + x] = (raw[y * (stride + 1) + 1 + x] + add) & 255
    }
  }
  const data = new Uint8Array(width * height * 4)
  for (let k = 0; k < width * height; k++) {
    data[k * 4] = rows[k * channels]
    data[k * 4 + 1] = rows[k * channels + 1]
    data[k * 4 + 2] = rows[k * channels + 2]
    data[k * 4 + 3] = 255
  }
  return { width, height, data }
}

async function shot(name: string, frames = 6, clip?: { x: number; y: number; width: number; height: number }): Promise<void> {
  const from = await page.evaluate(() => window.__junkyard!.frame)
  await page.waitForFunction((n) => window.__junkyard!.frame >= n, from + frames)
  await page.screenshot({ path: resolve(OUT, `${name}.jpg`), type: 'jpeg', quality: 50, clip })
}

it('runs on WebGPU and shows sharp, lit surfaces', async () => {
  const address = server.resolvedUrls?.local[0]
  await page.goto(`${address}?fresh&calm`)
  await page.waitForFunction(() => window.__junkyard !== undefined || document.querySelector('#status.error') !== null)
  expect(await page.evaluate(() => document.querySelector('#status.error')?.textContent ?? '')).toBe('')
  const backend = await page.evaluate(() => window.__junkyard!.backend())
  await page.waitForFunction(() => window.__junkyard!.ready())
  await page.evaluate(() => window.__junkyard!.drive())
  await shot('01-start', 12, { x: 240, y: 135, width: 800, height: 450 })
  await shot('01b-minimap', 2, { x: 0, y: 480, width: 240, height: 240 })
  expect(await page.evaluate(() => document.querySelector('.minimap-place')?.textContent ?? '')).toMatch(/^-?\d+, -?\d+$/)
  // What is said when salvage is found: words alone, no plate behind them.
  await page.evaluate(() => window.__junkyard!.say('Salvage detected'))
  await shot('63-salvage-line', 50, { x: 340, y: 60, width: 600, height: 120 })
  await page.evaluate(() => window.__junkyard!.press('KeyM'))
  await shot('01c-map', 2, { x: 340, y: 60, width: 600, height: 560 })
  expect(await page.locator('.mapscreen-next').count()).toBe(0)
  // Zoomed in on a rock face: once the view has stopped, the ground is drawn again at this size.
  await page.mouse.move(640, 300)
  await page.mouse.wheel(0, -1100)
  await page.waitForTimeout(500)
  await shot('64-map-zoomed', 2, { x: 340, y: 100, width: 600, height: 400 })
  await page.evaluate(() => window.__junkyard!.press('KeyM'))
  // The pause screen: its first tab, then another — each fits without scrolling.
  await page.keyboard.press('Escape')
  await page.waitForSelector('.menu:not([hidden])')
  await shot('01d-menu', 2, { x: 340, y: 60, width: 600, height: 600 })
  // No label runs out of its plate: every choice in the menu is as wide as what is written on it.
  await page.getByRole('tab', { name: 'World' }).click()
  expect(await page.locator('.choice-plate').evaluateAll((plates) => (plates as unknown as Array<{ scrollWidth: number; clientWidth: number; textContent: string | null }>).filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent))).toEqual([])
  await shot('65-menu-world', 2, { x: 340, y: 160, width: 600, height: 400 })
  // The garage is wide, not tall: all of it is on the screen at once, nothing of it to scroll to.
  await page.getByRole('tab', { name: 'Garage' }).click()
  const plate = await page.locator('.menu-plate').evaluate((el) => {
    const box = el as unknown as { scrollHeight: number; clientHeight: number; clientWidth: number }
    return { needs: box.scrollHeight, has: box.clientHeight, wide: box.clientWidth }
  })
  expect(plate.needs).toBeLessThanOrEqual(plate.has + 1)
  expect(plate.wide).toBeGreaterThan(600)
  await shot('76-menu-garage', 2, { x: 280, y: 40, width: 720, height: 640 })
  await page.getByRole('tab', { name: 'Graphics' }).click()
  expect(await page.evaluate(() => {
    const plate = document.querySelector('.menu-plate') as unknown as { scrollHeight: number; clientHeight: number }
    return plate.scrollHeight <= plate.clientHeight + 1
  })).toBe(true)
  await shot('01e-menu-graphics', 2, { x: 340, y: 60, width: 600, height: 600 })
  // The wheel over the menu is the menu's: the camera behind it stays where it was.
  const before = await page.evaluate(() => window.__junkyard!.eye())
  await page.mouse.move(640, 360)
  await page.mouse.wheel(0, 600)
  await shot('01e-menu-graphics', 4, { x: 340, y: 60, width: 600, height: 600 })
  const after = await page.evaluate(() => window.__junkyard!.eye())
  expect(Math.hypot(after.x - before.x, after.y - before.y, after.z - before.z)).toBeLessThan(0.05)
  await page.getByRole('tab', { name: 'Game' }).click()
  // Sound is off when the game starts; it is turned on by hand, says what it found, and is turned off again.
  expect(await page.evaluate(() => window.__junkyard!.soundOn())).toBe(false)
  await page.getByRole('button', { name: 'Sound: off' }).click()
  await page.waitForFunction(() => window.__junkyard!.soundOn(), undefined, { timeout: 20_000 })
  await page.getByRole('button', { name: 'Sound: on' }).waitFor({ timeout: 20_000 })
  // Every sound is there to be heard: made by the game where there is no recording, none silent.
  await expect.poll(() => page.evaluate(() => document.querySelector('.menu-sound-note')?.textContent ?? ''), { timeout: 20_000 }).toMatch(/^0 recordings, [67]\d sounds made by the game itself$/)
  await page.getByRole('button', { name: 'Sound: on' }).click()
  await page.waitForFunction(() => !window.__junkyard!.soundOn(), undefined, { timeout: 10_000 })
  await page.getByRole('button', { name: 'Resume' }).click()
  await page.waitForSelector('.menu', { state: 'hidden' })

  await page.evaluate(() => window.__junkyard!.freeze(true))
  const car = await page.evaluate(() => window.__junkyard!.pose())
  const fx = Math.sin(car.heading)
  const fz = -Math.cos(car.heading)
  const look = (p: Vec, t: Vec) => page.evaluate(([p, t]) => window.__junkyard!.view(p, t), [p, t] as [Vec, Vec])
  // The road surface from standing height and from a hand's width; the barrier; the car.
  await look([car.x - fz * 2.5, car.y + 1.1, car.z + fx * 2.5], [car.x - fz * 2.5 + fx * 5, car.y - 0.45, car.z + fx * 2.5 + fz * 5])
  await shot('02-road', 6, { x: 240, y: 135, width: 800, height: 450 })
  await look([car.x - fz * 2.5, car.y - 0.15, car.z + fx * 2.5], [car.x - fz * 2.5 + fx * 1.2, car.y - 0.48, car.z + fx * 2.5 + fz * 1.2])
  await shot('03-road-close', 6, { x: 240, y: 135, width: 800, height: 450 })
  await look([car.x - fz * 6, car.y + 0.6, car.z + fx * 6], [car.x - fz * 11, car.y + 0.1, car.z + fx * 11])
  await shot('04-barrier', 6, { x: 240, y: 135, width: 800, height: 450 })
  await look([car.x + fx * 3.6 - fz * 2.6, car.y + 0.7, car.z + fz * 3.6 + fx * 2.6], [car.x, car.y + 0.1, car.z])
  await shot('05-car', 6, { x: 240, y: 135, width: 800, height: 450 })
  // The flank from a pace away: the dirt has to hold up at this distance.
  await look([car.x - fz * 2.3 + fx * 0.6, car.y + 0.25, car.z + fx * 2.3 + fz * 0.6], [car.x + fx * 0.3, car.y - 0.05, car.z + fz * 0.3])
  await shot('05b-car-flank', 6, { x: 240, y: 135, width: 800, height: 450 })
  // Three strikes on the front right corner, then the same view of the car.
  const dent = await page.evaluate(() => {
    window.__junkyard!.bash(35)
    window.__junkyard!.bash(50)
    return window.__junkyard!.bash(60)
  })
  await look([car.x + fx * 3.6 - fz * 2.6, car.y + 0.7, car.z + fz * 3.6 + fx * 2.6], [car.x, car.y + 0.1, car.z])
  await shot('09-car-struck', 6, { x: 240, y: 135, width: 800, height: 450 })
  expect(dent).toBeGreaterThan(0.08)
  expect(dent).toBeLessThanOrEqual(0.2401)
  // The same close view of the road with the sun almost on the horizon: if the relief is real, this is where it shows.
  await page.evaluate(() => {
    window.__junkyard!.set({ hour: 7.1, weather: 'clear' })
    window.__junkyard!.settle()
  })
  await look([car.x - fz * 2.5, car.y - 0.15, car.z + fx * 2.5], [car.x - fz * 2.5 + fx * 1.2, car.y - 0.48, car.z + fx * 2.5 + fz * 1.2])
  await shot('07-road-low-sun', 8, { x: 340, y: 250, width: 600, height: 340 })
  await look([car.x - fz * 8.5, car.y + 0.1, car.z + fx * 8.5], [car.x - fz * 10.6, car.y - 0.1, car.z + fx * 10.6 + fz * 0.6])
  await shot('08-barrier-low-sun', 6, { x: 340, y: 190, width: 600, height: 340 })
  await page.evaluate(() => {
    window.__junkyard!.set({ hour: 10.5 })
    window.__junkyard!.settle()
  })
  await page.evaluate(() => window.__junkyard!.freeze(false))
  // From the driver's seat, and then the whole car under the sun, to see its shadow and where it meets the road.
  await page.evaluate(() => window.__junkyard!.look('cockpit'))
  await shot('10-cockpit', 8, { x: 240, y: 135, width: 800, height: 450 })
  await page.evaluate(() => window.__junkyard!.look('chase'))
  await shot('11-chase', 8, { x: 240, y: 135, width: 800, height: 450 })
  // The roof mount raised, the view dragged round to the car's shoulder.
  await page.keyboard.press('KeyT')
  await page.evaluate(() => window.__junkyard!.look('chase', [2.5, 0.2, 3.1]))
  await shot('12-turret', 200, { x: 240, y: 135, width: 800, height: 450 })
  await page.evaluate(() => window.__junkyard!.fire(true))
  await shot('13-firing', 40, { x: 240, y: 135, width: 800, height: 450 })
  await page.evaluate(() => window.__junkyard!.fire(false))
  await page.keyboard.press('KeyT')
  await page.evaluate(() => window.__junkyard!.look('chase', [0, 0, 6.2]))
  await page.evaluate(() => window.__junkyard!.set({ speed: 180 }))
  await shot('06-moving', 20, { x: 0, y: 380, width: 800, height: 340 })

  // What the tyres leave. Hard on the brakes from speed on tarmac, then the road behind the car from above.
  const behind = async (name: string): Promise<void> => {
    await page.evaluate(() => {
      const p = window.__junkyard!.pose()
      const fx = Math.sin(p.heading)
      const fz = -Math.cos(p.heading)
      window.__junkyard!.view([p.x - fx * 2, p.y + 7, p.z - fz * 2], [p.x - fx * 16, p.y - 1, p.z - fz * 16])
    })
    await shot(name, 8, { x: 240, y: 135, width: 800, height: 450 })
  }
  await page.evaluate(() => window.__junkyard!.set({ speed: 140 }))
  await page.waitForTimeout(500)
  await page.keyboard.down('KeyS')
  await page.waitForTimeout(1700)
  await page.keyboard.up('KeyS')
  await behind('22-brake-marks')

  // Out in the world: a find lying at its site.
  const found = await page.evaluate(() => {
    window.__junkyard!.set({ speed: 0, location: 'world' })
    window.__junkyard!.settle()
    const f = window.__junkyard!.find()
    if (f) window.__junkyard!.view([f.x + 4.5, f.y + 2.6, f.z + 5.5], [f.x, f.y + 0.9, f.z])
    return f !== null
  })
  expect(found).toBe(true)
  await shot('14-find', 12, { x: 240, y: 135, width: 800, height: 450 })
  // Across open ground beside the find: the tracks pressed into the earth.
  await page.evaluate(() => {
    const f = window.__junkyard!.find()!
    window.__junkyard!.teleport(f.x + 30, f.z + 10, 0.6)
  })
  await page.waitForTimeout(1500)
  await page.keyboard.down('KeyW')
  await page.waitForTimeout(3500)
  await page.keyboard.up('KeyW')
  await behind('23-earth-tracks')

  // In the city: from the highway's edge down an exit ramp, and from above the street it leads to.
  const street = await page.evaluate(() => {
    const s = window.__junkyard!.street()
    if (s) window.__junkyard!.view([s.fx + (s.fx - s.x) * 0.12, s.fy + 5, s.fz + (s.fz - s.z) * 0.12], [s.x, s.y + 2, s.z])
    return s
  })
  expect(street).not.toBeNull()
  await shot('15-exit', 12, { x: 240, y: 135, width: 800, height: 450 })
  const cost = await page.evaluate(() => window.__junkyard!.drawn())
  // The land: a rock face with its scree, from out on the plain; and the street fronts with the new kinds of building.
  const cliff = await page.evaluate(() => {
    const c = window.__junkyard!.cliff()
    // Never from under the ground: the land out there may stand higher than the face's own foot.
    if (c) window.__junkyard!.view([c.x + 230, window.__junkyard!.ground(c.x + 230, c.z + 260) + 38, c.z + 260], [c.x, c.y + 10, c.z])
    return c
  })
  expect(cliff).not.toBeNull()
  // The solid rock is made in the background: wait until what is in reach has arrived.
  await page.waitForFunction(() => window.__junkyard!.crags().drawn > 0 && window.__junkyard!.crags().waiting === 0, undefined, { timeout: 60_000 })
  await shot('19-cliff', 14, { x: 240, y: 135, width: 800, height: 450 })
  const crags = await page.evaluate(() => window.__junkyard!.crags())
  expect(crags.triangles).toBeGreaterThan(2000)
  // What the solid rock costs, standing in front of a face with all of it in reach drawn.
  await page.waitForTimeout(2500)
  const rocky = await page.evaluate(() => window.__junkyard!.load())
  writeFileSync(resolve(OUT, 'rock.txt'), `in front of a rock face, ${crags.drawn} pieces and ${Math.round(crags.triangles)} triangles of solid rock drawn: ${rocky.fps.toFixed(1)} fps, ${rocky.busyMs.toFixed(1)} ms of work a frame, draw ${rocky.drawMs.toFixed(1)} ms\n`)
  // A stack, if one stands near: from beside it.
  const stack = await page.evaluate(() => {
    const st = window.__junkyard!.stack()
    if (st) window.__junkyard!.view([st.x + 38, st.foot + 12, st.z + 30], [st.x, st.foot + st.tall * 0.55, st.z])
    return st
  })
  expect(stack).not.toBeNull()
  await page.waitForFunction(() => window.__junkyard!.crags().waiting === 0, undefined, { timeout: 60_000 })
  await shot('51-stack', 20, { x: 240, y: 135, width: 800, height: 450 })
  // The same face from its foot, looking along it: where it stands out over itself shows against the sky.
  await page.evaluate(() => {
    const c = window.__junkyard!.cliff()!
    const s = window.__junkyard!.scree() ?? c
    const d = Math.hypot(s.x - c.x, s.z - c.z) || 1
    const ax = -(s.z - c.z) / d
    const az = (s.x - c.x) / d
    const x = s.x + ax * 70
    const z = s.z + az * 70
    window.__junkyard!.view([x, window.__junkyard!.ground(x, z) + 9, z], [c.x - ax * 40, c.y + 4, c.z - az * 40])
  })
  await page.waitForFunction(() => window.__junkyard!.crags().waiting === 0, undefined, { timeout: 60_000 })
  await shot('32-overhang', 20, { x: 240, y: 135, width: 800, height: 450 })
  await page.evaluate(() => {
    const c = window.__junkyard!.cliff()!
    const s = window.__junkyard!.scree() ?? c
    // From the foot, a few metres up, looking up the face.
    const d = Math.hypot(s.x - c.x, s.z - c.z) || 1
    const x = s.x + ((s.x - c.x) / d) * 34
    const z = s.z + ((s.z - c.z) / d) * 34
    window.__junkyard!.view([x, window.__junkyard!.ground(x, z) + 4, z], [c.x, c.y + 30, c.z])
  })
  await page.waitForFunction(() => window.__junkyard!.crags().waiting === 0, undefined, { timeout: 60_000 })
  await shot('33-rock-close', 20, { x: 240, y: 135, width: 800, height: 450 })
  // Where the rock ends: from above its foot, looking down at the line where it gives way to the ground.
  await page.evaluate(() => {
    const c = window.__junkyard!.cliff()!
    const s = window.__junkyard!.scree() ?? c
    const d = Math.hypot(s.x - c.x, s.z - c.z) || 1
    const x = s.x + ((s.x - c.x) / d) * 60
    const z = s.z + ((s.z - c.z) / d) * 60
    window.__junkyard!.view([x, window.__junkyard!.ground(x, z) + 26, z], [s.x + ((s.x - c.x) / d) * 22, window.__junkyard!.ground(x, z), s.z + ((s.z - c.z) / d) * 22])
  })
  await page.waitForFunction(() => window.__junkyard!.crags().waiting === 0, undefined, { timeout: 60_000 })
  await shot('34-rock-edge', 20, { x: 240, y: 135, width: 800, height: 450 })
  await page.evaluate(() => {
    const c = window.__junkyard!.cliff()!
    window.__junkyard!.view([c.x + 700, c.y + 420, c.z + 700], [c.x, c.y - 30, c.z])
  })
  await shot('20-land', 14, { x: 240, y: 135, width: 800, height: 450 })
  await page.evaluate(() => {
    const s = window.__junkyard!.street()!
    // From above the street's first stretch, looking on down it.
    window.__junkyard!.view([s.x + (s.fx - s.x) * 0.35, s.y + 34, s.z + (s.fz - s.z) * 0.35], [s.x + (s.x - s.fx) * 0.9, s.y + 30, s.z + (s.z - s.fz) * 0.9])
  })
  await shot('21-fronts', 14, { x: 240, y: 135, width: 800, height: 450 })

  // What lies on the land: the scree under a rock face from just above it, then the open ground the other way.
  const scree = await page.evaluate(() => {
    const s = window.__junkyard!.scree()
    // From just above it, looking along the slope: the stones are what is being looked at.
    if (s) window.__junkyard!.view([s.x + 9, s.y + 7, s.z + 9], [s.x, s.y, s.z])
    return s
  })
  expect(scree).not.toBeNull()
  await shot('28-scree', 50, { x: 240, y: 135, width: 800, height: 450 })
  const strewn = await page.evaluate(() => window.__junkyard!.strewn())
  expect(strewn.rocks).toBeGreaterThan(30)
  await page.evaluate(() => {
    const c = window.__junkyard!.cliff()!
    const s = window.__junkyard!.scree()!
    // The other way: out over the open ground, from a little higher.
    window.__junkyard!.view([s.x, s.y + 3, s.z], [s.x + (s.x - c.x) * 4, s.y - 12, s.z + (s.z - c.z) * 4])
  })
  await shot('29-scrub', 30, { x: 240, y: 135, width: 800, height: 450 })
  // Where a highway that is not the loop ends: it runs down into the ground, sand over it, its parapets stopped short.
  const roadEnd = await page.evaluate(() => {
    const e = window.__junkyard!.roadEnd()
    if (e) window.__junkyard!.view([e.x + e.ax * 20 - e.az * 26, e.y + 15, e.z + e.az * 20 + e.ax * 26], [e.x + e.ax * 26, e.y, e.z + e.az * 26])
    return e
  })
  expect(roadEnd).not.toBeNull()
  await shot('62-road-end', 40, { x: 240, y: 135, width: 800, height: 450 })
  // The larger plants of the wastes, each from a few steps off: creosote, juniper, yucca, cactus.
  for (const [name, kind, back] of [['61-creosote', 3, 4.5], ['58-juniper', 4, 9], ['59-yucca', 5, 3.2], ['60-cactus', 6, 6]] as const) {
    // The land round the eye is strewn a few squares a frame: wait until one of the kind has been.
    await page.waitForFunction((k) => window.__junkyard!.plant(k) !== null, kind, { timeout: 20_000 }).catch(() => null)
    const found = await page.evaluate(
      ([k, away]) => {
        const p = window.__junkyard!.plant(k)
        if (p) window.__junkyard!.view([p[0] + away, p[1] + p[3] * 0.5 + away * 0.28, p[2] + away * 0.7], [p[0], p[1] + p[3] * 0.45, p[2]])
        return p
      },
      [kind, back] as const,
    )
    expect(found, name).not.toBeNull()
    await shot(name, 30, { x: 240, y: 135, width: 800, height: 450 })
  }
  // Run down: a cactus snaps and lies by its stump; a bush is flattened where it stood.
  expect(await page.evaluate(() => window.__junkyard!.ramPlant(6))).toBeGreaterThan(0)
  await shot('66-cactus-felled', 70, { x: 240, y: 135, width: 800, height: 450 })
  await page.evaluate(() => {
    const p = window.__junkyard!.plant(3)!
    window.__junkyard!.view([p[0] + 4, p[1] + 2.4, p[2] + 3], [p[0], p[1] + 0.2, p[2]])
  })
  expect(await page.evaluate(() => window.__junkyard!.ramPlant(3))).toBeGreaterThan(0)
  await shot('67-bush-flat', 40, { x: 240, y: 135, width: 800, height: 450 })
  // The largest boulder and the largest bush in reach, each from beside it.
  const big = await page.evaluate(() => {
    const l = window.__junkyard!.largestStrewn()
    if (l.rock) window.__junkyard!.view([l.rock[0] + l.rock[3] * 2.4, l.rock[1] + l.rock[3] * 1.3, l.rock[2] + l.rock[3] * 2.4], [l.rock[0], l.rock[1] + l.rock[3] * 0.3, l.rock[2]])
    return l
  })
  expect(big.rock).not.toBeNull()
  expect(big.shrub).not.toBeNull()
  await shot('30-boulder', 30, { x: 240, y: 135, width: 800, height: 450 })
  await page.evaluate(() => {
    const b = window.__junkyard!.largestStrewn().shrub!
    window.__junkyard!.view([b[0] + 1.6, b[1] + 0.9, b[2] + 1.6], [b[0], b[1] + 0.4, b[2]])
  })
  await shot('31-brush', 30, { x: 240, y: 135, width: 800, height: 450 })

  // Decay: a hole in the road from a driver's height, a span that has come down, and a wall that has been opened.
  const ruin = await page.evaluate(() => {
    const r = window.__junkyard!.ruin()
    if (r.hole) window.__junkyard!.view([r.hole[0] + 3.4, r.hole[1] + 1.3, r.hole[2] + 2.2], [r.hole[0], r.hole[1], r.hole[2]])
    return r
  })
  expect(ruin.hole).not.toBeNull()
  expect(ruin.span).not.toBeNull()
  await shot('24-pothole', 12, { x: 240, y: 135, width: 800, height: 450 })
  await page.evaluate(() => {
    const s = window.__junkyard!.ruin().span!
    const mx = (s[0] + s[3]) / 2
    const mz = (s[2] + s[5]) / 2
    const ax = s[3] - s[0]
    const az = s[5] - s[2]
    const n = Math.hypot(ax, az)
    window.__junkyard!.view([mx - (az / n) * 62 + (ax / n) * 20, s[4] + 16, mz + (ax / n) * 62 + (az / n) * 20], [mx + (ax / n) * 10, (s[1] + s[4]) / 2, mz + (az / n) * 10])
  })
  await shot('25-fallen-span', 14, { x: 240, y: 135, width: 800, height: 450 })
  await page.evaluate(() => {
    const s = window.__junkyard!.ruin().span!
    // From the standing deck beyond, at a driver's height, looking at the edge and the blocks before it.
    window.__junkyard!.view([s[6] + (s[6] - s[3]) * 0.9, s[7] + 1.7, s[8] + (s[8] - s[5]) * 0.9], [s[3], s[7] - 1, s[5]])
  })
  await shot('26-span-edge', 12, { x: 240, y: 135, width: 800, height: 450 })
  if (ruin.wall) {
    await page.evaluate(() => {
      const w = window.__junkyard!.ruin().wall!
      window.__junkyard!.view([w[0] + 34, w[1] + 4, w[2] + 34], [w[0], w[1] + 5, w[2]])
    })
    await shot('27-breach', 14, { x: 240, y: 135, width: 800, height: 450 })
  }

  // An interchange: slip roads between two highways where one crosses the other, seen from above and from the ground.
  const ramp = await page.evaluate(() => {
    const r = window.__junkyard!.ramp()
    if (r) window.__junkyard!.view([r.x + 190, r.y + 230, r.z + 190], [r.x, r.y, r.z])
    return r
  })
  expect(ramp).not.toBeNull()
  await shot('17-interchange', 14, { x: 240, y: 135, width: 800, height: 450 })
  await page.evaluate(() => {
    const r = window.__junkyard!.ramp()!
    window.__junkyard!.view([r.x + 46, r.y + 7, r.z + 30], [r.x, r.y + 1, r.z])
  })
  await shot('18-slip-road', 14, { x: 240, y: 135, width: 800, height: 450 })

  // How hard the page works: in the driving view, then paused. The limits must hold whatever the machine could do.
  const sample = async (): Promise<{ fps: number; busyMs: number; megapixels: number; budget: number; physicsMs: number; updateMs: number; drawMs: number; heapMb: number }> => {
    await page.waitForTimeout(3500)
    await page.evaluate(() => (globalThis as unknown as { gc?: () => void }).gc?.())
    return page.evaluate(() => ({ ...window.__junkyard!.load(), heapMb: ((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1e6 }))
  }
  // Travel: from the map to the first point. The car is there, on its wheels, and the mast stands beside it.
  const points = await page.evaluate(() => window.__junkyard!.travelPoints())
  expect(points.length).toBeGreaterThan(5)
  await page.evaluate(() => {
    window.__junkyard!.set({ speed: 0 })
    window.__junkyard!.look('chase')
  })
  await page.waitForTimeout(1500)
  await page.evaluate(() => window.__junkyard!.press('KeyM'))
  await page.waitForSelector('.mapscreen:not([hidden])')
  await page.evaluate(() => window.__junkyard!.chooseTravel(1))
  await shot('37-travel-map', 2)
  // Moving, it is refused and the map stays; stopped, it goes.
  await page.evaluate(() => window.__junkyard!.set({ speed: 60 }))
  await page.getByRole('button', { name: 'Travel here' }).click()
  await page.waitForFunction(() => !document.querySelector('.fade.on'), undefined, { timeout: 8000 })
  expect(await page.evaluate(() => document.querySelector('.mapscreen:not([hidden])') !== null)).toBe(true)
  await page.evaluate(() => window.__junkyard!.set({ speed: 0 }))
  await page.getByRole('button', { name: 'Travel here' }).click()
  await page.waitForSelector('.mapscreen', { state: 'hidden', timeout: 8000 })
  await page.waitForFunction(() => !document.querySelector('.fade.on'), undefined, { timeout: 15_000 })
  await page.waitForTimeout(1200)
  const arrived = await page.evaluate(() => ({ pose: window.__junkyard!.pose(), upright: window.__junkyard!.upright() }))
  expect(Math.hypot(arrived.pose.x - points[1].x, arrived.pose.z - points[1].z)).toBeLessThan(3)
  expect(arrived.upright).toBeGreaterThan(0.97)
  await shot('38-travel-arrived', 20, { x: 240, y: 135, width: 800, height: 450 })

  // Shelter: in the open it rains on the eye; under a bridge it does not.
  expect(await page.evaluate(() => window.__junkyard!.sheltered())).toBeLessThan(0.1)
  const under = await page.evaluate(() => {
    const c = window.__junkyard!.crossing()
    if (c) window.__junkyard!.view([c.x, c.y + 1.6, c.z], [c.x + 30, c.y + 1.6, c.z + 10])
    return c
  })
  expect(under).not.toBeNull()
  await page.waitForTimeout(1500)
  expect(await page.evaluate(() => window.__junkyard!.sheltered())).toBeGreaterThan(0.85)
  await page.evaluate(() => window.__junkyard!.look('chase'))
  await page.waitForTimeout(1500)
  expect(await page.evaluate(() => window.__junkyard!.sheltered())).toBeLessThan(0.15)

  // A megastructure: from far enough off to see its figure, then from under it by its legs and car deck.
  const megas = await page.evaluate(() => {
    const all = window.__junkyard!.megas()
    const m = all[0]
    if (m) window.__junkyard!.view([m.x + 420, m.base + 190, m.z + 360], [m.x, m.base + 40, m.z])
    return all
  })
  expect(megas.length).toBeGreaterThan(0)
  await shot('52-megastructure', 40, { x: 240, y: 135, width: 800, height: 450 })
  await page.evaluate(() => {
    const m = window.__junkyard!.megas()[0]
    // From the foot of its ramp, looking up it at the deck and the legs; or, where it has no ramp, from out beside it.
    if (m.ramp) window.__junkyard!.view([m.ramp[3] + (m.ramp[3] - m.ramp[0]) * 0.25, m.ramp[4] + 4, m.ramp[5] + (m.ramp[5] - m.ramp[2]) * 0.25 + 9], [m.ramp[0], m.ramp[1] + 3, m.ramp[2]])
    else window.__junkyard!.view([m.x + 120, m.base - 12, m.z + 90], [m.x, m.base, m.z])
  })
  await shot('53-mega-under', 30, { x: 240, y: 135, width: 800, height: 450 })
  // A building gone green: its foot from the street, where every leaf is there to be seen, and the whole of it from further off.
  const green = await page.evaluate(() => {
    const g = window.__junkyard!.green()
    // The one with the most wall to show.
    let best = 0
    for (let k = 0; k < g.buildings.length; k += 6) if (g.buildings[k + 4] * g.buildings[k + 5] > g.buildings[best + 4] * g.buildings[best + 5]) best = k
    ;(window as unknown as { green: number }).green = best
    const [x, , z, yaw, hd, hf] = g.buildings.slice(best, best + 6)
    const at = (lx: number, lz: number): [number, number] => [x + lx * Math.cos(yaw) + lz * Math.sin(yaw), z - lx * Math.sin(yaw) + lz * Math.cos(yaw)]
    const eye = at(-(hd + 13), hf * 0.5)
    const to = at(-hd, hf * 0.2)
    const floor = window.__junkyard!.ground(eye[0], eye[1])
    window.__junkyard!.view([eye[0], floor + 3, eye[1]], [to[0], floor + 5, to[1]])
    return g
  })
  expect(green.buildings.length).toBeGreaterThan(6 * 4)
  expect(green.leaves).toBeGreaterThan(20000)
  await shot('56-overgrown', 30, { x: 240, y: 135, width: 800, height: 450 })
  expect((await page.evaluate(() => window.__junkyard!.green())).drawn).toBeGreaterThan(0)
  await page.evaluate(() => {
    const best = (window as unknown as { green: number }).green
    const [x, , z, yaw, hd, hf] = window.__junkyard!.green().buildings.slice(best, best + 6)
    const at = (lx: number, lz: number): [number, number] => [x + lx * Math.cos(yaw) + lz * Math.sin(yaw), z - lx * Math.sin(yaw) + lz * Math.cos(yaw)]
    const eye = at(-(hd + 70), hf + 40)
    const floor = window.__junkyard!.ground(eye[0], eye[1])
    window.__junkyard!.view([eye[0], floor + 55, eye[1]], [x, floor + 22, z])
  })
  await shot('57-overgrown-wide', 30, { x: 240, y: 135, width: 800, height: 450 })
  await page.evaluate(() => window.__junkyard!.look('chase'))

  // The city's places: a crossing of two streets from a corner of it, and a footbridge over a highway.
  const places = await page.evaluate(() => {
    const p = window.__junkyard!.places()
    const c = p.crossings[0]
    if (c) window.__junkyard!.view([c.x + 17, c.y + 9, c.z + 13], [c.x, c.y, c.z])
    return { crossings: p.crossings.length, bridges: p.bridges.length }
  })
  expect(places.crossings).toBeGreaterThan(3)
  expect(places.bridges).toBeGreaterThan(0)
  await shot('48-street-crossing', 30, { x: 240, y: 135, width: 800, height: 450 })
  // From the street, at a driver's height: what stands either side of it, down to where it meets the ground.
  await page.evaluate(() => {
    const c = window.__junkyard!.places().crossings[0]
    window.__junkyard!.view([c.x + 2, c.y + 1.8, c.z + 2], [c.x + 60, c.y + 12, c.z + 46])
  })
  // The plainest buildings round the eye are built in full within a few seconds of arriving among them.
  await page.waitForFunction(() => window.__junkyard!.cityDetail() > 0, undefined, { timeout: 20_000 })
  await shot('68-street-level', 30, { x: 240, y: 135, width: 800, height: 450 })
  // Where a street leaves the loop: its ramp, the opening in the parapet and the parapet's closed ends.
  await page.evaluate(() => {
    const g = window.__junkyard!.ground(-2364, 2501)
    window.__junkyard!.view([-2364 + 30, g + 22, 2501 + 30], [-2364, g + 1, 2501])
  })
  await shot('70-street-leaves-loop', 40, { x: 240, y: 135, width: 800, height: 450 })
  await page.evaluate(() => {
    const c = window.__junkyard!.places().crossings[0]
    window.__junkyard!.view([c.x - 2, c.y + 1.8, c.z + 2], [c.x - 55, c.y + 12, c.z - 50])
  })
  await shot('69-street-level-b', 30, { x: 240, y: 135, width: 800, height: 450 })
  await page.evaluate(() => {
    const b = window.__junkyard!.places().bridges[0]
    window.__junkyard!.view([b.x + 46, b.under + 9, b.z + 38], [b.x, b.under + 4, b.z])
  })
  await shot('49-footbridge', 30, { x: 240, y: 135, width: 800, height: 450 })
  await page.evaluate(() => window.__junkyard!.look('chase'))

  // The sky: clouds with depth, half the sky covered and then nearly all of it, looked at from the road.
  for (const [name, weather] of [['45-clouds', 'cloudy'], ['46-overcast', 'overcast']] as const) {
    await page.evaluate((w) => {
      window.__junkyard!.set({ speed: 0, weather: w })
      const p = window.__junkyard!.pose()
      // From above the roofs, looking out and up.
      window.__junkyard!.view([p.x, p.y + 260, p.z], [p.x + 200, p.y + 330, p.z + 120])
    }, weather)
    await page.waitForTimeout(6000)
    await shot(name, 6, { x: 240, y: 135, width: 800, height: 450 })
  }
  await page.evaluate(() => {
    window.__junkyard!.set({ weather: 'clear' })
    window.__junkyard!.look('chase')
  })
  await page.waitForTimeout(4000)

  // Rain on the glass from the driver's seat: the road ahead seen through drops.
  await page.evaluate(() => {
    window.__junkyard!.set({ speed: 0, weather: 'rain' })
    window.__junkyard!.look('cockpit')
  })
  await page.waitForTimeout(9000)
  await shot('47-windscreen-rain', 6, { x: 340, y: 160, width: 600, height: 340 })
  await page.evaluate(() => {
    window.__junkyard!.set({ weather: 'clear' })
    window.__junkyard!.look('chase')
  })
  await page.waitForTimeout(5000)

  // Reflections, proved and not assumed: the same soaked road, time stopped, drawn without them and with them.
  // What differs between the two pictures is the reflections and nothing else.
  await page.evaluate(() => {
    window.__junkyard!.set({ speed: 0, wetness: 1, puddles: 0.9 })
    window.__junkyard!.look('chase')
  })
  await page.waitForTimeout(1500)
  await page.evaluate(() => window.__junkyard!.freeze(true))
  const road = { x: 240, y: 300, width: 800, height: 285 }
  const picture = async (): Promise<{ width: number; height: number; data: Uint8Array }> => {
    const from = await page.evaluate(() => window.__junkyard!.frame)
    await page.waitForFunction((n) => window.__junkyard!.frame >= n, from + 12)
    return decodePng(await page.screenshot({ type: 'png', clip: road }))
  }
  const plain = await picture()
  const again = await picture()
  await page.evaluate(() => window.__junkyard!.postAs(false, true))
  const mirrored = await picture()
  await shot('42-reflections', 4, { x: 240, y: 135, width: 800, height: 450 })
  const apart = (a: typeof plain, b: typeof plain): { mean: number; changed: number } => {
    let sum = 0
    let changed = 0
    for (let k = 0; k < a.data.length; k += 4) {
      const d = Math.abs(a.data[k] - b.data[k]) + Math.abs(a.data[k + 1] - b.data[k + 1]) + Math.abs(a.data[k + 2] - b.data[k + 2])
      sum += d
      if (d > 24) changed++
    }
    return { mean: sum / (a.data.length / 4) / 3, changed: changed / (a.data.length / 4) }
  }
  const still = apart(plain, again)
  const shown = apart(plain, mirrored)
  // And both together, for their cost.
  await page.evaluate(() => {
    window.__junkyard!.freeze(false)
    window.__junkyard!.postAs(true, true)
  })
  await page.waitForTimeout(2500)
  const costly = await page.evaluate(() => window.__junkyard!.load())
  writeFileSync(
    resolve(OUT, 'post.txt'),
    `the wet road drawn twice without reflections differs by ${still.mean.toFixed(2)} of 255 a pixel; with them, by ${shown.mean.toFixed(2)}, and ${(shown.changed * 100).toFixed(1)} % of its pixels change visibly\n` +
      `reflections and temporal edges on, standing on a wet road: ${costly.fps.toFixed(1)} fps, ${costly.busyMs.toFixed(1)} ms of work a frame, draw ${costly.drawMs.toFixed(1)} ms\n`,
  )
  // Not nothing: rain beads creep and grain flickers even with time stopped.
  expect(still.mean).toBeLessThan(1.5)
  // How much more depends on what stands by the road where the car happens to be: clearly more than the flicker, and in a share of the picture.
  expect(shown.mean).toBeGreaterThan(still.mean * 1.4)
  expect(shown.changed).toBeGreaterThan(0.01)
  await page.evaluate(() => {
    window.__junkyard!.postAs(false, false)
    window.__junkyard!.set({ wetness: 0, puddles: 0 })
  })
  await page.waitForTimeout(600)

  // The car close to: a front wheel from beside it, then the nose and its lamps, then the tail.
  await page.evaluate(() => {
    window.__junkyard!.set({ speed: 0 })
    window.__junkyard!.look('chase')
  })
  await page.waitForTimeout(1200)
  const closeUp = async (name: string, eye: [number, number, number], at: [number, number, number]): Promise<void> => {
    await page.evaluate(
      ([e, a]) => {
        const p = window.__junkyard!.pose()
        const fx = Math.sin(p.heading)
        const fz = -Math.cos(p.heading)
        // Along the car, across it to its right, and up.
        const place = (v: number[]): [number, number, number] => [p.x + fx * v[0] - fz * v[1], p.y + v[2], p.z + fz * v[0] + fx * v[1]]
        window.__junkyard!.view(place(e), place(a))
      },
      [eye, at],
    )
    await shot(name, 10, { x: 240, y: 135, width: 800, height: 450 })
  }
  await closeUp('39-wheel', [1.9, 2.3, -0.05], [1.34, 0.8, -0.3])
  await closeUp('40-nose', [4.3, 0.9, 0.35], [2.2, 0.3, 0])
  await closeUp('41-tail', [-4.4, -0.9, 0.45], [-2.2, -0.3, 0.05])
  // From far off the car is its plain self; close to, everything is back.
  expect(await page.evaluate(() => window.__junkyard!.carPlain())).toBe(false)
  const full = await page.evaluate(() => window.__junkyard!.drawn())
  await closeUp('43-car-far', [-150, -60, 22], [0, 0, 0.5])
  expect(await page.evaluate(() => window.__junkyard!.carPlain())).toBe(true)
  await closeUp('44-car-far-seen', [-128, 0, 4], [0, 0, 0.6])
  expect(await page.evaluate(() => window.__junkyard!.carPlain())).toBe(true)
  await closeUp('41-tail', [-4.4, -0.9, 0.45], [-2.2, -0.3, 0.05])
  expect(await page.evaluate(() => window.__junkyard!.carPlain())).toBe(false)
  expect(full.triangles).toBeGreaterThan(0)

  // The gun's limits: held down it runs the belt down, heats, and shuts itself off before the belt is gone.
  await page.evaluate(() => {
    window.__junkyard!.set({ speed: 0 })
    window.__junkyard!.look('chase')
  })
  await page.keyboard.press('KeyT')
  await page.waitForFunction(() => window.__junkyard!.gun().raised, undefined, { timeout: 8000 })
  await page.waitForTimeout(1200)
  // The belt is filled first: what was fired earlier, at the picture and at whatever came for the car, is not what is being tried here.
  await page.evaluate(() => window.__junkyard!.rearm())
  const loaded = await page.evaluate(() => window.__junkyard!.gun())
  expect(loaded.rounds).toBeGreaterThan(200)
  await page.evaluate(() => window.__junkyard!.fire(true))
  await page.waitForFunction(() => window.__junkyard!.gun().hot, undefined, { timeout: 15_000 })
  const spent = await page.evaluate(() => window.__junkyard!.gun())
  await shot('50-gun-hot', 2, { x: 0, y: 520, width: 420, height: 200 })
  await page.evaluate(() => window.__junkyard!.fire(false))
  expect(loaded.rounds - spent.rounds).toBeGreaterThan(25)
  expect(spent.rounds).toBeGreaterThan(100)
  await page.waitForFunction(() => !window.__junkyard!.gun().hot, undefined, { timeout: 10_000 })
  await page.keyboard.press('KeyT')
  await page.waitForTimeout(1500)

  // Everything bolted on: the bar from the front quarter, then the jet lit from behind.
  await page.evaluate(() => {
    window.__junkyard!.set({ speed: 0 })
    window.__junkyard!.fitAll(true)
  })
  await page.waitForTimeout(1200)
  await page.evaluate(() => {
    const p = window.__junkyard!.pose()
    const fx = Math.sin(p.heading)
    const fz = -Math.cos(p.heading)
    window.__junkyard!.view([p.x + fx * 6.4 - fz * 3.4, p.y + 1.5, p.z + fz * 6.4 + fx * 3.4], [p.x + fx * 1.6, p.y + 0.2, p.z + fz * 1.6])
  })
  await shot('35-bull-bar', 10, { x: 240, y: 135, width: 800, height: 450 })
  await page.evaluate(() => window.__junkyard!.jet(true))
  await page.evaluate(() => {
    const p = window.__junkyard!.pose()
    const fx = Math.sin(p.heading)
    const fz = -Math.cos(p.heading)
    window.__junkyard!.view([p.x - fx * 6 + fz * 3, p.y + 1.1, p.z - fz * 6 - fx * 3], [p.x - fx * 2.6, p.y + 0.1, p.z - fz * 2.6])
  })
  await shot('36-jet', 12, { x: 240, y: 135, width: 800, height: 450 })
  // Its gauge is on the screen while it is fitted, and has run down while it burned.
  expect(await page.evaluate(() => {
    const bar = document.querySelector('.hud-jet') as unknown as { hidden: boolean } | null
    const fill = document.querySelector('.hud-jet-fill') as unknown as { style: { transform: string } } | null
    return bar !== null && !bar.hidden && fill !== null && Number(fill.style.transform.replace(/[^0-9.]/g, '')) < 0.9
  })).toBe(true)
  await page.evaluate(() => window.__junkyard!.jet(false))
  await page.evaluate(() => window.__junkyard!.fitAll(false))
  // A respray and every body part on: rack, wing, sliders and the raised intake.
  await page.evaluate(() => window.__junkyard!.showcase(0x8a3a26, true))
  await closeUp('54-body-parts', [4.6, 3.4, 2.4], [0, 0, 0.6])
  await closeUp('55-body-tail', [-4.8, -3, 2.1], [0, 0, 0.7])
  await page.evaluate(() => window.__junkyard!.showcase(0x7b8a88, false))
  await page.evaluate(() => window.__junkyard!.look('chase'))
  // On its roof, the car is turned back over where it lies — not put somewhere else.
  await page.evaluate(() => window.__junkyard!.set({ speed: 0 }))
  await page.waitForTimeout(1500)
  const lying = await page.evaluate(() => {
    window.__junkyard!.overturn()
    return window.__junkyard!.pose()
  })
  await page.waitForTimeout(700)
  expect(await page.evaluate(() => window.__junkyard!.upright())).toBeLessThan(0)
  // It rolls on its own shape: at no time is it lifted clear of the road to be turned in the air.
  let highest = lying.y
  let over = false
  for (let k = 0; k < 60 && !over; k++) {
    await page.waitForTimeout(150)
    const now = await page.evaluate(() => ({ u: window.__junkyard!.upright(), y: window.__junkyard!.pose().y }))
    highest = Math.max(highest, now.y)
    over = now.u > 0.95
  }
  expect(over).toBe(true)
  // Going over its own side its middle rises by no more than half its width, a little more on a slope.
  expect(highest - lying.y).toBeLessThan(1.05)
  await page.waitForTimeout(2500)
  const stood = await page.evaluate(() => ({ pose: window.__junkyard!.pose(), upright: window.__junkyard!.upright() }))
  expect(stood.upright).toBeGreaterThan(0.95)
  expect(Math.hypot(stood.pose.x - lying.x, stood.pose.z - lying.z)).toBeLessThan(6)
  const driving = await sample()
  await page.evaluate(() => window.__junkyard!.freeze(true))
  const paused = await sample()
  await page.evaluate(() => window.__junkyard!.freeze(false))
  const line = (name: string, l: typeof driving): string => `${name}: ${l.fps.toFixed(1)} fps, ${l.busyMs.toFixed(1)} ms of work a frame (${((l.busyMs * l.fps) / 10).toFixed(0)} % of one core), physics ${l.physicsMs.toFixed(1)} / update ${l.updateMs.toFixed(1)} / draw ${l.drawMs.toFixed(1)} ms, ${l.megapixels.toFixed(2)} of ${l.budget} megapixels, ${l.heapMb.toFixed(0)} MB heap\n`
  writeFileSync(resolve(OUT, 'load.txt'), line('driving view, open world', driving) + line('paused', paused))
  expect(driving.fps).toBeLessThan(63)
  expect(paused.fps).toBeLessThan(22)
  expect(driving.megapixels).toBeLessThanOrEqual(driving.budget * 1.01)
  writeFileSync(resolve(OUT, 'city.txt'), `city view: ${street!.streets} streets, ${cost.calls} draw calls, ${cost.triangles} triangles\n`)
  await page.evaluate(() => {
    const s = window.__junkyard!.street()!
    window.__junkyard!.view([s.fx + 260, s.fy + 520, s.fz + 260], [s.fx, s.fy, s.fz])
  })
  await shot('16-streets', 12, { x: 240, y: 135, width: 800, height: 450 })

  // A fight. Drones turned on the car are marked for the gunner; the mount comes up by itself; a drone hit shows
  // what it has lost; one hit enough goes down and is paid for.
  await page.evaluate(() => window.__junkyard!.look('chase'))
  const fight = await page.evaluate(() => window.__junkyard!.fight())
  expect(fight.hostile).toBeGreaterThanOrEqual(3)
  expect(fight.marks).toBeGreaterThanOrEqual(3)
  await page.waitForFunction(() => window.__junkyard!.gun().raised, undefined, { timeout: 8000 })
  await expect.poll(() => page.locator('.target:not([hidden])').count(), { timeout: 8000 }).toBeGreaterThanOrEqual(3)
  await page.waitForFunction(() => window.__junkyard!.gun().locked, undefined, { timeout: 8000 })
  await shot('71-fight', 40)
  const purse = await page.evaluate(() => window.__junkyard!.scrap())
  const hurt = await page.evaluate(() => window.__junkyard!.shootNearest(1))
  expect(hurt!.share).toBeLessThan(1)
  expect(hurt!.share).toBeGreaterThan(0.4)
  expect(hurt!.alive).toBe(true)
  await shot('72-fight-hit', 6, { x: 240, y: 60, width: 800, height: 450 })
  const down = await page.evaluate(() => window.__junkyard!.shootNearest(30))
  expect(down!.alive).toBe(false)
  expect(down!.state).toBe('destroyed')
  await shot('73-fight-kill', 5, { x: 240, y: 60, width: 800, height: 450 })
  expect(await page.evaluate(() => document.querySelector('.salvage-note')?.textContent ?? '')).toMatch(/destroyed/)
  // Nothing is paid for the kill itself: what it was worth lies by the wreck once that has come down, to be fetched.
  expect(await page.evaluate(() => window.__junkyard!.scrap())).toBe(purse)
  await page.waitForFunction(() => window.__junkyard!.loot().length > 0, undefined, { timeout: 20_000 })
  await page.evaluate(() => window.__junkyard!.collect(window.__junkyard!.loot()[0]))
  const gained = (await page.evaluate(() => window.__junkyard!.scrap())) - purse
  expect(gained).toBeGreaterThan(0)
  // Less than the least a find holds.
  expect(gained).toBeLessThan(35)
  expect(await page.evaluate(() => document.querySelector('.salvage-note')?.textContent ?? '')).toMatch(/Wreck stripped/)

  // The drone that was finished went up, and its wreck burns where it fell.
  // (It may still be on its way down: what was stripped above can have been an earlier wreck, now that more of them come for the car.)
  await page.waitForFunction(() => window.__junkyard!.burning().fires > 0, undefined, { timeout: 25_000 })
  const alight = await page.evaluate(() => window.__junkyard!.burning())
  expect(alight.parcels).toBeGreaterThan(5)
  expect(alight.fires).toBeGreaterThan(0)
  // A charge beside the car: fire and smoke at once; the blast a moment later, and the car shoved away from it.
  await page.evaluate(() => window.__junkyard!.set({ speed: 0 }))
  await page.waitForTimeout(400)
  const parked = await page.evaluate(() => window.__junkyard!.pose())
  await page.evaluate(() => window.__junkyard!.explode(2.5, 5))
  expect((await page.evaluate(() => window.__junkyard!.burning())).parcels).toBeGreaterThan(40)
  await shot('74-explosion', 5, { x: 240, y: 135, width: 800, height: 450 })
  await page.waitForFunction(() => window.__junkyard!.burning().shocks === 0, undefined, { timeout: 5000 })
  // Two and a half kilograms five metres off shove a tonne and a half sideways by about half a metre a second —
  // which its tyres hold: it rocks, it is not thrown.
  const shove = (await page.evaluate(() => window.__junkyard!.burning())).shove
  expect(shove).toBeGreaterThan(0.25)
  expect(shove).toBeLessThan(1.5)
  await page.waitForTimeout(500)
  const rested = await page.evaluate(() => window.__junkyard!.pose())
  expect(Math.hypot(rested.x - parked.x, rested.z - parked.z)).toBeLessThan(3)
  await shot('75-explosion-smoke', 50, { x: 240, y: 135, width: 800, height: 450 })

  expect(backend).toBe('webgpu')
  expect(problems).toEqual([])
})
