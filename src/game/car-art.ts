import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { lookup, cars, type Selection } from '../../shared/catalog'
export function radialLight() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 96
  const context = canvas.getContext('2d')!
  const falloff = context.createRadialGradient(48, 48, 0, 48, 48, 47)
  falloff.addColorStop(0, '#fff')
  falloff.addColorStop(0.44, '#ffffff86')
  falloff.addColorStop(1, '#ffffff00')
  context.fillStyle = falloff
  context.fillRect(0, 0, 96, 96)
  return new T.CanvasTexture(canvas)
}

export function contactShadow(width: number, length: number) {
  const material = new T.MeshBasicMaterial({
    color: 0x020307,
    map: radialLight(),
    transparent: true,
    opacity: 0.8,
    depthWrite: false
  })
  const geometry = new T.PlaneGeometry(width, length).rotateX(-Math.PI / 2)
  const shadow = new T.Mesh(geometry, material)
  shadow.renderOrder = 1
  return shadow
}

export function batchParts(owner: T.Object3D, skip: ReadonlySet<T.Object3D>) {
  owner.updateWorldMatrix(true, true)
  const inverse = new T.Matrix4().copy(owner.matrixWorld).invert()
  const batches = new Map<T.Material, Map<string, T.Mesh[]>>()
  function visit(node: T.Object3D) {
    if (node !== owner && skip.has(node)) return
    if (
      node instanceof T.Mesh &&
      node.visible &&
      !Array.isArray(node.material) &&
      !node.material.transparent
    ) {
      const byLayout = batches.get(node.material) ?? new Map<string, T.Mesh[]>()
      const layout =
        (node.geometry.index ? 'i:' : 'n:') +
        Object.keys(node.geometry.attributes)
          .sort()
          .map((key) => {
            const attr = node.geometry.attributes[key]
            return key + attr.itemSize + attr.array.constructor.name + attr.normalized
          })
          .join(',')
      const parts = byLayout.get(layout) ?? []
      parts.push(node)
      byLayout.set(layout, parts)
      batches.set(node.material, byLayout)
    }
    node.children.forEach(visit)
  }
  visit(owner)
  for (const [material, layouts] of batches)
    for (const parts of layouts.values()) {
      if (parts.length < 2) continue
      const pieces = parts.map((part) =>
        part.geometry.clone().applyMatrix4(new T.Matrix4().multiplyMatrices(inverse, part.matrixWorld))
      )
      const merged = mergeGeometries(pieces)
      pieces.forEach((piece) => piece.dispose())
      if (!merged) continue
      owner.add(new T.Mesh(merged, material))
      parts.forEach((part) => {
        part.removeFromParent()
        part.geometry.dispose()
      })
    }
}
export function disposeArt(root: T.Object3D) {
  const materials = new Set<T.Material>(),
    textures = new Set<T.Texture>(),
    geometry = new Set<T.BufferGeometry>()
  root.traverse((o) => {
    if (o instanceof T.Mesh) {
      geometry.add(o.geometry)
      for (const m of ([] as T.Material[]).concat(o.material)) materials.add(m)
    }
  })
  for (const m of materials) {
    for (const v of Object.values(m)) if (v instanceof T.Texture) textures.add(v)
    m.dispose()
  }
  for (const g of geometry) g.dispose()
  for (const t of textures) {
    t.dispose()
    if (t.image instanceof ImageBitmap) t.image.close()
  }
}
function shapeVectorBody(root: T.Object3D, wheels: T.Object3D[]) {
  root.updateMatrixWorld(true)
  const point = new T.Vector3(),
    inverse = new T.Matrix4(),
    axles = new Set(wheels)
  function shape(node: T.Object3D) {
    if (axles.has(node)) return
    if (node instanceof T.Mesh) {
      const positions = node.geometry.attributes.position
      inverse.copy(node.matrixWorld).invert()
      for (let i = 0; i < positions.count; i++) {
        point.fromBufferAttribute(positions, i).applyMatrix4(node.matrixWorld)
        const tail = T.MathUtils.smoothstep(point.z, 1.54, 2.05)
        const nose = T.MathUtils.smoothstep(-point.z, 1.62, 2.31)
        const shoulders = Math.min(1, Math.abs(point.x) / 1.16) ** 2
        point.x *= 1 - 0.115 * tail - 0.07 * nose
        point.z += shoulders * (0.1 * nose - 0.1 * tail)
        point.applyMatrix4(inverse)
        positions.setXYZ(i, point.x, point.y, point.z)
      }
      positions.needsUpdate = true
      node.geometry.computeBoundingBox()
      node.geometry.computeBoundingSphere()
    }
    node.children.forEach(shape)
  }
  shape(root)
}

