import {
  BufferGeometry,
  Float32BufferAttribute,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  DoubleSide,
  Vector3
} from 'three'

// Only the struck instance gets its own vertices. All intact stops keep the GLB's instancing.
export function damagedShelter(source, instance, state, parent) {
  const matrix = new Matrix4().multiplyMatrices(source.matrixWorld, instance)
  const local = new Matrix4().makeTranslation(-state.foot.x, -state.foot.y, -state.foot.z).multiply(matrix)
  const glass = source.material.name === 'MI_BusStopWindows'
  const span = new Vector3(0, 0, 1).transformDirection(local),
    strike = state.strike
  const end = Math.max(-1, Math.min(1, (strike.x * span.x + strike.z * span.z) / 1.7))
  const dir = state.direction
  function fold(x, y, z, angle) {
    const along = (x * span.x + z * span.z) / 2
    const weight = 0.88 + 0.22 * end * Math.max(-1, Math.min(1, along))
    const a = angle * weight,
      h = Math.max(0, y - 0.12),
      level = Math.min(1, h / state.height)
    return {
      shift: h * 0.85 * Math.sin(a) + 0.21 * Math.sin(Math.PI * level) * Math.sin(a),
      y: y - h * (1 - Math.cos(a))
    }
  }
  let geometry,
    material = source.material
  const fragments = []
  if (glass) {
    source.geometry.computeBoundingBox()
    const { min, max } = source.geometry.boundingBox,
      middle = (min.z + max.z) / 2
    const points = [],
      nx = 7,
      ny = 8
    // The exported stop has two panes with a mullion between them.
    const centers = [(min.z + middle) / 2, (max.z + middle) / 2].map((z) =>
      new Vector3((min.x + max.x) / 2, (min.y + max.y) / 2, z).applyMatrix4(local)
    )
    const closest = centers[0].distanceToSquared(strike) < centers[1].distanceToSquared(strike) ? 0 : 1
    for (let pane = 0; pane < 2; pane++) {
      const z0 = pane ? middle + 0.04 : min.z,
        z1 = pane ? max.z : middle - 0.04
      const point = (i, j) => {
        const seed = Math.sin(i * 31.7 + j * 47.3)
        const u = (i + (i > 0 && i < nx ? 0.22 * seed : 0)) / nx,
          v = (j + (j > 0 && j < ny ? 0.18 * seed : 0)) / ny
        return new Vector3((min.x + max.x) / 2, min.y + v * (max.y - min.y), z0 + u * (z1 - z0)).applyMatrix4(
          local
        )
      }
      for (let i = 0; i < nx; i++)
        for (let j = 0; j < ny; j++) {
          const a = point(i, j),
            b = point(i + 1, j),
            c = point(i, j + 1),
            d = point(i + 1, j + 1)
          for (const tri of [
            [a, b, c],
            [b, d, c]
          ]) {
            const center = tri[0]
              .clone()
              .add(tri[1])
              .add(tri[2])
              .multiplyScalar(1 / 3)
            fragments.push({
              center,
              broken: pane === closest || state.impact > 22,
              delay: Math.min(0.18, center.distanceTo(strike) * 0.035) + (pane === closest ? 0 : 0.1)
            })
            for (const v of tri) points.push(v.x, v.y, v.z)
          }
        }
    }
    geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(points, 3))
    material = new MeshStandardMaterial({
      color: 0x9caead,
      metalness: 0.31,
      roughness: 0.27,
      transparent: true,
      opacity: 0.46,
      side: DoubleSide
    })
  } else geometry = source.geometry.clone().applyMatrix4(local)
  const mesh = new Mesh(geometry, material)
  mesh.position.copy(state.foot)
  mesh.layers.mask = source.layers.mask
  mesh.castShadow = !glass
  mesh.receiveShadow = true
  parent.add(mesh)
  mesh.updateMatrixWorld(true)
  const pos = geometry.attributes.position,
    rest = pos.clone()
  let previous = -1,
    previousTime = -1
  return {
    dispose() {
      if (glass) material.dispose()
    },
    update() {
      const t = Math.min(state.age, 1.8)
      if (previous === state.angle && (!glass || previousTime === t)) return
      previous = state.angle
      previousTime = t
      for (let i = 0; i < pos.count; i++) {
        const x = rest.getX(i),
          y = rest.getY(i),
          z = rest.getZ(i)
        const n = Math.floor(i / 3),
          piece = glass ? fragments[n] : null
        if (piece?.broken && t > piece.delay) {
          const c = piece.center,
            seed = Math.sin(n * 17.83),
            age = t - piece.delay
          const fall = Math.min(age, Math.sqrt(Math.max(0.01, (2 * c.y) / 9.81)))
          const settle = Math.min(1, fall * 4),
            spread = fall * (0.58 + 0.24 * seed)
          const launch = fold(c.x, c.y, c.z, Math.min(state.angle, piece.delay * 1.6)).shift
          const driftX = dir.x * (spread + launch) + dir.z * seed * fall * 0.45,
            driftZ = dir.z * (spread + launch) - dir.x * seed * fall * 0.45
          pos.setXYZ(
            i,
            c.x + driftX + (x - c.x) * 0.69,
            c.y - 4.905 * fall * fall + 0.016 + (y - c.y) * (1 - settle) * 0.64,
            c.z + driftZ + (z - c.z) * 0.69 + (y - c.y) * settle * (0.4 + 0.2 * seed)
          )
        } else {
          const b = fold(x, y, z, state.angle)
          pos.setXYZ(i, x + dir.x * b.shift, b.y, z + dir.z * b.shift)
        }
      }
      pos.needsUpdate = true
      geometry.computeVertexNormals()
      geometry.computeBoundingSphere()
    }
  }
}
