import { abs, attribute, dFdx, dFdy, float, fract, fwidth, inverseSqrt, max, mix, mx_cell_noise_float, mx_noise_float, normalView, positionView, positionWorld, smoothstep, step, uv, vec2, vec3 } from 'three/tsl'
import { MeshStandardNodeMaterial, type Node } from 'three/webgpu'
import { PART } from '../../world/build/container'
import { surfaceWeather } from './surface'

type F = Node<'float'>

/**
 * The steel of a shipping container. Every box is drawn by this one material; what differs between
 * them comes with each: its paint, how worn it is, a number of its own, whether it has burnt.
 *
 * The walls are flat sheets. Their corrugation — the trapezoid a real box's wall is pressed into, a
 * rib every 278 mm on a side — is worked out here from the distance along the wall: the light falls
 * on each rib's flanks as it would, its troughs are darker, and from far enough that a rib is less
 * than a pixel it is let go smoothly, so there is never a shimmer.
 *
 * On that: paint, chalked and faded most on the roof; rust that starts at the bottom rail, at the
 * frame and in scratches and runs down from them; patches painted over in not quite the colour;
 * marks stencilled in dots, made up from the box's own number and worn where the paint is; dents.
 * A burnt one has lost its paint to scale and soot.
 */
export function containerMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial()
  const part = attribute('part', 'float')
  const paint = attribute('paint', 'vec3')
  const look = attribute('look', 'vec3')
  const wear = look.x
  const seed = look.y
  const burnt = look.z
  const at = uv()
  const is = (id: number): F => step(id - 0.5, part).mul(step(part, id + 0.5))
  const side = is(PART.side)
  const end = is(PART.end)
  const roof = is(PART.roof)
  const frame = is(PART.frame)
  const door = is(PART.door)
  const fitting = is(PART.fitting)
  const dark = is(PART.dark)
  const inside = is(PART.inside)
  const floor = is(PART.floor)
  const wall = side.add(end).add(door)

  // The pressed profile. Ribs run up the walls and across the roof; a door's few shallow ones run across it.
  const along = mix(at.x, at.y, door)
  const period = side.add(inside).mul(0.278).add(end.mul(0.25)).add(roof.mul(0.209)).add(door.mul(0.55)).add(frame.add(fitting).add(dark).add(floor))
  const deep = side.add(inside).mul(0.036).add(end.mul(0.045)).add(roof.mul(0.02)).add(door.mul(0.012))
  const t = fract(along.div(period))
  const off = abs(t.sub(0.5)).mul(2)
  const out = off.sub(0.3).div(0.3).clamp(0, 1).oneMinus()
  const flank = step(0.3, off).mul(step(off, 0.6)).mul(t.sub(0.5).sign().negate())
  const seen = smoothstep(0.3, 0.9, fwidth(along).div(period)).oneMinus()
  const lean = flank.mul(deep).mul(2 / 0.3).div(period).mul(seen)

  // The wall's own directions on the screen, from how place and UV change across it: no mesh needs tangents.
  const dp1 = dFdx(positionView)
  const dp2 = dFdy(positionView)
  const du1 = dFdx(at)
  const du2 = dFdy(at)
  const p2n = dp2.cross(normalView)
  const np1 = normalView.cross(dp1)
  const tangent = p2n.mul(du1.x).add(np1.mul(du2.x))
  const bitangent = p2n.mul(du1.y).add(np1.mul(du2.y))
  const unit = inverseSqrt(max(tangent.dot(tangent), bitangent.dot(bitangent)).max(1e-12))
  const across = mix(tangent, bitangent, door).mul(unit)

  const p = positionWorld.add(vec3(seed, seed.mul(0.37), seed.mul(0.71)))
  const broad = mx_noise_float(p.mul(0.9)).mul(0.5).add(0.5)
  const fine = mx_noise_float(p.mul(7.5)).mul(0.5).add(0.5)
  const runs = mx_noise_float(p.mul(vec3(6.5, 0.55, 6.5))).mul(0.5).add(0.5)
  // Dents: the sheet pushed in over a hand's breadth or an arm's, deeper on a box that has been knocked about.
  const dent = vec2(mx_noise_float(p.mul(1.3)), mx_noise_float(p.mul(1.3).add(vec3(9.1, 4.3, 2.7)))).mul(wear.mul(0.16).add(0.02)).mul(wall.add(roof))
  material.normalNode = normalView.sub(across.mul(lean)).add(tangent.mul(unit).mul(dent.x)).add(bitangent.mul(unit).mul(dent.y)).normalize()

  // Paint: chalked by the sun, most on the roof and high on the walls; here and there a panel painted over.
  const high = smoothstep(0.4, 2.4, at.y).mul(wall).add(roof)
  const chalk = broad.mul(0.5).add(0.25).mul(wear.mul(0.6).add(0.25)).mul(high.mul(0.6).add(0.4))
  const grey = paint.r.add(paint.g).add(paint.b).div(3)
  const patch = step(0.94, mx_cell_noise_float(vec2(at.x.div(1.39).floor().add(seed.floor()), at.y.div(1.2).floor().add(part)))).mul(wall)
  let colour: Node<'vec3'> = mix(paint, vec3(grey, grey, grey).mul(1.5).add(0.03), chalk).mul(mix(vec3(1, 1, 1), vec3(1.16, 0.97, 0.9), patch))

  // Marks stencilled in dots: a line of small ones near the top of each side, a few large ones in the middle of it.
  const dots = (u0: number, v0: number, size: number, glyphs: number, line: number, square = false): F => {
    const cu = at.x.sub(u0).div(size).floor()
    const cv = at.y.sub(v0).div(size).floor()
    const within = step(0, cu).mul(step(cu, glyphs * 4 - 1.5)).mul(step(0, cv)).mul(step(cv, 4.5)).mul(step(cu.div(4).fract(), 0.7))
    const from = fract(vec2(at.x.sub(u0), at.y.sub(v0)).div(size)).sub(0.5)
    // Small marks are sprayed through round holes; large ones are painted in blocks that all but touch.
    const round = square ? max(abs(from.x), abs(from.y)).mul(0.92) : from.length()
    return within.mul(step(0.46, mx_cell_noise_float(vec2(cu.add(seed.floor().mul(3)).add(line * 37), cv.add(line * 11))))).mul(smoothstep(0.34, 0.46, round).oneMinus())
  }
  const marks = dots(0.55, 2.0, 0.034, 11, 1).add(dots(0.55, 1.74, 0.034, 7, 2)).add(dots(2.3, 0.95, 0.12, 4, 3, true)).clamp(0, 1).mul(side)
  const kept = smoothstep(wear.mul(0.7).sub(0.15), wear.mul(0.7).add(0.15), fine.mul(0.6).add(broad.mul(0.4)))
  colour = mix(colour, vec3(0.62, 0.61, 0.56), marks.mul(kept).mul(0.85))

  // Rust. It begins low on the walls, along the frame and wherever the paint is broken, and runs down.
  const low = smoothstep(0.15, 1, at.y).oneMinus().mul(wall)
  const want = broad.mul(0.45).add(fine.mul(0.2)).add(runs.mul(0.35))
  const edge = float(1).sub(wear.mul(0.85)).sub(low.mul(0.3)).sub(frame.mul(0.22)).sub(out.oneMinus().mul(deep).mul(0.7))
  const scaled = smoothstep(0.32, 0.6, broad.add(runs.mul(0.3)))
  const rust = max(smoothstep(edge, edge.add(0.16), want), burnt.mul(scaled)).mul(float(1).sub(inside).sub(floor).sub(dark))
  const rusty = mix(vec3(0.17, 0.062, 0.028), vec3(0.34, 0.16, 0.06), fine)
  // Burnt: what paint is left is grey and blistered, the rest scale and soot.
  colour = mix(colour, mix(vec3(0.11, 0.1, 0.095), vec3(0.03, 0.028, 0.026), runs), burnt.mul(0.92))
  colour = mix(colour, rusty, rust)

  // What is not painted sheet.
  const zinc = vec3(0.4, 0.41, 0.42).mul(fine.mul(0.3).add(0.75))
  colour = mix(colour, mix(zinc, rusty, rust.mul(0.8)), fitting)
  colour = mix(colour, vec3(0.3, 0.295, 0.27).mul(broad.mul(0.3).add(0.75)), inside)
  const boards = smoothstep(0.0, 0.012, abs(fract(at.x.div(1.22)).sub(0.5)).sub(0.488)).oneMinus()
  colour = mix(colour, vec3(0.2, 0.135, 0.07).mul(runs.mul(0.4).add(0.7)).mul(boards.mul(0.25).add(0.75)), floor)
  colour = mix(colour, vec3(0.02, 0.02, 0.02), dark)

  // In a trough the sky is half hidden.
  const shade = mix(float(1), float(0.7), out.oneMinus().mul(seen).mul(step(0.001, deep)))
  const wet = surfaceWeather.wetness
  material.colorNode = colour.mul(shade).mul(mix(float(1), float(0.82), wet))
  material.roughnessNode = mix(mix(float(0.46), float(0.72), chalk), float(0.92), max(rust, burnt.mul(0.8))).add(floor.add(inside).mul(0.2)).mul(mix(float(1), float(0.6), wet)).clamp(0.08, 1)
  material.metalnessNode = fitting.mul(rust.oneMinus()).mul(0.55)
  return material
}
