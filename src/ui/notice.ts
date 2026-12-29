/**
 * A message that stops everything until the player has dealt with it — used when the graphics
 * device is lost and the only way on is to load the page again.
 */
export class Notice {
  private readonly root = document.createElement('div')
  private readonly text = document.createElement('p')
  private readonly button = document.createElement('button')

  constructor(host: HTMLElement) {
    this.root.className = 'notice'
    this.root.hidden = true
    this.root.setAttribute('role', 'alertdialog')
    const plate = document.createElement('div')
    plate.className = 'notice-plate'
    this.button.type = 'button'
    this.button.className = 'button'
    plate.append(this.text, this.button)
    this.root.append(plate)
    host.append(this.root)
  }

  get open(): boolean {
    return !this.root.hidden
  }

  show(text: string, action: string, run: () => void): void {
    this.text.textContent = text
    this.button.textContent = action
    this.button.onclick = run
    this.root.hidden = false
    this.button.focus()
  }
}
