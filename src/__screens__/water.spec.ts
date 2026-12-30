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
  water(): { rivers: Array<{ x: number; z: number; level: number; fx: number; fz: number; width: number; riffle: number[]; pool: number[] }>; lakes: Array<{ x: number; z: number; level: number; radius: number }>; bridge: number[] | null; pieces: number }
  wading(): { depth: number; afloat: number; stalled: boolean; speed: number }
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
  server = await createServer({ server: { open: false, port: 5216, host: '127.0.0.1' }, logLevel: 'warn' })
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

it('has rivers and lakes that look like water and act like it', async () => {
  const address = server.resolvedUrls?.local[0]
  await page.goto(`${address}?fresh`)
  await page.waitForFunction(() => window.__junkyard !== undefined || document.querySelector('#status.error') !== null)
  expect(await page.evaluate(() => document.querySelector('#status.error')?.textContent ?? '')).toBe('')
  await page.waitForFunction(() => window.__junkyard!.ready())
  await page.evaluate(() => window.__junkyard!.drive())
  const water = await page.evaluate(() => window.__junkyard!.water())
  expect(water.rivers.length).toBeGreaterThan(0)
  expect(water.pieces).toBeGreaterThan(0)
  const river = water.rivers[0]

  // From the bank, low, looking across and a little downstream.
  const side = { x: -river.fz, z: river.fx }
  const bank = { x: river.x + side.x * (river.width / 2 + 14), z: river.z + side.z * (river.width / 2 + 14) }
  await page.evaluate(([x, z]) => window.__junkyard!.teleport(x, z, 0), [bank.x + side.x * 60, bank.z + side.z * 60])
  await page.waitForTimeout(1500)
  await page.evaluate(([bx, bz, y, tx, tz]) => window.__junkyard!.view([bx, y + 2.6, bz], [tx, y, tz]), [bank.x, bank.z, river.level, river.x + river.fx * 60, river.z + river.fz * 60])
  await shot('80-river-bank', 40, CLIP)
  // Along it, from over the middle.
  await page.evaluate(([x, z, y, fx, fz]) => window.__junkyard!.view([x - fx * 40, y + 7, z - fz * 40], [x + fx * 80, y, z + fz * 80]), [river.x, river.z, river.level, river.fx, river.fz])
  await shot('81-river-along', 20, CLIP)
  // From above: the bed through the water, the bars, the banks.
  await page.evaluate(([x, z, y, fx, fz]) => window.__junkyard!.view([x - fx * 30, y + 120, z - fz * 30], [x, y, z]), [river.x, river.z, river.level, river.fx, river.fz])
  await shot('82-river-above', 20, CLIP)
  // The waterline close to: no hard edge, the ground showing through the shallows.
  await page.evaluate(([bx, bz, y, sx, sz]) => window.__junkyard!.view([bx, y + 1.3, bz], [bx - sx * 14, y - 0.2, bz - sz * 14]), [bank.x - side.x * 8, bank.z - side.z * 8, river.level, side.x, side.z])
  await shot('83-waterline', 20, CLIP)

  // The lake it ends in.
  const lake = water.lakes[0]
  await page.evaluate(([x, z]) => window.__junkyard!.teleport(x, z, 0), [lake.x + lake.radius + 90, lake.z])
  await page.waitForTimeout(1500)
  await page.evaluate(([x, z, y, r]) => window.__junkyard!.view([x + r + 40, y + 9, z], [x, y, z]), [lake.x, lake.z, lake.level, lake.radius])
  await shot('84-lake', 40, CLIP)

  // A highway over the water.
  if (water.bridge) {
    const [bx, by, bz, level, tx, tz] = water.bridge
    const len = Math.hypot(tx, tz)
    await page.evaluate(([x, z]) => window.__junkyard!.teleport(x, z, 0), [bx + (-tz / len) * 120, bz + (tx / len) * 120])
    await page.waitForTimeout(1500)
    await page.evaluate(([x, y, z, l, nx, nz]) => window.__junkyard!.view([x + nx * 95, l + 5, z + nz * 95], [x, y - 2, z]), [bx, by, bz, level, -tz / len, tx / len])
    await shot('85-bridge', 40, CLIP)
    expect(by).toBeGreaterThan(level + 4)
  }

  // The car in a riffle: standing in shallow water, wheels wet, engine running.
  const [rx, rl, rz, rdepth] = river.riffle
  await page.evaluate(([x, z]) => window.__junkyard!.teleport(x, z, 0), [rx, rz])
  await page.waitForTimeout(2500)
  await page.evaluate(() => window.__junkyard!.look('chase', [0.9, 0.25, 9]))
  const shallow = await page.evaluate(() => window.__junkyard!.wading())
  await shot('86-car-riffle', 20, CLIP)
  expect(rdepth).toBeLessThan(0.6)
  expect(shallow.stalled).toBe(false)
  expect(rl).toBeGreaterThan(-1000)

  // In a pool it floats, fills and drowns, and the driver is told.
  const [px, , pz, pdepth] = river.pool
  await page.evaluate(([x, z]) => window.__junkyard!.teleport(x, z, 0), [px, pz])
  await page.waitForTimeout(1200)
  const floating = await page.evaluate(() => window.__junkyard!.wading())
  await shot('87-car-pool', 10, CLIP)
  expect(pdepth).toBeGreaterThan(1.5)
  expect(floating.afloat + floating.depth).toBeGreaterThan(0.1)
  await page.waitForFunction(() => window.__junkyard!.wading().stalled, undefined, { timeout: 30_000 })
  await shot('88-car-drowned', 20, CLIP)

  // On the map the water is water.
  await page.evaluate(() => window.__junkyard!.press('KeyM'))
  await shot('89-map-water', 4, { x: 340, y: 60, width: 600, height: 560 })
  await page.evaluate(() => window.__junkyard!.press('KeyM'))

  const load = await page.evaluate(() => window.__junkyard!.load())
  expect(load.fps).toBeGreaterThan(20)
  expect(problems).toEqual([])
})
