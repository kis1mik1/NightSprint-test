import { Body, Trimesh, Vec3 } from 'cannon-es'

// cannon-es 0.20 stores triangles straddling a split at the parent node.
// A broad shoulder can leave hundreds of distant faces in the same node.
// Preserve Cannon's octree and exact narrow phase, with cached triangle bounds
// and early rejection of non-overlapping branches for both wheel and chassis queries.
export function staticSurface(vertices, indices) {
  const mesh = new Trimesh(vertices, indices)
  const bounds = new Float32Array(indices.length * 2)
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.indices[i] * 3,
      b = mesh.indices[i + 1] * 3,
      c = mesh.indices[i + 2] * 3
    for (let k = 0; k < 3; k++) {
      const av = mesh.vertices[a + k],
        bv = mesh.vertices[b + k],
        cv = mesh.vertices[c + k]
      bounds[2 * i + k] = Math.min(av, bv, cv)
      bounds[2 * i + k + 3] = Math.max(av, bv, cv)
    }
  }
  const stack = []
  mesh.tree.aabbQuery = function (box, result) {
    const lo = box.lowerBound,
      hi = box.upperBound
    stack.push(this)
    while (stack.length) {
      const node = stack.pop()
      if (!node.aabb.overlaps(box)) continue
      for (const face of node.data) {
        const i = face * 6
        if (
          bounds[i] <= hi.x &&
          bounds[i + 3] >= lo.x &&
          bounds[i + 1] <= hi.y &&
          bounds[i + 4] >= lo.y &&
          bounds[i + 2] <= hi.z &&
          bounds[i + 5] >= lo.z
        )
          result.push(face)
      }
      for (const child of node.children) stack.push(child)
    }
    return result
  }
  return mesh
}

// The survey stores an XYZ pair of road edges at each station. Adjacent tiles share one complete row.
export function addCoastalRoad(world, route, { material, collisionFilterGroup = 2 } = {}) {
  const tiles = [],
    rows = route.rows,
    rowsPerTile = 100
  for (let start = 0; start < rows.length - 1; start += rowsPerTile) {
    const end = Math.min(start + rowsPerTile, rows.length - 1)
    const origin = new Vec3(...rows[start].slice(1, 4)),
      vertices = [],
      indices = []
    for (let i = start; i <= end; i++) {
      const row = rows[i]
      for (const column of [6, 9])
        vertices.push(row[column] - origin.x, row[column + 1] - origin.y, row[column + 2] - origin.z)
      if (i < end) {
        const a = (i - start) * 2
        indices.push(a, a + 3, a + 2, a, a + 1, a + 3)
      }
    }
    const mesh = staticSurface(vertices, indices)
    mesh.collisionFilterGroup = collisionFilterGroup
    const body = new Body({ mass: 0, material, shape: mesh, position: origin, collisionFilterGroup })
    tiles.push({ from: rows[start][0], to: rows[end][0], body })
  }
  function update(station) {
    const stations = Array.isArray(station) ? station : [station]
    for (const { from, to, body } of tiles) {
      const active = stations.some((s) => s >= from - 135 && s <= to + 135)
      if (active && !body.world) world.addBody(body)
      if (!active && body.world) world.removeBody(body)
    }
  }
  update(0)
  return {
    update,
    dispose() {
      for (const { body } of tiles) if (body.world) world.removeBody(body)
    }
  }
}
