import { generateWorld } from '../world/gen/world'

const scope = self as unknown as { onmessage: ((event: MessageEvent<{ seed: number }>) => void) | null; postMessage(message: unknown, transfer: Transferable[]): void }

scope.onmessage = (event) => {
  const world = generateWorld(event.data.seed)
  const buffers = new Set<ArrayBufferLike>([world.terrain.height.buffer, world.terrain.city.buffer, world.terrain.rock.buffer])
  if (world.terrain.gate) buffers.add(world.terrain.gate.buffer)
  if (world.terrain.crag) buffers.add(world.terrain.crag.buffer)
  if (world.terrain.water) buffers.add(world.terrain.water.buffer)
  for (const road of world.roads) for (const array of [road.x, road.y, road.z, road.curvature, road.bank, road.carriage, road.city, road.wear, road.sand]) buffers.add(array.buffer)
  for (const track of [...world.tracks, ...world.streets]) for (const array of [track.x, track.y, track.z]) buffers.add(array.buffer)
  scope.postMessage(world, [...buffers] as Transferable[])
}
