export interface TitleActions {
  drive: () => void
  options: () => void
  map: () => void
}

/** The first screen once the level is up: the name, the car turning slowly behind it, and a way in. */
export class Title {
  private readonly root = document.createElement('div')

  constructor(host: HTMLElement, note: string, actions: TitleActions) {
    this.root.className = 'title'
    this.root.hidden = true
    const name = document.createElement('h1')
    name.textContent = 'Junkyard'
    const row = document.createElement('div')
    row.className = 'title-actions'
    const button = (text: string, run: () => void, lead = false): HTMLButtonElement => {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = lead ? 'button lead' : 'button'
      b.textContent = text
      b.addEventListener('click', run)
      return b
    }
    row.append(button('Drive', actions.drive, true), button('Map', actions.map), button('Options', actions.options))
    const foot = document.createElement('p')
    foot.className = 'title-foot'
    foot.textContent = note
    this.root.append(name, row, foot)
    host.append(this.root)
  }

  /** The screen itself, for whatever moves the focus about on it. */
  get element(): HTMLElement {
    return this.root
  }

  get open(): boolean {
    return !this.root.hidden
  }

  show(): void {
    this.root.hidden = false
    this.root.querySelector('button')?.focus()
  }

  hide(): void {
    this.root.hidden = true
  }
}
