// Sweep a vehicle-height volume along every road segment, testing glTF triangles
// in the local road frame. A bridge deck and a tree crown can safely pass overhead.
import fs from 'node:fs'
import { Box3, Matrix4, Quaternion, Triangle, Vector3 } from 'three'

const asset = new URL('../public/assets/coastal-sprint/', import.meta.url)
const packed = fs.readFileSync(new URL('coastal.glb', asset)),
  size = packed.readUInt32LE(12)
const g = JSON.parse(packed.toString('utf8', 20, 20 + size))
const { rows } = JSON.parse(fs.readFileSync(new URL('route/survey.json', asset)))
const grid = new Map(),
  cellSize = 40
function visitGrid(box, visit) {
  for (let x = Math.floor(box.min.x / cellSize); x <= Math.floor(box.max.x / cellSize); x++)
    for (let z = Math.floor(box.min.z / cellSize); z <= Math.floor(box.max.z / cellSize); z++)
      visit(x + ',' + z)
}
const worldUp = new Vector3(0, 1, 0)
for (let i = 1; i < rows.length; i++) {
  const a = rows[i - 1],
    b = rows[i],
    p = new Vector3(...a.slice(1, 4)),
    q = new Vector3(...b.slice(1, 4))
  const back = p.clone().sub(q).normalize(),
    right = new Vector3().crossVectors(worldUp, back).normalize()
  const up = new Vector3().crossVectors(back, right)
  const pose = new Matrix4().makeBasis(right, up, back).setPosition(p.clone().lerp(q, 0.5))
  const width = Math.min(a[5], b[5]) / 2 - 0.04,
    depth = p.distanceTo(q) / 2
  // Leave the paint and drainage joints on the surface, and keep both full lanes.
  const box = new Box3(new Vector3(-width, 0.1, -depth), new Vector3(width, 3.2, depth))
  const extent = box.clone().applyMatrix4(pose),
    cell = { box, extent, inverse: pose.invert(), station: a[0] }
  visitGrid(extent, (key) => {
    if (!grid.has(key)) grid.set(key, [])
    grid.get(key).push(cell)
  })
}
function accessor(id, width) {
  const a = g.accessors[id],
    v = g.bufferViews[a.bufferView]
  const Type = { 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType]
  if (!Type || (v.byteStride && v.byteStride !== width * Type.BYTES_PER_ELEMENT))
    throw Error('Unsupported accessor ' + id)
  return new Type(
    packed.buffer,
    packed.byteOffset + 28 + size + (v.byteOffset ?? 0) + (a.byteOffset ?? 0),
    a.count * width
  )
}
const meshes = g.meshes.map((m) =>
  m.primitives.map((p) => {
    const a = g.accessors[p.attributes.POSITION],
      xyz = accessor(p.attributes.POSITION, 3)
    return {
      xyz,
      indices: p.indices === undefined ? null : accessor(p.indices, 1),
      material: g.materials[p.material].name,
      bounds: new Box3(new Vector3(...a.min), new Vector3(...a.max))
    }
  })
)
const matrix = new Matrix4(),
  triangle = new Triangle(),
  v = new Vector3(),
  extent = new Box3()
function hits(primitive, transform, cell) {
  matrix.multiplyMatrices(cell.inverse, transform)
  if (!extent.copy(primitive.bounds).applyMatrix4(matrix).intersectsBox(cell.box)) return false
  const { indices, xyz } = primitive,
    n = indices ? indices.length : xyz.length / 3
  for (let i = 0; i < n; i += 3) {
    triangle.a.fromArray(xyz, (indices ? indices[i] : i) * 3).applyMatrix4(matrix)
    triangle.b.fromArray(xyz, (indices ? indices[i + 1] : i + 1) * 3).applyMatrix4(matrix)
    triangle.c.fromArray(xyz, (indices ? indices[i + 2] : i + 2) * 3).applyMatrix4(matrix)
    if (cell.box.intersectsTriangle(triangle)) return true
  }
  return false
}
const failures = new Map(),
  pose = new Matrix4(),
  rotation = new Quaternion(),
  scale = new Vector3()
let count = 0
for (const chunk of g.nodes.filter((n) => n.extras?.station !== undefined)) {
  const origin = new Vector3(...chunk.translation)
  for (const id of chunk.children) {
    const node = g.nodes[id],
      name = g.meshes[node.mesh].name,
      attrs = node.extensions?.EXT_mesh_gpu_instancing?.attributes
    const pos = attrs ? accessor(attrs.TRANSLATION, 3) : (node.translation ?? [0, 0, 0])
    const rot = attrs ? accessor(attrs.ROTATION, 4) : (node.rotation ?? [0, 0, 0, 1])
    const scales = attrs ? accessor(attrs.SCALE, 3) : (node.scale ?? [1, 1, 1])
    for (let i = 0; i < pos.length / 3; i++) {
      count++
      pose.compose(
        v.fromArray(pos, i * 3).add(origin),
        rotation.fromArray(rot, i * 4),
        scale.fromArray(scales, i * 3)
      )
      for (const prim of meshes[node.mesh]) {
        const bounds = prim.bounds.clone().applyMatrix4(pose),
          candidates = new Set()
        visitGrid(bounds, (key) => {
          for (const cell of grid.get(key) ?? []) if (cell.extent.intersectsBox(bounds)) candidates.add(cell)
        })
        for (const cell of candidates)
          if (hits(prim, pose, cell)) {
            if (process.argv.includes('--placements'))
              console.log(
                'placement',
                node.name,
                i,
                pos[i * 3].toFixed(3),
                pos[i * 3 + 2].toFixed(3),
                Math.round(cell.station)
              )
            const key = name.replace(/^Terrain_\d+$/, 'Terrain') + '/' + prim.material
            if (!failures.has(key)) failures.set(key, new Set())
            failures.get(key).add(Math.round(cell.station))
          }
      }
    }
  }
}
console.log(`${count} scenery placements, ${rows.length - 1} road segments`)
for (const [key, stations] of failures) {
  const s = [...stations].sort((a, b) => a - b)
  console.log(key, s.length, 'sections, first:', s.slice(0, 12).join(', '), 'last:', s.at(-1))
}
if (failures.size) process.exitCode = 1
