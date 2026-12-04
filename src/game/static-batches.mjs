import { Matrix4, Mesh } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// Keep each 240 m visibility cell independent. The small architectural modules
// share materials but have distinct geometry, so hardware instancing alone still
// submits each storefront style, marking and lamp fitting separately.
export function batchStreetFurniture(root, chunks) {
  root.updateMatrixWorld(true)
  const local = new Matrix4(),
    instance = new Matrix4(),
    matrix = new Matrix4()
  const retired = new Set()
  for (const chunk of chunks) {
    const inverse = chunk.matrixWorld.clone().invert()
    const groups = new Map()
    chunk.traverse((n) => {
      if (
        n.userData.architecture ||
        n.userData.breakable ||
        !n.isInstancedMesh ||
        n.instanceColor ||
        n.material.transparent ||
        n.geometry.userData.coastalLod !== undefined ||
        !n.geometry.index
      )
        return
      const group = groups.get(n.material) ?? []
      group.push(n)
      groups.set(n.material, group)
    })
    for (const [material, meshes] of groups) {
      const size = meshes.reduce((sum, n) => sum + n.count * n.geometry.attributes.position.count, 0)
      if (meshes.length < 3 || size > 42000) continue
      const pieces = []
      for (const n of meshes) {
        local.multiplyMatrices(inverse, n.matrixWorld)
        for (let i = 0; i < n.count; i++) {
          n.getMatrixAt(i, instance)
          const copy = n.geometry.clone()
          // roomPosition always stays in the original window's local coordinates.
          if (copy.hasAttribute('roomPosition'))
            copy.setAttribute('roomPosition', n.geometry.attributes.position)
          copy.applyMatrix4(matrix.multiplyMatrices(local, instance))
          pieces.push(copy)
        }
      }
      const geometry = mergeGeometries(pieces)
      for (const part of pieces) part.dispose()
      if (!geometry) continue
      const batch = new Mesh(geometry, material)
      batch.layers.mask = meshes[0].layers.mask
      batch.castShadow = meshes[0].castShadow
      batch.receiveShadow = meshes[0].receiveShadow
      geometry.computeBoundingSphere()
      chunk.add(batch)
      for (const n of meshes) {
        retired.add(n.geometry)
        n.removeFromParent()
        n.dispose()
      }
    }
  }
  return retired
}
