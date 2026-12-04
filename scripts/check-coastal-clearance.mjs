// Visual scenery can cross the road even when the physics car completes a lap.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { Box3, Matrix4, Quaternion, Vector3 } from 'three'
import { OBB } from 'three/addons/math/OBB.js'

const base = new URL('../public/assets/coastal-sprint/', import.meta.url)
const scene = fs.readFileSync(new URL('coastal.glb', base))
const length = scene.readUInt32LE(12)
const gltf = JSON.parse(scene.toString('utf8', 20, 20 + length))
const { rows } = JSON.parse(fs.readFileSync(new URL('route/survey.json', base)))
const props = [],
  boards = [],
  point = new Vector3(),
  nearest = new Vector3()
function attribute(id, width) {
  const a = gltf.accessors[id],
    v = gltf.bufferViews[a.bufferView]
  assert.equal(a.componentType, 5126)
  assert.equal(v.byteStride ?? width * 4, width * 4)
  return new Float32Array(
    scene.buffer,
    scene.byteOffset + 28 + length + (v.byteOffset ?? 0) + (a.byteOffset ?? 0),
    a.count * width
  )
}
for (const chunk of gltf.nodes.filter((n) => n.extras?.station !== undefined)) {
  const origin = new Vector3(...chunk.translation)
  for (const id of chunk.children) {
    const node = gltf.nodes[id],
      mesh = gltf.meshes[node.mesh],
      name = mesh.name
    if (!/^(building|Storefront|busstop|foodcart|Coastal_board|BoulevardLamp)/.test(name)) continue
    const bounds = new Box3()
    for (const primitive of mesh.primitives) {
      const a = gltf.accessors[primitive.attributes.POSITION]
      bounds.expandByPoint(new Vector3(...a.min))
      bounds.expandByPoint(new Vector3(...a.max))
    }
    const attrs = node.extensions?.EXT_mesh_gpu_instancing?.attributes
    const positions = attrs ? attribute(attrs.TRANSLATION, 3) : node.translation
    const rotations = attrs ? attribute(attrs.ROTATION, 4) : node.rotation
    const scales = attrs ? attribute(attrs.SCALE, 3) : node.scale
    for (let i = 0; i < positions.length / 3; i++) {
      const move = new Vector3().fromArray(positions, i * 3).add(origin)
      const rotate = new Quaternion().fromArray(rotations, i * 4),
        scale = new Vector3().fromArray(scales, i * 3)
      const centre = bounds.getCenter(new Vector3()).multiply(scale).applyQuaternion(rotate).add(move)
      const half = bounds.getSize(new Vector3()).multiply(scale).multiplyScalar(0.5)
      const box = new OBB(centre, half)
      box.rotation.setFromMatrix4(new Matrix4().makeRotationFromQuaternion(rotate))
      if (name.startsWith('Coastal_board')) boards.push({ box, name: node.name })
      else props.push({ box, name })
    }
  }
}
assert(boards.length && props.length)
for (const { box, name } of props) {
  if (name === 'BoulevardLamp') continue // Lamp arms can overhang the lane above the vehicle.
  const radius = box.halfSize.length()
  for (const [station, x, , z, , width] of rows) {
    if (Math.abs(x - box.center.x) > radius + width / 2 || Math.abs(z - box.center.z) > radius + width / 2)
      continue
    point.set(x, box.center.y, z)
    box.clampPoint(point, nearest)
    assert(nearest.distanceTo(point) > width / 2, `${name} overlaps the road near ${Math.round(station)} m`)
  }
}
for (const board of boards)
  for (const prop of props) {
    assert(!board.box.intersectsOBB(prop.box), `${board.name} intersects ${prop.name}`)
  }
console.log(
  `Checked ${rows.length} road sections, ${props.length} street objects and ${boards.length} turn boards`
)
