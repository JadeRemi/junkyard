import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import WebSocket from 'ws'

const OUT = resolve(import.meta.dirname, '../../docs/screens/firefox')
const FIREFOX = '/Applications/Firefox.app/Contents/MacOS/firefox'
const PORT = 9333

let server: ViteDevServer
let firefox: ChildProcess | null = null
let socket: WebSocket | null = null
let profile = ''
let nextId = 1
const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()

/** One command to the browser over WebDriver BiDi, the remote protocol Firefox itself speaks. */
function send<T>(method: string, params: Record<string, unknown>): Promise<T> {
  return new Promise((ok, fail) => {
    const id = nextId++
    waiting.set(id, { resolve: ok as (value: unknown) => void, reject: fail })
    socket!.send(JSON.stringify({ id, method, params }))
  })
}

let context = ''

/** Runs an expression in the page and returns what it gives back, which must survive being written as JSON. */
async function evaluate<T>(expression: string): Promise<T> {
  const reply = await send<{ type: string; result?: { value?: string }; exceptionDetails?: { text: string } }>('script.evaluate', {
    expression: `JSON.stringify((() => { ${expression} })() ?? null)`,
    target: { context },
    awaitPromise: false,
  })
  if (reply.type !== 'success') throw new Error(`page: ${reply.exceptionDetails?.text ?? 'evaluation failed'}`)
  return JSON.parse(reply.result?.value ?? 'null') as T
}

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

async function until(expression: string, seconds: number): Promise<void> {
  const end = Date.now() + seconds * 1000
  while (Date.now() < end) {
    if (await evaluate<boolean>(`return Boolean(${expression})`)) return
    await pause(500)
  }
  throw new Error(`timed out waiting for ${expression}`)
}

async function shot(name: string): Promise<void> {
  const image = await send<{ data: string }>('browsingContext.captureScreenshot', { context, format: { type: 'image/jpeg', quality: 0.45 } })
  writeFileSync(resolve(OUT, `${name}.jpg`), Buffer.from(image.data, 'base64'))
}

/*
 * The game in Firefox itself — the browser its owner plays it in, and one whose WebGPU is a different
 * implementation from Chrome's, stricter about shaders and slower at some things Chrome does fast.
 * A second, separate Firefox is started with an empty profile of its own, headless, and driven over
 * its remote protocol; the owner's own Firefox and profile are not touched.
 */
