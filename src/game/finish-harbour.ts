import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { racingCourse as route } from './track'

export async function finishHarbour() {
  const root = new T.Group(),
    end = route.at(route.length)
  root.position.set(end.x, end.y, -end.z)
  root.rotation.y = -Math.atan2(end.fx, end.fz)
  const unit = new T.BoxGeometry(1, 1, 1),
    dummy = new T.Object3D()
  const steel = new T.MeshStandardMaterial({ color: 0x68594d, roughness: 0.65, metalness: 0.48 })
  const quay = new T.MeshStandardMaterial({ color: 0x566268, roughness: 0.73 })
  const amber = new T.MeshBasicMaterial({ color: new T.Color(2.2, 0.83, 0.21) })
  const white = new T.MeshBasicMaterial({ color: new T.Color(0.85, 1.8, 2.1) })
  const groups = new Map<T.Material, T.Matrix4[]>()
  function box(x: number, y: number, z: number, w: number, h: number, d: number, m: T.Material, angle = 0) {
    dummy.position.set(x, y, z)
    dummy.scale.set(w, h, d)
    dummy.rotation.z = angle
    dummy.updateMatrix()
    if (!groups.has(m)) groups.set(m, [])
    groups.get(m)!.push(dummy.matrix.clone())
  }
  // The working quays sit outside the existing barriers, along the final straight.
  for (const side of [-1, 1]) {
    box(side * 34, -1.7, -9, 46, 2, 378, quay)
    for (let i = 0; i < 14; i++) {
      const z = 155 - i * 25
      box(side * 15.3, 1.64, z, 0.16, 4.7, 0.16, steel)
      box(side * 15.3, 4, z, 1.2, 0.11, 0.51, side < 0 ? white : amber)
    }
  }
  for (let n = 0; n < 9; n++) {
    const z = 150 - n * 39
    box(-21, 2.4, z, 0.15, 6.2, 0.15, steel)
    box(-21, 5.55, z, 1.3, 0.12, 0.65, n % 2 === 0 ? white : amber)
  }
  const cargo = (
    await new GLTFLoader().loadAsync(new URL('assets/garage/street/container.glb', document.baseURI).href)
  ).scene
  cargo.updateMatrixWorld(true)
  const bounds = new T.Box3().setFromObject(cargo),
    size = bounds.getSize(new T.Vector3()),
    center = bounds.getCenter(new T.Vector3())
  const fit = 6.05 / Math.max(size.x, size.z),
    poses: T.Matrix4[] = []
  for (const side of [-1, 1])
    for (let row = 0; row < 3; row++)
      for (let n = 0; n < 10; n++) {
        if ((n + row * 2) % 7 === 0) continue
        for (let k = 0; k < (n % 3 === 0 ? 2 : 1); k++) {
          const x = side * (21 + row * 6.8),
            z = 147 - n * 29 + row * 3.1
          dummy.rotation.set(0, size.x > size.z ? Math.PI * 0.5 : 0, 0)
          dummy.scale.setScalar(fit)
          const bottom = new T.Vector3(center.x, bounds.min.y, center.z)
            .multiplyScalar(fit)
            .applyQuaternion(dummy.quaternion)
          dummy.position.set(x, -0.7 + k * size.y * fit, z).sub(bottom)
          dummy.updateMatrix()
          poses.push(dummy.matrix.clone())
        }
      }
  cargo.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    const mesh = new T.InstancedMesh(o.geometry, o.material, poses.length)
    poses.forEach((m, i) => {
      mesh.setMatrixAt(i, new T.Matrix4().multiplyMatrices(m, o.matrixWorld))
      mesh.setColorAt(i, new T.Color([0x99aeb1, 0xc1896c, 0x749499, 0x929aa9][Math.floor(i / 2) % 4]))
    })
    mesh.layers.enable(1)
    root.add(mesh)
  })
  // Twin rails, inclined braces, trolley and suspended spreader of a quay crane.
  for (const z of [-55, -36]) {
    for (const x of [-22, -44]) {
      box(x, 7.3, z, 0.72, 16, 0.72, steel)
      box(x + 3.1, 9.3, z, 0.29, 9, 0.35, steel, -0.76)
    }
    box(-33, 15.4, z, 32, 1, 0.85, steel)
    box(-33, 15.96, z, 31, 0.08, 0.23, amber)
  }
  box(-22, 15.4, -45.5, 0.75, 0.9, 20, steel)
  box(-44, 15.4, -45.5, 0.75, 0.9, 20, steel)
  const carriage = new T.Group(),
    cable = new T.Mesh(unit, steel),
    hook = new T.Mesh(unit, amber)
  const wheelhouse = new T.Mesh(unit, quay)
  wheelhouse.scale.set(2.5, 1.7, 3)
  carriage.add(wheelhouse, cable, hook)
  root.add(carriage)
  for (const [mat, parts] of groups) {
    const mesh = new T.InstancedMesh(unit, mat, parts.length)
    parts.forEach((m, i) => mesh.setMatrixAt(i, m))
    mesh.layers.enable(1)
    root.add(mesh)
  }
  return {
    root,
    update(s: number, t: number) {
      root.visible = s > route.length - 690
      if (!root.visible) return
      carriage.position.set(-33 + 7 * Math.sin(t * 0.16), 15.15, -45.5)
      const drop = 4.2 + 1.3 * Math.sin(t * 0.29)
      cable.scale.set(0.07, drop, 0.07)
      cable.position.y = -drop * 0.5
      hook.scale.set(3.0, 0.22, 1.4)
      hook.position.y = -drop
    }
  }
}
