import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright-core'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const OUT = resolve(import.meta.dirname, '../../docs/screens/materials')

type Vec = [number, number, number]
interface Debug {
  readonly frame: number
  set(patch: Record<string, number | string>): void
  view(position: Vec, target: Vec): void
  panel(visible: boolean): void
  settle(): void
  look(view: 'chase' | 'cockpit'): void
  press(code: string): void
  pose(): { x: number; y: number; z: number; heading: number }
  drive(): void
  ready(): boolean
  site(type: string): { x: number; y: number; z: number; radius: number } | null
  drone(): { x: number; y: number; z: number } | null
  freeze(on: boolean): void
}
declare const window: { __junkyard?: Debug }
declare const document: { querySelector(selector: string): { textContent: string | null } | null }

let server: ViteDevServer
let browser: Browser
let page: Page
const problems: string[] = []

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true })
  server = await createServer({ server: { open: false, port: 5211, host: '127.0.0.1' }, logLevel: 'warn' })
  await server.listen()
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--use-angle=swiftshader', '--use-gl=angle', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-sandbox'],
  })
  page = await browser.newPage({ viewport: { width: 800, height: 450 }, deviceScaleFactor: 1 })
  page.setDefaultTimeout(400_000)
  page.on('console', (m) => {
    if (m.type() === 'error' || /THREE\.|shader|WGSL|GLSL/i.test(m.text())) problems.push(m.text())
  })
  page.on('pageerror', (e) => problems.push(String(e)))
})

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

async function settle(frames = 4): Promise<void> {
  const from = await page.evaluate(() => window.__junkyard!.frame)
  await page.waitForFunction((n) => window.__junkyard!.frame >= n, from + frames)
}

async function shot(name: string, frames = 4): Promise<void> {
  await settle(frames)
  await page.screenshot({ path: resolve(OUT, `${name}.jpg`), type: 'jpeg', quality: 36 })
}

async function go(patch: Record<string, number | string>): Promise<void> {
  await page.evaluate((patch) => {
    window.__junkyard!.set(patch)
    window.__junkyard!.settle()
  }, patch)
}

async function look(position: Vec, target: Vec): Promise<void> {
  await page.evaluate(([position, target]) => window.__junkyard!.view(position, target), [position, target] as [Vec, Vec])
}

it('loads, shows the title, and renders every place by day and night with no errors', async () => {
  const address = server.resolvedUrls?.local[0]
  expect(address).toBeTruthy()
  await page.goto(`${address}?webgl&size=1024&fresh`, { waitUntil: 'commit' })
  await page.waitForTimeout(700)
  await page.screenshot({ path: resolve(OUT, '00-loading.jpg'), type: 'jpeg', quality: 36 })
  await page.waitForFunction(() => window.__junkyard !== undefined || document.querySelector('#status.error') !== null)
  expect(await page.evaluate(() => document.querySelector('#status.error')?.textContent ?? '')).toBe('')
  await page.waitForFunction(() => window.__junkyard!.ready())
  await shot('00b-title', 6)
  await page.waitForFunction(() => window.__junkyard!.ready())
  await page.evaluate(() => window.__junkyard!.drive())

  // The level: on the loop, from above, at speed, at dusk and at night.
  await shot('13-world-start', 8)
  const at = await page.evaluate(() => window.__junkyard!.pose())
  await look([at.x + 70, at.y + 45, at.z + 70], [at.x, at.y, at.z])
  await shot('14-world-above')
  await go({ speed: 200 })
  await shot('16-world-fast', 10)
  await go({ speed: 0, hour: 17.75 })
  await shot('18-world-dusk', 6)
  await go({ hour: 23.5 })
  await shot('19-world-night', 6)
  await go({ hour: 13 })

  // The car close up, weather, and a drone.
  await page.evaluate(() => window.__junkyard!.freeze(true))
  const car = await page.evaluate(() => window.__junkyard!.pose())
  const fx = Math.sin(car.heading)
  const fz = -Math.cos(car.heading)
  await look([car.x + fx * 4.6 - fz * 3.4, car.y + 0.9, car.z + fz * 4.6 + fx * 3.4], [car.x, car.y + 0.1, car.z])
  await shot('21-car-front')
  await look([car.x - fx * 4.8 + fz * 3.2, car.y + 1.4, car.z - fz * 4.8 - fx * 3.2], [car.x, car.y + 0.1, car.z])
  await shot('21b-car-rear')
  await look([car.x - fz * 5.5, car.y + 0.5, car.z + fx * 5.5], [car.x, car.y + 0.15, car.z])
  await shot('21c-car-side')
  await page.evaluate(() => window.__junkyard!.freeze(false))
  await page.evaluate(() => window.__junkyard!.look('chase'))
  await go({ weather: 'rain' })
  await shot('22-rain', 10)
  await go({ weather: 'dust' })
  await shot('23-dust', 10)
  await go({ weather: 'fog' })
  await shot('24-fog', 6)
  await go({ weather: 'clear' })
  await page.evaluate(() => window.__junkyard!.freeze(true))
  const drone = await page.evaluate(() => window.__junkyard!.drone())
  expect(drone).not.toBeNull()
  await look([drone!.x + 3.2, drone!.y + 0.9, drone!.z + 3.6], [drone!.x, drone!.y, drone!.z])
  await shot('25-drone', 2)
  await page.evaluate(() => window.__junkyard!.freeze(false))

  for (const type of ['camp', 'scrap', 'ruin', 'works', 'yard', 'wreck']) {
    const site = await page.evaluate((type) => window.__junkyard!.site(type), type)
    expect(site).not.toBeNull()
    const s = site!
    const d = s.radius * 0.9 + 14
    await look([s.x + d, s.y + s.radius * 0.35 + 5, s.z + d * 0.7], [s.x, s.y + 2, s.z])
    await shot(`20-site-${type}`)
  }

  await page.evaluate(() => window.__junkyard!.press('KeyM'))
  await shot('17-world-map')
  await page.evaluate(() => window.__junkyard!.press('KeyM'))
  await page.evaluate(() => window.__junkyard!.press('Escape'))
  await shot('06d-menu')
  await page.evaluate(() => window.__junkyard!.press('Escape'))

  // The test places.
  await go({ location: 'yard' })
  await shot('01-yard')
  await look([-8.2, 0.45, 5.3], [-8, 0.1, 4])
  await shot('03-asphalt-close')
  await go({ location: 'city', speed: 0 })
  await shot('09-city')
  await go({ speed: 230 })
  await shot('10-city-fast', 8)
  await go({ location: 'badlands', speed: 0, wetness: 1, puddles: 0.7 })
  await shot('11-waste-wet')

  expect(problems).toEqual([])
})