function vectorPanels(material: T.MeshStandardMaterial) {
  material.color.lerp(new T.Color(0x899eaa), 0.24)
  material.roughness = Math.max(material.roughness, 0.35)
  material.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec3 bodyPoint;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n bodyPoint=position;')
    shader.fragmentShader =
      'varying vec3 bodyPoint;\n' +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `
      #include <color_fragment>
      float side=abs(bodyPoint.x);
      float diffuserHeight=.60-.17*smoothstep(.57,1.04,side);
      float diffuser=smoothstep(1.72,1.98,bodyPoint.z)*
        (1.-smoothstep(diffuserHeight-.03,diffuserHeight+.02,bodyPoint.y));
      float fascia=smoothstep(1.90,2.21,-bodyPoint.z);
      float lowerGrille=1.-smoothstep(.2,.36,bodyPoint.y);
      float noseScoop=(1.-smoothstep(.75,.9,side))*lowerGrille*fascia;
      float blackTrim=max(diffuser,noseScoop);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.012,.018,.024),blackTrim*.94);
      `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
      #include <roughnessmap_fragment>
      roughnessFactor=mix(roughnessFactor,.59,blackTrim);
      `
        )
  }
}

type CarModel = (typeof cars)[number]
export type ModelCache = Map<string, Promise<T.Group>>
async function loadBody(model: CarModel, showroom: boolean) {
  const root = (
    await new GLTFLoader().loadAsync(new URL(showroom ? model.showroom : model.file, document.baseURI).href)
  ).scene
  const styled = new Set<T.MeshStandardMaterial>()
  root.traverse((obj) => {
    if (!(obj instanceof T.Mesh)) return
    const materials: T.MeshStandardMaterial[] = [].concat(obj.material)
    if (materials.some((material) => /licenseplate|^license$/i.test(material.name))) {
      obj.visible = false
      return
    }
    obj.castShadow = true
    obj.receiveShadow = true
    for (const material of materials) {
      if (material.name === 'redlens') {
        material.emissive.set(0xfb1828)
        material.emissiveIntensity = 0.9
      }
      if (model.id === 'vector-rs' && /^Paint [12] /.test(material.name) && !styled.has(material)) {
        vectorPanels(material)
        styled.add(material)
      }
    }
  })
  const wheels = model.wheels.map((n) => root.getObjectByName(n)!),
    steering = model.steering.map((n) => root.getObjectByName(n)!)
  if ([...wheels, ...steering].some((node) => !node)) {
    disposeArt(root)
    throw Error('Не найдены узлы колёс')
  }
  if (model.id === 'vector-rs') shapeVectorBody(root, [...wheels, ...steering])
  if (model.batch) {
    batchParts(root, new Set([...wheels, ...steering]))
    for (const pivot of steering) batchParts(pivot, new Set(wheels))
    for (const wheel of wheels) batchParts(wheel, new Set())
    root.traverse((obj) => {
      if (obj instanceof T.Mesh && obj.visible) {
        obj.castShadow = true
        obj.receiveShadow = true
      }
    })
  }
  return root
}
export async function loadCar(selection: Selection, showroom = false, paint?: string, cache?: ModelCache) {
  const { model } = lookup(selection)
  const pending = cache?.get(model.id) ?? loadBody(model, showroom)
  cache?.set(model.id, pending)
  const template = await pending,
    root = cache ? template.clone(true) : template
  const rearLamps = new Set<T.MeshStandardMaterial>(),
    copies = new Map<T.Material, T.MeshStandardMaterial>()
  function finish(m: T.MeshStandardMaterial) {
    const lens = m.name === 'redlens'
    if (!lens && !(paint && /^(paint|Paint 1 Carmine)$/i.test(m.name))) return m
    let copy = copies.get(m)
    if (!copy) {
      copy = cache ? m.clone() : m
      copy.onBeforeCompile = m.onBeforeCompile
      copy.customProgramCacheKey = m.customProgramCacheKey
      if (lens) rearLamps.add(copy)
      else if (paint) copy.color.set(paint)
      copies.set(m, copy)
    }
    return copy
  }
  root.traverse((obj) => {
    if (obj instanceof T.Mesh)
      obj.material = Array.isArray(obj.material) ? obj.material.map(finish) : finish(obj.material)
  })
  const wheels = model.wheels.map((n) => root.getObjectByName(n)!),
    steering = model.steering.map((n) => root.getObjectByName(n)!)
  const restY = wheels.map((wheel, i) => (i < 2 ? steering[i] : wheel).position.y)
  return {
    root,
    roll(distance: number) {
      wheels.forEach((wheel, i) => {
        wheel.rotation.x = -distance / (i < 2 ? model.physics.frontRadius : model.physics.rearRadius)
      })
    },
    pose(vehicle: import('./vehicle').Vehicle, alpha: number) {
      const controller = vehicle.controller
      const braking = controller.wheelInfos.some((w) => w.brake > 0)
      rearLamps.forEach((m) => {
        m.emissiveIntensity = braking ? 3 : 0.9
      })
      controller.wheelInfos.forEach((w, i) => {
        const prev = vehicle.priorWheels[i]
        wheels[i].rotation.x = -T.MathUtils.lerp(prev.rotation, w.rotation, alpha)
        if (i < 2) steering[i].rotation.y = T.MathUtils.lerp(prev.steer, w.steering, alpha)
        const mount = i < 2 ? steering[i] : wheels[i]
        mount.position.y = restY[i] + (0.22336 - T.MathUtils.lerp(prev.length, w.suspensionLength, alpha))
      })
    }
  }
}