beforeAll(async () => {
  mkdirSync(OUT, { recursive: true })
  if (!existsSync(FIREFOX)) return
  server = await createServer({ server: { open: false, port: 5215, host: '127.0.0.1' }, logLevel: 'warn' })
  await server.listen()
  profile = mkdtempSync(resolve(tmpdir(), 'junkyard-firefox-'))
  writeFileSync(
    resolve(profile, 'user.js'),
    [
      ['dom.webgpu.enabled', true],
      ['gfx.webgpu.ignore-blocklist', true],
      ['remote.active-protocols', 1],
      ['browser.shell.checkDefaultBrowser', false],
      ['browser.aboutwelcome.enabled', false],
      ['datareporting.policy.dataSubmissionEnabled', false],
      ['toolkit.telemetry.reportingpolicy.firstRun', false],
      ['app.update.enabled', false],
      ['layout.css.devPixelsPerPx', '2.0'],
    ]
      .map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`)
      .join('\n'),
  )
  firefox = spawn(FIREFOX, ['--headless', '--no-remote', '--profile', profile, '--remote-debugging-port', String(PORT), '--width', '1512', '--height', '900', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  await new Promise<void>((ready, fail) => {
    const timer = setTimeout(() => fail(new Error('Firefox did not open its remote port')), 60_000)
    firefox!.stderr!.on('data', (chunk: Buffer) => {
      if (!chunk.toString().includes('WebDriver BiDi listening')) return
      clearTimeout(timer)
      ready()
    })
    firefox!.on('exit', () => fail(new Error('Firefox exited before it was ready')))
  })
  socket = new WebSocket(`ws://127.0.0.1:${PORT}/session`)
  await new Promise<void>((open, fail) => {
    socket!.on('open', () => open())
    socket!.on('error', fail)
  })
  socket.on('message', (data) => {
    const message = JSON.parse(String(data)) as { id?: number; type?: string; result?: unknown; message?: string }
    const pending = message.id === undefined ? undefined : waiting.get(message.id)
    if (!pending) return
    waiting.delete(message.id!)
    if (message.type === 'error') pending.reject(new Error(message.message ?? 'browser error'))
    else pending.resolve(message.result)
  })
  await send('session.new', { capabilities: {} })
  const tree = await send<{ contexts: Array<{ context: string }> }>('browsingContext.getTree', {})
  context = tree.contexts[0].context
}, 120_000)

afterAll(async () => {
  // Asked to close first; told to, if it has not; and its profile removed either way.
  try {
    if (socket?.readyState === WebSocket.OPEN) await Promise.race([send('browser.close', {}), pause(4000)])
  } catch {
    // It may already be on its way out.
  }
  socket?.close()
  if (firefox && firefox.exitCode === null) {
    await Promise.race([new Promise((gone) => firefox!.once('exit', gone)), pause(5000)])
    if (firefox.exitCode === null) firefox.kill('SIGTERM')
  }
  await server?.close()
  if (profile) rmSync(profile, { recursive: true, force: true })
})

interface Load {
  fps: number
  busyMs: number
  physicsMs: number
  updateMs: number
  drawMs: number
  megapixels: number
}

it('runs in Firefox: the world is there, near the city, and it keeps its frame rate into the city and in rain', async () => {
  if (!firefox) return
  await send('browsingContext.navigate', { context, url: server.resolvedUrls!.local[0], wait: 'none' })
  await until('window.__junkyard && window.__junkyard.ready()', 240)
  const backend = await evaluate<string>('return window.__junkyard.backend()')
  await shot('01-title')
  await evaluate('window.__junkyard.drive(); return 1')
  await pause(3000)
  const spawnToCity = await evaluate<number>('return window.__junkyard.toCity()')
  await shot('02-spawn')

  const lines: string[] = [`backend ${backend}`, `spawn: ${spawnToCity.toFixed(0)} m from the nearest building`]
  const sample = async (label: string): Promise<Load> => {
    const load = await evaluate<Load>('return window.__junkyard.load()')
    const more = await evaluate<{ toCity: number; calls: number; triangles: number }>('const d = window.__junkyard.drawn(); return { toCity: window.__junkyard.toCity(), calls: d.calls, triangles: d.triangles }')
    lines.push(`${label}: ${load.fps.toFixed(1)} fps, ${load.busyMs.toFixed(1)} ms a frame (physics ${load.physicsMs.toFixed(1)}, update ${load.updateMs.toFixed(1)}, draw ${load.drawMs.toFixed(1)}), ${load.megapixels.toFixed(2)} megapixels, ${more.calls} draws, ${more.triangles} triangles, ${more.toCity.toFixed(0)} m to a building`)
    return load
  }
  await sample('standing at the spawn')
  // Drive at the city and through its edge.
  await evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' })); return 1")
  const driving: Load[] = []
  for (let second = 2; second <= 14; second += 2) {
    await pause(2000)
    driving.push(await sample(`driving, ${second} s`))
  }
  await evaluate("window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' })); return 1")
  await shot('03-city')
  await evaluate("window.__junkyard.set({ weather: 'storm' }); return 1")
  await pause(9000)
  const storm = await sample('standing, storm')
  await shot('04-storm')
  // The worst case there is: down a street between the buildings, in that storm.
  await evaluate('const s = window.__junkyard.street(); window.__junkyard.teleport(s.x, s.z, Math.atan2(s.x - s.fx, -(s.z - s.fz))); return 1')
  await evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' })); return 1")
  const inCity: Load[] = []
  for (let second = 3; second <= 9; second += 3) {
    await pause(3000)
    inCity.push(await sample(`in the city, storm, ${second} s`))
  }
  await evaluate("window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' })); return 1")
  await shot('05-city-storm')
  const problems = await evaluate<string[]>("return [...document.querySelectorAll('.problems li')].map((li) => li.textContent)")
  lines.push(`problems on screen: ${problems.length}`, ...problems.map((p) => `  ${p}`))
  writeFileSync(resolve(OUT, 'firefox.txt'), `${lines.join('\n')}\n`)

  // Headless Firefox has no WebGPU; that it says so and falls back is as it should be.
  expect(problems.filter((p) => !p.includes('WebGPU is not available'))).toEqual([])
  expect(spawnToCity).toBeLessThan(450)
  const step = await evaluate<{ car: number; gun: number; solver: number; after: number }>('return window.__junkyard.load().step')
  lines.push(`one physics step: car ${step.car.toFixed(2)}, solver ${step.solver.toFixed(2)} ms`)
  writeFileSync(resolve(OUT, 'firefox.txt'), `${lines.join('\n')}\n`)
  const slowest = Math.min(...driving.map((l) => l.fps))
  expect(slowest).toBeGreaterThan(36)
  expect(storm.fps).toBeGreaterThan(40)
  expect(Math.min(...inCity.map((l) => l.fps))).toBeGreaterThan(36)
  // Holding the frame rate must not have cost the picture its sharpness when nothing was slow.
  expect(driving[driving.length - 1].megapixels).toBeGreaterThan(1.7)
}, 480_000)
