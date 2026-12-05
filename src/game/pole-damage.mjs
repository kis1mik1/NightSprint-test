import { BufferGeometry, Float32BufferAttribute, Matrix4, Mesh, Vector3 } from 'three'
import { bendPole } from './pole-bend.mjs'

// The GLB mast has long triangles from pavement to lantern. Insert rings in
// that shaft so a short section can crease while the cast base stays upright.
function splitAtHeight(polygon, y) {
  const lower = [],
    upper = []
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i],
      b = polygon[(i + 1) % polygon.length]
    if (a.y <= y) lower.push(a)
    if (a.y >= y) upper.push(a)
    if ((a.y - y) * (b.y - y) < 0) {
      const cross = a.clone().lerp(b, (y - a.y) / (b.y - a.y))
      lower.push(cross)
      upper.push(cross)
    }
  }
  return [lower, upper].filter((p) => p.length > 2)
}
export function damagedPole(source, instance, state, parent) {
  const local = new Matrix4()
    .makeTranslation(-state.foot.x, -state.foot.y, -state.foot.z)
    .multiply(source.matrixWorld)
    .multiply(instance)
  const buffer = source.geometry,
    attr = buffer.attributes.position,
    index = buffer.index,
    points = []
  const point = (i) => new Vector3().fromBufferAttribute(attr, index ? index.getX(i) : i).applyMatrix4(local)
  for (let i = 0, n = index?.count ?? attr.count; i < n; i += 3) {
    let bands = [[point(i), point(i + 1), point(i + 2)]]
    for (const level of [0.31, 0.45, 0.61, 0.8, 0.99]) {
      bands = bands.flatMap((p) =>
        p.some((v) => v.y < level) && p.some((v) => v.y > level) ? splitAtHeight(p, level) : [p]
      )
    }
    for (const band of bands)
      for (let k = 1; k + 1 < band.length; k++)
        for (const v of [band[0], band[k], band[k + 1]]) points.push(v.x, v.y, v.z)
  }
  const geo = new BufferGeometry(),
    pos = new Float32BufferAttribute(points, 3)
  geo.setAttribute('position', pos)
  const mesh = new Mesh(geo, source.material)
  mesh.position.copy(state.foot)
  mesh.layers.mask = source.layers.mask
  mesh.castShadow = true
  mesh.receiveShadow = true
  parent.add(mesh)
  mesh.updateMatrixWorld(true)
  let previous = -1
  return {
    update() {
      if (previous === state.angle) return
      previous = state.angle
      const d = state.direction
      for (let i = 0; i < pos.count; i++) {
        const x = points[3 * i],
          z = points[3 * i + 2],
          h = points[3 * i + 1],
          u = x * d.x + z * d.z
        const b = bendPole(h, state.angle),
          shift = b.shift + u * (Math.cos(b.tilt) - 1)
        pos.setXYZ(i, x + d.x * shift, Math.max(0, b.y - u * Math.sin(b.tilt)), z + d.z * shift)
      }
      pos.needsUpdate = true
      geo.computeVertexNormals()
      geo.computeBoundingSphere()
    }
  }
}
