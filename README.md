# junkyard

A browser driving game in a procedural brutalist city and the wastes around it.
TypeScript, three.js on WebGPU (WebGL2 fallback), Rapier for physics, no backend.
Every surface texture is generated at start-up; none is stored.

One seed makes the whole level: a 12.8 km map, a closed highway loop of 19–27 km that runs half
through the city on viaducts and half through open waste, two highways crossing it, towers, and
ruins, camps and scrap fields to find. The car runs on a real tyre and driveline model, with a
day and night that pass while you drive.

## Run

```
yarn install
yarn dev
```

Address switches: `?seed=<n>` picks the world, `?webgl` forces the WebGL2 backend, `?fresh` ignores
saved options.

## Controls

| | |
|---|---|
| W / S | throttle / brake, reverse |
| A / D | steer |
| Space | handbrake |
| C | chase / cockpit view |
| Mouse wheel | zoom |
| R | back onto the road |
| M | map |
| Esc | pause: options, new world, back to the start |
| F2 | material dials and test places |
| F3 | frame figures |

A gamepad works too: triggers, left stick, A for the handbrake.

## Online

Repository: https://github.com/JadeRemi/junkyard

A push to `main` runs `.github/workflows/pages.yml`: type-check, lint, the logic specs, build, and publish to
GitHub Pages at https://jaderemi.github.io/junkyard/.

## Build

```
yarn build
```

Output goes to `dist/`. `docker build -t junkyard .` serves it with nginx on port 80.

## Checks

```
yarn typecheck
yarn lint
yarn screens
```

`yarn screens` drives the game in headless Chrome — loading, title, the level by day, dusk and
night, each kind of site — and saves pictures under `docs/screens/`. Logic specs sit beside the code
as `*.spec.ts`.
