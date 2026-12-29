import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright-core'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const OUT = resolve(import.meta.dirname, '../../docs/shaders')

interface Debug {
  ready(): boolean
  readonly frame: number
  postAs(temporal: boolean, reflections: boolean): void
}
declare const window: { __junkyard?: Debug; __wgsl?: string[] }
declare const GPUDevice: { prototype: { createShaderModule(descriptor: { code: string; label?: string }): unknown } }

let server: ViteDevServer
let browser: Browser
let page: Page

/*
 * Every shader the game hands to the graphics device, written out as a file. Browsers do not agree
 * on what is a valid shader: one built on Chrome can be refused by Firefox, whose validator (naga)
 * is stricter. With the files on disk the same validator can be run over them:
 *   for f in docs/shaders/*.wgsl; do naga "$f" || echo "REFUSED $f"; done
 */
beforeAll(async () => {
  mkdirSync(OUT, { recursive: true })
  for (const name of readdirSync(OUT)) if (name.endsWith('.wgsl')) unlinkSync(resolve(OUT, name))
  server = await createServer({ server: { open: false, port: 5214, host: '127.0.0.1' }, logLevel: 'warn' })
  await server.listen()
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-webgpu', '--enable-features=WebGPU', '--use-angle=metal', '--ignore-gpu-blocklist'],
  })
  page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 })
  page.setDefaultTimeout(240_000)
  await page.addInitScript(() => {
    window.__wgsl = []
    const original = GPUDevice.prototype.createShaderModule
    GPUDevice.prototype.createShaderModule = function (descriptor) {
      window.__wgsl!.push(`// ${descriptor.label ?? ''}\n${descriptor.code}`)
      return original.call(this, descriptor)
    }
  })
})

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

it('builds only shaders that Firefox would accept as well as Chrome', async () => {
  await page.goto(`${server.resolvedUrls!.local[0]}?fresh`)
  await page.waitForFunction(() => window.__junkyard !== undefined)
  await page.waitForFunction(() => window.__junkyard!.ready())
  // And the shaders of what is off by default: reflections, and edges smoothed over frames.
  const from = await page.evaluate(() => {
    window.__junkyard!.postAs(true, true)
    return window.__junkyard!.frame
  })
  await page.waitForFunction((n) => window.__junkyard!.frame >= n, from + 12)
  const shaders = await page.evaluate(() => window.__wgsl ?? [])
  const unique = [...new Set(shaders)]
  unique.forEach((code, k) => writeFileSync(resolve(OUT, `${String(k).padStart(3, '0')}.wgsl`), code))
  expect(unique.length).toBeGreaterThan(20)

  // Where the validator is installed (cargo install naga-cli), every shader must pass it.
  const naga = resolve(homedir(), '.cargo/bin/naga')
  if (!existsSync(naga)) {
    writeFileSync(resolve(OUT, 'validated.txt'), 'naga is not installed: shaders written, not validated\n')
    return
  }
  const refused: string[] = []
  unique.forEach((_, k) => {
    const name = `${String(k).padStart(3, '0')}.wgsl`
    const run = spawnSync(naga, [resolve(OUT, name)], { encoding: 'utf8' })
    if (run.status !== 0) refused.push(`${name}: ${(run.stderr.match(/= (.*)/g) ?? []).join(' ').slice(0, 300)}`)
  })
  writeFileSync(resolve(OUT, 'validated.txt'), `${unique.length} shaders, ${refused.length} refused by naga\n${refused.join('\n')}\n`)
  expect(refused).toEqual([])
})
