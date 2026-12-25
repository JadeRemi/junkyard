export interface ChoiceOptions<T extends string> {
  label: string
  options: Array<{ value: T; label: string }>
  value: T
  onChange: (value: T) => void
}

/** One-of-several as a row of plates; real radio inputs underneath for keyboard and screen readers. */
export function choice<T extends string>(options: ChoiceOptions<T>): HTMLFieldSetElement {
  const root = document.createElement('fieldset')
  root.className = 'choice'
  const legend = document.createElement('legend')
  legend.textContent = options.label
  const row = document.createElement('div')
  row.className = 'choice-row'
  const group = `choice-${options.label.toLowerCase().replace(/\W+/g, '-')}`
  for (const option of options.options) {
    const plate = document.createElement('label')
    plate.className = 'choice-plate'
    const input = document.createElement('input')
    input.type = 'radio'
    input.name = group
    input.value = option.value
    input.checked = option.value === options.value
    input.addEventListener('change', () => {
      if (input.checked) options.onChange(option.value)
    })
    const text = document.createElement('span')
    text.textContent = option.label
    plate.append(input, text)
    row.append(plate)
  }
  root.append(legend, row)
  return root
}
