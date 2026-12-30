/**
 * What things cost, in scrap, and what a find is worth. Change the numbers here and nothing else:
 * the garage, the pick-ups and the save all read them.
 */
export const PRICES = {
  bullBar: 120,
  chains: 90,
  jet: 260,
  leap: 180,
  floats: 220,
} as const

export type Upgrade = keyof typeof PRICES

/**
 * Paint: every colour the car can be, and what a respray in it costs. The first is what it wears from
 * the start and costs nothing. Colours are the paint's own — what the car looks like is that colour
 * under its rust, dust and chips.
 */
export const PAINTS = [
  { id: 'grey', label: 'Service grey', hex: 0x7b8a88, price: 0 },
  { id: 'sand', label: 'Sand', hex: 0xb39a6b, price: 40 },
  { id: 'olive', label: 'Olive drab', hex: 0x5a6238, price: 40 },
  { id: 'oxide', label: 'Red oxide', hex: 0x8a3a26, price: 40 },
  { id: 'signal', label: 'Signal orange', hex: 0xc8651c, price: 60 },
  { id: 'night', label: 'Night blue', hex: 0x1f2c44, price: 60 },
  { id: 'bone', label: 'Bone white', hex: 0xd8d2c0, price: 60 },
  { id: 'black', label: 'Matt black', hex: 0x1a1b1c, price: 80 },
] as const

export type PaintId = (typeof PAINTS)[number]['id']
export const PAINT_IDS = PAINTS.map((p) => p.id) as PaintId[]

/** Body parts: things bolted on for carrying and for looks, and what each costs. */
export const BODY = {
  rack: { label: 'Roof rack', note: 'A tube rack over the roof with a lamp bar and what is lashed to it', price: 70 },
  wing: { label: 'Tail wing', note: 'A plate wing on two struts over the tail', price: 60 },
  steps: { label: 'Rock sliders', note: 'A tube along each sill, standing out past the doors', price: 50 },
  snorkel: { label: 'Raised intake', note: 'The engine breathes from roof height, up the windscreen pillar', price: 45 },
} as const

export type BodyPart = keyof typeof BODY
export const BODY_PARTS = Object.keys(BODY) as BodyPart[]
export const UPGRADES = Object.keys(PRICES) as Upgrade[]

export const UPGRADE_LABELS: Record<Upgrade, string> = {
  bullBar: 'Bull bar',
  chains: 'Chains',
  jet: 'Jet',
  leap: 'Leap',
  floats: 'Floats',
}

export const UPGRADE_NOTES: Record<Upgrade, string> = {
  bullBar: 'Blows to the nose land on it, and posts give way sooner',
  chains: 'Half as much grip again on loose ground, a little less on tarmac',
  jet: 'A hard push for two and a half seconds, then a wait',
  leap: 'Throws the car over what is in its way',
  floats: 'In water, hold the leap key: the car comes up, floats and drives itself forward',
}

export const SCRAP = {
  /** Scrap in a find: the least, and how much more it may hold. */
  find: [35, 60] as [number, number],
  /** What the player has before finding anything. */
  start: 0,
  /** Whether every upgrade is owned from the start. On for now, while the game is being made; off, each is bought with scrap. */
  ownsAll: true,
}

/** How much scrap a find holds: decided by which find it is, so the same find is always worth the same. */
export function scrapIn(find: number): number {
  let h = (Math.imul(find + 1, 0x9e3779b1) ^ 0x5bd1e995) >>> 0
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0
  return SCRAP.find[0] + Math.round((((h ^ (h >>> 13)) >>> 0) / 4294967296) * SCRAP.find[1])
}

/** What a paint (`paint:<id>`) or a body part (`body:<part>`) costs; not a number for anything that is neither. */
export function priceOf(thing: string): number {
  const [kind, id] = thing.split(':')
  if (kind === 'paint') return PAINTS.find((p) => p.id === id)?.price ?? NaN
  if (kind === 'body') return (BODY as Record<string, { price: number }>)[id]?.price ?? NaN
  return NaN
}

/**
 * What the player has: scrap, and the upgrades bought with it. An upgrade is bought once and kept;
 * whether it is on the car at the moment is another matter and is not kept here.
 */
export class Wallet {
  scrap = SCRAP.start
  private readonly bought = new Set<string>()

  /** `all`: every upgrade, paint and body part is owned without being bought. */
  constructor(private readonly all = false) {}

  owns(upgrade: Upgrade): boolean {
    return this.all || this.bought.has(upgrade)
  }

  /** Whether a paint or a body part is owned: named `paint:<id>` or `body:<part>`. What costs nothing is owned from the start. */
  has(thing: string): boolean {
    return this.all || this.bought.has(thing) || priceOf(thing) === 0
  }

  /** Pays for a paint or a body part if it can be paid for; true if it is owned afterwards. */
  get(thing: string): boolean {
    if (this.has(thing)) return true
    const price = priceOf(thing)
    if (!Number.isFinite(price) || this.scrap < price) return false
    this.scrap -= price
    this.bought.add(thing)
    return true
  }

  canBuy(upgrade: Upgrade): boolean {
    return !this.owns(upgrade) && this.scrap >= PRICES[upgrade]
  }

  /** Pays for an upgrade if it can be paid for and is not owned already; says whether it was bought. */
  buy(upgrade: Upgrade): boolean {
    if (!this.canBuy(upgrade)) return false
    this.scrap -= PRICES[upgrade]
    this.bought.add(upgrade)
    return true
  }

  earn(scrap: number): void {
    this.scrap += Math.max(0, Math.round(scrap))
  }

  save(): { scrap: number; bought: string[] } {
    return { scrap: this.scrap, bought: [...this.bought].sort() }
  }

  /** Puts back what was kept; anything that does not look like a wallet is ignored. */
  restore(saved: unknown): void {
    if (typeof saved !== 'object' || saved === null) return
    const { scrap, bought } = saved as { scrap?: unknown; bought?: unknown }
    if (typeof scrap === 'number' && Number.isFinite(scrap) && scrap >= 0) this.scrap = Math.round(scrap)
    if (Array.isArray(bought)) for (const thing of bought) if (typeof thing === 'string' && (UPGRADES.includes(thing as Upgrade) || Number.isFinite(priceOf(thing)))) this.bought.add(thing)
  }
}
