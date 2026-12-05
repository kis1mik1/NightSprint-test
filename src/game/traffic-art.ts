import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { batchParts, contactShadow, disposeArt } from './car-art'
import { civilianModels, roadsideProps } from './traffic-layout'
import type { RoadTraffic } from './traffic'
import shapes from './race-objects/traffic-models.json'

const wheelNames = ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR']
export async function trafficArt(scene: T.Scene) {
  const loader = new GLTFLoader(),
    base = new URL('assets/traffic/models/', document.baseURI)
  async function load(type: number, lod: number) {
    const spec = shapes[type],
      g = (await loader.loadAsync(new URL(spec.id + '-lod' + lod + '.glb', base).href)).scene
    // Batching transforms vertices into metres. Expand normalized integer attributes first.
    g.traverse((o) => {
      if (!(o instanceof T.Mesh)) return
      for (const name of ['position', 'normal', 'tangent']) {
        const attr = o.geometry.getAttribute(name)
        if (!attr?.normalized) continue
        const data = new Float32Array(attr.count * attr.itemSize)
        for (let i = 0; i < attr.count; i++)
          for (let k = 0; k < attr.itemSize; k++) data[i * attr.itemSize + k] = attr.getComponent(i, k)
        o.geometry.setAttribute(name, new T.BufferAttribute(data, attr.itemSize))
      }
    })
    g.updateMatrixWorld(true)
    const wheels = wheelNames.map((n) => g.getObjectByName(n)).filter((o): o is T.Object3D => !!o)
    batchParts(g, new Set(wheels))
    const normalized = new T.Group()
    g.rotation.y = Math.PI
    g.position.set(spec.centerX, -spec.floor, spec.centerZ)
    normalized.add(g)
    return normalized
  }
  const sources = await Promise.all(
    civilianModels.map((_, i) => Promise.all([0, 1, 2].map((l) => load(i, l))))
  )
  const props = await Promise.all([4, 5].map((i) => load(i, 0)))
  const root = new T.Group()
  scene.add(root)
  for (const p of roadsideProps) {
    const mesh = props[p.type - 4].clone(true)
    mesh.position.set(p.x, p.y, p.z)
    mesh.rotation.y = p.yaw
    root.add(mesh)
  }
  function instance(type: number) {
    const spec = civilianModels[type],
      group = new T.Group(),
      lods = sources[type].map((prototype) => {
        const level = prototype.clone(true)
        const brakeMaterials = new Map<T.MeshStandardMaterial, T.MeshStandardMaterial>()
        level.traverse((o) => {
          if (!(o instanceof T.Mesh) || !(o.material instanceof T.MeshStandardMaterial)) return
          if (o.material.name.startsWith('light_rear')) {
            const mat = o.material
            let lens = brakeMaterials.get(mat)
            if (!lens) {
              lens = mat.clone()
              brakeMaterials.set(mat, lens)
            }
            o.material = lens
          }
        })
        const wheels = wheelNames
          .map((n) => level.getObjectByName(n))
          .map((node) => (node ? { node, rest: node.quaternion.clone() } : null))
        group.add(level)
        return { level, wheels, brakes: [...brakeMaterials.values()] }
      })
    const shadow = contactShadow(spec.width * 1.12, spec.length * 1.04)
    shadow.position.y = 0.045
    group.add(shadow)
    root.add(group)
    return { group, lods }
  }
  const fleet = new Map<number, ReturnType<typeof instance>>(),
    q = new T.Quaternion(),
    spin = new T.Quaternion(),
    turn = new T.Quaternion()
  const xAxis = new T.Vector3(1, 0, 0),
    yAxis = new T.Vector3(0, 1, 0)
  return {
    warm(renderer: T.WebGLRenderer, camera: T.Camera) {
      // Upload all three LODs before the first commuter comes into view.
      const prototypes = sources.flat(),
        target = new T.WebGLRenderTarget(2, 2)
      const previous = renderer.getRenderTarget()
      const meshes: T.Mesh[] = []
      try {
        for (const group of prototypes) {
          scene.add(group)
          group.traverse((o) => {
            if (o instanceof T.Mesh && o.frustumCulled) {
              meshes.push(o)
              o.frustumCulled = false
            }
          })
        }
        renderer.setRenderTarget(target)
        renderer.render(scene, camera)
      } finally {
        renderer.setRenderTarget(previous)
        target.dispose()
        for (const mesh of meshes) mesh.frustumCulled = true
        for (const group of prototypes) group.removeFromParent()
      }
    },
    render(traffic: RoadTraffic, viewer: T.Vector3, alpha: number) {
      for (const m of fleet.values()) m.group.visible = false
      for (const c of traffic.active) {
        const v = c.vehicle!,
          b = v.body,
          d = viewer.distanceToSquared(b.position)
        if (d > 535 * 535) continue
        const id = traffic.cars.indexOf(c)
        let m = fleet.get(id)
        if (!m) {
          m = instance(c.type)
          fleet.set(id, m)
        }
        m.group.visible = true
        m.group.position.copy(b.previousPosition).lerp(b.position, alpha)
        m.group.quaternion.copy(b.previousQuaternion).slerp(q.copy(b.quaternion), alpha)
        m.group.translateY(-0.57)
        const detail = d < 48 * 48 ? 0 : d < 155 * 155 ? 1 : 2
        m.lods.forEach((g, i) => {
          g.level.visible = i === detail
        })
        const g = m.lods[detail]
        g.wheels.forEach((w, i) => {
          if (!w) return
          const info = v.controller.wheelInfos[i]
          spin.setFromAxisAngle(xAxis, info.rotation)
          turn.setFromAxisAngle(yAxis, info.steering)
          w.node.quaternion.copy(turn).multiply(spin).multiply(w.rest)
        })
        for (const lamp of g.brakes) lamp.emissiveIntensity = c.input.brake ? 2.8 : 0.88
      }
    },
    dispose() {
      scene.remove(root)
      const all = new T.Group()
      all.add(root, ...sources.flat(), ...props)
      disposeArt(all)
      all.clear()
    }
  }
}
