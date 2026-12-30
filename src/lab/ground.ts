import { BufferAttribute, BufferGeometry, Group, Mesh, type Material, type Vector3 } from 'three/webgpu'
import { buildGroundTile, TILE_CELLS, TILE_STRIDES, tilesAcross } from '../world/build/ground'
import type { Terrain } from '../world/gen/types'

/** A tile is drawn at a level while the eye is nearer its middle than this, metres; the last level has no limit. */
const SWITCH = [900, 1900, 3600]
/** A level of a tile not drawn for this long, seconds, is let go; it is made again if the eye comes back. */
const KEEP = 40
/** Most tile levels made in one frame, so arriving somewhere new never costs a visible pause. */
const PER_FRAME = 3

interface Tile {
  tx: number
  tz: number
  x: number
  z: number
  levels: Array<Mesh | null>
  idle: number[]
  shown: number
}

/**
 * The ground, drawn as tiles that each pick their own level of detail by how far away they are, and
 * streamed: a tile's mesh at a level is built the first time that level is wanted and thrown away
 * once it has gone unused for a while. So what is held is the ground round the eye at the detail it
 * is seen at — a few megabytes — and not all four levels of all twelve kilometres. The far level of
 * every tile is small and is made at the start, so there is never a hole to see through.
 */
export class GroundTiles {
  readonly group = new Group()
  private readonly tiles: Tile[] = []
  /** Tile levels held at this moment, and how many have been made in all. */
  held = 0
  made = 0

  constructor(
    private readonly terrain: Terrain,
    private readonly material: Material,
  ) {
    const across = tilesAcross(terrain)
    const cell = terrain.size / (terrain.resolution - 1)
    const centre = (t: number): number => Math.min(terrain.size, (t + 0.5) * TILE_CELLS * cell) - terrain.size / 2
    const last = TILE_STRIDES.length - 1
    for (let tz = 0; tz < across; tz++) {
      for (let tx = 0; tx < across; tx++) {
        const tile: Tile = { tx, tz, x: centre(tx), z: centre(tz), levels: TILE_STRIDES.map(() => null), idle: TILE_STRIDES.map(() => 0), shown: last }
        tile.levels[last] = this.build(tile, last)
        tile.levels[last]!.visible = true
        this.tiles.push(tile)
      }
    }
  }

  private build(tile: Tile, level: number): Mesh {
    const arrays = buildGroundTile(this.terrain, tile.tx, tile.tz, TILE_STRIDES[level])
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(arrays.positions, 3))
    geometry.setAttribute('normal', new BufferAttribute(arrays.normals, 3))
    geometry.setAttribute('uv', new BufferAttribute(arrays.uvs, 2))
    if (arrays.colors) geometry.setAttribute('color', new BufferAttribute(arrays.colors, 3))
    geometry.setAttribute('shore', new BufferAttribute(arrays.shores ?? new Float32Array(arrays.positions.length / 3), 1))
    geometry.setIndex(new BufferAttribute(arrays.indices, 1))
    const mesh = new Mesh(geometry, this.material)
    mesh.receiveShadow = true
    mesh.visible = false
    this.group.add(mesh)
    this.held++
    this.made++
    return mesh
  }

  /** Chooses each tile's level for an eye at `eye`, makes what is newly needed, and lets go of what has not been for a while. */
  update(eye: Vector3, dt = 1 / 60): void {
    const last = TILE_STRIDES.length - 1
    let budget = PER_FRAME
    for (const tile of this.tiles) {
      const distance = Math.hypot(tile.x - eye.x, tile.z - eye.z)
      let level = SWITCH.length
      for (let k = 0; k < SWITCH.length; k++) {
        // A little slack either way, so a tile on the line does not flicker between two levels.
        if (distance < SWITCH[k] * (tile.shown <= k ? 1.06 : 1)) {
          level = k
          break
        }
      }
      // Wanted but not made yet: make it if this frame can afford to; until then the level shown stays.
      if (!tile.levels[level]) {
        if (budget > 0) {
          budget--
          tile.levels[level] = this.build(tile, level)
        } else level = tile.shown
      }
      if (level !== tile.shown) {
        tile.levels[tile.shown]!.visible = false
        tile.levels[level]!.visible = true
        tile.shown = level
      }
      for (let k = 0; k < last; k++) {
        const mesh = tile.levels[k]
        if (!mesh) continue
        tile.idle[k] = k === tile.shown ? 0 : tile.idle[k] + dt
        if (tile.idle[k] < KEEP) continue
        this.group.remove(mesh)
        mesh.geometry.dispose()
        tile.levels[k] = null
        tile.idle[k] = 0
        this.held--
      }
    }
  }
}
