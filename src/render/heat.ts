/**
 * The physics of hot gas and of a blast, as numbers — no drawing. Everything fire does in the game
 * follows from the temperature of the gas: how bright it is, what colour, how fast it rises, when it
 * stops being flame and is smoke.
 */
export const HEAT = {
  /** Kelvin: the air; where a hot body begins to glow to the eye; a flame; the heart of a fireball. */
  ambient: 300,
  glows: 800,
  flame: 1500,
  core: 2600,
  /** Cooling by mixing with the air round it, 1/s, and by its own light, 1/(K³·s): a body radiates as the fourth power of its temperature. */
  mixing: 0.55,
  radiating: 1.1e-10,
  /** Share of the full buoyancy of gas that hot which a parcel keeps: the rest is spent dragging cold air up with it. */
  entrains: 0.22,
  gravity: 9.81,
  /** Speed of sound, m/s: how fast the front of a blast travels once it has slowed. */
  sound: 340,
  /** Air pressure, Pa. */
  air: 101_325,
}

/**
 * The temperature of a parcel of hot gas a moment later. It loses heat to the air it mixes with, in
 * proportion to how much hotter it is, and as light, as the fourth power — so a fireball falls from
 * white heat in a fraction of a second and then lingers as flame. Rain and wet take heat faster.
 */
export function cool(kelvin: number, dt: number, wet = 0): number {
  let t = kelvin
  // In steps short enough for the fourth power: at white heat it changes by thousands of degrees a second.
  const steps = Math.max(1, Math.ceil(dt / 0.008))
  const h = dt / steps
  for (let k = 0; k < steps; k++) t -= (HEAT.mixing * (1 + wet * 1.5) * (t - HEAT.ambient) + HEAT.radiating * t ** 4) * h
  return Math.max(HEAT.ambient, t)
}

/** How hard hot gas is pushed upward, m/s²: lighter than the air by as much as it is hotter. */
export const lift = (kelvin: number): number => (HEAT.gravity * HEAT.entrains * Math.max(0, kelvin - HEAT.ambient)) / HEAT.ambient

/** How bright it is beside a flame: nothing until it glows, then as the fourth power of its temperature. */
export const radiance = (kelvin: number): number => (kelvin <= HEAT.glows ? 0 : (kelvin / HEAT.flame) ** 4 * Math.min(1, (kelvin - HEAT.glows) / 150))

/**
 * Peak overpressure of a blast in air, Pa, at a distance from a charge given in kilograms of TNT.
 * The fit of Kinney and Graham, *Explosive Shocks in Air* (1985), in the scaled distance
 * Z = R / W^(1/3), metres per cube root of a kilogram.
 */
export function overpressure(kilograms: number, metres: number): number {
  const z = Math.max(0.2, metres) / Math.cbrt(kilograms)
  return (HEAT.air * 808 * (1 + (z / 4.5) ** 2)) / (Math.sqrt(1 + (z / 0.048) ** 2) * Math.sqrt(1 + (z / 0.32) ** 2) * Math.sqrt(1 + (z / 1.35) ** 2))
}

/**
 * What a blast does to something `metres` away that shows it `area` square metres: the impulse it is
 * given, N·s, and how long after the explosion the front arrives. The push lasts a few thousandths of
 * a second — taken here as two for a kilogram, longer as the cube root of the charge — and the front
 * is taken to travel at the speed of sound; both are simplifications, good to the accuracy a game needs.
 */
export function blast(kilograms: number, metres: number, area: number): { impulse: number; arrives: number } {
  return { impulse: overpressure(kilograms, metres) * area * 0.002 * Math.cbrt(kilograms), arrives: metres / HEAT.sound }
}

/** How far the fireball of a charge reaches, metres: the radius within which everything is in the flame. */
export const fireball = (kilograms: number): number => 1.6 * Math.cbrt(kilograms)
