import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright-core'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const OUT = resolve(import.meta.dirname, '../../docs/screens/play')

interface Debug {
  readonly frame: number
  ready(): boolean
  street(): { x: number; y: number; z: number; fx: number; fy: number; fz: number; streets: number } | null
  teleport(x: number, z: number, heading: number): void
  probe(): Record<string, number>
  set(patch: Record<string, number | string>): void
  backend(): string
  pose(): { x: number; y: number; z: number; heading: number }
  load(): { fps: number; busyMs: number; megapixels: number; budget: number; physicsMs: number; updateMs: number; drawMs: number; hidden: number; chunks: number; step: { car: number; gun: number; solver: number; after: number } }
  drawn(): { calls: number; triangles: number }
}
declare const window: { __junkyard?: Debug }
declare const localStorage: { setItem(key: string, value: string): void }

let server: ViteDevServer
let browser: Browser
let page: Page
const problems: string[] = []

/*
 * The game exactly as its player meets it: a dense laptop screen, settings kept from an earlier
 * visit at the highest quality, nothing in the address but the page — then Drive, and the throttle.
 * No debug hook moves the camera or the place; what is on the screen is what a player would see.
 */
beforeAll(async () => {
  mkdirSync(OUT, { recursive: true })
  server = await createServer({ server: { open: false, port: 5213, host: '127.0.0.1' }, logLevel: 'warn' })
  await server.listen()
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-webgpu', '--enable-features=WebGPU', '--use-angle=metal', '--ignore-gpu-blocklist'],
  })
  page = await browser.newPage({ viewport: { width: 1512, height: 900 }, deviceScaleFactor: 2 })
  page.setDefaultTimeout(240_000)
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`)
  })
  page.on('pageerror', (e) => problems.push(String(e)))
  await page.addInitScript(() => {
    localStorage.setItem('junkyard.options', JSON.stringify({ quality: 'high', renderScale: 1, dynamicResolution: false }))
  })
})

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

async function shot(name: string, frames: number): Promise<void> {
  const from = await page.evaluate(() => window.__junkyard!.frame)
  await page.waitForFunction((n) => window.__junkyard!.frame >= n, from + frames)
  await page.screenshot({ path: resolve(OUT, `${name}.jpg`), type: 'jpeg', quality: 45, scale: 'css', clip: { x: 356, y: 225, width: 800, height: 450 } })
}

it('shows the world from the moment Drive is pressed, and keeps showing it on the move', async () => {
  await page.goto(server.resolvedUrls!.local[0])
  await page.waitForFunction(() => window.__junkyard !== undefined)
  await page.waitForFunction(() => window.__junkyard!.ready())
  const backend = await page.evaluate(() => window.__junkyard!.backend())
  await shot('01-title', 10)
  await page.keyboard.press('Enter')
  await shot('02-drive', 90)
  const start = await page.evaluate(() => window.__junkyard!.pose())
  await page.keyboard.down('KeyW')
  await page.waitForTimeout(6000)
  await shot('03-moving', 4)
  await page.keyboard.up('KeyW')
  const after = await page.evaluate(() => ({ pose: window.__junkyard!.pose(), load: window.__junkyard!.load(), drawn: window.__junkyard!.drawn() }))
  await page.keyboard.press('KeyC')
  await shot('04-cockpit', 20)
  await page.keyboard.press('KeyC')
  // Into a storm: the sky changes all the time in one, and nothing may fall behind for it.
  await page.evaluate(() => window.__junkyard!.set({ weather: 'storm' }))
  await page.keyboard.down('KeyW')
  await page.waitForTimeout(9000)
  await shot('05-storm', 4)
  await page.keyboard.up('KeyW')
  const storm = await page.evaluate(() => window.__junkyard!.load())
  // And the worst case there is: down a street between the buildings, in that storm.
  await page.evaluate(() => {
    const s = window.__junkyard!.street()!
    window.__junkyard!.teleport(s.x, s.z, Math.atan2(s.x - s.fx, -(s.z - s.fz)))
  })
  await page.keyboard.down('KeyW')
  await page.waitForTimeout(8000)
  await shot('06-city-storm', 4)
  await page.keyboard.up('KeyW')
  const cityStorm = await page.evaluate(() => ({ load: window.__junkyard!.load(), drawn: window.__junkyard!.drawn() }))
  writeFileSync(
    resolve(OUT, 'play.txt'),
    `backend ${backend}\nstart y ${start.y.toFixed(2)}, after 6 s y ${after.pose.y.toFixed(2)}, moved ${Math.hypot(after.pose.x - start.x, after.pose.z - start.z).toFixed(0)} m\n` +
      `${after.load.fps.toFixed(1)} fps, ${after.load.busyMs.toFixed(1)} ms a frame (physics ${after.load.physicsMs.toFixed(1)}, draw ${after.load.drawMs.toFixed(1)}), ${after.load.megapixels.toFixed(2)} of ${after.load.budget} megapixels\n` +
      `${after.drawn.calls} draw calls, ${after.drawn.triangles} triangles\none physics step: car ${after.load.step.car.toFixed(2)}, gun ${after.load.step.gun.toFixed(2)}, solver ${after.load.step.solver.toFixed(2)}, after ${after.load.step.after.toFixed(2)} ms\nin a storm: ${storm.fps.toFixed(1)} fps, ${storm.busyMs.toFixed(1)} ms a frame (physics ${storm.physicsMs.toFixed(1)}, draw ${storm.drawMs.toFixed(1)})\nin the city in that storm: ${cityStorm.load.fps.toFixed(1)} fps, ${cityStorm.load.busyMs.toFixed(1)} ms a frame (physics ${cityStorm.load.physicsMs.toFixed(1)}, draw ${cityStorm.load.drawMs.toFixed(1)}), ${cityStorm.load.megapixels.toFixed(2)} megapixels, ${cityStorm.drawn.calls} draws, ${cityStorm.drawn.triangles} triangles, ${cityStorm.load.hidden} of ${cityStorm.load.chunks} city chunks hidden behind buildings\n${problems.join('\n')}\n`,
  )
  const probe = await page.evaluate(() => window.__junkyard!.probe())
  writeFileSync(resolve(OUT, 'physics.txt'), `${Object.entries(probe).map(([name, value]) => `${name}: ${name.startsWith('ms') ? value.toFixed(3) : value}`).join('\n')}\n`)
  // The car is on the road, not falling through it, and has gone somewhere.
  expect(Math.abs(after.pose.y - start.y)).toBeLessThan(30)
  expect(Math.hypot(after.pose.x - start.x, after.pose.z - start.z)).toBeGreaterThan(60)
  expect(after.drawn.triangles).toBeGreaterThan(200_000)
  expect(storm.fps).toBeGreaterThan(45)
  expect(cityStorm.load.fps).toBeGreaterThan(45)
  expect(problems).toEqual([])
})
