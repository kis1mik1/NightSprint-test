import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { track } from '../../shared/catalog'

export type Placement = { file: string; scale: number; yaw: number; position: [number, number, number] }
type WorldArt = { trackId: string; gantry: string }
export function asset(file: string) {
  const base = new URL('assets/', document.baseURI)
  const url = new URL(file, base)
  if (!url.href.startsWith(base.href)) throw Error('Файл должен находиться в assets')
  return url.href
}
let cached: Promise<WorldArt> | undefined
export function worldArt() {
  return (cached ??= fetch(asset('world.json'))
    .then(async (response) => {
      if (!response.ok) throw Error('Манифест окружения недоступен')
      const manifest: WorldArt = await response.json()
      if (manifest.trackId !== track.id) throw Error('Идентификаторы геометрии и трассы различаются')
      return manifest
    })
    .catch((error) => {
      cached = undefined
      throw error
    }))
}
export async function importSet(scene: T.Scene, descriptor: Placement | null) {
  if (!descriptor) return
  const root = (await new GLTFLoader().loadAsync(asset(descriptor.file))).scene
  root.scale.multiplyScalar(descriptor.scale)
  root.rotation.y += descriptor.yaw
  root.position.fromArray(descriptor.position)
  root.traverse((obj) => {
    if (obj instanceof T.Mesh) {
      obj.castShadow = true
      obj.receiveShadow = true
    }
  })
  scene.add(root)
  return root
}
export async function environment(renderer: T.WebGLRenderer, scene: T.Scene, file: string | null) {
  const pmrem = new T.PMREMGenerator(renderer)
  try {
    if (file) {
      const loader = file.toLowerCase().endsWith('.exr') ? new EXRLoader() : new HDRLoader()
      const texture = await loader.loadAsync(asset(file))
      try {
        const target = pmrem.fromEquirectangular(texture)
        scene.environment = target.texture
        return target
      } finally {
        texture.dispose()
      }
    }
    const studio = new RoomEnvironment()
    try {
      const target = pmrem.fromScene(studio, 0.04)
      scene.environment = target.texture
      return target
    } finally {
      studio.dispose()
    }
  } finally {
    pmrem.dispose()
  }
}
export function instanceArt(root: T.Object3D, placements = [new T.Matrix4()]) {
  root.updateMatrixWorld(true)
  const batches = new Map<T.BufferGeometry, Map<T.Material | T.Material[], T.Matrix4[]>>()
  root.traverse((obj) => {
    if (!(obj instanceof T.Mesh)) return
    const mats = batches.get(obj.geometry) ?? new Map()
    const matrices = mats.get(obj.material) ?? []
    for (const pose of placements) {
      const world = new T.Matrix4().multiplyMatrices(pose, obj.matrixWorld)
      if (obj instanceof T.InstancedMesh) {
        const local = new T.Matrix4()
        for (let i = 0; i < obj.count; i++) {
          obj.getMatrixAt(i, local)
          matrices.push(world.clone().multiply(local))
        }
        obj.dispose()
      } else matrices.push(world)
    }
    mats.set(obj.material, matrices)
    batches.set(obj.geometry, mats)
  })
  const group = new T.Group()
  for (const [geo, mats] of batches)
    for (const [mat, matrices] of mats) {
      const mesh = new T.InstancedMesh(geo, mat, matrices.length)
      matrices.forEach((m, i) => mesh.setMatrixAt(i, m))
      mesh.receiveShadow = true
      mesh.castShadow = true
      group.add(mesh)
    }
  root.removeFromParent()
  return group
}
