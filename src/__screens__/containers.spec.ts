import { mkdirSync } from 'node:fs'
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
  drive(): void
  ready(): boolean
  backend(): string
  press(code: string): void
  look(view: 'chase' | 'cockpit', orbit?: [number, number, number]): void
  teleport(x: number, z: number, heading: number): void
  ground(x: number, z: number): number
  pose(): { x: number; y: number; z: number; heading: number }
  containers(): { counts: { squares: number; full: number; bodies: number; boxes: number }; yard: number[] | null; single: number[] | null; open: number[] | null }
  drawn(): { calls: number; triangles: number }
  fog(): { share: number; shown: boolean }
  load(): { fps: number; busyMs: number; megapixels: number; budget: number; physicsMs: number; updateMs: number; drawMs: number }
}
declare const window: { __junkyard?: Debug }
declare const document: { querySelector(selector: string): { textContent: string | null } | null }

let server: ViteDevServer
let browser: Browser
let page: Page
const problems: string[] = []

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true })
  server = await createServer({ server: { open: false, port: 5217, host: '127.0.0.1' }, logLevel: 'warn' })
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=WebGPU', '--use-angle=metal', '--ignore-gpu-blocklist'] })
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

const CLIP = { x: 240, y: 135, width: 800, height: 450 }

it('has shipping containers that stand up to being looked at', async () => {
  const address = server.resolvedUrls?.local[0]
  await page.goto(`${address}?fresh`)
  await page.waitForFunction(() => window.__junkyard !== undefined || document.querySelector('#status.error') !== null)
  expect(await page.evaluate(() => document.querySelector('#status.error')?.textContent ?? '')).toBe('')
  await page.waitForFunction(() => window.__junkyard!.ready())
  await page.evaluate(() => window.__junkyard!.drive())
  const fogAtStart = await page.evaluate(() => window.__junkyard!.fog())
  const boxes = await page.evaluate(() => window.__junkyard!.containers())
  expect(boxes.counts.boxes).toBeGreaterThan(200)
  expect(boxes.yard).not.toBeNull()
  const [yx, yy, yz, radius] = boxes.yard!

  // A yard from outside it, from above, and from down one of its lanes.
  await page.evaluate(([x, z]) => window.__junkyard!.teleport(x, z, 0), [yx + radius + 30, yz])
  await page.waitForTimeout(1500)
  await page.evaluate(([x, y, z, r]) => window.__junkyard!.view([x + r * 1.1, y + 9, z + r * 0.5], [x, y + 3, z]), [yx, yy, yz, radius])
  await shot('90-yard', 40, CLIP)
  const near = await page.evaluate(() => window.__junkyard!.containers())
  expect(near.counts.full).toBeGreaterThan(0)
  await page.evaluate(([x, y, z, r]) => window.__junkyard!.view([x + r * 0.2, y + 70, z + r * 0.9], [x, y, z]), [yx, yy, yz, radius])
  await shot('91-yard-above', 20, CLIP)
  await page.evaluate(([x, y, z, r]) => window.__junkyard!.view([x + r * 0.62, y + 1.7, z + r * 0.1], [x, y + 2.2, z]), [yx, yy, yz, radius])
  await shot('92-yard-lane', 20, CLIP)
  // A wall from a metre and a half: ribs, paint, rust, marks.
  await page.evaluate(([x, y, z, r]) => window.__junkyard!.view([x + r * 0.5, y + 1.6, z + r * 0.3], [x + r * 0.2, y + 1.5, z - r * 0.1]), [yx, yy, yz, radius])
  await shot('93-yard-close', 20, CLIP)

  // One standing open: its doors swung back, an inside to it.
  if (boxes.open) {
    const [ox, oy, oz, yaw] = boxes.open
    await page.evaluate(([x, z]) => window.__junkyard!.teleport(x, z, 0), [ox + Math.cos(yaw) * 40, oz - Math.sin(yaw) * 40])
    await page.waitForTimeout(1200)
    await page.evaluate(([x, y, z, c, s]) => window.__junkyard!.view([x + c * 11 + s * 2.5, y + 0.6, z - s * 11 + c * 2.5], [x, y, z]), [ox, oy, oz, Math.cos(yaw), Math.sin(yaw)])
    await shot('94-container-open', 30, CLIP)
  }

  // One lying loose on the plain: it has a body once the car is near, and the car shoves it.
  expect(boxes.single).not.toBeNull()
  const [sx, sy, sz, syaw] = boxes.single!
  await page.evaluate(([x, z, c, s]) => window.__junkyard!.teleport(x + s * 16, z + c * 16, 0), [sx, sz, Math.cos(syaw), Math.sin(syaw)])
  await page.waitForTimeout(1500)
  await page.evaluate(([x, y, z, c, s]) => window.__junkyard!.view([x + s * 9 + c * 7, y + 1.2, z + c * 9 - s * 7], [x, y, z]), [sx, sy, sz, Math.cos(syaw), Math.sin(syaw)])
  await shot('95-container-single', 30, CLIP)
  const woken = await page.evaluate(() => window.__junkyard!.containers())
  expect(woken.counts.bodies).toBeGreaterThan(0)

  // Fog of war: only where the car has been is on the map, and the minimap shows the same.
  const fog = await page.evaluate(() => window.__junkyard!.fog())
  expect(fogAtStart.shown).toBe(true)
  expect(fog.share).toBeGreaterThan(fogAtStart.share)
  expect(fog.share).toBeLessThan(0.2)
  await shot('97-minimap-fog', 4, { x: 0, y: 480, width: 240, height: 240 })
  await page.evaluate(() => window.__junkyard!.press('KeyM'))
  await shot('96-map-fog', 4, { x: 340, y: 60, width: 600, height: 560 })
  await page.evaluate(() => window.__junkyard!.press('KeyM'))

  const load = await page.evaluate(() => window.__junkyard!.load())
  expect(load.fps).toBeGreaterThan(20)
  expect(problems).toEqual([])
})
