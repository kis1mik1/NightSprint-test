import * as T from 'three'
import { Reflector } from 'three/addons/objects/Reflector.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js'
import { contactShadow, disposeArt, loadCar } from './car-art'
import type { Selection } from '../../shared/catalog'
import { asset, environment, importSet, instanceArt } from './world-art'
import { nightRenderer } from './night-render'
import { settings } from '../settings'

const location = 'garage/street/'
const lampPositions: [number, number][] = [
  [-8.8, 8.4],
  [13.8, 6.2],
  [-14, -7.4],
  [10, -12]
]
const carPosition = new T.Vector3(0, 0.002, 0)

export async function createGarage(canvas: HTMLCanvasElement, selection: Selection) {
  let art = await loadCar(selection, true)
  const renderer = nightRenderer(canvas)
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(26, 1, 0.08, 120)
  const target = new T.Vector3(0, 0.6, 0)
  const cameraStart = new T.Vector3(-4.9, 1.08, -5.7)
  let env: T.WebGLRenderTarget | undefined
  let revision = 0,
    azimuth = 0,
    desiredAzimuth = 0,
    lastFrame = 0
  art.root.position.copy(carPosition)
  scene.add(art.root, contactShadow(3.2, 5.25))
  scene.fog = new T.FogExp2(0x263244, 0.018)
  renderer.gl.toneMappingExposure = 0.92
  scene.environmentIntensity = 0.38
  scene.backgroundIntensity = 0.66
  scene.backgroundRotation.y = 0.78
  scene.environmentRotation.y = 0.84

  const floor = new Reflector(new T.PlaneGeometry(90, 90), {
    textureWidth: 576,
    textureHeight: 324,
    multisample: 0,
    clipBias: 0.001
  })
  const original = floor.material as T.ShaderMaterial
  const projection = original.uniforms.textureMatrix
  original.dispose()
  const film = { value: 0.11 }
  const asphaltMaterial = new T.MeshStandardMaterial({ color: 0x9c9b9e, roughness: 0.88, metalness: 0.035 })
  asphaltMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.deckProjection = projection
    shader.uniforms.deckReflection = { value: floor.getRenderTarget().texture }
    shader.uniforms.wetFilm = film
    shader.vertexShader =
      'uniform mat4 deckProjection; varying vec4 deckUv;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\n deckUv=deckProjection*vec4(position,1.0);'
      )
    shader.fragmentShader =
      'uniform sampler2D deckReflection; uniform float wetFilm; varying vec4 deckUv;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
      vec2 deckPoint=deckUv.xy/deckUv.w;
      vec2 ripple=(texture2D(normalMap,vNormalMapUv).xy-.5)*.017;
      vec3 reflected=texture2D(deckReflection,clamp(deckPoint+ripple,.001,.999)).rgb;
      float reflectivity=(1.-smoothstep(.22,.88,roughnessFactor))*wetFilm;
      outgoingLight=mix(outgoingLight,min(reflected,vec3(1.25)),reflectivity);
      #include <opaque_fragment>`
      )
  }
  floor.material = asphaltMaterial
  const drawReflection = floor.onBeforeRender
  floor.onBeforeRender = (...args) => {
    if (film.value > 0) drawReflection.apply(floor, args)
  }
  floor.rotation.x = -Math.PI / 2
  floor.position.y = -0.00015
  floor.receiveShadow = true
  scene.add(floor)
  async function asphalt() {
    const loader = new T.TextureLoader()
    const texture = async (name: string) => {
      const map = await loader.loadAsync(asset(location + 'asphalt-' + name + '.jpg'))
      map.wrapS = map.wrapT = T.RepeatWrapping
      map.repeat.setScalar(28)
      map.anisotropy = 8
      return map
    }
    const maps = await Promise.allSettled([texture('color'), texture('normal'), texture('rough')])
    for (const entry of maps) {
      if (entry.status === 'rejected') {
        for (const loaded of maps) if (loaded.status === 'fulfilled') loaded.value.dispose()
        throw entry.reason
      }
    }
    const [color, normal, rough] = maps.map((entry) => (entry as PromiseFulfilledResult<T.Texture>).value)
    color.colorSpace = T.SRGBColorSpace
    Object.assign(asphaltMaterial, { map: color, normalMap: normal, roughnessMap: rough })
    asphaltMaterial.normalScale.set(0.4, 0.4)
    asphaltMaterial.needsUpdate = true
  }
  async function props() {
    const lamp = await importSet(scene, {
      file: location + 'lamp/lamp.gltf',
      scale: 1.15,
      yaw: 0,
      position: [0, 0, 0]
    })
    lamp?.traverse((object) => {
      if (object instanceof T.Mesh && /bulb|glass/.test(object.material.name)) {
        object.material.emissive.set(0xffc882)
        object.material.emissiveIntensity = object.material.name.includes('bulb') ? 5 : 0.28
      }
    })
    if (lamp)
      scene.add(
        instanceArt(
          lamp,
          lampPositions.map(([x, z]) => new T.Matrix4().makeTranslation(x, 0, z))
        )
      )

    const barrier = await importSet(scene, {
      file: 'roadworks/barrier/barrier.gltf',
      scale: 1,
      yaw: 0,
      position: [0, 0, 0]
    })
    if (barrier) {
      const placements = [
        [-8, 8, 0.1],
        [-6.2, 8.2, 0.1],
        [6.4, 8, -0.25],
        [8.2, 7.6, -0.25],
        [-7, -9, 0],
        [-5.2, -9, 0],
        [6, -10, 0],
        [7.8, -10, 0]
      ].map(([x, z, yaw]) => new T.Matrix4().makeRotationY(yaw).setPosition(x, 0, z))
      scene.add(instanceArt(barrier, placements))
    }
    const { scene: cargo } = await new GLTFLoader().loadAsync(asset(location + 'container.glb'))
    const bounds = new T.Box3().setFromObject(cargo, true)
    const size = bounds.getSize(new T.Vector3()),
      center = bounds.getCenter(new T.Vector3())
    cargo.position.sub(new T.Vector3(center.x, bounds.min.y, center.z))
    const frame = new T.Group()
    frame.add(cargo)
    frame.scale.setScalar(6.058 / Math.max(size.x, size.z))
    frame.rotation.y = size.z > size.x ? Math.PI / 2 : 0
    const placements = [
      [-5, 13, 0.05],
      [-11.3, 12.7, 0.05],
      [15, 3, 1.56],
      [6.5, -14, -0.07],
      [12.8, -14.5, -0.07]
    ].map(([x, z, yaw]) => new T.Matrix4().makeRotationY(yaw).setPosition(x, 0, z))
    scene.add(instanceArt(frame, placements))
  }
  function disposeScene() {
    scene.traverse((object) => {
      if (object instanceof T.InstancedMesh) object.dispose()
    })
    disposeArt(scene)
    floor.getRenderTarget().dispose()
    if (scene.background instanceof T.Texture) scene.background.dispose()
    env?.dispose()
  }
  try {
    env = await environment(renderer.gl, scene, location + 'rooftop-night.hdr')
    const panorama = await new T.TextureLoader().loadAsync(asset(location + 'harbor-night.jpg'))
    panorama.mapping = T.EquirectangularReflectionMapping
    panorama.colorSpace = T.SRGBColorSpace
    scene.background = panorama
    await asphalt()
    await props()
  } catch (error) {
    disposeScene()
    renderer.dispose()
    throw error
  }

  const marking = new T.MeshStandardMaterial({
    color: 0x9e9c78,
    roughness: 0.58,
    metalness: 0.04,
    transparent: true,
    opacity: 0.65
  })
  for (const x of [-10.8, -7.2, -3.6, 3.6, 7.2, 10.8]) {
    const line = new T.Mesh(new T.PlaneGeometry(0.105, 7.8).rotateX(-Math.PI / 2), marking)
    line.position.set(x, 0.004, 0)
    line.receiveShadow = true
    scene.add(line)
  }
  for (const [x, z] of lampPositions) {
    const light = new T.PointLight(0xffc28e, 34, 14, 2)
    light.position.set(x, 3.94, z)
    scene.add(light)
  }
  RectAreaLightUniformsLib.init()
  function softbox(
    hex: number,
    power: number,
    width: number,
    height: number,
    x: number,
    y: number,
    z: number
  ) {
    const lamp = new T.RectAreaLight(hex, power, width, height)
    lamp.position.set(x, y, z)
    lamp.lookAt(target)
    scene.add(lamp)
  }
  softbox(0xd9eaff, 4.4, 5.8, 1.3, -3.4, 3.2, -1.5)
  softbox(0xffc494, 3.8, 3.8, 0.8, 3.2, 2.4, 1.5)
  softbox(0xb7ddf0, 2.8, 3, 0.6, 3, 2, -2.8)
  scene.add(new T.HemisphereLight(0xd4e3fa, 0x423e42, 0.42))
  const key = new T.DirectionalLight(0xffe6d5, 0.65)
  key.castShadow = true
  key.shadow.mapSize.set(1024, 1024)
  key.shadow.normalBias = 0.012
  key.position.set(-5, 8, -4)
  scene.add(key)
  const up = new T.Vector3(0, 1, 0)

  function resize() {
    camera.aspect = renderer.resize()
    const { clientWidth: w, clientHeight: h } = canvas
    if (w && h) camera.setViewOffset(w, h, -w * 0.125, -h * 0.025, w, h)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()

  return {
    async select(nextSelection: Selection) {
      const token = ++revision
      const next = await loadCar(nextSelection, true)
      if (token !== revision) {
        disposeArt(next.root)
        return
      }
      next.root.position.copy(carPosition)
      scene.add(next.root)
      scene.remove(art.root)
      disposeArt(art.root)
      art = next
    },
    orbit(step: number) {
      desiredAzimuth = step
        ? desiredAzimuth + (step * Math.PI) / 4
        : Math.round(azimuth / (2 * Math.PI)) * 2 * Math.PI
    },
    showcase(t: number) {
      const dt = lastFrame ? Math.min(0.1, t - lastFrame) : 0
      lastFrame = t
      azimuth = T.MathUtils.damp(azimuth, desiredAzimuth, 6, dt)
      camera.position.copy(cameraStart).sub(target)
      camera.position.applyAxisAngle(up, azimuth).add(target)
      camera.lookAt(target)
      film.value = settings.quality === 'performance' ? 0 : 0.11
      renderer.draw(scene, camera)
    },
    dispose() {
      revision++
      observer.disconnect()
      disposeScene()
      key.shadow.dispose()
      renderer.dispose()
    }
  }
}
