import { expect, it } from 'vitest'
import { ACTIONS, Bindings, DEFAULT_KEYS, keyLabel, type KeyStore } from './bindings'

function store(initial?: string): KeyStore & { value: string | null } {
  return {
    value: initial ?? null,
    getItem() {
      return this.value
    },
    setItem(_key: string, value: string) {
      this.value = value
    },
  }
}

const unique = (b: Bindings): boolean => new Set(ACTIONS.map((a) => b.get(a))).size === ACTIONS.length

it('starts on the default keys, one for every action and no key twice', () => {
  const b = new Bindings()
  for (const action of ACTIONS) expect(b.get(action)).toBe(DEFAULT_KEYS[action])
  expect(unique(b)).toBe(true)
  expect(b.actionFor('KeyW')).toBe('throttle')
  expect(b.actionFor('KeyZ')).toBeNull()
})

it('swaps two actions when one is given the other one\'s key', () => {
  const b = new Bindings()
  expect(b.set('fire', 'KeyG')).toBe(true)
  expect(b.get('fire')).toBe('KeyG')
  expect(b.actionFor('KeyF')).toBeNull()
  expect(b.set('turret', 'KeyG')).toBe(true)
  expect(b.get('turret')).toBe('KeyG')
  expect(b.get('fire')).toBe('KeyT')
  expect(unique(b)).toBe(true)
})

it('will not give away the keys the game keeps for itself', () => {
  const b = new Bindings()
  for (const code of ['Escape', 'Enter', 'F2', 'F3', 'Tab', '']) expect(b.set('map', code)).toBe(false)
  expect(b.get('map')).toBe('KeyM')
})

it('keeps what was chosen, tells who listens, and goes back to the defaults when asked', () => {
  const kept = store()
  const b = new Bindings(kept)
  let told = 0
  b.onChange(() => told++)
  b.set('handbrake', 'ShiftLeft')
  b.set('view', 'KeyV')
  expect(told).toBe(2)
  const again = new Bindings(kept)
  expect(again.get('handbrake')).toBe('ShiftLeft')
  expect(again.get('view')).toBe('KeyV')
  again.reset()
  expect(new Bindings(kept).get('handbrake')).toBe('Space')
})

it('survives a kept record that is broken, partial, clashing or asks for a reserved key', () => {
  expect(unique(new Bindings(store('not json')))).toBe(true)
  expect(new Bindings(store('[1,2]')).get('throttle')).toBe('KeyW')
  const partial = new Bindings(store(JSON.stringify({ fire: 'KeyG', map: 'Escape', view: 7 })))
  expect(partial.get('fire')).toBe('KeyG')
  expect(partial.get('map')).toBe('KeyM')
  expect(partial.get('view')).toBe('KeyC')
  // Kept: fire on W. Throttle's default is W too; the kept choice stands and nothing is left sharing a key.
  const clash = new Bindings(store(JSON.stringify({ fire: 'KeyW' })))
  expect(clash.get('fire')).toBe('KeyW')
  expect(unique(clash)).toBe(true)
  const twice = new Bindings(store(JSON.stringify({ fire: 'KeyG', turret: 'KeyG' })))
  expect(unique(twice)).toBe(true)
})

it('writes keys the way a player reads them', () => {
  expect(keyLabel('KeyW')).toBe('W')
  expect(keyLabel('Digit4')).toBe('4')
  expect(keyLabel('ArrowLeft')).toBe('←')
  expect(keyLabel('Space')).toBe('Space')
  expect(keyLabel('ShiftLeft')).toBe('Left shift')
  expect(keyLabel('Backquote')).toBe('Backquote')
})
