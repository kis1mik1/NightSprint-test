import { Box3, Group, InstancedMesh, Matrix4 } from 'three'

// Submit repetitions of the same façade primitive together. Keep the original geometry,
// materials, glass and per-instance transforms. Smaller cells retain useful frustum bounds.
export function batchSkyline(root, buildings) {
  const blocks = new Map(),
    inverse = root.matrixWorld.clone().invert()
  for (const { chunk, part } of buildings) {
    const sector = Math.floor(chunk.userData.station / 600)
    let block = blocks.get(sector)
    if (!block) {
      block = { node: new Group(), primitives: new Map() }
      root.add(block.node)
      blocks.set(sector, block)
    }
    part.traverse((mesh) => {
      if (!mesh.isInstancedMesh || mesh.instanceColor) return
      const key =
        mesh.geometry.attributes.position.id + '/' + mesh.geometry.index?.id + '/' + mesh.material.uuid
      const pieces = block.primitives.get(key) ?? []
      pieces.push(mesh)
      block.primitives.set(key, pieces)
    })
  }
  const combined = [],
    local = new Matrix4(),
    pose = new Matrix4()
  for (const { node, primitives } of blocks.values()) {
    for (const pieces of primitives.values()) {
      const first = pieces[0],
        count = pieces.reduce((sum, m) => sum + m.count, 0)
      const group = new InstancedMesh(first.geometry, first.material, count)
      group.layers.mask = first.layers.mask
      group.castShadow = first.castShadow
      group.receiveShadow = first.receiveShadow
      let index = 0
      for (const mesh of pieces) {
        local.multiplyMatrices(inverse, mesh.matrixWorld)
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, pose)
          pose.premultiply(local)
          group.setMatrixAt(index++, pose)
        }
        mesh.removeFromParent()
        mesh.dispose()
      }
      group.computeBoundingBox()
      group.computeBoundingSphere()
      node.add(group)
    }
    node.updateWorldMatrix(true, true)
    combined.push({ node, box: new Box3().setFromObject(node) })
  }
  return combined
}
