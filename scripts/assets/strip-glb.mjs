// Keeps the shapes of a binary glTF and nothing else: no images, textures, materials, cameras or
// extensions. Usage: node scripts/assets/strip-glb.mjs <source.glb> <output.glb>
import { readFileSync, writeFileSync } from 'node:fs'

const [source, output] = process.argv.slice(2)
if (!source || !output) {
  console.error('usage: strip-glb.mjs <source.glb> <output.glb>')
  process.exit(1)
}

const file = readFileSync(source)
if (file.readUInt32LE(0) !== 0x46546c67) throw new Error('not a binary glTF')
const jsonLength = file.readUInt32LE(12)
const gltf = JSON.parse(file.subarray(20, 20 + jsonLength).toString('utf8'))
const binStart = 20 + jsonLength + 8
const bin = file.subarray(binStart, binStart + file.readUInt32LE(20 + jsonLength))

const KEPT = ['POSITION', 'NORMAL']
const accessors = []
const views = []
const chunks = []
let length = 0

const keep = (index) => {
  const accessor = gltf.accessors[index]
  const view = gltf.bufferViews[accessor.bufferView]
  if (view.byteStride) throw new Error('interleaved buffers are not handled')
  const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[accessor.type]
  const width = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[accessor.componentType]
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
  const bytes = bin.subarray(start, start + accessor.count * size * width)
  const padded = Buffer.alloc(Math.ceil(bytes.length / 4) * 4)
  bytes.copy(padded)
  views.push({ buffer: 0, byteOffset: length, byteLength: bytes.length })
  chunks.push(padded)
  length += padded.length
  const { bufferView: _view, byteOffset: _offset, sparse: _sparse, ...rest } = accessor
  accessors.push({ ...rest, bufferView: views.length - 1 })
  return accessors.length - 1
}

const meshes = gltf.meshes.map((mesh) => ({
  name: mesh.name,
  primitives: mesh.primitives.map((primitive) => ({
    attributes: Object.fromEntries(KEPT.filter((name) => name in primitive.attributes).map((name) => [name, keep(primitive.attributes[name])])),
    ...(primitive.indices === undefined ? {} : { indices: keep(primitive.indices) }),
    mode: primitive.mode ?? 4,
  })),
}))

const nodes = gltf.nodes.map(({ name, mesh, children, translation, rotation, scale, matrix }) =>
  Object.fromEntries(Object.entries({ name, mesh, children, translation, rotation, scale, matrix }).filter(([, value]) => value !== undefined)),
)

const stripped = {
  asset: { version: '2.0' },
  scene: 0,
  scenes: [{ nodes: gltf.scenes[gltf.scene ?? 0].nodes }],
  nodes,
  meshes,
  accessors,
  bufferViews: views,
  buffers: [{ byteLength: length }],
}

let json = Buffer.from(JSON.stringify(stripped), 'utf8')
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)])
const header = Buffer.alloc(12)
header.writeUInt32LE(0x46546c67, 0)
header.writeUInt32LE(2, 4)
header.writeUInt32LE(12 + 8 + json.length + 8 + length, 8)
const jsonHead = Buffer.alloc(8)
jsonHead.writeUInt32LE(json.length, 0)
jsonHead.writeUInt32LE(0x4e4f534a, 4)
const binHead = Buffer.alloc(8)
binHead.writeUInt32LE(length, 0)
binHead.writeUInt32LE(0x004e4942, 4)
writeFileSync(output, Buffer.concat([header, jsonHead, json, binHead, ...chunks]))
console.log(`${output}: ${meshes.length} meshes, ${12 + 8 + json.length + 8 + length} bytes`)
