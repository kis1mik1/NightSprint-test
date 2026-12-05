import * as T from 'three'
import { contactShadow } from './car-art'

// A separate photographic set keeps the selected car, paint and wheel geometry
// from this run. No additional GLB, physics body or database state is needed.
export function finishStage(source: T.Object3D, environment: T.Texture, asphalt: T.Texture) {
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(36, 1, 0.1, 80)
  scene.background = new T.Color(0x0b1724)
  scene.fog = new T.FogExp2(0x102334, 0.042)
  scene.environment = environment
  scene.environmentIntensity = 0.055
  const car = source.clone(true)
  car.position.set(0, 0, 0)
  car.quaternion.identity()
  const displayMaterials = new Map<T.MeshStandardMaterial, T.MeshStandardMaterial>()
  car.traverse((o) => {
    if (!(o instanceof T.Mesh) || !(o.material instanceof T.MeshStandardMaterial) || !o.material.envMap)
      return
    let finish = displayMaterials.get(o.material)
    if (!finish) {
      finish = o.material.clone()
      finish.onBeforeCompile = o.material.onBeforeCompile
      finish.customProgramCacheKey = o.material.customProgramCacheKey.bind(o.material)
      finish.envMapIntensity *= 0.58
      displayMaterials.set(o.material, finish)
    }
    o.material = finish
  })
  scene.add(car)
  const surface = new T.MeshStandardMaterial({
    color: 0x283641,
    roughness: 0.51,
    metalness: 0.13,
    roughnessMap: asphalt
  })
  const floor = new T.Mesh(new T.PlaneGeometry(60, 55), surface)
  floor.rotation.x = -Math.PI / 2
  floor.position.y = -0.018
  scene.add(floor)
  const shadow = contactShadow(2.6, 5.1)
  shadow.position.y = 0.006
  scene.add(shadow)
  scene.add(new T.HemisphereLight(0xc5deed, 0x443329, 0.48))
  const lamps: T.RectAreaLight[] = []
  function softbox(colour: number, power: number, w: number, h: number, x: number, y: number, z: number) {
    const light = new T.RectAreaLight(colour, power, w, h)
    light.position.set(x, y, z)
    light.lookAt(0, 0.55, 0)
    scene.add(light)
    lamps.push(light)
  }
  softbox(0xffbf94, 4.1, 5.2, 1.55, 3.8, 4.0, -3.6)
  softbox(0x67c7db, 4.8, 5.8, 1.05, -4.1, 3.2, 1.2)
  softbox(0xf3d3b8, 2.4, 4.6, 0.64, 0.2, 3.9, 3.5)
  const fixture = new T.BoxGeometry(1, 1, 1)
  const bronze = new T.MeshStandardMaterial({ color: 0x322c25, roughness: 0.65, metalness: 0.45 })
  const amber = new T.MeshBasicMaterial({ color: new T.Color(2.8, 1.12, 0.32) })
  const blue = new T.MeshBasicMaterial({ color: new T.Color(0.35, 1.35, 1.72) })
  function strip(x: number, y: number, z: number, w: number, h: number, d: number, mat: T.Material) {
    const mesh = new T.Mesh(fixture, mat)
    mesh.scale.set(w, h, d)
    mesh.position.set(x, y, z)
    scene.add(mesh)
  }
  for (const z of [3.7, 8.5, 15]) {
    strip(0, 3.8, z, 15, 0.23, 0.22, bronze)
    strip(0, 3.68, z, 13, 0.033, 0.062, z === 8.5 ? blue : amber)
    for (const x of [-7, 7]) {
      strip(x, 1.9, z, 0.18, 3.8, 0.22, bronze)
      strip(x, 0.022, z - 1.6, 0.035, 0.02, 3.1, x > 0 ? amber : blue)
    }
  }
  for (const z of [8.6, 15.1]) {
    strip(0, 0.35, z, 17, 0.7, 0.28, bronze)
    for (let i = -5; i <= 5; i++) strip(i * 1.48, 0.67, z - 0.16, 1.17, 0.028, 0.045, z > 10 ? blue : amber)
  }
  const aim = new T.Vector3(0, 0.63, 0)
  return {
    scene,
    camera,
    pose(w: number, h: number, time: number, reduced: boolean) {
      const t = reduced ? 1 : 1 - Math.exp(-time * 0.56)
      const angle = 0.94 - 0.28 * t
      camera.aspect = w / h
      camera.fov = 35 - 1.9 * t
      camera.setViewOffset(w, h, Math.round(w * (w / h < 1.45 ? 0.23 : 0.19)), 0, w, h)
      camera.position.set(Math.sin(angle) * 7.75, 1.6 - 0.42 * t, -Math.cos(angle) * 7.75)
      camera.lookAt(aim)
      camera.updateMatrixWorld()
    },
    dispose() {
      for (const material of displayMaterials.values()) material.dispose()
      floor.geometry.dispose()
      surface.dispose()
      fixture.dispose()
      bronze.dispose()
      amber.dispose()
      blue.dispose()
      shadow.material.map?.dispose()
      shadow.material.dispose()
      shadow.geometry.dispose()
      for (const lamp of lamps) lamp.dispose()
    }
  }
}
