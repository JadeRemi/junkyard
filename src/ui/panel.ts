import type { Lab } from '../lab/lab'
import { LOCATION_LABELS, LOCATIONS } from '../render/ambience'
import { WEATHER_LABELS, WEATHER_NAMES, type WeatherMode } from '../weather/weather'
import { choice } from './choice'
import { slider } from './slider'

export function mountPanel(host: HTMLElement, lab: Lab): void {
  const unit = { min: 0, max: 1, step: 0.01 }
  host.append(
    choice({
      label: 'Location',
      options: LOCATIONS.map((value) => ({ value, label: LOCATION_LABELS[value] })),
      value: lab.state.location,
      onChange: (location) => lab.set({ location }),
    }),
    slider({ label: 'Speed', min: 0, max: 330, step: 5, value: lab.state.speed, format: (v) => `${v.toFixed(0)} km/h`, onInput: (speed) => lab.set({ speed }) }),
    choice<WeatherMode>({
      label: 'Weather',
      options: (['auto', ...WEATHER_NAMES] as WeatherMode[]).map((value) => ({ value, label: WEATHER_LABELS[value] })),
      value: lab.state.weather,
      onChange: (weather) => lab.set({ weather }),
    }),
    slider({ label: 'Time', min: 0, max: 24, step: 0.25, value: lab.state.hour, format: (v) => `${String(Math.floor(v)).padStart(2, '0')}:${String(Math.round((v % 1) * 60)).padStart(2, '0')}`, onInput: (hour) => lab.set({ hour }) }),
    slider({ label: 'Age', ...unit, value: lab.state.age, onInput: (age) => lab.set({ age }) }),
    slider({ label: 'Damage', ...unit, value: lab.state.damage, onInput: (damage) => lab.set({ damage }) }),
    slider({ label: 'Wetness', ...unit, value: lab.state.wetness, onInput: (wetness) => lab.set({ wetness }) }),
    slider({ label: 'Puddles', ...unit, value: lab.state.puddles, onInput: (puddles) => lab.set({ puddles }) }),
  )
  const reseed = document.createElement('button')
  reseed.type = 'button'
  reseed.className = 'button'
  reseed.textContent = 'New seed'
  reseed.addEventListener('click', () => lab.set({ seed: 1 + Math.floor(Math.random() * 9000) }))
  host.append(reseed)
}
