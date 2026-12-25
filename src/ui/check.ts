export interface CheckOptions {
  label: string
  value: boolean
  onChange: (value: boolean) => void
}

/** An on/off setting drawn by us; a real checkbox underneath for keyboard and screen readers. */
export function check(options: CheckOptions): HTMLLabelElement {
  const root = document.createElement('label')
  root.className = 'check'
  const input = document.createElement('input')
  input.type = 'checkbox'
  input.checked = options.value
  input.addEventListener('change', () => options.onChange(input.checked))
  const box = document.createElement('span')
  box.className = 'check-box'
  const text = document.createElement('span')
  text.textContent = options.label
  root.append(input, box, text)
  return root
}
