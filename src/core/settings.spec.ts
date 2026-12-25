import { expect, it } from 'vitest'
import { number, oneOf, Settings, toggle, type Store } from './settings'

const schema = { fov: number(60, 40, 100), blur: toggle(true), quality: oneOf('medium', ['low', 'medium', 'high'] as const) }

function memory(initial?: string): Store & { data: Map<string, string> } {
  const data = new Map<string, string>()
  if (initial !== undefined) data.set('k', initial)
  return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

it('starts from defaults and survives a reload', () => {
  const store = memory()
  const first = new Settings(schema, store, 'k')
  expect(first.values).toEqual({ fov: 60, blur: true, quality: 'medium' })
  first.set('fov', 75)
  first.set('quality', 'high')
  expect(new Settings(schema, store, 'k').values).toEqual({ fov: 75, blur: true, quality: 'high' })
})

it('keeps good stored values and replaces only the bad ones', () => {
  const store = memory(JSON.stringify({ version: 1, values: { fov: 9000, blur: false, quality: 'ultra', stray: 1 } }))
  expect(new Settings(schema, store, 'k').values).toEqual({ fov: 60, blur: false, quality: 'medium' })
})

it('falls back to defaults on garbage, another version, or no storage at all', () => {
  for (const raw of ['{', 'null', '[]', '"x"', JSON.stringify({ version: 2, values: { fov: 80 } }), JSON.stringify({ version: 1, values: null })]) {
    expect(new Settings(schema, memory(raw), 'k').values.fov).toBe(60)
  }
  const loose = new Settings(schema, null, 'k')
  loose.set('fov', 70)
  expect(loose.values.fov).toBe(70)
})

it('refuses values outside the schema and tells listeners only about real changes', () => {
  const settings = new Settings(schema, memory(), 'k')
  const seen: string[] = []
  settings.onChange((key) => seen.push(key))
  settings.set('fov', 5)
  settings.set('fov', 60)
  settings.set('fov', 61)
  expect(settings.values.fov).toBe(61)
  expect(seen).toEqual(['fov'])
})

it('keeps working when storage throws', () => {
  const broken: Store = {
    getItem: () => {
      throw new Error('blocked')
    },
    setItem: () => {
      throw new Error('full')
    },
  }
  const settings = new Settings(schema, broken, 'k')
  settings.set('blur', false)
  expect(settings.values.blur).toBe(false)
})
