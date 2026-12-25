import { mkdirSync, writeFileSync } from 'node:fs'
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
    args: ['--enable-unsafe-webgpu', '--enable-features=WebGPU', '--use-angle=metal', '--ignore-gpu-blocklist'],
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

async function shot(name: string, frames = 6, clip?: { x: number; y: number; width: number; height: number }): Promise<void> {
  const from = await page.evaluate(() => window.__junkyard!.frame)
  await page.waitForFunction((n) => window.__junkyard!.frame >= n, from + frames)
  await page.screenshot({ path: resolve(OUT, `${name}.jpg`), type: 'jpeg', quality: 50, clip })
}

it('runs on WebGPU and shows sharp, lit surfaces', async () => {
  const address = server.resolvedUrls?.local[0]
  await page.goto(`${address}?fresh`)
  await page.waitForFunction(() => window.__junkyard !== undefined || document.querySelector('#status.error') !== null)
  expect(await page.evaluate(() => document.querySelector('#status.error')?.textContent ?? '')).toBe('')
  const backend = await page.evaluate(() => window.__junkyard!.backend())
  await page.waitForFunction(() => window.__junkyard!.ready())
  await page.evaluate(() => window.__junkyard!.drive())
  await shot('01-start', 12, { x: 240, y: 135, width: 800, height: 450 })
  await shot('01b-minimap', 2, { x: 0, y: 500, width: 240, height: 220 })
  await page.evaluate(() => window.__junkyard!.press('KeyM'))
  await shot('01c-map', 2, { x: 340, y: 60, width: 600, height: 560 })
  await page.evaluate(() => window.__junkyard!.press('KeyM'))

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
  await page.keyboard.down('KeyF')
  await shot('13-firing', 40, { x: 240, y: 135, width: 800, height: 450 })
  await page.keyboard.up('KeyF')
  await page.keyboard.press('KeyT')
  await page.evaluate(() => window.__junkyard!.look('chase', [0, 0, 6.2]))
  await page.evaluate(() => window.__junkyard!.set({ speed: 180 }))
  await shot('06-moving', 20, { x: 0, y: 380, width: 800, height: 340 })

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

  // In the city: from the highway's edge down an exit ramp, and from above the street it leads to.
  const street = await page.evaluate(() => {
    const s = window.__junkyard!.street()
    if (s) window.__junkyard!.view([s.fx + (s.fx - s.x) * 0.12, s.fy + 5, s.fz + (s.fz - s.z) * 0.12], [s.x, s.y + 2, s.z])
    return s
  })
  expect(street).not.toBeNull()
  await shot('15-exit', 12, { x: 240, y: 135, width: 800, height: 450 })
  const cost = await page.evaluate(() => window.__junkyard!.drawn())
  writeFileSync(resolve(OUT, 'city.txt'), `city view: ${street!.streets} streets, ${cost.calls} draw calls, ${cost.triangles} triangles\n`)
  await page.evaluate(() => {
    const s = window.__junkyard!.street()!
    window.__junkyard!.view([s.fx + 260, s.fy + 520, s.fz + 260], [s.fx, s.fy, s.fz])
  })
  await shot('16-streets', 12, { x: 240, y: 135, width: 800, height: 450 })

  expect(backend).toBe('webgpu')
  expect(problems).toEqual([])
})
