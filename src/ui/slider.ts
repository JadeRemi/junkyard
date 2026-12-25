export interface SliderOptions {
  label: string
  min: number
  max: number
  step: number
  value: number
  format?: (value: number) => string
  onInput: (value: number) => void
}

/** A range control drawn by us; the native input stays on top, invisible, for pointer and keyboard. */
export function slider(options: SliderOptions): HTMLLabelElement {
  const format = options.format ?? ((v: number) => v.toFixed(2))
  const root = document.createElement('label')
  root.className = 'slider'

  const head = document.createElement('span')
  head.className = 'slider-head'
  const name = document.createElement('span')
  name.textContent = options.label
  const readout = document.createElement('span')
  readout.className = 'slider-value'
  head.append(name, readout)

  const track = document.createElement('span')
  track.className = 'slider-track'
  const fill = document.createElement('span')
  fill.className = 'slider-fill'
  const thumb = document.createElement('span')
  thumb.className = 'slider-thumb'
  const input = document.createElement('input')
  input.type = 'range'
  input.min = String(options.min)
  input.max = String(options.max)
  input.step = String(options.step)
  input.value = String(options.value)
  track.append(fill, thumb, input)

  const show = (): void => {
    const value = Number(input.value)
    const share = (value - options.min) / (options.max - options.min)
    root.style.setProperty('--share', String(share))
    readout.textContent = format(value)
  }
  input.addEventListener('input', () => {
    show()
    options.onInput(Number(input.value))
  })
  show()

  root.append(head, track)
  return root
}
