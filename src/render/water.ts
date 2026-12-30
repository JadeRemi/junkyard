import { attribute, cameraPosition, exp, float, linearDepth, mix, mrt, mx_noise_float, positionView, positionWorld, screenUV, smoothstep, step, time, transformNormalToView, vec2, vec3, vec4, viewportDepthTexture, viewportSharedTexture } from 'three/tsl'
import { DoubleSide, MeshStandardNodeMaterial, type Node } from 'three/webgpu'

/** How the water looks, in numbers. */
export const WATER_LOOK = {
  /** What a metre of this water takes out of the light passing through it, per channel: red goes first. */
  absorbs: [0.62, 0.2, 0.26] as [number, number, number],
  /** How quickly the silt in it hides what lies under, per metre. */
  silt: 0.5,
  /** The colour the silt gives back to daylight. */
  body: [0.085, 0.105, 0.078] as [number, number, number],
  /** How far what is seen through the surface is bent, as a share of the screen. */
  bends: 0.04,
}

type F = Node<'float'>
type V2 = Node<'vec2'>

/**
 * Water. One material for every river and lake. Its mesh gives it, at each point, how deep the water
 * is and how it runs. From that:
 *  — the surface is rippled by small waves carried along with the stream and by the wind's own
 *    wavelets, both flattened where it is shallow and smoothed with distance, so that far water is
 *    calm and bright instead of a shimmer of pixels;
 *  — what lies under is seen through it, bent by the ripples, losing red first and all colour with
 *    depth, and hidden by silt deeper still — glass-clear at the very edge, where a wheel stands;
 *  — the sky lies on it as a reflection, and the sun as a glitter, by the angle it is seen at;
 *  — foam shows only where quick shallow water breaks.
 */
export function waterMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide, metalness: 0 })
  const p = positionWorld.xz
  const depth = attribute('depth', 'float').max(0)
  const flow = attribute('flow', 'vec3')
  const stream = flow.xy
  const still = flow.z
  const pace = stream.length()
  const distance = positionView.z.negate()
  const near = smoothstep(35, 150, distance).oneMinus()
  const mid = smoothstep(180, 700, distance).oneMinus()

  // Ripples carried by the stream. Carried for ever they would shear into streaks, so there are two sets, each
  // carried for a few seconds and then begun again, one fading in while the other fades out.
  const span = 3.2
  const slopes = (at: V2, age: F): V2 => {
    const broad = vec2(mx_noise_float(vec3(at.mul(0.55), age.mul(0.3))), mx_noise_float(vec3(at.mul(0.55).add(31.7), age.mul(0.3).add(5))))
    const fine = vec2(mx_noise_float(vec3(at.mul(2.3), age.mul(0.7).add(2))), mx_noise_float(vec3(at.mul(2.3).add(17.1), age.mul(0.7).add(9))))
    const finest = vec2(mx_noise_float(vec3(at.mul(7.1), age.mul(1.3))), mx_noise_float(vec3(at.mul(7.1).add(3.3), age.mul(1.3).add(4))))
    return broad.mul(0.075).mul(mid).add(fine.mul(0.06).mul(near)).add(finest.mul(0.035).mul(near))
  }
  const first = time.div(span).fract()
  const second = time.div(span).add(0.5).fract()
  const share = first.mul(2).sub(1).abs().oneMinus()
  const carried = slopes(p.sub(stream.mul(first.sub(0.5).mul(span))), time).mul(share).add(slopes(p.sub(stream.mul(second.sub(0.5).mul(span))).add(41.3), time.add(20)).mul(share.oneMinus()))

  // The wind's wavelets: a few trains of waves each going its own way a little off the wind, short ones steeper and quicker.
  let wind: V2 = vec2(0, 0)
  for (const [dx, dz, long, part] of [[0.82, 0.57, 9.5, 1], [0.6, 0.8, 4.3, 0.8], [0.95, 0.3, 2.1, 0.55], [0.42, 0.91, 1.15, 0.35]] as Array<[number, number, number, number]>) {
    const k = (Math.PI * 2) / long
    const phase = p.x.mul(dx * k).add(p.y.mul(dz * k)).sub(time.mul(Math.sqrt(9.81 * k)))
    const fade = long < 3 ? near : mid
    wind = wind.add(vec2(dx, dz).mul(phase.cos().mul(0.02 * part * (long < 3 ? 1.6 : 1)).mul(fade)))
  }
  // A river is ruffled more the faster it runs; a lake by the wind alone. In the shallows the bed holds the water flat.
  const shallows = smoothstep(0.02, 0.4, depth).mul(0.85).add(0.15)
  const rough = carried.mul(pace.mul(0.55).add(0.45)).add(wind.mul(mix(float(0.45), float(1), still)))
  const tilt = rough.mul(shallows)
  const normal = vec3(tilt.x.negate(), 1, tilt.y.negate()).normalize()
  material.normalNode = transformNormalToView(normal)

  // What lies under, seen through the surface. The ripples bend the line of sight, more where the water is deeper;
  // anything standing in front of the water is never dragged into it.
  const toEye = cameraPosition.sub(positionWorld).normalize()
  const bend = tilt.mul(WATER_LOOK.bends).mul(smoothstep(0, 0.6, depth)).div(distance.mul(0.06).add(1))
  const bent = screenUV.add(bend)
  const inFront = step(linearDepth(viewportDepthTexture(bent)), linearDepth())
  const seenAt = mix(bent, screenUV, inFront)
  const under = viewportSharedTexture(seenAt).rgb
  // The light crosses more water the flatter the line of sight.
  const through = depth.div(toEye.y.abs().max(0.3))
  const kept = exp(through.negate().mul(vec3(...WATER_LOOK.absorbs)))
  const clear = exp(through.mul(-WATER_LOOK.silt))

  // Foam: where quick water runs thin over the bed, and in streaks down the riffles.
  const along = stream.div(pace.max(0.01))
  const lanes = vec2(p.dot(along).mul(0.22).sub(time.mul(pace).mul(0.22)), p.dot(vec2(along.y.negate(), along.x)).mul(1.7))
  const broken = smoothstep(0.1, 0.55, mx_noise_float(vec3(lanes, 1.5)).mul(0.6).add(mx_noise_float(vec3(p.mul(5.5), time.mul(0.8))).mul(0.4)))
  const quick = smoothstep(1.1, 2, pace)
  const thin = smoothstep(0.03, 0.3, depth).oneMinus().mul(smoothstep(0.0, 0.03, depth))
  const foam = broken.mul(quick).mul(thin.mul(0.9).add(smoothstep(0.3, 0.75, depth).oneMinus().mul(0.25))).mul(near.mul(0.7).add(0.3)).clamp(0, 1)

  material.colorNode = mix(vec3(...WATER_LOOK.body), vec3(0.82, 0.84, 0.82), foam)
  material.backdropNode = under.mul(kept)
  material.backdropAlphaNode = clear.mul(foam.oneMinus())
  material.roughnessNode = mix(float(0.045), float(0.14), smoothstep(60, 500, distance)).add(foam.mul(0.5))
  // At its edge the water thins to nothing; there is no line where it begins.
  material.opacityNode = smoothstep(0.0, 0.035, attribute('depth', 'float'))
  material.mrtNode = mrt({ velocity: vec4(0, 0, 0, 0) })
  return material
}
